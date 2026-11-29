/**
 * Contexto multi-inquilino (PRD §13.2, plano §6.1): defesa em profundidade com RLS.
 *
 * Toda requisição de condomínio roda numa transação que faz:
 *   SET LOCAL ROLE kondify_aplicacao;               -- papel sujeito às políticas RLS
 *   set_config('app.condominio_id', $1, true);       -- equivale a SET LOCAL, parametrizado
 *   set_config('app.usuario_id', $2, true);
 *
 * Rotas de plataforma (auth, /super, webhooks, worker entre condomínios) usam
 * `comPlataforma`, com o papel separado e explícito `kondify_plataforma`.
 *
 * Em produção o usuário de login da API é NOINHERIT e sem BYPASSRLS: sem SET ROLE ele não
 * enxerga tabela nenhuma (migração 0001 e deploy/deploy.sh).
 */
import { sql } from 'drizzle-orm';
import type { BancoDados, Transacao } from './cliente.js';

export const PAPEL_APLICACAO = 'kondify_aplicacao';
export const PAPEL_PLATAFORMA = 'kondify_plataforma';

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function comCondominio<T>(
  db: BancoDados,
  contexto: { condominioId: string; usuarioId: string | null },
  fn: (tx: Transacao) => Promise<T>,
): Promise<T> {
  if (!RE_UUID.test(contexto.condominioId)) throw new Error('condominioId inválido no contexto');
  if (contexto.usuarioId !== null && !RE_UUID.test(contexto.usuarioId))
    throw new Error('usuarioId inválido no contexto');
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role kondify_aplicacao`);
    await tx.execute(sql`select set_config('app.condominio_id', ${contexto.condominioId}, true)`);
    await tx.execute(sql`select set_config('app.usuario_id', ${contexto.usuarioId ?? ''}, true)`);
    return fn(tx as Transacao);
  });
}

export async function comPlataforma<T>(
  db: BancoDados,
  fn: (tx: Transacao) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role kondify_plataforma`);
    return fn(tx as Transacao);
  });
}

/**
 * Data para SQL cru: sempre ISO em texto, nunca `Date` solto (lição A-02 do Fuse Aprova,
 * regra Semgrep `kondify-date-em-sql`). Use `sql\`... ${dataSql(agora)}::timestamptz\``.
 */
export function dataSql(d: Date): string {
  if (Number.isNaN(d.getTime())) throw new RangeError('Data inválida');
  return d.toISOString();
}
