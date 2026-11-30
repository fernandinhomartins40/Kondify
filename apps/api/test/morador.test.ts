/**
 * Início do morador (PRD §5.3): isolado por unidade e condomínio, com inquilino, várias unidades,
 * quem também é da gestão, comunicado agendado e assembleia só em sessão.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { ID } from './ajuda.js';
import {
  DA_JULIA,
  DA_MARTA,
  DO_LUCAS,
  DO_PEDRO,
  criarComunidade,
  idDe,
  type Comunidade,
  type Pessoa,
} from './comunidade-ajuda.js';

/** Cobranças do seed: registradas e vencidas em 10/11 para os índices 2 a 7. */
const cobranca = (cond: string, i: number) => idFixo(`cobranca:${cond}:2026-11:${i}`);
const ASSEMBLEIA = idFixo('assembleia:jardim:age-fachada');

let c: Comunidade;
beforeAll(async () => {
  c = await criarComunidade();
});
afterAll(() => c.amb.fechar());

const inicio = (quem: Pessoa) => c.ok('mInicio', quem);

const avisosDe = async (quem: Pessoa) => (await inicio(quem)).avisos.map((a) => a.titulo);

async function comunicado(
  titulo: string,
  extra: Partial<typeof schema.comunicados.$inferInsert> = {},
  condominioId = ID.jardim,
) {
  await c.noCondominio(condominioId, (tx) =>
    tx.insert(schema.comunicados).values({
      condominioId,
      titulo,
      corpo: 'Texto.',
      publico: 'todos',
      publicadoEm: new Date('2026-11-19T12:00:00Z'),
      criadoPor: condominioId === ID.jardim ? ID.carlos : ID.beatriz,
      ...extra,
    }),
  );
}

