/** Regras de unidade comuns aos módulos. Toda busca roda na transação do condomínio (RLS). */
import { eq } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { falha } from '../http/erros.js';

export function rotuloUnidade(bloco: string | null, numero: string): string {
  return bloco ? `${bloco} · ${numero}` : numero;
}

/** A FK não passa pelo RLS: todo `unidadeId` recebido precisa ser conferido antes de gravar. */
export async function exigirUnidade(tx: Transacao, id: string): Promise<void> {
  const [u] = await tx
    .select({ id: schema.unidades.id })
    .from(schema.unidades)
    .where(eq(schema.unidades.id, id));
  if (!u) throw falha('validacao', 'Unidade não encontrada.', { unidadeId: 'Unidade inválida.' });
}
