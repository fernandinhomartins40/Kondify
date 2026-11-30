/** Quem recebe os avisos da comunidade e o envio para a fila. */
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import type { PapelCondominio } from '@kondify/shared';
import { enfileirarNotificacao, type Aviso } from './notificar.js';

const { membros, unidades, usuarios } = schema;

/** Membros ativos que atendem ao filtro, sem repetir quem tem vários papéis ou unidades. */
export async function membrosAtivos(tx: Transacao, filtro?: SQL): Promise<string[]> {
  const linhas = await tx
    .selectDistinct({ id: membros.usuarioId })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .leftJoin(unidades, eq(unidades.id, membros.unidadeId))
    .where(and(eq(membros.ativo, true), isNull(usuarios.anonimizadoEm), filtro));
  return linhas.map((l) => l.id);
}

export const comPapel = (papeis: readonly PapelCondominio[]) => inArray(membros.papel, [...papeis]);

export const moradoresDe = (unidadeId: string) =>
  and(eq(membros.papel, 'morador'), eq(membros.unidadeId, unidadeId));

/** Avisa agora os membros ativos do filtro, menos quem fez a ação. */
export async function avisar(
  ctx: { tx: Transacao; condominio: { id: string }; usuario: { id: string }; agora: Date },
  chave: string,
  para: SQL | undefined,
  aviso: Aviso,
): Promise<void> {
  const ids = await membrosAtivos(ctx.tx, para);
  await enfileirarNotificacao(
    ctx.tx,
    ids
      .filter((id) => id !== ctx.usuario.id)
      .map((usuarioId) => ({
        ...aviso,
        condominioId: ctx.condominio.id,
        chave: `${chave}:${usuarioId}`,
        usuarioId,
      })),
    ctx.agora,
  );
}
