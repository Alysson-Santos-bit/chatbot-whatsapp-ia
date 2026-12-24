import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarApp } from '../src/app.js';
import { carregarEnv } from '../src/config/env.js';
import { abrirBanco } from '../src/db/conexao.js';
import { Repositorios, type MensagemHistorico } from '../src/db/repositorios.js';
import { criarLogger } from '../src/lib/logger.js';
import { TEXTO_FALHA, TEXTO_LIMITE } from '../src/services/atendimento.js';
import { EvolutionService } from '../src/services/evolution.js';
import { calcularCustoUsd } from '../src/services/openai.js';

const SEGREDO = 'segredo-de-teste-123';

function montar(extra: Record<string, string> = {}) {
  const db = abrirBanco(':memory:');
  const t = {
    agora: Date.parse('2026-12-02T15:00:00Z'),
    enviados: [] as { jid: string; texto: string }[],
    historicos: [] as MensagemHistorico[][],
    iaFalha: false,
    iaTexto: '',
    envioFalha: false,
  };
  const env = carregarEnv({ DRY_RUN: 'true', WEBHOOK_SECRET: SEGREDO, ...extra });
  const { app, atendimento } = criarApp({
    env,
    db,
    log: criarLogger('silent'),
    agora: () => t.agora,
    ia: {
      responder: async (h) => {
        t.historicos.push(h);
        if (t.iaFalha) throw new Error('fora do ar');
        return {
          texto: t.iaTexto || `resposta ${t.historicos.length}`,
          uso: { modelo: 'teste', promptTokens: 100, completionTokens: 50, totalTokens: 150, custoUsd: 0.1 },
        };
      },
    },
    whatsapp: {
      enviarTexto: async (jid, texto) => {
        await new Promise((ok) => setTimeout(ok, 5));
        if (t.envioFalha) throw new Error('sem conexão');
        t.enviados.push({ jid, texto });
      },
    },
  });
  let n = 0;
  const corpo = (key: object = {}, data: object = {}, raiz: object = {}) => ({
    event: 'messages.upsert',
    instance: 'bot-teste',
    data: {
      key: { id: `m${++n}`, remoteJid: '5511999999999@s.whatsapp.net', fromMe: false, ...key },
      message: { conversation: `texto ${n}` },
      messageTimestamp: Math.floor(t.agora / 1000),
      ...data,
    },
    ...raiz,
  });
  const postar = async (payload: object, segredo = SEGREDO) => {
    const r = await app.inject({
      method: 'POST', url: '/webhook/evolution', payload, headers: { 'x-webhook-secret': segredo },
    });
    await atendimento.aguardarFila();
    return { codigo: r.statusCode, ...(r.json() as { status?: string; motivo?: string }) };
  };
  return { t, db, atendimento, corpo, postar };
}

test('responde mensagem normal e grava tokens e custo', async () => {
  const b = montar();
  assert.equal((await b.postar(b.corpo())).status, 'aceita');
  assert.equal(b.t.enviados[0]?.texto, 'resposta 1');
  const uso = b.db.prepare('SELECT * FROM uso_llm').get();
  assert.deepEqual(
    [uso?.['prompt_tokens'], uso?.['completion_tokens'], uso?.['total_tokens'], uso?.['custo_usd']],
    [100, 50, 150, 0.1],
  );
});

test('recusa segredo errado e formato inválido', async () => {
  const b = montar();
  assert.equal((await b.postar(b.corpo(), 'errado')).codigo, 401);
  assert.equal((await b.postar({ oi: 1 })).codigo, 400);
  assert.equal(b.t.enviados.length, 0);
});

test('ignora o que não é texto privado novo', async () => {
  const b = montar();
  const casos = [
    b.corpo({ fromMe: true }),
    b.corpo({ remoteJid: '123@g.us' }),
    b.corpo({ remoteJid: 'status@broadcast' }),
    b.corpo({ remoteJid: '123@newsletter' }),
    b.corpo({}, { message: { imageMessage: {} } }),
    b.corpo({}, { messageTimestamp: Math.floor(b.t.agora / 1000) - 3600 }),
    b.corpo({}, {}, { instance: 'outra' }),
    b.corpo({}, {}, { event: 'connection.update' }),
  ];
  for (const c of casos) {
    const r = await b.postar(c);
    assert.deepEqual([r.codigo, r.status], [200, 'ignorada'], JSON.stringify(c));
  }
  assert.equal(b.t.historicos.length, 0);
});

