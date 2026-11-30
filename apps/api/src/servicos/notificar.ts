/**
 * Põe avisos na fila do worker (PRD §12), na mesma transação da mudança que os causou. O formato é
 * o do tipo `Notificacao` de apps/worker/src/notificacoes.ts, que a API não pode importar.
 */
import { schema, type Transacao } from '@kondify/db';
import type { CANAIS_NOTIFICACAO, CATEGORIAS_NOTIFICACAO, Dia } from '@kondify/shared';

const { jobs } = schema;
const MAX_POR_INSERT = 1000;

export interface Aviso {
  categoria: (typeof CATEGORIAS_NOTIFICACAO)[number];
  titulo: string;
  /** Aparece na tela bloqueada e no WhatsApp: sempre neutro. */
  corpo: string;
  /** Texto mais completo, só para o e-mail. */
  corpoEmail?: string;
  canais?: (typeof CANAIS_NOTIFICACAO)[number][];
  urgente?: boolean;
  validoAteDia?: Dia;
}

/** Um job por pessoa. A chave `<chave>:<usuarioId>` impede repetir o mesmo aviso. */
export async function enfileirarNotificacao(
  tx: Transacao,
  n: {
    condominioId: string;
    chave: string;
    usuarioIds: string[];
    aviso: Aviso;
    executarEm: Date;
  },
): Promise<void> {
  for (let i = 0; i < n.usuarioIds.length; i += MAX_POR_INSERT)
    await tx
      .insert(jobs)
      .values(
        n.usuarioIds.slice(i, i + MAX_POR_INSERT).map((usuarioId) => ({
          tipo: 'notificacao.enviar',
          condominioId: n.condominioId,
          chaveUnica: `${n.chave}:${usuarioId}`,
          payload: { ...n.aviso, usuarioId },
          executarEm: n.executarEm,
        })),
      )
      .onConflictDoNothing({ target: jobs.chaveUnica });
}
