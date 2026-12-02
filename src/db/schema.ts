// Datas são guardadas em milissegundos (Date.now()).
//
// Status da mensagem do usuário: pendente, respondida, avisar, bloqueada, falhou
// Status da mensagem do bot:     gerada, enviando, enviada, falhou
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS contatos (
  id INTEGER PRIMARY KEY,
  jid TEXT NOT NULL UNIQUE,
  nome TEXT,
  criado_em INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS conversas (
  id INTEGER PRIMARY KEY,
  contato_id INTEGER NOT NULL REFERENCES contatos(id),
  iniciada_em INTEGER NOT NULL,
  ultima_atividade_em INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_conversas_contato ON conversas(contato_id, id);

CREATE TABLE IF NOT EXISTS mensagens (
  id INTEGER PRIMARY KEY,
  contato_id INTEGER NOT NULL REFERENCES contatos(id),
  conversa_id INTEGER REFERENCES conversas(id),
  message_id TEXT UNIQUE,
  resposta_a INTEGER UNIQUE REFERENCES mensagens(id),
  papel TEXT NOT NULL CHECK (papel IN ('user', 'assistant')),
  texto TEXT NOT NULL,
  status TEXT NOT NULL,
  criada_em INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_mensagens_conversa ON mensagens(conversa_id, id);

CREATE TABLE IF NOT EXISTS uso_llm (
  id INTEGER PRIMARY KEY,
  mensagem_id INTEGER NOT NULL REFERENCES mensagens(id),
  modelo TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL,
  completion_tokens INTEGER NOT NULL,
  total_tokens INTEGER NOT NULL,
  custo_usd REAL NOT NULL,
  criado_em INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS limites_diarios (
  contato_id INTEGER NOT NULL REFERENCES contatos(id),
  dia TEXT NOT NULL,
  total INTEGER NOT NULL,
  PRIMARY KEY (contato_id, dia)
) STRICT;
`;
