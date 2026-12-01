/**
 * Envio de e-mail pela API (PRD §12, D3): grava o job `email.enviar` NA TRANSAÇÃO da ação. Se ela
 * for desfeita, o e-mail também é; se for confirmada, o worker envia e apaga o payload (que pode ter
 * link ou código). Os modelos ficam em `@kondify/shared/emails`.
 */
import { schema, type Transacao } from '@kondify/db';
import type { EmailMontado } from '@kondify/shared/emails';

/**
 * `condominioId` é obrigatório dentro da transação de um condomínio (RLS da tabela `jobs`).
 * Com `chave`, repetir a ação não enfileira outro e-mail.
 */
export async function enfileirarEmail(
  tx: Transacao,
  para: string,
  email: EmailMontado,
  agora: Date,
  opcoes: { condominioId?: string; chave?: string } = {},
): Promise<void> {
  await tx
    .insert(schema.jobs)
    .values({
      tipo: 'email.enviar',
      condominioId: opcoes.condominioId ?? null,
      chaveUnica: opcoes.chave ?? null,
      payload: { para, ...email },
      executarEm: agora,
    })
    .onConflictDoNothing({ target: schema.jobs.chaveUnica });
}
