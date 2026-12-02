// Finge ser a Evolution. Uso: npm run simular -- "Oi, quero agendar" [messageId]
import { randomUUID } from 'node:crypto';

const texto = process.argv[2] ?? 'Olá! Quais são os horários?';
const id = process.argv[3] ?? randomUUID();
const url = `http://localhost:${process.env['PORT'] ?? '3000'}/webhook/evolution`;

const r = await fetch(url, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-webhook-secret': process.env['WEBHOOK_SECRET'] ?? '',
  },
  body: JSON.stringify({
    event: 'messages.upsert',
    instance: process.env['EVOLUTION_INSTANCE_NAME'] ?? 'bot-teste',
    data: {
      key: { id, remoteJid: '5500000000000@s.whatsapp.net', fromMe: false },
      pushName: 'Pessoa de Teste',
      message: { conversation: texto },
      messageTimestamp: Math.floor(Date.now() / 1000),
    },
  }),
});
console.log(r.status, await r.text(), `(messageId: ${id})`);
