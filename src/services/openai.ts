import OpenAI from 'openai';
import type { Env } from '../config/env.js';
import type { MensagemHistorico, UsoTokens } from '../db/repositorios.js';

export interface RespostaIA {
  texto: string;
  uso: UsoTokens;
}

export interface GeradorIA {
  responder(historico: MensagemHistorico[]): Promise<RespostaIA>;
}

type Precos = Pick<
  Env,
  'PRICE_INPUT_PER_1M' | 'PRICE_OUTPUT_PER_1M' | 'PRICE_CACHED_INPUT_PER_1M' | 'PRICE_CACHE_WRITE_PER_1M'
>;

export function calcularCustoUsd(
  entrada: number,
  saida: number,
  p: Precos,
  cache = { lidos: 0, gravados: 0 },
): number {
  // "entrada" já inclui os tokens de cache, que têm preço próprio.
  const comum = entrada - cache.lidos - cache.gravados;
  return (
    (comum * p.PRICE_INPUT_PER_1M +
      cache.lidos * p.PRICE_CACHED_INPUT_PER_1M +
      cache.gravados * p.PRICE_CACHE_WRITE_PER_1M +
      saida * p.PRICE_OUTPUT_PER_1M) /
    1_000_000
  );
}

export class OpenAIService implements GeradorIA {
  private readonly cliente: OpenAI;

  constructor(
    private readonly env: Env,
    private readonly promptSistema: string,
  ) {
    this.cliente = new OpenAI({ apiKey: env.OPENAI_API_KEY, timeout: 30_000, maxRetries: 1 });
  }

  async responder(historico: MensagemHistorico[]): Promise<RespostaIA> {
    const r = await this.cliente.chat.completions.create({
      model: this.env.OPENAI_MODEL,
      // Nome atual do antigo "max_tokens".
      max_completion_tokens: this.env.MAX_OUTPUT_TOKENS,
      // "none" = sem raciocínio: mais rápido e sem tokens extras na conta.
      ...(this.env.OPENAI_REASONING_EFFORT ? { reasoning_effort: this.env.OPENAI_REASONING_EFFORT } : {}),
      // Guarda no cache só a parte fixa. A conversa muda sempre e não vale a gravação.
      ...(this.env.OPENAI_PROMPT_CACHE ? { prompt_cache_options: { mode: 'explicit' as const } } : {}),
      messages: [
        {
          role: 'system',
          content: this.env.OPENAI_PROMPT_CACHE
            ? [{ type: 'text', text: this.promptSistema, prompt_cache_breakpoint: { mode: 'explicit' } }]
            : this.promptSistema,
        },
        ...historico.map((m) => ({ role: m.papel, content: m.texto })),
      ],
    });
    const entrada = r.usage?.prompt_tokens ?? 0;
    const saida = r.usage?.completion_tokens ?? 0;
    const cache = {
      lidos: r.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      gravados: r.usage?.prompt_tokens_details?.cache_write_tokens ?? 0,
    };
    return {
      texto: r.choices[0]?.message.content?.trim() ?? '',
      uso: {
        modelo: this.env.OPENAI_MODEL,
        promptTokens: entrada,
        completionTokens: saida,
        totalTokens: r.usage?.total_tokens ?? entrada + saida,
        custoUsd: calcularCustoUsd(entrada, saida, this.env, cache),
        cache,
      },
    };
  }
}

/** Usado com DRY_RUN=true. Não gasta nada. */
export class OpenAIFalsa implements GeradorIA {
  async responder(historico: MensagemHistorico[]): Promise<RespostaIA> {
    return {
      texto: `Resposta de teste. Mensagens no contexto: ${historico.length}.`,
      uso: { modelo: 'dry-run', promptTokens: 0, completionTokens: 0, totalTokens: 0, custoUsd: 0 },
    };
  }
}
