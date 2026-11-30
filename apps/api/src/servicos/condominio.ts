/** Peças comuns das rotas do módulo condomínio: auditoria, papéis, cursor e trava de membros. */
import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { schema, type Transacao } from '@kondify/db';
import { GESTAO, proximoDiaUtil, somarDias, type Dia, type PapelCondominio } from '@kondify/shared';
import type { ContextoCondominio, UsuarioSessao } from '../contexto.js';
import { falha } from '../http/erros.js';
import { auditar, type Origem } from './auditoria.js';

const { condominios, membros } = schema;

export interface Quem {
  tx: Transacao;
  condominio: ContextoCondominio;
  usuario: UsuarioSessao;
  origem: Origem;
  agora: Date;
}

export function registrar(
  ctx: Quem,
  acao: string,
  entidade: string,
  entidadeId: string,
  antes: Record<string, unknown> | null,
  depois: Record<string, unknown> | null,
) {
  return auditar(
    ctx.tx,
    {
      condominioId: ctx.condominio.id,
      usuarioId: ctx.usuario.id,
      acao,
      entidade,
      entidadeId,
      antes,
      depois,
      origem: ctx.origem,
    },
    ctx.agora,
  );
}

export const tem = (
  ctx: { condominio: ContextoCondominio },
  grupo: readonly PapelCondominio[],
): boolean => ctx.condominio.papeis.some((p) => grupo.includes(p));

export const criarCursor = (partes: unknown) =>
  Buffer.from(JSON.stringify(partes)).toString('base64url');

export function lerCursor<T>(esquema: z.ZodType<T>, texto: string): T {
  try {
    return esquema.parse(JSON.parse(Buffer.from(texto, 'base64url').toString('utf8')));
  } catch {
    throw falha('validacao', 'Página inválida. Recarregue a lista.');
  }
}

/** Último vencimento já em atraso: fim de semana e feriado passam para o próximo dia útil (§7.3). */
export function ultimoVencimentoEmAtraso(hoje: Dia): Dia {
  let dia = somarDias(hoje, -1);
  while (proximoDiaUtil(dia) >= hoje) dia = somarDias(dia, -1);
  return dia;
}

/**
 * Enfileira as mudanças de membros do condomínio (sem duas trocas de síndico ao mesmo tempo) e
 * devolve os papéis do usuário lidos DEPOIS da trava: os da guarda podem ter mudado na espera.
 */
export async function travarMembros(ctx: Quem): Promise<PapelCondominio[]> {
  await ctx.tx
    .select({ id: condominios.id })
    .from(condominios)
    .where(eq(condominios.id, ctx.condominio.id))
    .for('no key update');
  const linhas = await ctx.tx
    .select({ papel: membros.papel })
    .from(membros)
    .where(and(eq(membros.usuarioId, ctx.usuario.id), eq(membros.ativo, true)));
  const papeis = linhas.map((l) => l.papel as PapelCondominio);
  if (!papeis.some((p) => GESTAO.includes(p))) throw falha('proibido');
  return papeis;
}
