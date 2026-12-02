import { z } from 'zod';

const conteudo = z.object({
  conversation: z.string().nullish(),
  extendedTextMessage: z.object({ text: z.string().nullish() }).nullish(),
});

const corpoSchema = z.object({ event: z.string(), instance: z.string(), data: z.unknown() });

const dadosSchema = z.object({
  key: z.object({
    id: z.string().min(1),
    remoteJid: z.string().min(1),
    remoteJidAlt: z.string().nullish(),
    fromMe: z.boolean(),
  }),
  pushName: z.string().nullish(),
  message: conteudo
    .extend({ ephemeralMessage: z.object({ message: conteudo.nullish() }).nullish() })
    .nullish(),
  // Segundos. Pode vir como número, texto ou objeto { low }.
  messageTimestamp: z.union([
    z.coerce.number().positive(),
    z.object({ low: z.number() }).transform((v) => v.low),
  ]),
});

export interface MensagemRecebida {
  messageId: string;
  jid: string;
  nome: string | null;
  texto: string;
}

export type ResultadoParser =
  | { tipo: 'invalida' }
  | { tipo: 'ignorar'; motivo: string }
  | { tipo: 'mensagem'; mensagem: MensagemRecebida };

export interface OpcoesParser {
  instancia: string;
  agora: number;
  idadeMaximaMs: number;
  maxCaracteres: number;
}

export function interpretarWebhook(corpo: unknown, op: OpcoesParser): ResultadoParser {
  const c = corpoSchema.safeParse(corpo);
  if (!c.success) return { tipo: 'invalida' };
  if (c.data.event !== 'messages.upsert') return { tipo: 'ignorar', motivo: 'outro evento' };
  if (c.data.instance !== op.instancia) return { tipo: 'ignorar', motivo: 'outra instância' };

  const d = dadosSchema.safeParse(c.data.data);
  if (!d.success) return { tipo: 'invalida' };
  const { key, message, messageTimestamp, pushName } = d.data;

  if (key.fromMe) return { tipo: 'ignorar', motivo: 'enviada pelo bot' };

  // Número oculto (@lid): prefere o número real, quando ele vem junto.
  const jidBruto =
    key.remoteJid.endsWith('@lid') && key.remoteJidAlt?.endsWith('@s.whatsapp.net')
      ? key.remoteJidAlt
      : key.remoteJid;
  // Só aceita conversa privada. Grupo, status, lista e canal ficam de fora.
  if (!jidBruto.endsWith('@s.whatsapp.net') && !jidBruto.endsWith('@lid')) {
    return { tipo: 'ignorar', motivo: 'não é conversa privada' };
  }
  const jid = jidBruto.replace(/:\d+@/, '@');

  const m = message?.ephemeralMessage?.message ?? message;
  const texto = (m?.conversation || m?.extendedTextMessage?.text || '').trim();
  if (!texto) return { tipo: 'ignorar', motivo: 'sem texto' };

  if (op.agora - messageTimestamp * 1000 > op.idadeMaximaMs) {
    return { tipo: 'ignorar', motivo: 'mensagem antiga' };
  }
  return {
    tipo: 'mensagem',
    mensagem: { messageId: key.id, jid, nome: pushName ?? null, texto: texto.slice(0, op.maxCaracteres) },
  };
}
