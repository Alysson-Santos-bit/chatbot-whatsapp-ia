# Chatbot de WhatsApp com IA

Bot que responde mensagens de WhatsApp usando a OpenAI. Projeto de estudo e portfólio, feito para uma VPS pequena (2 a 4 GB de RAM).

O exemplo é a Lia, atendente de uma clínica fictícia. Para mudar, edite `prompts/system-prompt.txt` e reinicie o bot.

Também há um agente de vendas pronto, que atende em nome de Alysson: veja [prompts/README.md](prompts/README.md).

> **Atenção:** a Evolution API não é oficial. O WhatsApp pode bloquear o número. Use um número de teste.

## Como funciona

```
WhatsApp → Evolution API → webhook → bot → OpenAI
    ↑                                 ↓
    └────────── Evolution API ←───────┘
```

1. A Evolution recebe a mensagem e avisa o bot.
2. O bot confere o segredo, salva a mensagem e responde "ok" na hora.
3. Depois, envia as últimas mensagens para a IA.
4. Salva os tokens e o custo.
5. Manda a resposta pela Evolution.

| Parte | Escolha | Motivo |
|---|---|---|
| Código | Node 24 + TypeScript | Tipagem forte |
| Servidor | Fastify | Leve |
| Banco do bot | SQLite (`node:sqlite`) | Já vem no Node |
| WhatsApp | Evolution API v2.3.8 | Gratuita |
| IA | `gpt-6-luna`, sem raciocínio | Barata e rápida; substitui o `gpt-4o-mini`, que será desligado em 14/01/2027 |

**Por que existe um Postgres?** A Evolution v2 exige Postgres ou MySQL. Ele serve só para ela. O bot usa apenas SQLite.

### Proteções

- Só responde texto em conversa privada.
- Ignora grupos, status, canais, mensagens do próprio bot e mensagens antigas.
- Não responde duas vezes à mesma mensagem.
- Limita as mensagens de cada pessoa por dia.
- Limita o contexto, o tamanho da pergunta e o tamanho da resposta.
- Começa uma conversa nova após 2 horas sem mensagens.
- Depois de uma queda, retoma mensagens recentes.

## 1. Rodar no seu computador

Você precisa do Node 24 ou mais novo.

```bash
npm install
cp .env.example .env
npm run dev
```

No PowerShell, `cp` também funciona.

O `.env` começa com `DRY_RUN=true`: nada é cobrado e nada é enviado. Em outro terminal:

```bash
npm run simular -- "Oi, quero agendar"
```

Esperado: `200 {"status":"aceita"}`. A resposta falsa aparece no terminal do bot.

Para testar a repetição, rode duas vezes com o mesmo ID:

```bash
npm run simular -- "Oi" id-repetido
```

Na segunda vez: `{"status":"duplicada"}`.

Com `curl` (Linux, macOS ou Git Bash):

```bash
curl -X POST http://localhost:3000/webhook/evolution \
  -H "content-type: application/json" \
  -H "x-webhook-secret: troque-por-um-segredo-longo" \
  -d '{"event":"messages.upsert","instance":"bot-teste","data":{"key":{"id":"teste-1","remoteJid":"5500000000000@s.whatsapp.net","fromMe":false},"message":{"conversation":"Oi"},"messageTimestamp":'$(date +%s)'}}'
```

Outros comandos:

```bash
npm test            # testes
npm run typecheck   # confere os tipos
npm run build       # compila
npm run relatorio   # tokens e custo
```

### Receber mensagens reais no seu computador

**Evolution no mesmo computador, com Docker:**

```bash
docker compose up -d postgres evolution
```

No passo 2, use esta URL: `http://host.docker.internal:3000/webhook/evolution`

**Evolution em outra máquina:** abra um túnel e use a URL gerada, com `/webhook/evolution` no final.

```bash
cloudflared tunnel --url http://localhost:3000
# ou
ngrok http 3000
```

Feche o túnel depois de testar.

## 2. Conectar o WhatsApp

### Preparar o `.env`

Crie três segredos **diferentes**, rodando este comando três vezes:

```bash
openssl rand -hex 24
```

Use em `WEBHOOK_SECRET`, `EVOLUTION_API_KEY` e `POSTGRES_PASSWORD`. Depois:

- coloque sua chave em `OPENAI_API_KEY`;
- mude para `DRY_RUN=false`.

### Subir tudo

```bash
docker compose up -d --build
docker compose ps
```

Espere a Evolution ficar `healthy`. A primeira vez leva alguns minutos.

### Criar a instância e o webhook

Troque os dois segredos abaixo pelos do seu `.env`. O nome `bot-teste` deve ser igual a `EVOLUTION_INSTANCE_NAME`. Use bash (no Windows, Git Bash).

