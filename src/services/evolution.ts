import type { Env } from '../config/env.js';
import { mascarar, type Logger } from '../lib/logger.js';

export interface EnviadorWhatsApp {
  enviarTexto(jid: string, texto: string): Promise<void>;
}

export class EvolutionService implements EnviadorWhatsApp {
  constructor(private readonly env: Env) {}

  async enviarTexto(jid: string, texto: string): Promise<void> {
    const base = this.env.EVOLUTION_API_URL.replace(/\/+$/, '');
    const instancia = encodeURIComponent(this.env.EVOLUTION_INSTANCE_NAME);
    const resposta = await fetch(`${base}/message/sendText/${instancia}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: this.env.EVOLUTION_API_KEY },
      body: JSON.stringify({
        number: jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : jid,
        text: texto,
        // A Evolution mostra "digitando..." durante este tempo.
        ...(this.env.TYPING_DELAY_MS > 0 ? { delay: this.env.TYPING_DELAY_MS } : {}),
      }),
      signal: AbortSignal.timeout(20_000 + this.env.TYPING_DELAY_MS),
    });
    await resposta.body?.cancel().catch(() => undefined);
    // Sem nova tentativa: a mensagem pode ter saído, e repetir duplicaria.
    if (!resposta.ok) throw new Error(`Evolution respondeu HTTP ${resposta.status}`);
  }
}

/** Usado com DRY_RUN=true. */
export class EvolutionFalsa implements EnviadorWhatsApp {
  constructor(private readonly log: Logger) {}

  async enviarTexto(jid: string, texto: string): Promise<void> {
    this.log.info({ para: mascarar(jid), texto }, '[DRY_RUN] mensagem que seria enviada');
  }
}
