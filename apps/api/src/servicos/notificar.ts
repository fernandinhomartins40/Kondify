/**
 * Enfileira `notificacao.enviar` para o worker (PRD §12). Os campos seguem o tipo `Notificacao` de
 * apps/worker/src/notificacoes.ts, que a API não importa. Roda na transação do condomínio: se ela
 * for desfeita, o aviso também é.
 */
import { schema, type Transacao } from '@kondify/db';
import type { CANAIS_NOTIFICACAO, CATEGORIAS_NOTIFICACAO, Dia } from '@kondify/shared';
import type { CaminhoAviso } from '@kondify/shared/emails';

/** Conteúdo do aviso, igual para todos os destinatários. */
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
  /** Tela fixa do botão do e-mail (e do clique no push), escolhida pelo servidor. */
  caminho?: CaminhoAviso;
  /** O e-mail vai mesmo com a preferência desligada (ex.: convocação de assembleia). */
  obrigatorio?: boolean;
}

export interface AvisoParaEnviar extends Aviso {
  condominioId: string;
  /** A mesma chave nunca gera outro aviso. */
  chave: string;
  usuarioId: string;
}

export async function enfileirarNotificacao(
  tx: Transacao,
  avisos: AvisoParaEnviar[],
  executarEm: Date,
): Promise<void> {
  for (let i = 0; i < avisos.length; i += 1000) {
    await tx
      .insert(schema.jobs)
      .values(
        avisos.slice(i, i + 1000).map(({ condominioId, chave, ...payload }) => ({
          tipo: 'notificacao.enviar',
          condominioId,
          chaveUnica: chave,
          payload,
          executarEm,
        })),
      )
      .onConflictDoNothing({ target: schema.jobs.chaveUnica });
  }
}