```bash
EVO_KEY="sua-EVOLUTION_API_KEY"
SEGREDO="seu-WEBHOOK_SECRET"

curl -X POST http://localhost:8080/instance/create \
  -H "apikey: $EVO_KEY" -H "content-type: application/json" \
  -d '{"instanceName":"bot-teste","integration":"WHATSAPP-BAILEYS","qrcode":true,"groupsIgnore":true,"syncFullHistory":false}'

curl -X POST http://localhost:8080/webhook/set/bot-teste \
  -H "apikey: $EVO_KEY" -H "content-type: application/json" \
  -d '{"webhook":{"enabled":true,"url":"http://chatbot:3000/webhook/evolution","headers":{"x-webhook-secret":"'"$SEGREDO"'"},"byEvents":false,"base64":false,"events":["MESSAGES_UPSERT"]}}'
```

### Ler o QR Code

1. Abra `http://localhost:8080/manager`.
2. Entre com a sua `EVOLUTION_API_KEY`.
3. Abra `bot-teste` e peça o QR Code.
4. No celular: WhatsApp → Aparelhos conectados → Conectar aparelho.

O QR Code expira rápido. Se falhar, peça outro. Para conferir:

```bash
curl -H "apikey: $EVO_KEY" http://localhost:8080/instance/connectionState/bot-teste
```

O estado certo é `open`. Agora mande uma mensagem de **outro** número.

## 3. Colocar na VPS

1. Instale o Docker com o plugin Compose: <https://docs.docker.com/engine/install/>
2. Copie o projeto para a VPS.
3. Com 2 GB de RAM, crie 2 GB de swap antes:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

4. Crie o `.env` (veja o passo 2) e proteja o arquivo:

```bash
cp .env.example .env
nano .env
chmod 600 .env
```

5. Suba:

```bash
docker compose up -d --build
```

6. **No seu computador**, abra um túnel e siga o passo 2:

```bash
ssh -L 8080:localhost:8080 usuario@IP-DA-VPS
```

As portas 8080 e 3000 só abrem dentro da VPS. Não as libere para a internet.

### Logs e uso

```bash
docker compose logs -f chatbot
docker compose logs --tail 100 evolution
docker stats --no-stream
docker compose exec chatbot node dist/scripts/relatorio-uso.js
```

Para ver mais detalhes, use `LOG_LEVEL=debug` e rode `docker compose up -d`.

### Backup

Para os serviços por alguns segundos, para a cópia sair completa:

```bash
docker compose stop
docker run --rm -v chatbot-whatsapp_chatbot_dados:/bot:ro -v chatbot-whatsapp_postgres_dados:/pg:ro \
  -v "$PWD":/saida alpine tar czf /saida/backup.tar.gz /bot /pg
docker compose start
```

O backup tem conversas e a sessão do WhatsApp. Guarde em lugar seguro.

`docker compose down` mantém os dados. **`docker compose down -v` apaga tudo.**

## Custo

Estimativa para 20 conversas por mês, com 10 respostas cada (200 respostas):

| Item | Conta | Total |
|---|---|---|
| Entrada | 200 × 1.000 tokens × US$ 0,10 por milhão | US$ 0,02 |
| Saída | 200 × 300 tokens × US$ 0,50 por milhão | US$ 0,03 |
| **IA** | | **cerca de US$ 0,05 por mês** |

Preços do `gpt-6-luna` conferidos em dezembro de 2026. Com `OPENAI_REASONING_EFFORT=none`, o modelo não gasta tokens extras de raciocínio. Outros níveis deixam as respostas mais caras e lentas.

Quase todo o orçamento de R$ 38,40 vai para a VPS. O valor final depende do plano, dos impostos e do dólar.

O relatório é uma estimativa. Se a OpenAI não responder a tempo, a chamada pode ser cobrada e não aparecer nele. Defina também um limite de gastos no painel da OpenAI.

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| Webhook dá 401 | O header `x-webhook-secret` deve ser igual a `WEBHOOK_SECRET` |
| Evento ignorado | Confira o nome da instância e a hora da VPS |
| Bot não liga | Veja o log: ele mostra a variável errada |
| QR Code não aparece | Veja os logs da Evolution e peça outro |
| Bot não responde | O estado deve ser `open`; confira também o limite diário |
| Evolution reinicia sem parar | Pode faltar memória: veja `docker stats` e suba o `mem_limit` |
| Postgres recusa a senha | A senha só vale na primeira subida; mudar o `.env` depois não a troca |

## Privacidade

O bot guarda números, nomes e mensagens. O texto das conversas também vai para a OpenAI. A Evolution guarda as mensagens no Postgres. Em uso real, avise as pessoas e apague os dados quando pedirem (LGPD).

Se a resposta falhar no envio, o bot não tenta de novo, para evitar mensagem dupla.
