import type { DatabaseSync } from 'node:sqlite';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Env } from './config/env.js';
import { Repositorios } from './db/repositorios.js';
import { resumoErro, type Logger } from './lib/logger.js';
import { Atendimento } from './services/atendimento.js';
import type { EnviadorWhatsApp } from './services/evolution.js';
import type { GeradorIA } from './services/openai.js';
import { registrarRotas } from './webhook/rotas.js';

export interface DepsApp {
  env: Env;
  log: Logger;
  db: DatabaseSync;
  ia: GeradorIA;
  whatsapp: EnviadorWhatsApp;
  agora?: () => number;
}

export function criarApp(d: DepsApp): { app: FastifyInstance; atendimento: Atendimento } {
  const agora = d.agora ?? Date.now;
  const atendimento = new Atendimento({ ...d, repos: new Repositorios(d.db), agora });
  const app = Fastify({ logger: false, bodyLimit: 1_048_576 });

  app.setErrorHandler((erro, _req, res) => {
    const status = (erro as { statusCode?: number }).statusCode ?? 500;
    d.log.error({ erro: resumoErro(erro), status }, 'erro na requisição');
    return res.code(status).send({ erro: status >= 500 ? 'erro interno' : 'requisição inválida' });
  });
  registrarRotas(app, { env: d.env, log: d.log, atendimento, agora });
  return { app, atendimento };
}
