# Agente do Alysson (gpt-6-luna)

Assistente que atende o WhatsApp em nome de Alysson. Não é um modelo treinado (fine-tuning): são instruções e exemplos enviados a cada mensagem.

| Arquivo | O que tem |
|---|---|
| `prompts/gpt6-luna-system.md` | Identidade, tom, habilidades e regras |
| `prompts/few-shot-whatsapp.jsonl` | 5 conversas de exemplo, uma por linha |
| `config/pricing-ranges.json` | Faixas de preço reais. Fica fora do Git |
| `config/pricing-ranges.example.json` | Modelo com valores fictícios |
| `docs/handoff-rules.md` | Quando e como passar para Alysson |

## Ligar

1. **Revise os preços** em `config/pricing-ranges.json`. Se o arquivo não existir (projeto recém-baixado ou VPS), crie com `cp config/pricing-ranges.example.json config/pricing-ranges.json` e coloque os seus valores. Depois, mude `revisado_por_alysson` para `true`. Enquanto estiver `false`, o bot funciona, mas mostra um aviso no log.
2. No `.env`:

```
SYSTEM_PROMPT_PATH=./prompts/gpt6-luna-system.md
PRICING_PATH=./config/pricing-ranges.json
FEW_SHOT_PATH=./prompts/few-shot-whatsapp.jsonl
OPENAI_PROMPT_CACHE=true
HANDOFF_NOTIFY_NUMBER=55DDDNUMERO
MAX_HISTORY_MESSAGES=16
```

3. Rode `docker compose up -d --build chatbot`.

Para voltar à clínica de exemplo, aponte `SYSTEM_PROMPT_PATH` para `./prompts/system-prompt.txt`, deixe os dois caminhos seguintes vazios e use `OPENAI_PROMPT_CACHE=false`.

## Cache de entrada

O bot junta regras, preços e exemplos em um bloco que nunca muda, marca o fim dele e põe a conversa depois. A OpenAI reaproveita esse bloco por pelo menos 30 minutos.

| Tokens de entrada | Preço por milhão |
|---|---|
| Normais | US$ 0,10 |
| Gravados no cache | US$ 0,125 |
| Lidos do cache | US$ 0,01 |

- O bloco precisa ter **1.024 tokens ou mais**. Este tem cerca de 2.100.
- Não ponha data, nome do cliente ou outro dado variável nesses arquivos: isso quebra o cache.
- Para conferir, veja `cache.lidos` no log `uso da IA`.

## Handoff de reserva

Se a IA falhar, o cliente recebe um pedido de desculpas e Alysson é avisado (`falha_ia`). Sem `HANDOFF_NOTIFY_NUMBER`, o handoff fica só no log. Detalhes em [docs/handoff-rules.md](../docs/handoff-rules.md).

## Mudar o comportamento

- Preço: mude só o JSON. Os exemplos usam `{{preco:categoria.faixa}}` e se atualizam sozinhos.
- Depois de qualquer mudança, rode `npm test` e converse com o bot antes de usar com clientes.
