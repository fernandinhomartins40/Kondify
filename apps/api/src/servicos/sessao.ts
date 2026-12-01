/**
 * Sessões (PRD §13.1): token aleatório de 32 bytes no cookie httpOnly/Secure/SameSite=Lax
 * (`NOME_COOKIE_SESSAO`); o banco guarda só o HMAC do token (`sessoes.token_hash`).
 *
 * - Validade de 30 dias, renovada com o uso (no máximo uma escrita a cada 10 min).
 * - Quem tem papel de gestão (PAPEIS_COM_2FA) em algum condomínio, ou é superadmin, perde a
 *   sessão depois de 12 h sem uso.
 * - Sessão parcial até o TOTP: `dois_fatores_em` nulo com o 2FA ativo (guarda `sessao` apenas).
 * - Reautenticação (senha + TOTP) vale 10 min (`reautenticado_em`).
 * - Revogação por sessão e por usuário (`revogada_em`).
 *
 * Todas as funções recebem uma transação já aberta com `comPlataforma` (papel kondify_plataforma).
 */
import { and, eq, gt, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { dataSql, schema, type Transacao } from '@kondify/db';
import { PAPEIS_COM_2FA } from '@kondify/shared';
import type { Config } from '../config.js';
import type { UsuarioSessao } from '../contexto.js';
import { gerarToken, hashToken } from './cripto.js';
import { apagar } from '../http/banco.js';

const { sessoes, usuarios, membros } = schema;

const MIN = 60_000;
const HORA = 60 * MIN;
export const VALIDADE_SESSAO_MS = 30 * 24 * HORA;
export const OCIOSIDADE_GESTAO_MS = 12 * HORA;
export const VALIDADE_REAUTENTICACAO_MS = 10 * MIN;
const RENOVAR_A_CADA_MS = 10 * MIN;

export interface MetaSessao {
  ip?: string | null;
  userAgent?: string | null;
}

export async function abrirSessao(
  tx: Transacao,
  config: Config,
  usuarioId: string,
  meta: MetaSessao,
  agora: Date,
  opcoes: { doisFatores?: boolean } = {},
): Promise<{ token: string; expiraEm: Date; sessaoId: string }> {
  const token = gerarToken(32);
  const expiraEm = new Date(agora.getTime() + VALIDADE_SESSAO_MS);
  const [s] = await tx
    .insert(sessoes)
    .values({
      usuarioId,
      tokenHash: hashToken(config, token),
      expiraEm,
      ultimoUsoEm: agora,
      doisFatoresEm: opcoes.doisFatores ? agora : null,
      ip: meta.ip?.slice(0, 64) ?? null,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      criadoEm: agora,
    })
    .returning({ id: sessoes.id });
  return { token, expiraEm, sessaoId: s!.id };
}

/** O usuário tem papel de gestão em algum condomínio (sessão de 12 h sem uso, 2FA obrigatório). */
export async function temPapelDeGestao(tx: Transacao, usuarioId: string): Promise<boolean> {
  const [r] = await tx
    .select({ id: membros.id })
    .from(membros)
    .where(
      and(
        eq(membros.usuarioId, usuarioId),
        eq(membros.ativo, true),
        inArray(membros.papel, [...PAPEIS_COM_2FA]),
      ),
    )
    .limit(1);
  return !!r;
}

/**
 * Carrega o usuário da sessão e renova o prazo. Devolve null para token desconhecido, sessão
 * expirada, revogada, ociosa demais (gestão), usuário anonimizado ou conta bloqueada.
 */
export async function carregarSessao(
  tx: Transacao,
  config: Config,
  token: string,
  agora: Date,
): Promise<{ usuario: UsuarioSessao; renovada: boolean; expiraEm: Date } | null> {
  if (token.length < 20 || token.length > 200) return null;
  const [linha] = await tx
    .select({ sessao: sessoes, usuario: usuarios })
    .from(sessoes)
    .innerJoin(usuarios, eq(usuarios.id, sessoes.usuarioId))
    .where(
      and(
        eq(sessoes.tokenHash, hashToken(config, token)),
        gt(sessoes.expiraEm, agora),
        isNull(sessoes.revogadaEm),
        isNull(usuarios.anonimizadoEm),
        // Conta bloqueada (A14) perde todas as sessões já na próxima requisição.
        or(isNull(usuarios.bloqueadoAte), lte(usuarios.bloqueadoAte, agora)),
      ),
    )
    .limit(1);
  if (!linha) return null;
  const { sessao, usuario } = linha;
  const ocioso = agora.getTime() - sessao.ultimoUsoEm.getTime();
  if (ocioso > OCIOSIDADE_GESTAO_MS) {
    const gestao =
      usuario.papelPlataforma === 'superadmin' || (await temPapelDeGestao(tx, usuario.id));
    if (gestao) {
      await tx.update(sessoes).set({ revogadaEm: agora }).where(eq(sessoes.id, sessao.id));
      return null;
    }
  }
  let expiraEm = sessao.expiraEm;
  let renovada = false;
  if (ocioso >= RENOVAR_A_CADA_MS) {
    expiraEm = new Date(agora.getTime() + VALIDADE_SESSAO_MS);
    renovada = true;
    await tx.update(sessoes).set({ expiraEm, ultimoUsoEm: agora }).where(eq(sessoes.id, sessao.id));
  }
  return {
    usuario: {
      ...usuario,
      sessaoId: sessao.id,
      sessaoDoisFatoresEm: sessao.doisFatoresEm,
      sessaoReautenticadoEm: sessao.reautenticadoEm,
    },
    renovada,
    expiraEm,
  };
}

export async function marcarDoisFatores(tx: Transacao, sessaoId: string, agora: Date) {
  await tx.update(sessoes).set({ doisFatoresEm: agora }).where(eq(sessoes.id, sessaoId));
}

export async function marcarReautenticado(tx: Transacao, sessaoId: string, agora: Date) {
  await tx
    .update(sessoes)
    .set({
      reautenticadoEm: agora,
      doisFatoresEm: sql`coalesce(${sessoes.doisFatoresEm}, ${dataSql(agora)}::timestamptz)`,
    })
    .where(eq(sessoes.id, sessaoId));
}

/** A reautenticação desta sessão ainda vale (≤ 10 min). */
export function reautenticacaoValida(u: UsuarioSessao, agora: Date): boolean {
  const em = u.sessaoReautenticadoEm;
  return !!em && agora.getTime() - em.getTime() <= VALIDADE_REAUTENTICACAO_MS && em <= agora;
}

export async function revogarSessao(tx: Transacao, sessaoId: string, agora: Date) {
  await tx
    .update(sessoes)
    .set({ revogadaEm: agora })
    .where(and(eq(sessoes.id, sessaoId), isNull(sessoes.revogadaEm)));
}

/** Revoga todas as sessões do usuário (menos `manter`, se informado). Devolve quantas. */
export async function revogarSessoesDoUsuario(
  tx: Transacao,
  usuarioId: string,
  agora: Date,
  manter?: string,
): Promise<number> {
  const r = await tx
    .update(sessoes)
    .set({ revogadaEm: agora })
    .where(
      and(
        eq(sessoes.usuarioId, usuarioId),
        isNull(sessoes.revogadaEm),
        manter ? sql`${sessoes.id} <> ${manter}` : undefined,
      ),
    )
    .returning({ id: sessoes.id });
  return r.length;
}

/** Apaga sessões vencidas ou revogadas há mais de 30 dias (o worker chama na limpeza diária). */
export async function limparSessoes(tx: Transacao, agora: Date): Promise<number> {
  const corte = new Date(agora.getTime() - VALIDADE_SESSAO_MS);
  const r = await apagar(tx, sessoes)
    .where(or(lt(sessoes.expiraEm, agora), lt(sessoes.revogadaEm, corte)))
    .returning({ id: sessoes.id });
  return r.length;
}
