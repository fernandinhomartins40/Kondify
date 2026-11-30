/**
 * Cobranças (PRD §7.2 a §7.4, §7.7, §7.10). Não depende do Fastify: o worker também usa. Toda
 * função roda numa transação de `comCondominio`.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';

const { acordos, cobrancas } = schema;

export type Cobranca = typeof cobrancas.$inferSelect;

/** Bloqueia as cobranças (sempre na ordem do id, para não haver deadlock) e devolve o estado atual. */
export function travarCobrancas(tx: Transacao, ids: string[]): Promise<Cobranca[]> {
  return tx
    .select()
    .from(cobrancas)
    .where(inArray(cobrancas.id, ids))
    .orderBy(asc(cobrancas.id))
    .for('update');
}

/** Desfaz a baixa (os lançamentos são estornados por quem chama). Só mexe nesta cobrança. */
export async function reabrirCobranca(tx: Transacao, c: Cobranca): Promise<void> {
  if (c.status !== 'paga' && c.status !== 'paga_em_atraso') return;
  await tx
    .update(cobrancas)
    .set({
      // "vencida" é calculada na leitura.
      status: c.nossoNumero ? 'registrada' : 'emitida',
      pagoEm: null,
      valorPagoCentavos: null,
    })
    .where(eq(cobrancas.id, c.id));
  if (c.origemAcordoId)
    await tx
      .update(acordos)
      .set({ status: 'vigente' })
      .where(and(eq(acordos.id, c.origemAcordoId), eq(acordos.status, 'quitado')));
}
