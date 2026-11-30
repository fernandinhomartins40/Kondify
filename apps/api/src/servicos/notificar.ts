/**
 * Enfileira `notificacao.enviar` para o worker (PRD §12). Os campos seguem o tipo `Notificacao` de
 * apps/worker/src/notificacoes.ts, que a API não importa. Roda na transação do condomínio: se ela
 * for desfeita, o aviso também é.
 */
import { schema, type Transacao } from '@kondify/db';
import type { CATEGORIAS_NOTIFICACAO } from '@kondify/shared';

export interface AvisoParaEnviar {
  condominioId: string;
  /** A mesma chave nunca gera outro aviso. */
  chave: string;
  usuarioId: string;
  categoria: (typeof CATEGORIAS_NOTIFICACAO)[number];
  titulo: string;
  /** Aparece na tela bloqueada: sempre neutro. */
  corpo: string;
  /** Texto mais completo, só para o e-mail. */
  corpoEmail?: string;
}

export async function enfileirarNotificacao(
  tx: Transacao,
  avisos: AvisoParaEnviar[],
  agora: Date,
): Promise<void> {
  for (let i = 0; i < avisos.length; i += 100) {
    await tx
      .insert(schema.jobs)
      .values(
        avisos.slice(i, i + 100).map(({ condominioId, chave, ...payload }) => ({
          tipo: 'notificacao.enviar',
          condominioId,
          chaveUnica: chave,
          payload,
          executarEm: agora,
        })),
      )
      .onConflictDoNothing({ target: schema.jobs.chaveUnica });
  }
}