test('aceita texto estendido, temporário e data em outros formatos', async () => {
  const b = montar();
  const s = Math.floor(b.t.agora / 1000);
  await b.postar(b.corpo({}, { message: { extendedTextMessage: { text: 'a' } }, messageTimestamp: String(s) }));
  await b.postar(
    b.corpo({}, {
      message: { ephemeralMessage: { message: { conversation: 'b' } } },
      messageTimestamp: { low: s, high: 0 },
    }),
  );
  assert.deepEqual(b.t.historicos.map((h) => h.at(-1)?.texto), ['a', 'b']);
});

test('troca @lid pelo número real', async () => {
  const b = montar();
  await b.postar(b.corpo({ remoteJid: '999@lid', remoteJidAlt: '5511888888888@s.whatsapp.net' }));
  assert.equal(b.t.enviados[0]?.jid, '5511888888888@s.whatsapp.net');
});

test('não responde duas vezes ao mesmo messageId', async () => {
  const b = montar();
  const c = b.corpo();
  await b.postar(c);
  assert.equal((await b.postar(c)).status, 'duplicada');
  assert.equal(b.t.enviados.length, 1);
});

test('limite diário: avisa uma vez, depois silêncio, e zera no dia seguinte', async () => {
  const b = montar({ MAX_DAILY_MSGS_PER_USER: '2' });
  for (let i = 0; i < 5; i++) await b.postar(b.corpo());
  assert.equal(b.t.historicos.length, 2);
  assert.deepEqual(b.t.enviados.map((e) => e.texto), ['resposta 1', 'resposta 2', TEXTO_LIMITE]);
  b.t.agora += 24 * 3600_000;
  assert.equal((await b.postar(b.corpo())).status, 'aceita');
});

test('envia só as últimas N mensagens', async () => {
  const b = montar({ MAX_HISTORY_MESSAGES: '4' });
  for (let i = 0; i < 4; i++) await b.postar(b.corpo());
  assert.deepEqual(b.t.historicos[3]?.map((m) => m.texto), ['resposta 2', 'texto 3', 'resposta 3', 'texto 4']);
});

test('zera o contexto após 2 horas', async () => {
  const b = montar();
  await b.postar(b.corpo());
  b.t.agora += 119 * 60_000;
  await b.postar(b.corpo());
  assert.equal(b.t.historicos[1]?.length, 3);
  b.t.agora += 121 * 60_000;
  await b.postar(b.corpo());
  assert.equal(b.t.historicos[2]?.length, 1);
});

test('mensagens rápidas mantêm cada resposta junto da sua pergunta', async () => {
  const b = montar();
  await Promise.all([b.postar(b.corpo()), b.postar(b.corpo()), b.postar(b.corpo())]);
  assert.deepEqual(
    b.t.historicos[2]?.map((m) => m.texto),
    ['texto 1', 'resposta 1', 'texto 2', 'resposta 2', 'texto 3'],
  );
});

test('se a IA falha, pede desculpas', async () => {
  const b = montar();
  b.t.iaFalha = true;
  await b.postar(b.corpo());
  assert.equal(b.t.enviados[0]?.texto, TEXTO_FALHA);
});

test('se o envio falha, o custo continua registrado', async () => {
  const b = montar();
  b.t.envioFalha = true;
  await b.postar(b.corpo());
  assert.equal(b.db.prepare('SELECT COUNT(*) AS n FROM uso_llm').get()?.['n'], 1);
});

