import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '../src/index.js';
import { cnpjValido, distribuir, semearDemo } from '../src/seed/demo.js';
import { criarBancoTeste, type BancoTeste } from '../src/teste.js';

let banco: BancoTeste;
const agora = new Date('2026-12-01T15:00:00Z');

beforeAll(async () => {
  banco = await criarBancoTeste();
});
afterAll(() => banco.fechar());

describe('ambiente de demonstração', () => {
  it('distribui pelo maior resto e gera CNPJ válido', () => {
    expect(distribuir(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(cnpjValido('112223330001')).toBe('11222333000181');
  });

  it('semeia, é idempotente e restaura o acesso das contas', async () => {
    const r = await semearDemo(banco.db, { agora });
    expect(r).toMatchObject({ condominios: 2, unidades: 116 });
    await banco.db
      .update(schema.usuarios)
      .set({ senhaHash: 'trocada', totpAtivo: true })
      .where(eq(schema.usuarios.email, 'demo.sindico@kondify.test'));
    await semearDemo(banco.db, { agora });

    const [n] = await banco.db.select({ n: sql<number>`count(*)::int` }).from(schema.cobrancas);
    expect(n!.n).toBe(r.cobrancas);
    const [sindico] = await banco.db
      .select()
      .from(schema.usuarios)
      .where(eq(schema.usuarios.email, 'demo.sindico@kondify.test'));
    expect(sindico).toMatchObject({ totpAtivo: false, papelPlataforma: 'usuario' });
    expect(sindico!.senhaHash).toMatch(/^\$argon2id\$/);

    const fracoes = await banco.db
      .select({ c: schema.unidades.condominioId, soma: sql<string>`sum(fracao_ideal)::text` })
      .from(schema.unidades)
      .groupBy(schema.unidades.condominioId);
    expect(fracoes.map((f) => f.soma)).toEqual(['1.000000', '1.000000']);

    // A-203 tem 3 meses em aberto (setembro a novembro; dezembro ainda não venceu).
    const vencidas = await banco.db
      .select({ mes: schema.cobrancas.competencia })
      .from(schema.cobrancas)
      .innerJoin(schema.unidades, eq(schema.unidades.id, schema.cobrancas.unidadeId))
      .where(
        sql`${schema.cobrancas.status} = 'vencida' and ${schema.cobrancas.nossoNumero} like 'DEMOSERENA%' and ${schema.unidades.numero} = '203' and ${schema.unidades.blocoId} = (select id from blocos where nome = 'Torre A' limit 1)`,
      );
    expect(vencidas.map((v) => v.mes).sort()).toEqual(['2026-09', '2026-10', '2026-11']);
  }, 120_000);
});
