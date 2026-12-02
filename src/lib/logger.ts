import { pino, type Logger as PinoLogger } from 'pino';

export type Logger = PinoLogger;

export function criarLogger(nivel: string): Logger {
  return pino({
    level: nivel,
    base: null,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (nome) => ({ nivel: nome }) },
    redact: ['apikey', 'headers', '*.apikey', '*.headers', '*.Authorization'],
  });
}

/** Esconde o meio do número: os logs não precisam do telefone inteiro. */
export function mascarar(jid: string): string {
  const id = jid.split('@')[0] ?? '';
  return id.length > 6 ? `${id.slice(0, 4)}***${id.slice(-2)}` : '***';
}

/** Só o essencial do erro, para não registrar chaves ou textos por acidente. */
export function resumoErro(erro: unknown): { tipo: string; mensagem: string; status?: number } {
  if (!(erro instanceof Error)) return { tipo: 'desconhecido', mensagem: 'erro sem detalhes' };
  const status = (erro as { status?: unknown }).status;
  return {
    tipo: erro.name,
    mensagem: erro.message.replace(/sk-[\w*-]+/g, '[chave]').slice(0, 300),
    ...(typeof status === 'number' ? { status } : {}),
  };
}
