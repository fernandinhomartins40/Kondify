/** Apoio dos testes do worker: log em memória, jobs na fila e relógio controlado. */
import { eq } from 'drizzle-orm';
import { schema, type BancoDados } from '@kondify/db';
import type { Canais } from '../src/canais.js';
import type { Log } from '../src/log.js';

/** 10:00 em São Paulo (fora do horário de silêncio). */
export const AGORA = new Date('2026-11-13T13:00:00Z');
export const depois = (ms: number, de = AGORA) => new Date(de.getTime() + ms);

export const semCanais: Canais = {
  email: null,
  push: null,
  whatsapp: null,
  appUrl: 'https://app.test',
};

export function criarLog(): Log & { linhas: string[] } {
  const linhas: string[] = [];
  const gravar = (nivel: string) => (d: Record<string, unknown>, m: string) => {
    linhas.push(JSON.stringify({ nivel, m, ...d }));
  };
  return { linhas, info: gravar('info'), warn: gravar('warn'), error: gravar('error') };
}

export async function inserirJob(
  db: BancoDados,
  dados: Partial<typeof schema.jobs.$inferInsert> & { tipo: string },
): Promise<string> {
  const [j] = await db
    .insert(schema.jobs)
    .values({ executarEm: AGORA, ...dados })
    .returning({ id: schema.jobs.id });
  return j!.id;
}

export async function lerJob(db: BancoDados, id: string) {
  const [j] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id));
  return j!;
}
