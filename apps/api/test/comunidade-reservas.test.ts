/** Áreas comuns e reservas (PRD §10.2, §19). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { ID } from './ajuda.js';
import {
  ANTONIA,
  DA_JULIA,
  DA_MARTA,
  DO_LUCAS,
  DO_PEDRO,
  criarComunidade,
  idDe,
  type Comunidade,
} from './comunidade-ajuda.js';

const { auditoria, cobrancaItens, cobrancas, reservas } = schema;
/** 20/11/2026, sexta-feira. */
const HOJE = '2026-11-20T12:00:00-03:00';
const AREA_AURORA = idFixo('area:aurora:salao');

let c: Comunidade;
let areaId: string;
beforeAll(async () => {
  c = await criarComunidade();
});
afterAll(async () => {
  await c.amb.fechar();
});

const REGRAS = {
  antecedenciaMinimaHoras: 24,
  antecedenciaMaximaDias: 30,
  duracaoMaximaHoras: 6,
  limitePorUnidadeMes: 0,
  prazoCancelamentoHoras: 48,
};
const novaArea = async (extra: Record<string, unknown> = {}) =>
  (await c.ok('areaCriar', 'carlos', { corpo: { nome: 'Churrasqueira', ...REGRAS, ...extra } })).id;

/** Cada teste usa a própria área, para as reservas de um não atrapalharem o outro. */
beforeEach(async () => {
  await c.irPara(HOJE);
  areaId = await novaArea();
});

type Pessoa = Parameters<typeof idDe>[0];
const UNIDADE: Partial<Record<Pessoa, string>> = {
  julia: DA_JULIA,
  pedro: DO_PEDRO,
  marta: DA_MARTA,
};
const corpoDe = (quem: Pessoa, inicio: string, fim: string, extra = {}) => ({
  corpo: {
    areaId,
    unidadeId: UNIDADE[quem],
    inicio: `${inicio}:00-03:00`,
    fim: `${fim}:00-03:00`,
    aceiteTermo: true,
    ...extra,
  },
});
const tentar = (quem: Pessoa, inicio: string, fim: string, extra = {}) =>
  c.status('reservaCriar', quem, corpoDe(quem, inicio, fim, extra));
const reservar = (quem: Pessoa, inicio: string, fim: string, extra = {}) =>
  c.ok('reservaCriar', quem, corpoDe(quem, inicio, fim, extra));

describe('áreas', () => {
  it('só síndico e subsíndico criam; mudar uma regra mantém as outras', async () => {
    const corpo = { nome: 'x' };
    for (const p of ['antonia', 'marta', 'rafael', 'julia', 'antonio'] as const)
      expect(await c.status('areaCriar', p, { corpo })).toBe(403);
    const params = { id: areaId };
    const a = await c.ok('areaAtualizar', 'carlos', { params, corpo: { taxaCentavos: 100 } });
    expect(a).toMatchObject({ ...REGRAS, taxaCentavos: 100, nome: 'Churrasqueira', ativa: true });
    await c.ok('areaAtualizar', 'carlos', { params, corpo: { ativa: false } });
    const ve = async (p: Pessoa) =>
      (await c.ok('areasListar', p)).itens.some((x) => x.id === areaId);
    expect([await ve('carlos'), await ve('julia')]).toEqual([true, false]);
    expect(await tentar('julia', '2026-11-25T10:00', '2026-11-25T12:00')).toBe(400);
    expect(await c.status('areaAtualizar', 'carlos', { params: { id: AREA_AURORA }, corpo })).toBe(
      404,
    );
  });

  it('a área do seed (regras parciais) usa os padrões', async () => {
    const salao = (await c.ok('areasListar', 'julia')).itens.find(
      (a) => a.id === idFixo('area:jardim:salao'),
    );
    expect(salao).toMatchObject({ antecedenciaMinimaHoras: 48, duracaoMaximaHoras: 6 });
  });
});

