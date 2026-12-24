import type { DatabaseSync } from 'node:sqlite';

export interface MensagemHistorico {
  papel: 'user' | 'assistant';
  texto: string;
}

export interface EntradaPendente {
  id: number;
  jid: string;
  conversaId: number | null;
  texto: string;
  status: 'pendente' | 'avisar';
}

export interface RespostaSalva {
  id: number;
  texto: string;
  status: string;
}

export interface UsoTokens {
  modelo: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  custoUsd: number;
  /** Só para o log; não vai para o banco. */
  cache?: { lidos: number; gravados: number };
}

export interface NovaEntrada {
  messageId: string;
  jid: string;
  nome: string | null;
  texto: string;
  agora: number;
  dia: string;
  limiteDiario: number;
  sessaoMs: number;
}

export type ResultadoEntrada =
  | { tipo: 'duplicada' }
  | { tipo: 'bloqueada' }
  | { tipo: 'processar'; entrada: EntradaPendente };

export class Repositorios {
  constructor(private readonly db: DatabaseSync) {}

  /** Salva, conta no limite diário e escolhe a conversa, tudo de uma vez. */
  registrarEntrada(e: NovaEntrada): ResultadoEntrada {
    return this.transacao((): ResultadoEntrada => {
      const repetida = this.db.prepare('SELECT 1 FROM mensagens WHERE message_id = ?').get(e.messageId);
      if (repetida) return { tipo: 'duplicada' };

      const contatoId = this.numero(
        `INSERT INTO contatos (jid, nome, criado_em) VALUES (?, ?, ?)
         ON CONFLICT(jid) DO UPDATE SET nome = COALESCE(excluded.nome, nome) RETURNING id AS n`,
        e.jid, e.nome, e.agora,
      );
      const total = this.numero(
        `INSERT INTO limites_diarios (contato_id, dia, total) VALUES (?, ?, 1)
         ON CONFLICT(contato_id, dia) DO UPDATE SET total = total + 1 RETURNING total AS n`,
        contatoId, e.dia,
      );

      // Só a primeira mensagem acima do limite gera aviso.
      const status =
        total <= e.limiteDiario ? 'pendente' : total === e.limiteDiario + 1 ? 'avisar' : 'bloqueada';
      const conversaId = status === 'pendente' ? this.conversaAtual(contatoId, e.agora, e.sessaoMs) : null;

      const id = this.numero(
        `INSERT INTO mensagens (contato_id, conversa_id, message_id, papel, texto, status, criada_em)
         VALUES (?, ?, ?, 'user', ?, ?, ?) RETURNING id AS n`,
        contatoId, conversaId, e.messageId, e.texto, status, e.agora,
      );
      if (status === 'bloqueada') return { tipo: 'bloqueada' };
      return { tipo: 'processar', entrada: { id, jid: e.jid, conversaId, texto: e.texto, status } };
    });
  }

  /**
   * Últimas mensagens da conversa, terminando na atual. Cada resposta fica
   * logo após a pergunta dela, mesmo que outra mensagem chegue no meio.
   */
  historico(entrada: EntradaPendente, limite: number): MensagemHistorico[] {
    const anteriores = this.db
      .prepare(
        `SELECT papel, texto FROM mensagens
         WHERE conversa_id = ?
           AND ((papel = 'user' AND id < ? AND status = 'respondida')
             OR (papel = 'assistant' AND resposta_a < ? AND status = 'enviada'))
         ORDER BY COALESCE(resposta_a, id) DESC, id DESC LIMIT ?`,
      )
      .all(entrada.conversaId, entrada.id, entrada.id, limite - 1) as unknown as MensagemHistorico[];
    return [...anteriores.reverse(), { papel: 'user', texto: entrada.texto }];
  }

  buscarResposta(entradaId: number): RespostaSalva | undefined {
    return this.db
      .prepare('SELECT id, texto, status FROM mensagens WHERE resposta_a = ?')
      .get(entradaId) as unknown as RespostaSalva | undefined;
  }

