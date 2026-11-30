/**
 * Arquivos que os papéis com leitura geral (`PAPEIS_LEEM_ARQUIVOS`) não abrem só por terem o id:
 * vale a regra do registro que usa o arquivo.
 */
import { and, eq, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import type { ContextoCondominio } from '../contexto.js';
import { documentosVisiveis } from './comunidadeDocumentos.js';
import { ocorrenciasVisiveis } from './comunidadeLeitura.js';

const { documentos, ocorrencias, remessasCnab } = schema;

/** A remessa tem CPFs: só sai pela rota dela, que audita o download. */
export async function ehRemessa(tx: Transacao, arquivoId: string): Promise<boolean> {
  const [r] = await tx
    .select({ id: remessasCnab.id })
    .from(remessasCnab)
    .where(eq(remessasCnab.arquivoId, arquivoId))
    .limit(1);
  return !!r;
}

/** O arquivo é de ocorrências ou documentos, e a pessoa não vê nenhum deles. */
export async function arquivoRestrito(
  ctx: { tx: Transacao; condominio: ContextoCondominio; usuario: { id: string } },
  arquivoId: string,
): Promise<boolean> {
  const daOcorrencia = sql`${ocorrencias.fotos} @> ${JSON.stringify([arquivoId])}::jsonb`;
  const doDocumento = eq(documentos.arquivoId, arquivoId);
  const existe = async (onde: 'todos' | 'visiveis') => {
    const [o] = await ctx.tx
      .select({ id: ocorrencias.id })
      .from(ocorrencias)
      .where(
        and(
          daOcorrencia,
          onde === 'visiveis'
            ? ocorrenciasVisiveis({ usuarioId: ctx.usuario.id, papeis: ctx.condominio.papeis })
            : undefined,
        ),
      )
      .limit(1);
    if (o) return true;
    const [d] = await ctx.tx
      .select({ id: documentos.id })
      .from(documentos)
      .where(and(doDocumento, onde === 'visiveis' ? documentosVisiveis(ctx) : undefined))
      .limit(1);
    return !!d;
  };
  return (await existe('todos')) && !(await existe('visiveis'));
}
