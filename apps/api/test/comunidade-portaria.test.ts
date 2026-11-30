/** Portaria (PRD §5.4, §10.5, §19): encomendas, visitantes com QR e livro. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { ID } from './ajuda.js';
import {
  DA_JULIA,
  DA_MARTA,
  DO_LUCAS,
  DO_PEDRO,
  criarComunidade,
  type Comunidade,
  type Pessoa,
} from './comunidade-ajuda.js';

const { auditoria, convitesVisitante, jobs, membros, notificacoes } = schema;
const HOJE = '2026-11-20T12:00:00-03:00';

let c: Comunidade;
beforeAll(async () => {
  c = await criarComunidade();
});
afterAll(async () => {
  await c.amb.fechar();
});
beforeEach(() => c.irPara(HOJE));

describe('encomendas', () => {
  const registrarEncomenda = (extra: Record<string, unknown> = {}) =>
    c.ok('encomendaCriar', 'antonio', {
      corpo: { unidadeId: DA_JULIA, transportadora: 'Correios', descricao: 'Caixa', ...extra },
    });

  it('avisa uma vez cada morador ativo da unidade e mais ninguém', async () => {
    // Na unidade da Júlia: o Pedro (que também mora na 202), e a Marta, inativa.
    const vinculo = { condominioId: ID.jardim, unidadeId: DA_JULIA, subtipo: 'inquilino' };
    const extras = await c.noJardim((tx) =>
      tx
        .insert(membros)
        .values([
          { ...vinculo, usuarioId: ID.pedro, papel: 'morador' },
          { ...vinculo, usuarioId: ID.marta, papel: 'morador', ativo: false },
        ])
        .returning({ id: membros.id }),
    );
    const e = await registrarEncomenda();
    const avisos = await c.avisos(`encomenda:${e.id}`);
    expect(avisos.map((a) => a.payload.usuarioId).sort()).toEqual([ID.julia, ID.pedro].sort());
    expect(avisos[0]).toMatchObject({
      tipo: 'notificacao.enviar',
      condominioId: ID.jardim,
      payload: { categoria: 'encomenda' },
    });
    expect(JSON.stringify(avisos)).not.toMatch(/Correios|Caixa/);
    await c.noJardim(async (tx) => {
      for (const { id } of extras) await tx.delete(membros).where(eq(membros.id, id));
    });
    expect((await c.avisos(`encomenda:${(await registrarEncomenda()).id}`)).length).toBe(1);
    const semMorador = await registrarEncomenda({ unidadeId: DA_MARTA });
    await c.desativarMembro(ID.marta, false);
    const vazia = await registrarEncomenda({ unidadeId: DA_MARTA });
    await c.desativarMembro(ID.marta, true);
    expect(await c.avisos(`encomenda:${semMorador.id}`)).toHaveLength(1);
    expect(await c.avisos(`encomenda:${vazia.id}`)).toHaveLength(0);
    expect(await comPlataforma(c.amb.banco.db, (tx) => tx.$count(notificacoes))).toBe(0);
  });

  it('se o registro falhar, nenhum aviso fica na fila', async () => {
    const total = () => comPlataforma(c.amb.banco.db, (tx) => tx.$count(jobs));
    const antes = await total();
    const foto = await c.arquivo('antonio');
    for (const corpo of [
      { unidadeId: DO_LUCAS },
      { unidadeId: DA_JULIA, fotoArquivoId: foto },
      { unidadeId: DA_JULIA, fotoArquivoId: await c.arquivo('julia', 'image/png') },
    ])
      expect(await c.status('encomendaCriar', 'antonio', { corpo })).toBe(400);
    expect(await total()).toBe(antes);
  });

  it('o morador vê só as da unidade (e a foto); só a portaria registra e entrega', async () => {
    const foto = await c.arquivo('antonio', 'image/png');
    const e = await registrarEncomenda({ unidadeId: DO_PEDRO, fotoArquivoId: foto });
    const ve = async (p: Pessoa, query = {}) =>
      (await c.ok('encomendasListar', p, { query })).itens.some((x) => x.id === e.id);
    expect(await ve('pedro')).toBe(true);
    expect(await ve('antonio')).toBe(true);
    expect(await ve('julia')).toBe(false);
    expect(await ve('julia', { unidadeId: DO_PEDRO })).toBe(false);
    expect(await ve('marta')).toBe(false);
    expect(await ve('lucas')).toBe(false);
    expect(await c.status('encomendasListar', 'rafael')).toBe(403);
    const baixar = (p: Pessoa) => c.status('arquivoBaixar', p, { params: { id: foto } });
    expect(await baixar('pedro')).not.toBe(404);
    expect([await baixar('julia'), await baixar('lucas')]).toEqual([404, 404]);

    const retirar = (p: Pessoa) =>
      c.status('encomendaRetirar', p, { params: { id: e.id }, corpo: { retiradaPor: 'Pedro' } });
    expect([await retirar('pedro'), await retirar('marta')]).toEqual([403, 403]);
    expect(await retirar('beatriz')).toBe(404);
    expect((await Promise.all([retirar('antonio'), retirar('antonio')])).sort()).toEqual([
      200, 409,
    ]);
    const query = { status: 'retirada' };
    expect((await c.ok('encomendasListar', 'pedro', { query })).itens).toMatchObject([
      {
        id: e.id,
        status: 'retirada',
        retiradaPor: 'Pedro',
        retiradaEm: '2026-11-20T15:00:00.000Z',
      },
    ]);
    const corpo = { unidadeId: DO_PEDRO };
    expect(await c.status('encomendaCriar', 'pedro', { corpo })).toBe(403);
  });
});

describe('visitantes', () => {
  const autorizar = (quem: Pessoa = 'julia', extra: Record<string, unknown> = {}) =>
    c.ok('visitanteCriar', quem, {
      corpo: {
        unidadeId: DA_JULIA,
        nome: 'Fulano Visitante',
        tipo: 'visitante',
        documento: 'RG 1234',
        validoDe: '2026-11-20T10:00:00-03:00',
        validoAte: '2026-11-20T18:00:00-03:00',
        ...extra,
      },
    });
  const validar = (codigo: string, quem: Pessoa = 'antonio') =>
    c.chamar('visitanteValidar', quem, { corpo: { codigo } });

  it('o QR é aleatório, aparece só na criação e fica guardado como hash', async () => {
    const a = await autorizar();
    const b = await autorizar();
    expect(a.codigoConvite!.length).toBeGreaterThanOrEqual(43);
    expect(a.codigoConvite).not.toBe(b.codigoConvite);
    const convites = await c.noJardim((tx) => tx.select().from(convitesVisitante));
    const registros = await c.noJardim((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.entidade, 'visitante')),
    );
    const lista = await c.ok('visitantesListar', 'julia');
    for (const onde of [convites, registros, lista])
      expect(JSON.stringify(onde)).not.toContain(a.codigoConvite);
    expect(JSON.stringify(registros)).not.toMatch(/Fulano|1234/);
    expect(JSON.stringify(lista)).not.toContain('1234');
    expect(await autorizar('julia', { gerarConvite: false })).not.toHaveProperty('codigoConvite');
  });

  it('de várias leituras ao mesmo tempo, com ou sem QR, só uma entrada é aceita', async () => {
    const v = await autorizar();
    const r = await Promise.all([
      validar(v.codigoConvite!),
      validar(v.codigoConvite!),
      c.chamar('visitanteEntrada', 'antonio', { params: { id: v.id } }),
      validar(v.codigoConvite!, 'carlos'),
    ]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409, 409, 409]);
    const entradas = await c.noJardim((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.entidadeId, v.id)),
    );
    expect(entradas.filter((x) => x.acao === 'visitante.entrada')).toHaveLength(1);

    const params = { id: v.id };
    expect(await c.ok('visitanteSaida', 'antonio', { params })).toMatchObject({ status: 'saiu' });
    expect(await c.status('visitanteSaida', 'antonio', { params })).toBe(409);
    const depois = await validar(v.codigoConvite!);
    expect([depois.statusCode, depois.json().erro]).toEqual([
      409,
      'Esta autorização já foi usada.',
    ]);
  });

  it('recusa convite fora da janela, cancelado, desconhecido ou de outro condomínio', async () => {
    const futuro = await autorizar('julia', { validoDe: '2026-11-20T12:00:01-03:00' });
    expect((await validar(futuro.codigoConvite!)).statusCode).toBe(409);
    await c.irPara('2026-11-20T12:00:01-03:00');
    expect((await validar(futuro.codigoConvite!)).statusCode).toBe(200);

    const cancelado = await autorizar();
    await c.ok('visitanteCancelar', 'julia', { params: { id: cancelado.id } });
    const r = await validar(cancelado.codigoConvite!);
    expect([r.statusCode, r.json().erro]).toEqual([409, 'Esta autorização foi cancelada.']);
    expect(await c.status('visitanteEntrada', 'antonio', { params: { id: cancelado.id } })).toBe(
      409,
    );

    const valido = await autorizar();
    expect((await validar('x'.repeat(43))).statusCode).toBe(400);
    const alheio = await validar(valido.codigoConvite!, 'beatriz');
    expect([alheio.statusCode, alheio.json().codigo]).toEqual([400, 'codigo_invalido']);
    expect((await validar(valido.codigoConvite!, 'julia')).statusCode).toBe(403);

    // Vence exatamente na hora marcada.
    await c.irPara('2026-11-20T18:00:00-03:00');
    const vencido = await validar(valido.codigoConvite!);
    expect([vencido.statusCode, vencido.json().erro]).toEqual([409, 'Esta autorização venceu.']);
    const params = { id: valido.id };
    expect(await c.status('visitanteEntrada', 'antonio', { params })).toBe(409);
    expect(await c.status('visitanteCancelar', 'julia', { params })).toBe(409);
    const comStatus = async (status: string) =>
      (await c.ok('visitantesListar', 'julia', { query: { status } })).itens.some(
        (x) => x.id === valido.id,
      );
    expect(await comStatus('expirado')).toBe(true);
    expect(await comStatus('pre_autorizado')).toBe(false);
  });

  it('o morador só autoriza, vê e cancela nas próprias unidades', async () => {
    const v = await autorizar();
    const ve = async (p: Pessoa) =>
      (await c.ok('visitantesListar', p)).itens.some((x) => x.id === v.id);
    expect([await ve('julia'), await ve('antonio'), await ve('carlos')]).toEqual([
      true,
      true,
      true,
    ]);
    expect([await ve('pedro'), await ve('marta'), await ve('lucas')]).toEqual([
      false,
      false,
      false,
    ]);
    const params = { id: v.id };
    for (const p of ['pedro', 'marta', 'lucas'] as const)
      expect(await c.status('visitanteCancelar', p, { params })).toBe(404);
    for (const nome of ['visitanteEntrada', 'visitanteSaida'] as const) {
      expect(await c.status(nome, 'julia', { params })).toBe(403);
      expect(await c.status(nome, 'beatriz', { params })).toBe(404);
    }
    const criar = (quem: Pessoa, extra: object) =>
      c.status('visitanteCriar', quem, {
        corpo: {
          unidadeId: DA_JULIA,
          nome: 'x',
          tipo: 'visitante',
          validoDe: '2026-11-20T13:00:00-03:00',
          validoAte: '2026-11-20T14:00:00-03:00',
          ...extra,
        },
      });
    expect(await criar('pedro', {})).toBe(403);
    expect(await criar('antonio', { unidadeId: DO_LUCAS })).toBe(400);
    expect(await criar('antonio', { gerarConvite: false })).toBe(200);
    expect(await criar('julia', { validoAte: '2026-11-20T13:00:00-03:00' })).toBe(400);
    expect(
      await criar('julia', {
        validoDe: '2026-11-19T13:00:00-03:00',
        validoAte: '2026-11-20T11:00:00-03:00',
      }),
    ).toBe(400);
  });

  it('filtra pelo dia em São Paulo, na virada do mês', async () => {
    const v = await autorizar('julia', {
      validoDe: '2026-11-30T22:00:00-03:00',
      validoAte: '2026-11-30T23:30:00-03:00',
    });
    const noDia = async (dia: string) =>
      (await c.ok('visitantesListar', 'antonio', { query: { dia } })).itens.some(
        (x) => x.id === v.id,
      );
    expect([
      await noDia('2026-11-29'),
      await noDia('2026-11-30'),
      await noDia('2026-12-01'),
    ]).toEqual([false, true, false]);
  });
});

it('livro: a portaria escreve, o conselho lê e cada condomínio vê o seu', async () => {
  const l = await c.ok('livroPortariaCriar', 'antonio', { corpo: { texto: 'Portão com defeito' } });
  expect(l).toMatchObject({ autorNome: 'Antônio Porteiro', texto: 'Portão com defeito' });
  for (const p of ['antonio', 'carlos', 'antonia', 'marta'] as const)
    expect((await c.ok('livroPortariaListar', p)).itens.map((x) => x.id)).toEqual([l.id]);
  expect((await c.ok('livroPortariaListar', 'beatriz')).itens).toEqual([]);
  for (const p of ['julia', 'rafael'] as const)
    expect(await c.status('livroPortariaListar', p)).toBe(403);
  for (const p of ['julia', 'marta', 'rafael'] as const)
    expect(await c.status('livroPortariaCriar', p, { corpo: { texto: 'x' } })).toBe(403);
});

it('o porteiro não acessa dados financeiros, multas, manutenção nem contratos', async () => {
  for (const nome of [
    'cobrancasListar',
    'inadimplencia',
    'multasListar',
    'manutencaoListar',
    'contratosListar',
    'mCobrancas',
    'mTransparencia',
  ] as const)
    expect(await c.status(nome, 'antonio'), nome).toBe(403);
});
