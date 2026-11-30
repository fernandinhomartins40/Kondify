/**
 * Limpezas em lotes pequenos, uma transação por lote (VPS compartilhada, plano §10).
 */
import { and, eq, inArray, like, lt, or, sql } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados, type Transacao } from '@kondify/db';

const { jobs } = schema;

export const TAMANHO_LOTE = 500;
const MS_DIA = 86_400_000;

/**
 * Dead-letter: e-mails e notificações (têm link e dados pessoais) guardam o payload por 24 h,
 * para dar tempo de reprocessar em /super/jobs. A linha sai depois de 180 dias.
 */
const RETENCAO_PAYLOAD_MORTO_MS = MS_DIA;

/** Repete `lote` (que devolve quantas linhas mudou) até sobrar menos que um lote. */
export async function emLotes(
  db: BancoDados,
  lote: (tx: Transacao, limite: number) => Promise<unknown[]>,
  limite = TAMANHO_LOTE,
): Promise<number> {
  let total = 0;
  for (;;) {
    const n = (await comPlataforma(db, (tx) => lote(tx, limite))).length;
    total += n;
    if (n < limite) return total;
  }
}

export function limparPayloadsMortos(db: BancoDados, agora: Date): Promise<number> {
  const corte = new Date(agora.getTime() - RETENCAO_PAYLOAD_MORTO_MS);
  return emLotes(db, (tx, limite) =>
    tx
      .update(jobs)
      // Mantém a data: é dela que conta a retenção da linha.
      .set({ payload: {}, atualizadoEm: sql`${jobs.atualizadoEm}` })
      .where(
        inArray(
          jobs.id,
          tx
            .select({ id: jobs.id })
            .from(jobs)
            .where(
              and(
                eq(jobs.status, 'morto'),
                or(eq(jobs.tipo, 'email.enviar'), like(jobs.tipo, 'notificacao.%')),
                lt(jobs.atualizadoEm, corte),
                sql`${jobs.payload} <> '{}'::jsonb`,
              ),
            )
            .limit(limite),
        ),
      )
      .returning({ id: jobs.id }),
  );
}
