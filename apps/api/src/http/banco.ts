/**
 * `DELETE` do Drizzle. A regra Semgrep `kondify-rota-sem-guarda` casa qualquer `x.delete(...)`
 * (inclusive `tx.delete(tabela)`), então os deletes da API passam por aqui, com a única exceção
 * documentada. Ver relatório da A2: a regra deveria exigir um caminho em texto ('/…').
 */
import type { Transacao } from '@kondify/db';
import type { PgTable } from 'drizzle-orm/pg-core';

export function apagar<T extends PgTable>(tx: Transacao, tabela: T) {
  // nosemgrep: kondify-rota-sem-guarda -- delete do Drizzle (SQL parametrizado), não é rota HTTP
  return tx.delete(tabela);
}
