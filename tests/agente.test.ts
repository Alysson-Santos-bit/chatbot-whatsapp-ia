import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extrairHandoff, montarPrompt } from '../src/services/agente.js';

const caminhos = {
  SYSTEM_PROMPT_PATH: './prompts/gpt6-luna-system.md',
  PRICING_PATH: './config/pricing-ranges.example.json',
  FEW_SHOT_PATH: './prompts/few-shot-whatsapp.jsonl',
};

test('monta regras, preços e exemplos, sempre iguais', () => {
  const { texto } = montarPrompt(caminhos);
  assert.equal(texto, montarPrompt(caminhos).texto);
  assert.match(texto, /# Tabela de preços/);
  for (const tema of ['duvida_de_preco', 'pedido_de_erp', 'identidade_visual', 'duvida_tecnica_api', 'fechamento_agendamento']) {
    assert.ok(texto.includes(`## ${tema}`), tema);
  }
  assert.doesNotMatch(texto, /\{\{/);
});

test('os exemplos seguem as próprias regras', () => {
  const falas = [...montarPrompt(caminhos).texto.matchAll(/^Você: ([\s\S]*?)(?=\n(?:Cliente|##)|$(?![\s\S]))/gm)].map((m) => m[1] ?? '');
  assert.equal(falas.length, 7);
  for (const f of falas) {
    assert.ok((f.match(/\?/g) ?? []).length <= 2, `mais de 2 perguntas: ${f}`);
    if (f.includes('R$')) assert.match(f, /estimativa/i);
  }
});

test('o prompt antigo continua funcionando sozinho', () => {
  const r = montarPrompt({ SYSTEM_PROMPT_PATH: './prompts/system-prompt.txt', PRICING_PATH: '', FEW_SHOT_PATH: '' });
  assert.match(r.texto, /Clínica Sorriso Leve/);
  assert.equal(r.precosSemRevisao, false);
});

test('tira a etiqueta de handoff, mesmo cortada', () => {
  assert.deepEqual(extrairHandoff('Oi!'), { texto: 'Oi!', motivo: null });
  assert.deepEqual(extrairHandoff('Certo.\n[[HANDOFF:agendamento]]'), { texto: 'Certo.', motivo: 'agendamento' });
  assert.deepEqual(extrairHandoff('Certo.\n[[HANDOFF:agen'), { texto: 'Certo.', motivo: 'agen' });
  assert.deepEqual(extrairHandoff('[[HANDOFF]]'), { texto: '', motivo: 'outro' });
});
