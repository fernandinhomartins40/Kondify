import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comCondominio, comPlataforma, dataSql, schema } from '../src/index.js';
import { idFixo, semear } from '../src/seed/index.js';
import { criarBancoTeste, type BancoTeste } from '../src/teste.js';

let banco: BancoTeste;
const JARDIM = idFixo('condominio:jardim');
const AURORA = idFixo('condominio:aurora');
const CARLOS = idFixo('usuario:carlos');

/** Linhas de `db.execute` nos dois drivers (PGlite devolve { rows }). */
function linhas<T>(r: unknown): T[] {
  return ((r as { rows?: T[] }).rows ?? (r as T[])) as T[];
}

beforeAll(async () => {
  banco = await criarBancoTeste({ seed: true });
});
afterAll(async () => {
  await banco.fechar();
});

describe('migrações e seed', () => {
  it('seed cria 2 condomínios com frações somando 1,000000', async () => {
    expect(banco.seed).toMatchObject({ condominios: 2, unidades: 14, cobrancas: 14 });
    const somas = linhas<{ condominio_id: string; soma: string }>(
      await banco.db.execute(
        sql`select condominio_id, sum(fracao_ideal)::text as soma from unidades group by condominio_id`,
      ),
    );
    expect(somas).toHaveLength(2);
    for (const s of somas) expect(s.soma).toBe('1.000000');
  });

  it('seed é idempotente', async () => {
    const r = await semear(banco.db);
    expect(r.condominios).toBe(2);
    const [{ n }] = linhas<{ n: number }>(
      await banco.db.execute(sql`select count(*)::int as n from cobrancas`),
    ) as [{ n: number }];
    expect(n).toBe(14);
  });
});

describe('índices (lição R5-13)', () => {
  it('toda FK tem índice começando pela coluna da FK', async () => {
    const semIndice = linhas<{ tabela: string; coluna: string }>(
      await banco.db.execute(sql`
        select c.conrelid::regclass::text as tabela, a.attname as coluna
          from pg_constraint c
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
         where c.contype = 'f' and c.connamespace = 'public'::regnamespace
           and not exists (
             select 1 from pg_index i
              where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]
           )`),
    );
    expect(semIndice).toEqual([]);
  });
});

describe('RLS por condomínio (PRD §2.5, plano §6.1)', () => {
  it('toda tabela com condominio_id tem RLS e as duas políticas', async () => {
    const faltando = linhas<{ tabela: string }>(
      await banco.db.execute(sql`
        select c.relname as tabela
          from pg_class c
          join pg_attribute a on a.attrelid = c.oid and a.attname = 'condominio_id'
         where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
           and (not c.relrowsecurity
                or (select count(*) from pg_policy p where p.polrelid = c.oid) < 2)`),
    );
    expect(faltando).toEqual([]);
  });

  it('a aplicação só enxerga o condomínio do contexto', async () => {
    const ids = await comCondominio(
      banco.db,
      { condominioId: JARDIM, usuarioId: CARLOS },
      async (tx) => {
        const us = await tx.select({ c: schema.unidades.condominioId }).from(schema.unidades);
        const cs = await tx.select({ id: schema.condominios.id }).from(schema.condominios);
        return { unidades: new Set(us.map((u) => u.c)), condominios: cs.map((c) => c.id) };
      },
    );
    expect([...ids.unidades]).toEqual([JARDIM]);
    expect(ids.condominios).toEqual([JARDIM]);
  });

  it('a aplicação não grava em outro condomínio', async () => {
    await expect(
      comCondominio(banco.db, { condominioId: JARDIM, usuarioId: CARLOS }, (tx) =>
        tx.insert(schema.blocos).values({ condominioId: AURORA, nome: 'Invasor' }),
      ),
    ).rejects.toThrow();
  });

  it('sem contexto, a aplicação não vê nada', async () => {
    const n = await banco.db.transaction(async (tx) => {
      await tx.execute(sql`set local role kondify_aplicacao`);
      return (await tx.select({ id: schema.unidades.id }).from(schema.unidades)).length;
    });
    expect(n).toBe(0);
  });

  it('a aplicação não lê segredos de usuários', async () => {
    await expect(
      comCondominio(banco.db, { condominioId: JARDIM, usuarioId: CARLOS }, (tx) =>
        tx.execute(sql`select senha_hash from usuarios limit 1`),
      ),
    ).rejects.toThrow();
    await expect(
      comCondominio(banco.db, { condominioId: JARDIM, usuarioId: CARLOS }, (tx) =>
        tx.execute(sql`select token_hash from sessoes limit 1`),
      ),
    ).rejects.toThrow();
  });

  it('a plataforma enxerga todos os condomínios', async () => {
    const n = await comPlataforma(
      banco.db,
      async (tx) =>
        (await tx.select({ id: schema.condominios.id }).from(schema.condominios)).length,
    );
    expect(n).toBe(2);
  });

  it('recusa contexto com id malformado', async () => {
    await expect(
      comCondominio(banco.db, { condominioId: "x' or 1=1", usuarioId: null }, async () => 1),
    ).rejects.toThrow('inválido');
    await expect(
      comCondominio(banco.db, { condominioId: JARDIM, usuarioId: 'x' }, async () => 1),
    ).rejects.toThrow('inválido');
  });
});

describe('lançamento imutável e mês fechado (PRD §2.4)', () => {
  it('não permite editar nem apagar lançamento, nem como dono', async () => {
    await expect(
      banco.db.execute(sql`update lancamentos set valor_centavos = 1`),
    ).rejects.toThrow();
    await expect(banco.db.execute(sql`delete from lancamentos`)).rejects.toThrow();
  });

  it('mês fechado recusa lançamento com data dele', async () => {
    const conta = idFixo('conta:aurora:corrente');
    const plano = idFixo('plano:aurora:2.8');
    await banco.db
      .insert(schema.competencias)
      .values({ condominioId: AURORA, mes: '2026-10', status: 'fechada' });
    await expect(
      banco.db.insert(schema.lancamentos).values({
        condominioId: AURORA,
        contaFinanceiraId: conta,
        planoContaId: plano,
        tipo: 'despesa',
        valorCentavos: 100,
        data: '2026-10-15',
        historico: 'retroativo',
      }),
    ).rejects.toThrow();
    await banco.db.insert(schema.lancamentos).values({
      condominioId: AURORA,
      contaFinanceiraId: conta,
      planoContaId: plano,
      tipo: 'despesa',
      valorCentavos: 100,
      data: '2026-11-15',
      historico: 'mês aberto',
    });
  });
});

describe('dataSql', () => {
  it('converte para ISO e recusa data inválida', () => {
    expect(dataSql(new Date('2026-11-29T12:00:00Z'))).toBe('2026-11-29T12:00:00.000Z');
    expect(() => dataSql(new Date('x'))).toThrow('Data inválida');
  });
});
