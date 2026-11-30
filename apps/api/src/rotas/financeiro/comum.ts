/** Peças comuns dos handlers do financeiro: auditoria, papéis e paginação. */
import { and, eq, gt, lt, or, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { Transacao } from '@kondify/db';
import { ErroDinheiro, type PapelCondominio } from '@kondify/shared';
import { Uuid } from '@kondify/shared/api';
import type { ContextoCondominio, Deps, UsuarioSessao } from '../../contexto.js';
import { falha } from '../../http/erros.js';
import { auditar, type Origem } from '../../servicos/auditoria.js';

export interface Quem {
  tx: Transacao;
  condominio: ContextoCondominio;
  usuario: UsuarioSessao;
  origem: Origem;
  agora: Date;
  deps: Deps;
}

export function registrar(
  ctx: Quem,
  acao: string,
  entidade: string,
  entidadeId: string | null,
  antes: Record<string, unknown> | null,
  depois: Record<string, unknown> | null,
) {
  return auditar(
    ctx.tx,
    {
      condominioId: ctx.condominio.id,
      usuarioId: ctx.usuario.id,
      acao,
      entidade,
      entidadeId,
      antes,
      depois,
      origem: ctx.origem,
    },
    ctx.agora,
  );
}

export const tem = (ctx: { condominio: ContextoCondominio }, grupo: readonly PapelCondominio[]) =>
  ctx.condominio.papeis.some((p) => grupo.includes(p));

/** Regra de dinheiro violada (packages/shared) vira 400 com a mensagem dela. */
export function comRegra<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErroDinheiro) throw falha('validacao', e.message);
    throw e;
  }
}

/**
 * Filtro "depois do cursor" para listas em ordem decrescente (ou crescente) de (coluna, id). O
 * cursor é o id do último item: o valor da coluna é lido do banco, dentro do condomínio.
 */
export async function depoisDe(
  tx: Transacao,
  tabela: PgTable & { id: PgColumn },
  coluna: PgColumn,
  cursor: string | undefined,
  crescente = false,
): Promise<SQL | undefined> {
  if (!cursor) return undefined;
  const [ancora] = Uuid.safeParse(cursor).success
    ? await tx.select({ valor: coluna }).from(tabela).where(eq(tabela.id, cursor))
    : [];
  if (!ancora) throw falha('validacao', 'Página inválida. Recarregue a lista.');
  const alem = crescente ? gt : lt;
  return or(alem(coluna, ancora.valor), and(eq(coluna, ancora.valor), alem(tabela.id, cursor)));
}

/** Recebe até `limite + 1` linhas; a que sobra só indica que há outra página. */
export function paginar<T extends { id: string }>(linhas: T[], limite: number) {
  const itens = linhas.slice(0, limite);
  return { itens, proximoCursor: linhas.length > limite ? itens.at(-1)!.id : null };
}
