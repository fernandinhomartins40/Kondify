import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listarSuperadmins, promoverSuperadmin } from '../src/cli/superadminAcoes.js';
import { schema } from '../src/index.js';
import { criarBancoTeste, type BancoTeste } from '../src/teste.js';

const { auditoria, sessoes, tokensSenha, usuarios } = schema;
let banco: BancoTeste;
const agora = new Date('2026-12-01T12:00:00Z');

async function conta(email: string, extra: Partial<typeof usuarios.$inferInsert> = {}) {
  const [u] = await banco.db
    .insert(usuarios)
    .values({ nome: email.split('@')[0]!, email, senhaHash: 'h', ...extra })
    .returning();
  return u!;
}

beforeAll(async () => {
  banco = await criarBancoTeste();
});
afterAll(() => banco.fechar());

describe('promover superadmin pela linha de comando', () => {
  it('exige conta ativa, com senha e e-mail confirmado', async () => {
    await conta('semconf@exemplo.com');
    await conta('semsenha@exemplo.com', { senhaHash: null, emailConfirmadoEm: agora });
    await conta('bloq@exemplo.com', {
      emailConfirmadoEm: agora,
      bloqueadoAte: new Date('9999-12-31T00:00:00Z'),
    });
    expect(await promoverSuperadmin(banco.db, 'nada@exemplo.com', agora)).toMatchObject({
      ok: false,
      erro: 'Não há conta ativa com este e-mail.',
    });
    expect((await promoverSuperadmin(banco.db, 'semconf@exemplo.com', agora)).ok).toBe(false);
    expect(await promoverSuperadmin(banco.db, 'semsenha@exemplo.com', agora)).toMatchObject({
      erro: 'Não há conta ativa com este e-mail.',
    });
    expect((await promoverSuperadmin(banco.db, 'bloq@exemplo.com', agora)).ok).toBe(false);
    expect((await promoverSuperadmin(banco.db, 'x', agora)).ok).toBe(false);
    expect(await listarSuperadmins(banco.db)).toEqual([]);
  });

  it('promove uma vez, encerra as sessões, audita e é idempotente', async () => {
    const u = await conta('dono@exemplo.com');
    // Marca antiga (D45) ainda vale durante a troca de versão.
    await banco.db.insert(tokensSenha).values({
      usuarioId: u.id,
      tokenHash: 'marca',
      usadoEm: agora,
      expiraEm: new Date('9999-12-31T00:00:00Z'),
    });
    await banco.db
      .insert(sessoes)
      .values({ usuarioId: u.id, tokenHash: 's1', expiraEm: new Date('2027-01-01T00:00:00Z') });
    const r = await promoverSuperadmin(banco.db, '  DONO@exemplo.com ', agora);
    expect(r).toEqual({ ok: true, jaEra: false, totpAtivo: false, nome: 'dono' });
    expect(await promoverSuperadmin(banco.db, 'dono@exemplo.com', agora)).toMatchObject({
      jaEra: true,
    });
    const [s] = await banco.db.select().from(sessoes).where(eq(sessoes.usuarioId, u.id));
    expect(s!.revogadaEm).toEqual(agora);
    const audit = await banco.db
      .select()
      .from(auditoria)
      .where(sql`${auditoria.acao} = 'super.superadmin_promovido'`);
    expect(audit).toHaveLength(1);
    expect(await listarSuperadmins(banco.db)).toEqual([
      { nome: 'dono', email: 'dono@exemplo.com', totpAtivo: false },
    ]);
  });
});
