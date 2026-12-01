/** Peças comuns do painel /super (A14). */
import { sql, type SQL } from 'drizzle-orm';
import type { Transacao } from '@kondify/db';
import { auditar, type Origem } from '../../servicos/auditoria.js';

export interface CtxSuper {
  tx: Transacao;
  agora: Date;
  origem: Origem;
  usuario: { id: string };
}

/** Auditoria da plataforma (`super.*`): quem, quando, IP, antes/depois e o motivo. */
export function auditarSuper(
  ctx: CtxSuper,
  acao: string,
  entidade: string,
  entidadeId: string,
  dados: {
    condominioId?: string | null;
    antes?: Record<string, unknown> | null;
    depois?: Record<string, unknown> | null;
  } = {},
) {
  return auditar(
    ctx.tx,
    {
      condominioId: dados.condominioId ?? null,
      usuarioId: ctx.usuario.id,
      acao: `super.${acao}`,
      entidade,
      entidadeId,
      antes: dados.antes ?? null,
      depois: dados.depois ?? null,
      origem: ctx.origem,
    },
    ctx.agora,
  );
}

/** Texto para CSV: aspas dobradas e proteção contra fórmula (= + - @, tab e CR no início). */
export function celulaCsv(v: unknown): string {
  let t = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return `"${t.replace(/"/g, '""')}"`;
}

export function montarCsv(cabecalho: string[], linhas: unknown[][]): string {
  // BOM: o Excel em português abre com os acentos certos.
  const corpo = [cabecalho, ...linhas].map((l) => l.map(celulaCsv).join(';')).join('\r\n');
  return `${String.fromCharCode(0xfeff)}${corpo}\r\n`;
}

/** Data e hora ISO (UTC) direto do SQL, para subconsultas. */
export const isoSql = (expr: SQL) =>
  sql<string | null>`to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
