import type { Env } from '../config/env.js';
import type { EntradaPendente, Repositorios } from '../db/repositorios.js';
import { FilaPorContato } from '../lib/filaPorContato.js';
import { mascarar, resumoErro, type Logger } from '../lib/logger.js';
import type { MensagemRecebida } from '../webhook/parser.js';
import { extrairHandoff } from './agente.js';
import type { EnviadorWhatsApp } from './evolution.js';
import type { GeradorIA, RespostaIA } from './openai.js';

export const TEXTO_LIMITE = 'Você atingiu o limite de mensagens de hoje. Tente de novo amanhã. 😊';
export const TEXTO_FALHA = 'Desculpe, tive um problema agora. Tente de novo em alguns minutos.';

export const TEXTO_HANDOFF = 'Certo! Vou passar sua mensagem para o Alysson.';

export interface DepsAtendimento {
  env: Env;
  log: Logger;
  repos: Repositorios;
  ia: GeradorIA;
  whatsapp: EnviadorWhatsApp;
  agora: () => number;
}

interface RespostaGerada {
  id: number;
  texto: string;
  falhou: boolean;
  handoff: string | null;
}

export class Atendimento {
  private readonly fila: FilaPorContato;
  /** Avisos já feitos (conversa + motivo), para não repetir a cada mensagem. */
  private readonly avisados = new Set<string>();

  constructor(private readonly d: DepsAtendimento) {
    this.fila = new FilaPorContato((e) => d.log.error({ erro: resumoErro(e) }, 'erro inesperado na fila'));
  }

  /** Rápido: salva e agenda. Não espera a IA. */
  receber(m: MensagemRecebida): 'aceita' | 'duplicada' | 'bloqueada' {
    const { env, repos, log } = this.d;
    const agora = this.d.agora();
    const r = repos.registrarEntrada({
      ...m,
      agora,
      dia: new Intl.DateTimeFormat('en-CA', { timeZone: env.TIMEZONE }).format(agora),
      limiteDiario: env.MAX_DAILY_MSGS_PER_USER,
      sessaoMs: env.SESSION_TIMEOUT_MINUTES * 60_000,
    });
    log.info({ de: mascarar(m.jid), messageId: m.messageId, resultado: r.tipo }, 'mensagem recebida');
    if (r.tipo !== 'processar') return r.tipo;
    this.agendar(r.entrada);
    return r.entrada.status === 'avisar' ? 'bloqueada' : 'aceita';
  }

  /** Chamado ao ligar, para não perder mensagens após uma queda. */
  retomarPendentes(): void {
    const desde = this.d.agora() - this.d.env.MAX_MESSAGE_AGE_MINUTES * 60_000;
    const pendentes = this.d.repos.recuperarPendentes(desde);
    if (pendentes.length) this.d.log.info({ total: pendentes.length }, 'retomando pendentes');
    for (const p of pendentes) this.agendar(p);
  }

  aguardarFila(): Promise<void> {
    return this.fila.aguardarTudo();
  }

  private agendar(e: EntradaPendente): void {
    this.fila.adicionar(e.jid, () => this.processar(e));
  }

  private async processar(e: EntradaPendente): Promise<void> {
    const { repos, log } = this.d;
    const salva = repos.buscarResposta(e.id);
    if (salva && salva.status !== 'gerada') {
      // Caiu durante o envio: pode já ter saído, então não repete.
      repos.mudarStatus(salva.id, 'falhou');
      repos.mudarStatus(e.id, 'falhou');
      log.warn({ entrada: e.id }, 'envio incerto antes da queda; não será repetido');
      return;
    }

    let statusFinal = e.status === 'avisar' ? 'bloqueada' : 'respondida';
    let resposta: { id: number; texto: string } | undefined = salva;
    let handoff: string | null = null;
    if (!resposta) {
      const g = await this.gerar(e);
      if (g.falhou) statusFinal = 'falhou';
      handoff = g.handoff;
      resposta = g;
    }

    repos.mudarStatus(resposta.id, 'enviando');
    try {
      await this.d.whatsapp.enviarTexto(e.jid, resposta.texto);
    } catch (erro) {
      repos.mudarStatus(resposta.id, 'falhou');
      repos.mudarStatus(e.id, 'falhou');
      log.error({ para: mascarar(e.jid), erro: resumoErro(erro) }, 'falha ao enviar');
      if (handoff) await this.avisarHandoff(e, handoff);
      return;
    }
    repos.marcarEnviada(e.id, resposta.id, statusFinal, this.d.agora());
    log.info({ para: mascarar(e.jid), status: statusFinal }, 'resposta enviada');
    if (handoff) await this.avisarHandoff(e, handoff);
  }

  /** Avisa Alysson no WhatsApp. Se falhar, o cliente já foi respondido e o log guarda o motivo. */
  private async avisarHandoff(e: EntradaPendente, motivo: string): Promise<void> {
    const { env, repos, log, whatsapp } = this.d;
    const chave = `${e.conversaId}:${motivo}`;
    if (this.avisados.has(chave)) return;
    log.warn({ de: mascarar(e.jid), motivo }, 'handoff: cliente precisa de Alysson');
    if (!env.HANDOFF_NOTIFY_NUMBER) return;

    const contato = e.jid.endsWith('@s.whatsapp.net') ? `https://wa.me/${e.jid.split('@')[0]}` : 'número oculto';
    const conversa = repos
      .historico(e, env.MAX_HISTORY_MESSAGES)
      .filter((m) => m.papel === 'user')
      .map((m) => `- ${m.texto.slice(0, 300)}`)
      .join('\n');
    const nome = repos.nomeDoContato(e.jid) ?? 'sem nome';
    try {
      await whatsapp.enviarTexto(
        `${env.HANDOFF_NOTIFY_NUMBER}@s.whatsapp.net`,
        `🔔 Atendimento para você (${motivo})\n${nome} — ${contato}\n\nO que o cliente disse:\n${conversa}`,
      );
      this.avisados.add(chave);
    } catch (erro) {
      log.error({ motivo, erro: resumoErro(erro) }, 'falha ao avisar Alysson');
    }
  }

  private async gerar(e: EntradaPendente): Promise<RespostaGerada> {
    const { repos, ia, env, log } = this.d;
    // Acima do limite: aviso fixo, sem gastar com IA.
    if (e.status === 'avisar') {
      const id = repos.salvarResposta(e.id, TEXTO_LIMITE, this.d.agora());
      return { id, texto: TEXTO_LIMITE, falhou: false, handoff: null };
    }
    let r: RespostaIA;
    try {
      r = await ia.responder(repos.historico(e, env.MAX_HISTORY_MESSAGES));
    } catch (erro) {
      log.error({ erro: resumoErro(erro) }, 'falha na IA');
      const id = repos.salvarResposta(e.id, TEXTO_FALHA, this.d.agora());
      return { id, texto: TEXTO_FALHA, falhou: true, handoff: 'falha_ia' };
    }
    const { texto: limpo, motivo } = extrairHandoff(r.texto);
    const texto = limpo || (motivo ? TEXTO_HANDOFF : TEXTO_FALHA);
    const falhou = !limpo && !motivo;
    const id = repos.salvarRespostaComUso(e.id, texto, r.uso, this.d.agora());
    log.info({ tokens: r.uso.totalTokens, cache: r.uso.cache, custoUsd: r.uso.custoUsd }, 'uso da IA');
    return { id, texto, falhou, handoff: falhou ? 'falha_ia' : motivo };
  }
}