describe('regras', () => {
  it('antecedência e duração, nos limites exatos', async () => {
    expect(await tentar('julia', '2026-11-21T11:59', '2026-11-21T13:00')).toBe(400);
    expect(await tentar('julia', '2026-11-21T12:00', '2026-11-21T13:00')).toBe(200);
    expect(await tentar('julia', '2026-11-22T10:00', '2026-11-22T16:01')).toBe(400);
    expect(await tentar('julia', '2026-11-22T10:00', '2026-11-22T16:00')).toBe(200);
    expect(await tentar('julia', '2026-11-23T10:00', '2026-11-23T10:00')).toBe(400);
    expect(await tentar('julia', '2026-11-19T10:00', '2026-11-19T11:00')).toBe(400);
    // Máximo de 30 dias: conta o dia em São Paulo (23h30 de 20/12 já é 21/12 em UTC).
    expect(await tentar('julia', '2026-12-20T23:30', '2026-12-21T01:00')).toBe(200);
    expect(await tentar('julia', '2026-12-21T01:00', '2026-12-21T02:00')).toBe(400);
  });

  it('o limite por unidade vira junto com o mês em São Paulo', async () => {
    areaId = await novaArea({ limitePorUnidadeMes: 1 });
    expect(await tentar('julia', '2026-11-25T10:00', '2026-11-25T11:00')).toBe(200);
    // 30/11 às 22h em São Paulo já é dezembro em UTC, mas conta em novembro.
    expect(await tentar('julia', '2026-11-30T22:00', '2026-11-30T23:00')).toBe(409);
    expect(await tentar('pedro', '2026-11-30T22:00', '2026-11-30T23:00')).toBe(200);
    expect(await tentar('julia', '2026-12-01T00:00', '2026-12-01T01:00')).toBe(200);
    expect(await tentar('julia', '2026-12-10T10:00', '2026-12-10T11:00')).toBe(409);
  });

  it('cancelar libera o limite e o horário', async () => {
    areaId = await novaArea({ limitePorUnidadeMes: 1 });
    const r = await reservar('julia', '2026-11-25T10:00', '2026-11-25T11:00');
    await c.ok('reservaCancelar', 'julia', { params: { id: r.id } });
    expect(await tentar('julia', '2026-11-25T10:00', '2026-11-25T11:00')).toBe(200);
  });

  it('bloqueia a unidade em atraso só quando a área manda', async () => {
    // No seed, a Júlia tem cobrança vencida e a Marta está em dia.
    expect(await tentar('julia', '2026-11-25T10:00', '2026-11-25T11:00')).toBe(200);
    areaId = await novaArea({ bloquearInadimplente: true });
    expect(await tentar('julia', '2026-11-25T10:00', '2026-11-25T11:00')).toBe(409);
    expect(await tentar('marta', '2026-11-25T10:00', '2026-11-25T11:00')).toBe(200);
    // A gestão reserva pela unidade, com as mesmas regras.
    const pela = (unidadeId: string) =>
      tentar('antonia', '2026-11-26T10:00', '2026-11-26T11:00', { unidadeId });
    expect(await pela(DA_JULIA)).toBe(409);
    expect(await pela(DA_MARTA)).toBe(200);
  });

  it('recusa unidade alheia, área e unidade do outro condomínio e quem não pode reservar', async () => {
    const horario = ['2026-11-25T10:00', '2026-11-25T11:00'] as const;
    expect(await tentar('julia', ...horario, { unidadeId: DO_PEDRO })).toBe(403);
    expect(await tentar('marta', ...horario, { unidadeId: DO_PEDRO })).toBe(403);
    expect(await tentar('carlos', ...horario, { unidadeId: DO_LUCAS })).toBe(400);
    expect(await tentar('julia', ...horario, { areaId: AREA_AURORA })).toBe(400);
    expect(await tentar('julia', ...horario, { aceiteTermo: false })).toBe(400);
    for (const p of ['antonio', 'rafael'] as const)
      expect(await tentar(p, ...horario, { unidadeId: DO_PEDRO })).toBe(403);
  });
});