  salvarResposta(entradaId: number, texto: string, agora: number): number {
    return this.numero(
      `INSERT INTO mensagens (contato_id, conversa_id, resposta_a, papel, texto, status, criada_em)
       SELECT contato_id, conversa_id, id, 'assistant', ?, 'gerada', ? FROM mensagens WHERE id = ?
       RETURNING id AS n`,
      texto, agora, entradaId,
    );
  }

  /** Salva resposta e custo juntos, para um nunca existir sem o outro. */
  salvarRespostaComUso(entradaId: number, texto: string, uso: UsoTokens, agora: number): number {
    return this.transacao(() => {
      this.db
        .prepare(
          `INSERT INTO uso_llm
           (mensagem_id, modelo, prompt_tokens, completion_tokens, total_tokens, custo_usd, criado_em)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(entradaId, uso.modelo, uso.promptTokens, uso.completionTokens, uso.totalTokens, uso.custoUsd, agora);
      return this.salvarResposta(entradaId, texto, agora);
    });
  }

  nomeDoContato(jid: string): string | null {
    const linha = this.db.prepare('SELECT nome FROM contatos WHERE jid = ?').get(jid);
    return typeof linha?.['nome'] === 'string' ? linha['nome'] : null;
  }

  mudarStatus(id: number, status: string): void {
    this.db.prepare('UPDATE mensagens SET status = ? WHERE id = ?').run(status, id);
  }

  marcarEnviada(entradaId: number, respostaId: number, statusEntrada: string, agora: number): void {
    this.transacao(() => {
      this.mudarStatus(respostaId, 'enviada');
      this.mudarStatus(entradaId, statusEntrada);
      this.db
        .prepare(
          'UPDATE conversas SET ultima_atividade_em = ? WHERE id = (SELECT conversa_id FROM mensagens WHERE id = ?)',
        )
        .run(agora, entradaId);
    });
  }

  /** Ao ligar: descarta pendências antigas e devolve as recentes. */
  recuperarPendentes(desde: number): EntradaPendente[] {
    this.db
      .prepare("UPDATE mensagens SET status = 'falhou' WHERE status IN ('pendente', 'avisar') AND criada_em < ?")
      .run(desde);
    return this.db
      .prepare(
        `SELECT m.id, c.jid, m.conversa_id AS conversaId, m.texto, m.status
         FROM mensagens m JOIN contatos c ON c.id = m.contato_id
         WHERE m.status IN ('pendente', 'avisar') ORDER BY m.id`,
      )
      .all() as unknown as EntradaPendente[];
  }

  private conversaAtual(contatoId: number, agora: number, sessaoMs: number): number {
    const ultima = this.db
      .prepare('SELECT id, ultima_atividade_em AS em FROM conversas WHERE contato_id = ? ORDER BY id DESC LIMIT 1')
      .get(contatoId) as unknown as { id: number; em: number } | undefined;
    if (ultima && agora - ultima.em < sessaoMs) {
      this.db.prepare('UPDATE conversas SET ultima_atividade_em = ? WHERE id = ?').run(agora, ultima.id);
      return ultima.id;
    }
    return this.numero(
      'INSERT INTO conversas (contato_id, iniciada_em, ultima_atividade_em) VALUES (?, ?, ?) RETURNING id AS n',
      contatoId, agora, agora,
    );
  }

  private numero(sql: string, ...valores: (string | number | null)[]): number {
    const linha = this.db.prepare(sql).get(...valores);
    if (typeof linha?.['n'] !== 'number') throw new Error('O banco não devolveu o valor esperado');
    return linha['n'];
  }

  private transacao<T>(acao: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = acao();
      this.db.exec('COMMIT');
      return r;
    } catch (erro) {
      this.db.exec('ROLLBACK');
      throw erro;
    }
  }
}
