/** Contas, plano de contas, fornecedores, competências e lançamentos imutáveis (PRD §2.4, §7.1). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comCondominio, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import type { NomeRota } from '@kondify/shared/api';
import { lancar, travarFinanceiro } from '../src/servicos/financeiroBase.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

const CONTA = idFixo('conta:jardim:corrente');
const TAXA = idFixo('plano:jardim:1.1');
const LIMPEZA = idFixo('plano:jardim:2.8');
const FORNECEDOR = idFixo('fornecedor:jardim:limpeza');
const DESPESA = idFixo('lanc:jardim:limpeza:2026-11');
const COBRANCA_PAGA = idFixo('cobranca:jardim:2026-11:0');
const OUTRA_PAGA = idFixo('cobranca:jardim:2026-11:1');

let amb: Ambiente;
let carlos: string;
let carlosSemReauth: string;
let marta: string;
let julia: string;

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  for (const id of [ID.carlos, ID.marta]) await ativarTotp(amb, id);
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true });
  carlosSemReauth = await sessaoDe(amb, ID.carlos, { doisFatores: true });
  marta = await sessaoDe(amb, ID.marta, { doisFatores: true });
  julia = await sessaoDe(amb, ID.julia);
});
afterAll(async () => {
  await amb.fechar();
});

const jardim = (nome: NomeRota, cookie: string, c: Chamada = {}) =>
  amb.chamar(nome, { cookie, condominio: ID.jardim, ...c });
const noJardim = <T>(fn: Parameters<typeof comCondominio<T>>[2]) =>
  comCondominio(amb.banco.db, { condominioId: ID.jardim, usuarioId: null }, fn);

const lancamento = (extra: Record<string, unknown> = {}) => ({
  contaFinanceiraId: CONTA,
  planoContaId: LIMPEZA,
  tipo: 'despesa',
  valorCentavos: 12_345,
  data: '2026-11-18',
  historico: 'Material de limpeza',
  fornecedorId: FORNECEDOR,
  ...extra,
});

const saldo = async () => {
  const r = await jardim('contasFinanceirasListar', marta);
  expect(r.statusCode, r.body).toBe(200);
  return (r.json().itens as { id: string; saldoCentavos: number }[]).find((c) => c.id === CONTA)!
    .saldoCentavos;
};
const estornar = (id: string, cookie = carlos) =>
  jardim('lancamentoEstornar', cookie, { params: { id }, corpo: { justificativa: 'Engano' } });

describe('cadastros', () => {
  it('conta financeira: cria, atualiza sem mexer no saldo; inativa não recebe lançamento', async () => {
    const r = await jardim('contaFinanceiraCriar', carlos, {
      corpo: { nome: 'Caixa pequeno', tipo: 'caixa' },
    });
    expect(r.json(), r.body).toMatchObject({ saldoCentavos: 0, ativa: true });
    const params = { id: r.json().id as string };
    const inativa = await jardim('contaFinanceiraAtualizar', carlos, {
      params,
      corpo: { ativa: false, saldoCentavos: 999 },
    });
    expect(inativa.json()).toMatchObject({ nome: 'Caixa pequeno', saldoCentavos: 0, ativa: false });
    const recusado = await jardim('lancamentoCriar', carlos, {
      corpo: lancamento({ contaFinanceiraId: params.id }),
    });
    expect(recusado.json().campos).toHaveProperty('contaFinanceiraId');
    expect((await jardim('contaFinanceiraCriar', marta, { corpo: {} })).statusCode).toBe(403);
    expect((await jardim('contasFinanceirasListar', julia)).statusCode).toBe(403);
  });

  it('plano de contas: ordem natural, grupo coerente e código padrão protegido', async () => {
    const lista = (await jardim('planoContasListar', marta)).json().itens as { codigo: string }[];
    expect(lista.map((p) => p.codigo).slice(7, 10)).toEqual(['2', '2.1', '2.2']);
    expect(lista.at(-1)!.codigo).toBe('2.14');
    const nova = { codigo: '2.8.1', nome: 'Produtos', natureza: 'despesa', paiId: LIMPEZA };
    const r = await jardim('planoContaCriar', carlos, { corpo: nova });
    expect(r.statusCode, r.body).toBe(200);
    expect((await jardim('planoContaCriar', carlos, { corpo: nova })).statusCode).toBe(409);
    for (const corpo of [
      { ...nova, codigo: '2.9.1' },
      { ...nova, codigo: '2.8.2', natureza: 'receita' },
      { ...nova, codigo: '2.8.2', paiId: idFixo('plano:aurora:2.8') },
    ])
      expect((await jardim('planoContaCriar', carlos, { corpo })).statusCode).toBe(400);
    const mudar = (corpo: unknown) =>
      jardim('planoContaAtualizar', carlos, { params: { id: TAXA }, corpo });
    expect((await mudar({ codigo: '1.99' })).statusCode).toBe(409);
    expect((await mudar({ natureza: 'despesa' })).statusCode).toBe(409);
    expect((await mudar({ nome: 'Taxa condominial' })).json()).toMatchObject({
      codigo: '1.1',
      nome: 'Taxa condominial',
      ativo: true,
    });
  });

  it('fornecedores: pagina por nome, busca e nunca audita o documento', async () => {
    const documento = '52998224725';
    const r = await jardim('fornecedorCriar', carlos, {
      corpo: { nome: 'Ana Pintora', documento },
    });
    expect(r.statusCode, r.body).toBe(200);
    const repetido = await jardim('fornecedorCriar', carlos, { corpo: { nome: 'X', documento } });
    expect(repetido.statusCode).toBe(409);
    const p1 = (await jardim('fornecedoresListar', marta, { query: { limite: '1' } })).json();
    const p2 = (
      await jardim('fornecedoresListar', marta, {
        query: { limite: '1', cursor: p1.proximoCursor },
      })
    ).json();
    expect([p1.itens[0].nome, p2.itens[0].nome]).toEqual(['Ana Pintora', 'Limpeza Fictícia Ltda']);
    expect(p2.proximoCursor).toBeNull();
    const busca = await jardim('fornecedoresListar', marta, { query: { busca: '529.982.247-25' } });
    expect(busca.json().itens).toHaveLength(1);
    for (const cursor of ['lixo', idFixo('fornecedor:aurora:limpeza')])
      expect((await jardim('fornecedoresListar', marta, { query: { cursor } })).statusCode).toBe(
        400,
      );
    const linhas = await noJardim((tx) =>
      tx.select().from(schema.auditoria).where(eq(schema.auditoria.entidade, 'fornecedor')),
    );
    expect(linhas.length).toBeGreaterThan(0);
    expect(JSON.stringify(linhas)).not.toContain(documento);
  });
});

describe('lançamentos', () => {
  it('cria e move o saldo; só aceita referências do próprio condomínio e coerentes', async () => {
    const antes = await saldo();
    const r = await jardim('lancamentoCriar', carlos, { corpo: lancamento() });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ planoContaNome: 'Limpeza', estornadoPor: null });
    expect(await saldo()).toBe(antes - 12_345);

    for (const extra of [
      { contaFinanceiraId: idFixo('conta:aurora:corrente') },
      { planoContaId: idFixo('plano:aurora:2.8') },
      { fornecedorId: idFixo('fornecedor:aurora:limpeza') },
      { documentoArquivoId: ID.aurora },
      { planoContaId: TAXA },
      { data: '2026-11-21' },
      { valorCentavos: 10.5 },
    ]) {
      const ruim = await jardim('lancamentoCriar', carlos, { corpo: lancamento(extra) });
      expect(ruim.statusCode, JSON.stringify(extra)).toBe(400);
    }
    expect(await saldo()).toBe(antes - 12_345);
    expect((await jardim('lancamentoCriar', marta, { corpo: lancamento() })).statusCode).toBe(403);
    const alheio = { id: idFixo('lanc:aurora:limpeza:2026-11') };
    expect((await jardim('lancamentoObter', carlos, { params: alheio })).statusCode).toBe(404);
    expect((await estornar(alheio.id)).statusCode).toBe(404);
  });

  it('estorno pede reautenticação, gera o oposto com a data de hoje e só acontece uma vez', async () => {
    const antes = await saldo();
    expect((await estornar(DESPESA, carlosSemReauth)).json().codigo).toBe('reautenticar');
    const tentativas = await Promise.all([estornar(DESPESA), estornar(DESPESA)]);
    expect(tentativas.map((t) => t.statusCode).sort()).toEqual([200, 409]);
    const feito = tentativas.find((t) => t.statusCode === 200)!.json();
    expect(feito).toMatchObject({
      tipo: 'receita',
      valorCentavos: 180_000,
      data: '2026-11-20',
      estornoDe: DESPESA,
    });
    expect(await saldo()).toBe(antes + 180_000);
    const original = (await jardim('lancamentoObter', carlos, { params: { id: DESPESA } })).json();
    expect(original).toMatchObject({ valorCentavos: 180_000, estornadoPor: feito.id });
    expect((await estornar(feito.id)).json().codigo).toBe('estado_invalido');
  });

  it('estornar a baixa reabre só aquela cobrança', async () => {
    const r = await estornar(idFixo(`lanc:${COBRANCA_PAGA}`));
    expect(r.statusCode, r.body).toBe(200);
    const linhas = await noJardim((tx) =>
      tx.select().from(schema.cobrancas).where(eq(schema.cobrancas.competencia, '2026-11')),
    );
    const por = (id: string) => linhas.find((l) => l.id === id)!;
    expect(por(COBRANCA_PAGA)).toMatchObject({
      status: 'registrada',
      pagoEm: null,
      valorPagoCentavos: null,
    });
    expect(por(OUTRA_PAGA)).toMatchObject({ status: 'paga', valorPagoCentavos: 110_000 });
  });

  it('mês fechado recusa lançamento nele e nos anteriores; o estorno sai com a data de hoje', async () => {
    amb.relogio.definir('2026-12-03T12:00:00-03:00');
    const r = await jardim('lancamentoCriar', await sindico(), { corpo: lancamento() });
    await noJardim((tx) =>
      tx
        .update(schema.competencias)
        .set({ status: 'fechada' })
        .where(and(eq(schema.competencias.mes, '2026-11'))),
    );
    for (const data of ['2026-11-30', '2026-10-31']) {
      const recusado = await jardim('lancamentoCriar', await sindico(), {
        corpo: lancamento({ data }),
      });
      expect(recusado.json().codigo, data).toBe('mes_fechado');
    }
    const e = await estornar(r.json().id, await sindico());
    expect(e.json(), e.body).toMatchObject({ data: '2026-12-03', tipo: 'receita' });
    const meses = (await jardim('competenciasListar', await sindico())).json().itens as {
      mes: string;
      status: string;
    }[];
    expect(meses.map((m) => [m.mes, m.status])).toEqual([
      ['2026-12', 'aberta'],
      ['2026-11', 'fechada'],
    ]);
  });

  it('o serviço recusa transação que não está no contexto do condomínio', async () => {
    await expect(noJardim((tx) => travarFinanceiro(tx, ID.aurora, 'exclusiva'))).rejects.toThrow(
      /contexto/,
    );
    await expect(noJardim((tx) => lancar(tx, ID.aurora, [], amb.relogio.agora()))).rejects.toThrow(
      /contexto/,
    );
  });
});

const sindico = () => sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true });