describe('ocupação', () => {
  it('recusa qualquer sobreposição e aceita horários encostados', async () => {
    await reservar('julia', '2026-11-25T10:00', '2026-11-25T14:00');
    for (const [inicio, fim] of [
      ['10:00', '14:00'],
      ['09:00', '10:01'],
      ['13:59', '15:00'],
      ['11:00', '12:00'],
      ['09:00', '15:00'],
    ])
      expect(await tentar('pedro', `2026-11-25T${inicio}`, `2026-11-25T${fim}`)).toBe(409);
    expect(await tentar('pedro', '2026-11-25T08:00', '2026-11-25T10:00')).toBe(200);
    expect(await tentar('pedro', '2026-11-25T14:00', '2026-11-25T15:00')).toBe(200);
  });

  it('pedidos simultâneos: só um fica com o horário', async () => {
    const r = await Promise.all(
      (['julia', 'pedro', 'marta', 'julia', 'pedro', 'marta'] as const).map((p) =>
        tentar(p, '2026-11-25T10:00', '2026-11-25T12:00'),
      ),
    );
    expect(r.sort()).toEqual([200, 409, 409, 409, 409, 409]);
    const total = await c.noJardim((tx) => tx.$count(reservas, eq(reservas.areaId, areaId)));
    expect(total).toBe(1);
  });

  it('pedidos simultâneos em horários diferentes respeitam o limite da unidade', async () => {
    areaId = await novaArea({ limitePorUnidadeMes: 1 });
    const r = await Promise.all(
      ['24', '25', '26', '27'].map((dia) =>
        tentar('julia', `2026-11-${dia}T10:00`, `2026-11-${dia}T11:00`),
      ),
    );
    expect(r.sort()).toEqual([200, 409, 409, 409]);
  });

  it('o vizinho vê só a ocupação; o porteiro vê a unidade, sem valores', async () => {
    areaId = await novaArea({ taxaCentavos: 5_000, aprovacaoManual: true });
    const r = await reservar('julia', '2026-11-25T10:00', '2026-11-25T11:00');
    const ver = async (p: Pessoa) =>
      (await c.ok('reservasListar', p, { query: { areaId } })).itens.find((x) => x.id === r.id);
    const vizinho = await ver('pedro');
    expect(vizinho).toMatchObject({ unidadeRotulo: 'Ocupado', taxaCentavos: 0, cobrancaId: null });
    expect(vizinho!.unidadeId).not.toBe(DA_JULIA);
    expect(await ver('antonio')).toMatchObject({ unidadeId: DA_JULIA, taxaCentavos: 0 });
    for (const p of ['julia', 'carlos', 'marta'] as const)
      expect(await ver(p)).toMatchObject({ unidadeId: DA_JULIA, taxaCentavos: 5_000 });
    expect((await c.ok('reservasListar', 'lucas')).itens).toEqual([]);

    await c.ok('reservaRecusar', 'carlos', { params: { id: r.id }, corpo: {} });
    expect(await ver('pedro')).toBeUndefined();
    expect(await ver('julia')).toMatchObject({ status: 'recusada' });
  });

  it('filtra pelo dia em São Paulo', async () => {
    const r = await reservar('julia', '2026-11-30T22:00', '2026-11-30T23:30');
    const noDia = async (dia: string) =>
      (await c.ok('reservasListar', 'julia', { query: { areaId, de: dia, ate: dia } })).itens.map(
        (x) => x.id,
      );
    expect(await noDia('2026-11-30')).toEqual([r.id]);
    expect(await noDia('2026-12-01')).toEqual([]);
  });
});

