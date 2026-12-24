# Regras de handoff

Handoff é quando o assistente passa o cliente para Alysson.

## Quando acontece

| Motivo | Quando | O que o assistente faz |
|---|---|---|
| `agendamento` | O cliente quer fechar, detalhar escopo ou marcar conversa | Reúne nome, tipo de projeto, resumo e janela de horário; depois avisa Alysson |
| `humano` | Pede para falar com Alysson ou com uma pessoa | Passa na hora, sem insistir em dados |
| `negociacao` | Insiste em desconto, prazo fechado, contrato ou pagamento | Não negocia; passa para Alysson |
| `suporte` | Reclamação, urgência ou problema em projeto em andamento | Passa na hora |
| `falha_ia` | A OpenAI falhou ou respondeu vazio | O bot pede desculpas ao cliente e avisa Alysson |

O assistente nunca confirma horário. Só Alysson confirma.

## Como funciona

1. O modelo termina a mensagem com uma etiqueta, por exemplo `[[HANDOFF:agendamento]]`.
2. O bot apaga a etiqueta. O cliente não a vê.
3. O bot responde ao cliente.
4. O bot manda para `HANDOFF_NOTIFY_NUMBER` o motivo, o nome, o link do contato e as últimas mensagens do cliente.

Cada motivo gera um só aviso por conversa. O registro também fica no log:

```bash
docker compose logs chatbot | grep handoff
```

## O que Alysson faz

1. Abre o link do contato no aviso.
2. Confirma o horário, ou responde à dúvida.
3. Trata de preço final, prazo, desconto e contrato.

## Limites atuais

- **O bot não se cala depois do handoff.** Se Alysson responder pelo número do bot, o bot também responde às próximas mensagens do cliente. Prefira responder por outro número ou pare o bot.
- **Quem recebe o aviso também é um contato.** Se Alysson responder ao aviso, o bot vai tratá-lo como cliente.
- **O agendamento não entra em nenhuma agenda.** É só um aviso.
- Se o aviso falhar, ele não é reenviado na hora. O motivo fica no log.
- Se o bot cair entre a resposta e o aviso, o aviso se perde.
- Se o cliente usar número oculto, o aviso vem sem link.
