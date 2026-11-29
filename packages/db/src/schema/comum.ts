/**
 * Peças comuns do schema (PRD §16): ids uuid v7 gerados na aplicação, `criado_em`/`atualizado_em`
 * timestamptz, dinheiro em `bigint` (centavos), enums como `text` + `CHECK`.
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { bigint, check, timestamp, uuid } from 'drizzle-orm/pg-core';

/** UUID v7 (RFC 9562): 48 bits de milissegundos + aleatório. Ordenável por criação. */
export function uuidv7(agora: number = Date.now()): string {
  const b = randomBytes(16);
  b.writeUIntBE(agora, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const x = b.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());
export const criadoEm = () => timestamp('criado_em', { withTimezone: true }).notNull().defaultNow();
export const atualizadoEm = () =>
  timestamp('atualizado_em', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
export const ts = (nome: string) => timestamp(nome, { withTimezone: true });
export const centavos = (nome: string) => bigint(nome, { mode: 'number' });

/**
 * `CHECK (coluna IN (...))` a partir das listas de `@kondify/shared` (constantes do código,
 * nunca entrada de usuário).
 */
export function noDominio(nome: string, coluna: string, valores: readonly string[]) {
  const lista = valores.map((v) => `'${v.replace(/'/g, "''")}'`).join(', ');
  // nosemgrep: kondify-sql-raw-concatenado -- constantes do domínio, não entrada de usuário
  return check(nome, sql.raw(`"${coluna}" in (${lista})`));
}