test('retoma após queda, sem cobrar nem enviar duas vezes', async () => {
  const b = montar();
  const repos = new Repositorios(b.db);
  const nova = (id: string): number => {
    const r = repos.registrarEntrada({
      messageId: id, jid: `${id}@s.whatsapp.net`, nome: null, texto: id, agora: b.t.agora,
      dia: '2026-12-02', limiteDiario: 10, sessaoMs: 1000,
    });
    assert.ok(r.tipo === 'processar');
    return r.entrada.id;
  };
  nova('1'); // ainda sem resposta
  repos.salvarResposta(nova('2'), 'pronta', b.t.agora); // pronta, não enviada
  repos.mudarStatus(repos.salvarResposta(nova('3'), 'incerta', b.t.agora), 'enviando'); // envio incerto
  b.atendimento.retomarPendentes();
  await b.atendimento.aguardarFila();
  assert.equal(b.t.historicos.length, 1);
  assert.deepEqual(b.t.enviados.map((e) => e.texto).sort(), ['pronta', 'resposta 1']);
});

test('monta o pedido certo para a Evolution', async (ctx) => {
  const f = ctx.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 201 }));
  const env = carregarEnv({
    DRY_RUN: 'true', WEBHOOK_SECRET: SEGREDO, EVOLUTION_API_KEY: 'chave', TYPING_DELAY_MS: '500',
  });
  await new EvolutionService(env).enviarTexto('5511999999999@s.whatsapp.net', 'oi');
  const [url, op] = f.mock.calls[0]?.arguments as unknown as [string, RequestInit];
  assert.equal(url, 'http://localhost:8080/message/sendText/bot-teste');
  assert.deepEqual(JSON.parse(String(op.body)), { number: '5511999999999', text: 'oi', delay: 500 });
});

test('usa o gpt-6-luna sem raciocínio por padrão, e permite desligar o campo', () => {
  const padrao = carregarEnv({ DRY_RUN: 'true', WEBHOOK_SECRET: SEGREDO });
  assert.deepEqual([padrao.OPENAI_MODEL, padrao.OPENAI_REASONING_EFFORT], ['gpt-6-luna', 'none']);
  assert.equal(carregarEnv({ DRY_RUN: 'true', WEBHOOK_SECRET: SEGREDO, OPENAI_REASONING_EFFORT: '' }).OPENAI_REASONING_EFFORT, '');
  assert.throws(() => carregarEnv({ DRY_RUN: 'true', WEBHOOK_SECRET: SEGREDO, OPENAI_REASONING_EFFORT: 'muito' }));
});

const precos = {
  PRICE_INPUT_PER_1M: 0.1, PRICE_OUTPUT_PER_1M: 0.5, PRICE_CACHED_INPUT_PER_1M: 0.01, PRICE_CACHE_WRITE_PER_1M: 0.125,
};

test('calcula o custo e recusa segredos de exemplo no uso real', () => {
  assert.equal(calcularCustoUsd(1e6, 1e6, precos), 0.6);
  // 1 milhão de entrada, sendo metade lida do cache.
  assert.equal(calcularCustoUsd(1e6, 0, precos, { lidos: 5e5, gravados: 0 }), 0.055);
  assert.throws(
    () => carregarEnv({ DRY_RUN: 'false', WEBHOOK_SECRET: 'troque-por-um-segredo-longo' }),
    /OPENAI_API_KEY/,
  );
});

test('handoff: esconde a etiqueta do cliente e avisa Alysson uma vez só', async () => {
  const b = montar({ HANDOFF_NOTIFY_NUMBER: '5511777777777' });
  b.t.iaTexto = 'Alysson vai te responder.\n[[HANDOFF:humano]]';
  await b.postar(b.corpo({}, { pushName: 'Marina' }));
  await b.postar(b.corpo());
  const [cliente, aviso, segunda] = b.t.enviados;
  assert.equal(b.t.enviados.length, 3);
  assert.equal(cliente?.texto, 'Alysson vai te responder.');
  assert.equal(aviso?.jid, '5511777777777@s.whatsapp.net');
  assert.match(aviso?.texto ?? '', /humano[\s\S]*Marina[\s\S]*wa\.me\/5511999999999[\s\S]*texto 1/);
  assert.equal(segunda?.jid, '5511999999999@s.whatsapp.net');
});

test('handoff de reserva: se a IA falha, Alysson também é avisado', async () => {
  const b = montar({ HANDOFF_NOTIFY_NUMBER: '5511777777777' });
  b.t.iaFalha = true;
  await b.postar(b.corpo());
  assert.equal(b.t.enviados[0]?.texto, TEXTO_FALHA);
  assert.match(b.t.enviados[1]?.texto ?? '', /falha_ia/);
});
