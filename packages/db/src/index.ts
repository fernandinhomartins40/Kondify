/**
 * @kondify/db: schema Drizzle (PRD §16), cliente (postgres.js ou PGlite), migrações, RLS e seed.
 *
 *   import { conectar, comCondominio, schema } from '@kondify/db';
 */
export * from './cliente.js';
export * from './contexto.js';
export * from './schema/index.js';
export { semear, type ResumoSeed } from './seed/index.js';
