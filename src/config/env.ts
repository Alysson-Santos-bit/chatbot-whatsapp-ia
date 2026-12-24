import { z } from 'zod';

const inteiro = (padrao: number, min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).default(padrao);

const schema = z
  .object({
    DRY_RUN: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    PORT: inteiro(3000, 0, 65535),
    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
    WEBHOOK_SECRET: z.string().min(16),
    OPENAI_API_KEY: z.string().default(''),
    OPENAI_MODEL: z.string().min(1).default('gpt-6-luna'),
    // Vazio = não envia o campo (necessário em modelos antigos, como o gpt-4o-mini).
    OPENAI_REASONING_EFFORT: z
      .enum(['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
      .default('none'),
    MAX_OUTPUT_TOKENS: inteiro(300, 16, 2000),
    PRICE_INPUT_PER_1M: z.coerce.number().nonnegative().default(0.1),
    PRICE_OUTPUT_PER_1M: z.coerce.number().nonnegative().default(0.5),
    PRICE_CACHED_INPUT_PER_1M: z.coerce.number().nonnegative().default(0.01),
    PRICE_CACHE_WRITE_PER_1M: z.coerce.number().nonnegative().default(0.125),
    // Só para modelos que aceitam marcação de cache, como o gpt-6-luna.
    OPENAI_PROMPT_CACHE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    // Vazio = não usa.
    PRICING_PATH: z.string().default(''),
    FEW_SHOT_PATH: z.string().default(''),
    HANDOFF_NOTIFY_NUMBER: z.string().regex(/^(\d{12,13})?$/, 'use 55 + DDD + número, só dígitos').default(''),
    SYSTEM_PROMPT_PATH: z.string().min(1).default('./prompts/system-prompt.txt'),
    EVOLUTION_API_URL: z.url().default('http://localhost:8080'),
    EVOLUTION_API_KEY: z.string().default(''),
    EVOLUTION_INSTANCE_NAME: z.string().min(1).default('bot-teste'),
    TYPING_DELAY_MS: inteiro(1500, 0, 10_000),
    MAX_HISTORY_MESSAGES: inteiro(10, 1, 50),
    SESSION_TIMEOUT_MINUTES: inteiro(120, 1, 10_080),
    MAX_DAILY_MSGS_PER_USER: inteiro(30, 1, 1000),
    MAX_INPUT_CHARS: inteiro(1000, 1, 10_000),
    MAX_MESSAGE_AGE_MINUTES: inteiro(10, 1, 1440),
    TIMEZONE: z
      .string()
      .default('America/Sao_Paulo')
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat('pt-BR', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'fuso inválido'),
    SQLITE_PATH: z.string().min(1).default('./data/chatbot.db'),
  })
  .superRefine((env, ctx) => {
    if (env.DRY_RUN) return;
    // No uso real, não aceita vazio nem os valores de exemplo.
    for (const nome of ['WEBHOOK_SECRET', 'OPENAI_API_KEY', 'EVOLUTION_API_KEY'] as const) {
      if (!env[nome] || env[nome].startsWith('troque')) {
        ctx.addIssue({ code: 'custom', path: [nome], message: 'defina um valor real no .env' });
      }
    }
  });

export type Env = z.infer<typeof schema>;

export function carregarEnv(origem: NodeJS.ProcessEnv = process.env): Env {
  const r = schema.safeParse(origem);
  if (r.success) return r.data;
  const erros = r.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Configuração inválida:\n${erros}`);
}
