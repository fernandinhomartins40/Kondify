/**
 * Auditoria (PRD §2.9, §14.7): quem, quando, IP, porta (X-Real-Port, Marco Civil), antes/depois.
 * Campos sensíveis em `antes`/`depois` são ocultados antes de gravar (senha, token, segredo,
 * credenciais, CPF, códigos). A exclusão de conta anonimiza também estas linhas (lição R1-09).
 */
import type { FastifyRequest } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { consultar } from './ratelimit.js';

const { auditoria } = schema;

export interface Origem {
  ip: string | null;
  porta: number | null;
}

/** IP (o nginx sobrescreve X-Forwarded-For/X-Real-IP) e porta de origem (X-Real-Port). */
export function origemDe(req: FastifyRequest): Origem {
  const p = req.headers['x-real-port'];
  const n = typeof p === 'string' && /^\d{1,5}$/.test(p) ? Number(p) : NaN;
  return {
    ip: req.ip ? req.ip.slice(0, 64) : null,
    porta: Number.isInteger(n) && n > 0 && n <= 65535 ? n : null,
  };
}

const CHAVES_SENSIVEIS =
  /senha|token|segredo|secret|credencia|cpf|recuperacao|totp|hash|cifrad|chave(api|privada|mestra|acesso)|apikey|authorization|cookie|pix/i;

/** Copia o objeto ocultando valores de chaves sensíveis (profundidade limitada). */
export function ocultarSensiveis(valor: unknown, profundidade = 0): unknown {
  if (valor === null || typeof valor !== 'object') return valor;
  if (profundidade > 6) return '[profundo]';
  if (valor instanceof Date) return valor.toISOString();
  if (Array.isArray(valor)) return valor.map((v) => ocultarSensiveis(v, profundidade + 1));
  const saida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(valor)) {
    saida[k] = CHAVES_SENSIVEIS.test(k) ? '[oculto]' : ocultarSensiveis(v, profundidade + 1);
  }
  return saida;
}

export interface RegistroAuditoria {
  condominioId?: string | null;
  usuarioId: string | null;
  acao: string;
  entidade: string;
  entidadeId?: string | null;
  antes?: Record<string, unknown> | null;
  depois?: Record<string, unknown> | null;
  origem?: Origem | null;
}

/**
 * Grava uma linha de auditoria na transação recebida (comCondominio ou comPlataforma). Numa
 * transação de condomínio, `condominioId` precisa ser o do contexto (RLS).
 */
export async function auditar(tx: Transacao, r: RegistroAuditoria, agora: Date): Promise<void> {
  await tx.insert(auditoria).values({
    condominioId: r.condominioId ?? null,
    usuarioId: r.usuarioId,
    acao: r.acao.slice(0, 100),
    entidade: r.entidade.slice(0, 60),
    entidadeId: r.entidadeId ?? null,
    antes: r.antes ? (ocultarSensiveis(r.antes) as Record<string, unknown>) : null,
    depois: r.depois ? (ocultarSensiveis(r.depois) as Record<string, unknown>) : null,
    ip: r.origem?.ip ?? null,
    porta: r.origem?.porta ?? null,
    em: agora,
  });
}

/** Valor de texto como aparece no JSON (entre aspas, escapado): só valores inteiros são trocados. */
function comoNoJson(v: string): string {
  return JSON.stringify(v);
}

/**
 * Anonimiza a auditoria de um usuário (R1-09): apaga IP e porta das ações dele e troca, em
 * `antes`/`depois` de QUALQUER linha, os valores pessoais informados (nome, e-mail, telefone)
 * por "[removido]" (valor inteiro do JSON, para nunca quebrar a estrutura). Precisa de comPlataforma (a aplicação não altera auditoria).
 */
export async function anonimizarAuditoria(
  tx: Transacao,
  usuarioId: string,
  textosPessoais: string[],
): Promise<void> {
  await tx
    .update(auditoria)
    .set({ ip: null, porta: null })
    .where(eq(auditoria.usuarioId, usuarioId));
  const alvos = [...new Set(textosPessoais.map((t) => t.trim()).filter((t) => t.length >= 3))];
  for (const alvo of alvos) {
    const t = comoNoJson(alvo);
    await consultar(
      tx,
      sql`update auditoria set
            antes = case when antes is null then null else replace(antes::text, ${t}, '"[removido]"')::jsonb end,
            depois = case when depois is null then null else replace(depois::text, ${t}, '"[removido]"')::jsonb end
          where strpos(coalesce(antes::text, ''), ${t}) > 0 or strpos(coalesce(depois::text, ''), ${t}) > 0`,
    );
  }
}
