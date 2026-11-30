/**
 * Cliente de banco (igual ao Fuse Aprova, D3):
 * - Produção e dev com Docker: PostgreSQL 16 via postgres.js (`DATABASE_URL=postgres://…`).
 * - Testes e dev sem Docker: PGlite (Postgres em WebAssembly), com as MESMAS migrações
 *   (`DATABASE_URL=pglite://memoria` ou `pglite://./.pglite`).
 *
 * Pool enxuto para a VPS compartilhada (plano §10.1): max 8 na API, 3 no worker,
 * idle_timeout 30 s, connect_timeout 10 s, statement_timeout 15 s (achado R5-17).
 */
import { fileURLToPath } from 'node:url';
import type { PGlite } from '@electric-sql/pglite';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js';
import { migrate as migratePostgres } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from './schema/index.js';

export { schema };
export type Esquema = typeof schema;

export type BancoDados = PgDatabase<PgQueryResultHKT, Esquema, ExtractTablesWithRelations<Esquema>>;
export type Transacao = PgTransaction<
  PgQueryResultHKT,
  Esquema,
  ExtractTablesWithRelations<Esquema>
>;

/** Pasta das migrações SQL (vale para src/ e dist/). */
export const PASTA_MIGRACOES = fileURLToPath(new URL('../drizzle', import.meta.url));

export type Conexao =
  | { tipo: 'postgres'; db: BancoDados; sql: postgres.Sql; fechar: () => Promise<void> }
  | { tipo: 'pglite'; db: BancoDados; pg: PGlite; fechar: () => Promise<void> };

export interface OpcoesConexao {
  /** Máximo de conexões no pool (postgres.js). Padrão 8 (API). */
  max?: number;
  log?: boolean;
  /** Tempo máximo por comando, em ms. Padrão 15 s. */
  statementTimeoutMs?: number;
}

const PREFIXO_PGLITE = 'pglite://';

/**
 * Abre a conexão a partir de uma URL. O PGlite (só dev e testes) é carregado sob demanda e é
 * devDependency: a imagem de produção não o carrega nem o instala (plano §10.2).
 */
export async function conectar(
  url = process.env.DATABASE_URL,
  opcoes: OpcoesConexao = {},
): Promise<Conexao> {
  if (!url) {
    throw new Error(
      'DATABASE_URL não definida. Use postgres://… ou pglite://memoria (veja .env.example).',
    );
  }
  if (url.startsWith(PREFIXO_PGLITE)) {
    const local = url.slice(PREFIXO_PGLITE.length);
    return conectarPglite(local === 'memoria' || local === '' ? undefined : local, opcoes);
  }
  const sql = postgres(url, {
    max: opcoes.max ?? 8,
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => {},
    // timestamps em UTC na conexão; regras de dia usam America/Sao_Paulo no código.
    connection: {
      TimeZone: 'UTC',
      statement_timeout: opcoes.statementTimeoutMs ?? 15_000,
      application_name: 'kondify',
    },
  });
  const db = drizzlePostgres(sql, { schema, logger: opcoes.log ?? false }) as unknown as BancoDados;
  return { tipo: 'postgres', db, sql, fechar: () => sql.end({ timeout: 5 }) };
}

export async function conectarPglite(pasta?: string, opcoes: OpcoesConexao = {}): Promise<Conexao> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle: drizzlePglite } = await import('drizzle-orm/pglite');
  const pg = new PGlite(pasta ? { dataDir: pasta } : {});
  const db = drizzlePglite(pg, { schema, logger: opcoes.log ?? false }) as unknown as BancoDados;
  return { tipo: 'pglite', db, pg, fechar: () => pg.close() };
}

/**
 * LISTEN do Postgres numa conexão própria, uma só por cliente, com reconexão automática
 * (postgres.js). `aoConectar` roda a cada (re)conexão: avisos podem ter se perdido até ali. No
 * PGlite não há rede: é a própria instância que avisa. Devolve a função que para de escutar.
 */
export async function escutar(
  db: BancoDados,
  canal: string,
  aoReceber: (texto: string) => void,
  aoConectar: () => void,
): Promise<() => Promise<void>> {
  // O drizzle guarda o driver em `$client`, mas o tipo comum `BancoDados` não o mostra.
  const cliente = (db as unknown as { $client: postgres.Sql | PGlite }).$client;
  if (typeof cliente === 'function') {
    const { unlisten } = await cliente.listen(canal, aoReceber, aoConectar);
    return unlisten;
  }
  const parar = await cliente.listen(canal, aoReceber);
  aoConectar();
  return () => parar();
}

export async function migrar(conexao: Conexao): Promise<void> {
  const config = { migrationsFolder: PASTA_MIGRACOES };
  if (conexao.tipo === 'pglite') {
    const { drizzle: drizzlePglite } = await import('drizzle-orm/pglite');
    const { migrate: migratePglite } = await import('drizzle-orm/pglite/migrator');
    await migratePglite(drizzlePglite(conexao.pg), config);
  } else {
    await migratePostgres(drizzlePostgres(conexao.sql), config);
  }
}
