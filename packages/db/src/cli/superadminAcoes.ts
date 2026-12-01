/**
 * Primeiro acesso do dono (A14): transforma uma conta EXISTENTE em superadmin. Nunca cria conta nem
 * senha; exige conta ativa, com senha e com o e-mail confirmado. Idempotente e auditado.
 * Roda com o usuário dono das tabelas (serviço `migrate`), que não passa pelo RLS.
 */
import { and, eq, gte, isNotNull, sql } from 'drizzle-orm';
import type { BancoDados } from '../cliente.js';
import * as schema from '../schema/index.js';

const { auditoria, sessoes, tokensSenha, usuarios } = schema;

/** Marca antiga de e-mail confirmado (D45), aceita enquanto a versão anterior estiver no ar. */
const CONFIRMADO_ATE = new Date('9999-12-31T00:00:00Z');

export type ResultadoPromocao =
  | { ok: true; jaEra: boolean; totpAtivo: boolean; nome: string }
  | { ok: false; erro: string };

export async function promoverSuperadmin(
  db: BancoDados,
  emailInformado: string,
  agora: Date,
): Promise<ResultadoPromocao> {
  const email = emailInformado.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
    return { ok: false, erro: 'Informe um e-mail válido.' };
  return db.transaction(async (tx) => {
    const [u] = await tx
      .select()
      .from(usuarios)
      .where(sql`lower(${usuarios.email}) = ${email}`)
      .for('update');
    // Mesma resposta para conta inexistente e inativa: o comando não confirma quem tem conta.
    const inativa = { ok: false as const, erro: 'Não há conta ativa com este e-mail.' };
    if (!u || u.anonimizadoEm || !u.senhaHash || (u.bloqueadoAte && u.bloqueadoAte > agora))
      return inativa;
    const [marca] = await tx
      .select({ id: tokensSenha.id })
      .from(tokensSenha)
      .where(
        and(
          eq(tokensSenha.usuarioId, u.id),
          isNotNull(tokensSenha.usadoEm),
          gte(tokensSenha.expiraEm, CONFIRMADO_ATE),
        ),
      )
      .limit(1);
    if (!u.emailConfirmadoEm && !marca)
      return {
        ok: false,
        erro: 'O e-mail desta conta ainda não foi confirmado. Use "Esqueci minha senha" no site e crie a senha pelo link.',
      };
    if (u.papelPlataforma === 'superadmin')
      return { ok: true, jaEra: true, totpAtivo: u.totpAtivo, nome: u.nome };
    await tx
      .update(usuarios)
      .set({ papelPlataforma: 'superadmin', atualizadoEm: agora })
      .where(eq(usuarios.id, u.id));
    // A próxima entrada já carrega o papel novo, com 2FA exigido pelo painel.
    await tx
      .update(sessoes)
      .set({ revogadaEm: agora })
      .where(and(eq(sessoes.usuarioId, u.id), sql`${sessoes.revogadaEm} is null`));
    await tx.insert(auditoria).values({
      usuarioId: null,
      acao: 'super.superadmin_promovido',
      entidade: 'usuario',
      entidadeId: u.id,
      antes: { papel: 'usuario' },
      depois: { papel: 'superadmin', origem: 'linha_de_comando' },
      em: agora,
    });
    return { ok: true, jaEra: false, totpAtivo: u.totpAtivo, nome: u.nome };
  });
}

export async function listarSuperadmins(db: BancoDados) {
  return db
    .select({ nome: usuarios.nome, email: usuarios.email, totpAtivo: usuarios.totpAtivo })
    .from(usuarios)
    .where(and(eq(usuarios.papelPlataforma, 'superadmin'), sql`${usuarios.anonimizadoEm} is null`))
    .orderBy(usuarios.nome);
}
