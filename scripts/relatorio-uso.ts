// Mostra tokens e custo por dia e por modelo.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const caminho = process.env['SQLITE_PATH'] ?? './data/chatbot.db';
if (!existsSync(caminho)) {
  console.error(`Banco não encontrado: ${caminho}`);
  process.exit(1);
}
const db = new DatabaseSync(caminho, { readOnly: true });
const linhas = db.prepare('SELECT * FROM uso_llm ORDER BY id').all();
const dia = new Intl.DateTimeFormat('en-CA', { timeZone: process.env['TIMEZONE'] ?? 'America/Sao_Paulo' });

const soma = new Map<string, { chamadas: number; entrada: number; saida: number; total: number; usd: number }>();
for (const l of linhas) {
  for (const chave of [`${dia.format(Number(l['criado_em']))} ${String(l['modelo'])}`, 'TOTAL']) {
    const s = soma.get(chave) ?? { chamadas: 0, entrada: 0, saida: 0, total: 0, usd: 0 };
    s.chamadas++;
    s.entrada += Number(l['prompt_tokens']);
    s.saida += Number(l['completion_tokens']);
    s.total += Number(l['total_tokens']);
    s.usd += Number(l['custo_usd']);
    soma.set(chave, s);
  }
}
const total = soma.get('TOTAL');
soma.delete('TOTAL');
if (total) soma.set('TOTAL', total);
if (!total) console.log('Nenhum uso registrado ainda.');
else console.table(Object.fromEntries([...soma].map(([k, s]) => [k, { ...s, usd: s.usd.toFixed(6) }])));
db.close();