describe('GET /m', () => {
  beforeEach(() => c.irPara('2026-11-20T12:00:00-03:00'));

  it('mostra só a cobrança da unidade da pessoa, inclusive para o inquilino', async () => {
    const julia = await inicio('julia');
    expect(julia.proximaCobranca).toMatchObject({
      id: cobranca('jardim', 2),
      unidadeId: DA_JULIA,
      status: 'vencida',
    });
    // O valor com encargos vem do servidor, pela mesma regra da lista.
    const { itens } = await c.ok('mCobrancas', 'julia');
    expect(julia.proximaCobranca).toEqual(itens[0]);

    const pedro = await inicio('pedro');
    expect(pedro.proximaCobranca).toMatchObject({
      id: cobranca('jardim', 3),
      unidadeId: DO_PEDRO,
    });
    expect(JSON.stringify(pedro)).not.toContain(DA_JULIA);
  });

  it('sem cobrança aberta, devolve nulo (as pagas e os rascunhos não contam)', async () => {
    expect((await inicio('marta')).proximaCobranca).toBeNull();
    const id = crypto.randomUUID();
    const deMarta = {
      id,
      condominioId: ID.jardim,
      unidadeId: DA_MARTA,
      competencia: '2026-12',
      vencimento: '2026-12-10',
      valorCentavos: 100,
      status: 'rascunho',
    };
    await c.noJardim((tx) => tx.insert(schema.cobrancas).values(deMarta));
    expect((await inicio('marta')).proximaCobranca).toBeNull();
    await c.noJardim((tx) =>
      tx.update(schema.cobrancas).set({ status: 'emitida' }).where(eq(schema.cobrancas.id, id)),
    );
    expect((await inicio('marta')).proximaCobranca?.id).toBe(id);
  });

  it('com várias unidades, soma as encomendas e traz a cobrança mais antiga de todas', async () => {
    const encomenda = (unidadeId: string, status = 'aguardando') => ({
      condominioId: ID.jardim,
      unidadeId,
      status,
      registradaPor: ID.antonio,
      recebidaEm: new Date('2026-11-19T12:00:00Z'),
    });
    await c.noJardim((tx) =>
      tx
        .insert(schema.encomendas)
        .values([
          encomenda(DA_JULIA),
          encomenda(DA_JULIA, 'retirada'),
          encomenda(DO_PEDRO),
          encomenda(DO_PEDRO),
        ]),
    );
    expect((await inicio('julia')).encomendasPendentes).toBe(1);
    expect((await inicio('pedro')).encomendasPendentes).toBe(2);
    expect((await inicio('marta')).encomendasPendentes).toBe(0);

    const vinculo = {
      condominioId: ID.jardim,
      usuarioId: ID.julia,
      papel: 'morador',
      unidadeId: DO_PEDRO,
      subtipo: 'proprietario',
    };
    await c.noJardim((tx) => tx.insert(schema.membros).values(vinculo));
    await c.noJardim((tx) =>
      tx
        .update(schema.cobrancas)
        .set({ vencimento: '2026-11-05' })
        .where(eq(schema.cobrancas.id, cobranca('jardim', 3))),
    );
    const julia = await inicio('julia');
    expect(julia.encomendasPendentes).toBe(3);
    expect(julia.proximaCobranca?.unidadeId).toBe(DO_PEDRO);

    // O vínculo encerrado tira a unidade na hora.
    await c.noJardim((tx) =>
      tx
        .update(schema.membros)
        .set({ ativo: false })
        .where(
          and(eq(schema.membros.usuarioId, ID.julia), eq(schema.membros.unidadeId, DO_PEDRO)),
        ),
    );
    const depois = await inicio('julia');
    expect(depois.encomendasPendentes).toBe(1);
    expect(depois.proximaCobranca?.unidadeId).toBe(DA_JULIA);
  });

  it('avisos: só os publicados para a pessoa, e o agendado só na hora marcada', async () => {
    await comunicado('Só do Pedro', { publico: 'unidades', alvo: { unidadeIds: [DO_PEDRO] } });
    await comunicado('Só do conselho', { publico: 'papeis', alvo: { papeis: ['conselheiro'] } });
    await comunicado('Do Aurora', {}, ID.aurora);
    await comunicado('Agendado', {
      agendadoPara: new Date('2026-11-21T12:00:00Z'),
      publicadoEm: new Date('2026-11-21T12:00:00Z'),
    });
    expect(await avisosDe('julia')).toEqual(['Bem-vindos ao Kondify']);
    expect(await avisosDe('pedro')).toEqual(['Só do Pedro', 'Bem-vindos ao Kondify']);
    expect(await avisosDe('marta')).toEqual(['Só do conselho', 'Bem-vindos ao Kondify']);
    expect(await avisosDe('lucas')).toEqual(['Do Aurora', 'Bem-vindos ao Kondify']);

    await c.irPara('2026-11-21T09:00:00-03:00');
    expect(await avisosDe('julia')).toEqual(['Agendado', 'Bem-vindos ao Kondify']);
  });

  it('quem também é da gestão vê, aqui, só o que é da própria unidade', async () => {
    const vinculo = {
      condominioId: ID.jardim,
      usuarioId: idDe('antonia'),
      papel: 'morador',
      unidadeId: DA_MARTA,
      subtipo: 'proprietario',
    };
    await c.noJardim((tx) => tx.insert(schema.membros).values(vinculo));
    await comunicado('Futuro', {
      agendadoPara: new Date('2026-12-30T12:00:00Z'),
      publicadoEm: new Date('2026-12-30T12:00:00Z'),
    });
    const antonia = await inicio('antonia');
    expect(antonia.avisos.map((a) => a.titulo)).toEqual(['Bem-vindos ao Kondify']);
    expect(antonia.encomendasPendentes).toBe(0);
    expect(antonia.proximaCobranca?.unidadeId).toBe(DA_MARTA);
  });

  it('a assembleia aparece só durante a sessão e só no próprio condomínio', async () => {
    expect((await inicio('julia')).assembleiaAberta).toBeNull();
    for (const status of ['aberta', 'em_votacao']) {
      await c.noJardim((tx) =>
        tx.update(schema.assembleias).set({ status }).where(eq(schema.assembleias.id, ASSEMBLEIA)),
      );
      expect((await inicio('pedro')).assembleiaAberta).toEqual({
        id: ASSEMBLEIA,
        titulo: 'AGE: reforma da fachada',
      });
      expect((await inicio('lucas')).assembleiaAberta).toBeNull();
    }
  });

  it('isola os condomínios e recusa quem não é morador', async () => {
    const lucas = await inicio('lucas');
    expect(lucas.encomendasPendentes).toBe(0);
    expect(lucas.proximaCobranca?.unidadeId ?? DO_LUCAS).toBe(DO_LUCAS);
    expect(await c.status('mInicio', 'lucas', { condominio: ID.jardim })).toBe(403);
    expect(await c.status('mInicio', 'julia', { condominio: ID.aurora })).toBe(403);
    expect(await c.status('mInicio', 'antonio')).toBe(403);
    expect(await c.status('mInicio', 'carlos')).toBe(403);
    expect((await c.amb.chamar('mInicio', { condominio: ID.jardim })).statusCode).toBe(401);
  });
});