describe('aprovação e cancelamento', () => {
  it('a aprovação manual avisa a gestão e depois quem pediu, e só vale uma vez', async () => {
    areaId = await novaArea({ aprovacaoManual: true });
    const r = await reservar('julia', '2026-11-25T10:00', '2026-11-25T11:00');
    expect(r.status).toBe('pendente');
    const gestao = await c.avisos(`reserva:${r.id}`);
    expect(gestao.map((a) => a.payload.usuarioId).sort()).toEqual([ANTONIA, ID.carlos].sort());
    const params = { id: r.id };
    for (const p of ['julia', 'marta', 'antonio'] as const)
      expect(await c.status('reservaAprovar', p, { params, corpo: {} })).toBe(403);
    expect(await c.status('reservaAprovar', 'beatriz', { params, corpo: {} })).toBe(404);
    const decisoes = await Promise.all([
      c.status('reservaAprovar', 'carlos', { params, corpo: {} }),
      c.status('reservaRecusar', 'antonia', { params, corpo: { motivo: 'Obra' } }),
    ]);
    expect(decisoes.sort()).toEqual([200, 409]);
    const avisos = await c.avisos(`reserva-decisao:${r.id}`);
    expect(avisos.map((a) => a.payload.usuarioId)).toEqual([ID.julia]);
    const registros = await c.noJardim((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.entidadeId, r.id)),
    );
    expect(registros).toHaveLength(2);
  });

  it('não aprova depois que o horário começou', async () => {
    areaId = await novaArea({ aprovacaoManual: true });
    const r = await reservar('julia', '2026-11-25T10:00', '2026-11-25T11:00');
    await c.irPara('2026-11-25T10:00:00-03:00');
    const params = { id: r.id };
    expect(await c.status('reservaAprovar', 'carlos', { params, corpo: {} })).toBe(409);
    expect(await c.status('reservaRecusar', 'carlos', { params, corpo: {} })).toBe(200);
  });

  it('o morador cancela só as da unidade e dentro do prazo; a gestão, até o início', async () => {
    const r = await reservar('julia', '2026-11-25T10:00', '2026-11-25T11:00');
    const cancelar = (p: Pessoa) => c.status('reservaCancelar', p, { params: { id: r.id } });
    expect([await cancelar('pedro'), await cancelar('marta'), await cancelar('lucas')]).toEqual([
      404, 404, 404,
    ]);
    await c.irPara('2026-11-23T10:00:01-03:00');
    expect(await cancelar('julia')).toBe(409);
    expect(await cancelar('antonia')).toBe(200);
    expect(await cancelar('antonia')).toBe(409);
    expect((await c.avisos(`reserva-cancelada:${r.id}`)).map((a) => a.payload.usuarioId)).toEqual([
      ID.julia,
    ]);

    const outra = await reservar('julia', '2026-11-28T10:00', '2026-11-28T11:00');
    await c.irPara('2026-11-26T10:00:00-03:00');
    expect(await c.status('reservaCancelar', 'julia', { params: { id: outra.id } })).toBe(200);
  });
});

it('a taxa entra uma única vez na próxima cobrança; pendente e cancelada não entram', async () => {
  areaId = await novaArea({ taxaCentavos: 7_500 });
  const paga = await reservar('pedro', '2026-11-28T10:00', '2026-11-28T11:00');
  const cancelada = await reservar('pedro', '2026-11-29T10:00', '2026-11-29T11:00');
  await c.ok('reservaCancelar', 'pedro', { params: { id: cancelada.id } });
  // Mudar a taxa depois não altera a reserva já feita.
  await c.ok('areaAtualizar', 'carlos', {
    params: { id: areaId },
    corpo: { taxaCentavos: 9_900, aprovacaoManual: true },
  });
  const pendente = await reservar('pedro', '2026-12-01T10:00', '2026-12-01T11:00');

  for (const competencia of ['2026-12', '2026-12', '2027-01'])
    await c.ok('cobrancasLote', 'carlos', { corpo: { competencia } });
  const itens = () =>
    c.noJardim((tx) =>
      tx
        .select({
          referencia: cobrancaItens.referenciaId,
          valor: cobrancaItens.valorCentavos,
          competencia: cobrancas.competencia,
        })
        .from(cobrancaItens)
        .innerJoin(cobrancas, eq(cobrancas.id, cobrancaItens.cobrancaId))
        .where(and(eq(cobrancaItens.tipo, 'reserva'), eq(cobrancas.unidadeId, DO_PEDRO))),
    );
  const primeira = { referencia: paga.id, valor: 7_500, competencia: '2026-12' };
  expect(await itens()).toEqual([primeira]);

  // Já cobrada: o morador não cancela; a gestão libera o horário, e a taxa não é cobrada de novo.
  expect(await c.status('reservaCancelar', 'pedro', { params: { id: paga.id } })).toBe(409);
  await c.ok('reservaCancelar', 'carlos', { params: { id: paga.id } });
  await c.ok('reservaAprovar', 'carlos', { params: { id: pendente.id }, corpo: {} });
  for (const competencia of ['2027-01', '2027-02'])
    await c.ok('cobrancasLote', 'carlos', { corpo: { competencia } });
  expect(await itens()).toEqual([
    primeira,
    { referencia: pendente.id, valor: 9_900, competencia: '2027-02' },
  ]);
});
