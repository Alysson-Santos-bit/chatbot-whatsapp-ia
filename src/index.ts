import { readFileSync } from 'node:fs';
import { criarApp } from './app.js';
import { carregarEnv } from './config/env.js';
import { abrirBanco } from './db/conexao.js';
import { criarLogger, resumoErro } from './lib/logger.js';
import { EvolutionFalsa, EvolutionService } from './services/evolution.js';
import { OpenAIFalsa, OpenAIService } from './services/openai.js';

async function iniciar(): Promise<void> {
  const env = carregarEnv();
  const log = criarLogger(env.LOG_LEVEL);
  const prompt = readFileSync(env.SYSTEM_PROMPT_PATH, 'utf8').trim();
  const db = abrirBanco(env.SQLITE_PATH);
  const { app, atendimento } = criarApp({
    env,
    log,
    db,
    ia: env.DRY_RUN ? new OpenAIFalsa() : new OpenAIService(env, prompt),
    whatsapp: env.DRY_RUN ? new EvolutionFalsa(log) : new EvolutionService(env),
  });

  let desligando = false;
  const desligar = async (): Promise<void> => {
    if (desligando) return;
    desligando = true;
    log.info('desligando');
    // Se demorar, o que sobrar é retomado na próxima vez.
    setTimeout(() => process.exit(1), 25_000).unref();
    await app.close();
    await atendimento.aguardarFila();
    db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void desligar());
  process.on('SIGINT', () => void desligar());

  try {
    // Retoma antes de abrir a porta, para não agendar a mesma mensagem duas vezes.
    await app.ready();
    atendimento.retomarPendentes();
    await app.listen({ host: '0.0.0.0', port: env.PORT });
  } catch (erro) {
    log.fatal({ erro: resumoErro(erro) }, 'não foi possível abrir a porta');
    process.exit(1);
  }
  log.info({ porta: env.PORT, dryRun: env.DRY_RUN }, 'bot no ar');
}

iniciar().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : erro);
  process.exit(1);
});
