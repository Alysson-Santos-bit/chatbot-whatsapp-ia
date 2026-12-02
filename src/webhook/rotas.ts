import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../config/env.js';
import type { Logger } from '../lib/logger.js';
import type { Atendimento } from '../services/atendimento.js';
import { interpretarWebhook } from './parser.js';

const hash = (s: string) => createHash('sha256').update(s).digest();

export function registrarRotas(
  app: FastifyInstance,
  deps: { env: Env; log: Logger; atendimento: Atendimento; agora: () => number },
): void {
  const { env, log, atendimento, agora } = deps;
  const segredo = hash(env.WEBHOOK_SECRET);

  app.get('/health', () => ({ status: 'ok' }));

  app.post(
    '/webhook/evolution',
    {
      // Confere o segredo antes de ler o corpo.
      onRequest: async (req, res) => {
        const recebido = req.headers['x-webhook-secret'];
        if (typeof recebido !== 'string' || !timingSafeEqual(hash(recebido), segredo)) {
          log.warn({ ip: req.ip }, 'webhook recusado: segredo inválido');
          return res.code(401).send({ erro: 'não autorizado' });
        }
        return undefined;
      },
    },
    (req, res) => {
      const r = interpretarWebhook(req.body, {
        instancia: env.EVOLUTION_INSTANCE_NAME,
        agora: agora(),
        idadeMaximaMs: env.MAX_MESSAGE_AGE_MINUTES * 60_000,
        maxCaracteres: env.MAX_INPUT_CHARS,
      });
      if (r.tipo === 'invalida') {
        log.warn('webhook com formato inválido');
        return res.code(400).send({ erro: 'formato inválido' });
      }
      if (r.tipo === 'ignorar') {
        log.debug({ motivo: r.motivo }, 'evento ignorado');
        return res.send({ status: 'ignorada', motivo: r.motivo });
      }
      // Só salva e coloca na fila. A IA roda depois desta resposta.
      return res.send({ status: atendimento.receber(r.mensagem) });
    },
  );
}
