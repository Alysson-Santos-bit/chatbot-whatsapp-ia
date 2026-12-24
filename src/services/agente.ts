import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Env } from '../config/env.js';

const precosSchema = z.object({
  revisado_por_alysson: z.boolean(),
  aviso: z.string().min(1),
  categorias: z
    .array(
      z.object({
        id: z.string(),
        nome: z.string(),
        fatores: z.array(z.string()),
        faixas: z
          .array(
            z
              .object({
                id: z.string(),
                nome: z.string(),
                min: z.number().positive(),
                max: z.number().positive(),
              })
              .refine((f) => f.min < f.max, 'min deve ser menor que max'),
          )
          .min(1),
      }),
    )
    .min(1),
});
type Precos = z.infer<typeof precosSchema>;

const exemploSchema = z.object({
  tema: z.string(),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1) })).min(2),
});

const reais = (n: number) => `R$ ${String(n).replace(/\B(?=(\d{3})+$)/g, '.')}`;
const faixaEmTexto = (f: { nome: string; min: number; max: number }) =>
  `${f.nome}: de ${reais(f.min)} a ${reais(f.max)}.`;

function precosEmTexto(p: Precos): string {
  const linhas = p.categorias.map(
    (c) => `- ${c.nome}\n${c.faixas.map((f) => `  - ${faixaEmTexto(f)}`).join('\n')}\n  - Muda o valor: ${c.fatores.join(', ')}.`,
  );
  return `# Tabela de preços\n${p.aviso}\n${linhas.join('\n')}`;
}

function exemplosEmTexto(jsonl: string, precos: Precos | undefined): string {
  const blocos = jsonl
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((linha) => {
      const e = exemploSchema.parse(JSON.parse(linha));
      const falas = e.messages.map((m) => {
        // {{preco:categoria.faixa}} vem da tabela, para o exemplo nunca ficar com preço velho.
        const texto = m.content.replace(/\{\{preco:(\w+)\.(\w+)\}\}/g, (_, cat: string, id: string) => {
          const faixa = precos?.categorias.find((c) => c.id === cat)?.faixas.find((f) => f.id === id);
          if (!faixa) throw new Error(`Exemplo "${e.tema}" usa um preço que não existe: ${cat}.${id}`);
          return faixaEmTexto(faixa);
        });
        return `${m.role === 'user' ? 'Cliente' : 'Você'}: ${texto}`;
      });
      return `## ${e.tema}\n${falas.join('\n')}`;
    });
  return `# Exemplos de tom e conduta\nSão conversas fictícias. Não use os dados delas com clientes reais.\n${blocos.join('\n\n')}`;
}

export interface PromptMontado {
  texto: string;
  precosSemRevisao: boolean;
}

/** Junta regras, preços e exemplos. O resultado é sempre igual: é isso que permite o cache. */
export function montarPrompt(
  env: Pick<Env, 'SYSTEM_PROMPT_PATH' | 'PRICING_PATH' | 'FEW_SHOT_PATH'>,
): PromptMontado {
  const ler = (caminho: string) => readFileSync(caminho, 'utf8').trim();
  const precos = env.PRICING_PATH ? precosSchema.parse(JSON.parse(ler(env.PRICING_PATH))) : undefined;
  const partes = [ler(env.SYSTEM_PROMPT_PATH)];
  if (precos) partes.push(precosEmTexto(precos));
  if (env.FEW_SHOT_PATH) partes.push(exemplosEmTexto(ler(env.FEW_SHOT_PATH), precos));
  return { texto: partes.join('\n\n'), precosSemRevisao: precos?.revisado_por_alysson === false };
}

/** Separa a etiqueta [[HANDOFF:motivo]] do texto. O cliente nunca pode vê-la, nem cortada. */
export function extrairHandoff(resposta: string): { texto: string; motivo: string | null } {
  const achada = /\[\[HANDOFF(?::(\w+))?/i.exec(resposta);
  if (!achada) return { texto: resposta, motivo: null };
  return {
    texto: resposta.replace(/\s*\[\[HANDOFF[^\]\n]*(?:\]{1,2})?/gi, '').trim(),
    motivo: achada[1]?.toLowerCase() ?? 'outro',
  };
}
