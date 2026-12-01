/** Administradores da plataforma (A14): promover, listar e remover, nunca o último. */
import { and, eq, isNull, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';

const { auditoria, emailsPlataforma, jobs, sessoes, usuarios } = schema;
let amb: Ambiente;
let admin: string;
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.super);
  admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
});
afterAll(() => amb.fechar());

const promover = (email: string, cookie = admin) =>
  amb.chamar('superAdminPromover', { cookie, corpo: { email, motivo: 'Sócio novo' } });

describe('administradores', () => {
  it('lista os superadmins com o próprio marcado', async () => {
    const r = await amb.chamar('superAdmins', { cookie: admin });
    expect(r.statusCode).toBe(200);
    expect(r.json().itens).toEqual([
      expect.objectContaining({ id: ID.super, euMesmo: true, totpAtivo: true }),
    ]);
    expect(JSON.stringify(r.json())).not.toMatch(/senha|totp_segredo|cpf/i);
  });

  it('promove só conta ativa com e-mail confirmado e encerra as sessões dela', async () => {
    const [marta] = await db((tx) => tx.select().from(usuarios).where(eq(usuarios.id, ID.marta)));
    // Sem confirmação de e-mail: recusa.
    await db((tx) =>
      tx
        .update(usuarios)
        .set({ emailConfirmadoEm: null, senhaHash: 'x' })
        .where(eq(usuarios.id, ID.marta)),
    );
    expect((await promover(marta!.email)).json().erro).toMatch(/não foi confirmado/);
    expect((await promover('ninguem@exemplo.com')).statusCode).toBe(409);

    await db((tx) =>
      tx
        .update(usuarios)
        .set({ emailConfirmadoEm: amb.relogio.agora() })
        .where(eq(usuarios.id, ID.marta)),
    );
    const sessaoMarta = await sessaoDe(amb, ID.marta);
    const r = await promover(marta!.email.toUpperCase());
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: ID.marta, euMesmo: false });
    // A sessão antiga dela não vale mais.
    expect((await amb.chamar('me', { cookie: sessaoMarta })).statusCode).toBe(401);
    // Idempotente: repetir não audita de novo.
    expect((await promover(marta!.email)).statusCode).toBe(200);
    const audit = await db((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.acao, 'super.superadmin_promovido')),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.depois).toMatchObject({ motivo: 'Sócio novo' });
    // Alerta aos superadmins (os dois), agrupado por dia.
    const alertas = await db((tx) =>
      tx.select().from(emailsPlataforma).where(like(emailsPlataforma.tipo, 'alerta_superadmin')),
    );
    expect(alertas.map((a) => a.usuarioId).sort()).toEqual([ID.marta, ID.super].sort());
    expect(alertas[0]!.destinatarioMascarado).toMatch(/^.\*\*\*@/);
    const fila = await db((tx) => tx.select().from(jobs).where(eq(jobs.tipo, 'plataforma.email')));
    expect(fila).toHaveLength(2);
  });

  it('nunca remove o próprio nem o último, mesmo com pedidos simultâneos', async () => {
    expect(
      (
        await amb.chamar('superAdminRemover', {
          cookie: admin,
          params: { id: ID.super },
          corpo: { motivo: 'x' },
        })
      ).json().erro,
    ).toMatch(/próprio/);
    await ativarTotp(amb, ID.marta);
    const marta = await sessaoDe(amb, ID.marta, { doisFatores: true, reautenticado: true });
    const [a, b] = await Promise.all([
      amb.chamar('superAdminRemover', {
        cookie: admin,
        params: { id: ID.marta },
        corpo: { motivo: 'Saiu' },
      }),
      amb.chamar('superAdminRemover', {
        cookie: marta,
        params: { id: ID.super },
        corpo: { motivo: 'Saiu' },
      }),
    ]);
    expect([a.statusCode, b.statusCode].filter((s) => s === 200)).toHaveLength(1);
    const restantes = await db((tx) =>
      tx
        .select({ id: usuarios.id })
        .from(usuarios)
        .where(and(eq(usuarios.papelPlataforma, 'superadmin'), isNull(usuarios.anonimizadoEm))),
    );
    expect(restantes).toHaveLength(1);
    // Quem perdeu o papel perdeu as sessões.
    const removido = restantes[0]!.id === ID.super ? ID.marta : ID.super;
    const abertas = await db((tx) =>
      tx
        .select()
        .from(sessoes)
        .where(and(eq(sessoes.usuarioId, removido), isNull(sessoes.revogadaEm))),
    );
    expect(abertas).toEqual([]);
  });
});
