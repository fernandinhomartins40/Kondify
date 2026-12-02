/** Inadimplência, nada consta, acordos e garantidora (PRD §7.7, §7.10 e §19). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { baixarCobranca, quebrarAcordos } from '../src/servicos/financeiroCobrancas.js';
import { montarBalancete } from '../src/servicos/financeiroBalancete.js';
import { ID, avisosNaFila } from './ajuda.js';
import {
  CONTA,
  cobrancaSeed,
  criarFinanceiro,
  unidadeId,
  type Cobranca,
  type Financeiro,
} from './financeiro-ajuda.js';

const { cobrancas } = schema;

let f: Financeiro;
beforeAll(async () => {
  f = await criarFinanceiro();
});
afterAll(async () => {
  await f.amb.fechar();
});

const pedido = (i: number, extra: Record<string, unknown> = {}) => ({
  unidadeId: unidadeId(i < 4 ? 0 : 1, ['101', '102', '201', '202'][i % 4]!),
  cobrancaIds: [cobrancaSeed(i)],
  entradaCentavos: 12_567,
  parcelas: 3,
  primeiroVencimento: '2026-12-10',
  ...extra,
});
const criar = (corpo: unknown) => f.chamar('acordoCriar', 'carlos', { corpo });
const cobranca = (id: string) => f.ok('cobrancaObter', 'carlos', { params: { id } });
const varias = (ids: string[]) => Promise.all(ids.map(cobranca));
const total = (lista: Cobranca[]) => lista.reduce((s, c) => s + c.valorCentavos, 0);
const pagar = async (id: string, valorPagoCentavos: number, pagoEm: string) =>
  f.ok('cobrancaBaixaManual', 'carlos', {
    params: { id },
    corpo: {
      pagoEm,
      valorPagoCentavos,
      contaFinanceiraId: CONTA,
      comprovanteArquivoId: await f.arquivo(),
    },
  });

describe('inadimplência e nada consta', () => {
  it('soma o valor atualizado por faixa e por unidade', async () => {
    const r = await f.ok('inadimplencia', 'rafael');
    // 6 cobranças de 1.100,00 vencidas há 10 dias: 22,00 de multa + 3,67 de juros cada.
    expect(r.totalCentavos).toBe(6 * 112_567);
    expect(r.aging).toEqual({ ate30: 6 * 112_567, de31a60: 0, de61a90: 0, acima90: 0 });
    expect(r.percentual).toBe(75);
    expect(r.unidades).toHaveLength(6);
    expect((await f.chamar('inadimplencia', 'julia')).statusCode).toBe(403);
  });

  it('só declara nada consta para quem não deve', async () => {
    const pedir = (id: string) => f.chamar('nadaConsta', 'carlos', { params: { id } });
    expect((await pedir(unidadeId(0, '201'))).json()).toMatchObject({
      nadaConsta: false,
      documentoId: null,
    });
    const limpa = (await pedir(unidadeId(0, '101'))).json();
    expect(limpa.nadaConsta).toBe(true);
    const [d] = await f.noJardim((tx) =>
      tx.select().from(schema.documentos).where(eq(schema.documentos.id, limpa.documentoId)),
    );
    expect(d).toMatchObject({ visibilidade: 'gestao', pasta: 'outros' });
    expect((await pedir(idFixo('unidade:aurora:-:11'))).statusCode).toBe(404);
    // No mesmo dia, a mesma declaração: nada de um PDF novo a cada consulta.
    expect((await pedir(unidadeId(0, '101'))).json().documentoId).toBe(limpa.documentoId);
  });
});

describe('acordos', () => {
  it('gera entrada e parcelas com a soma exata, marca as originais e não duplica', async () => {
    const simulado = await f.ok('acordoSimular', 'carlos', { corpo: pedido(2) });
    expect(simulado).toMatchObject({ totalAtualizadoCentavos: 112_567, entradaCentavos: 12_567 });
    expect((await cobranca(cobrancaSeed(2))).status).toBe('vencida');

    const r = await Promise.all([criar(pedido(2)), criar(pedido(2))]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    const acordo = r.find((x) => x.statusCode === 200)!.json();
    expect(acordo).toMatchObject({
      status: 'vigente',
      totalCentavos: 112_567,
      cobrancasOriginais: [cobrancaSeed(2)],
    });
    const parcelas = await varias(acordo.cobrancasAcordo);
    expect(parcelas.map((p) => [p.vencimento, p.valorCentavos, p.status])).toEqual([
      ['2026-12-10', 12_567, 'registrada'],
      ['2027-01-10', 33_334, 'registrada'],
      ['2027-02-10', 33_333, 'registrada'],
      ['2027-03-10', 33_333, 'registrada'],
    ]);
    expect(await cobranca(cobrancaSeed(2))).toMatchObject({
      status: 'em_acordo',
      acordoId: acordo.id,
    });
    // O morador da unidade é avisado uma vez, com o total e as parcelas só no e-mail.
    const avisos = await avisosNaFila(f.amb.banco, `acordo:${acordo.id}:`);
    expect(avisos.map((a) => a.usuarioId)).toEqual([ID.julia]);
    expect(avisos[0]).toMatchObject({ categoria: 'cobranca', titulo: 'Acordo registrado' });
    expect(avisos[0]!.corpoEmail).toContain('entrada e 3 parcelas');
    expect(avisos[0]!.corpoEmail).toMatch(/R\$\s1\.125,67/);
    const nada = await f.ok('nadaConsta', 'carlos', { params: { id: unidadeId(0, '201') } });
    expect(nada.nadaConsta).toBe(false);
    expect((await f.ok('mUnidade', 'julia')).acordoVigente).toEqual({
      id: acordo.id,
      parcelasRestantes: 4,
    });
    const avulso = await f.chamar('cobrancaCancelar', 'carlos', {
      params: { id: parcelas[0]!.id },
      corpo: { motivo: 'x' },
    });
    expect(avulso.json().codigo).toBe('estado_invalido');
  });

  it('recusa cobrança paga, de outra unidade, de outro condomínio e regras violadas', async () => {
    expect((await criar(pedido(0))).statusCode).toBe(409);
    const ruins = [
      pedido(3, { cobrancaIds: [cobrancaSeed(4)] }),
      pedido(3, { cobrancaIds: [idFixo('cobranca:aurora:2026-11:2')] }),
      pedido(3, { parcelas: 13 }),
      pedido(3, { entradaCentavos: 112_567 }),
      pedido(3, { primeiroVencimento: '2026-11-01' }),
    ];
    for (const ruim of ruins) expect((await criar(ruim)).statusCode).toBe(400);
    expect((await cobranca(cobrancaSeed(3))).status).toBe('vencida');
  });

  it('cancelar devolve a dívida original; com parcela paga, não cancela', async () => {
    const a = (await criar(pedido(3))).json();
    const cancelar = (id: string) => f.chamar('acordoCancelar', 'carlos', { params: { id } });
    const parcelas = await varias(a.cobrancasAcordo);
    expect((await cancelar(a.id)).json()).toMatchObject({ status: 'cancelado' });
    expect(await cobranca(cobrancaSeed(3))).toMatchObject({ status: 'vencida', acordoId: null });
    const depois = await varias(parcelas.map((p) => p.id));
    expect(new Set(depois.map((p) => p.status))).toEqual(new Set(['cancelada']));
    expect((await cancelar(a.id)).json().codigo).toBe('estado_invalido');

    const b = (await criar(pedido(3, { parcelas: 1 }))).json();
    const [entrada, unica] = await varias(b.cobrancasAcordo);
    await pagar(entrada!.id, 12_567, '2026-11-20');
    expect((await cancelar(b.id)).json().erro).toContain('parcela paga');
    expect((await pagar(unica!.id, 100_000, '2026-11-20')).status).toBe('paga');
    const acordo = () => f.ok('acordoObter', 'marta', { params: { id: b.id } });
    expect((await acordo()).status).toBe('quitado');
    const [l] = await f.noJardim((tx) =>
      tx.select().from(schema.lancamentos).where(eq(schema.lancamentos.cobrancaId, unica!.id)),
    );
    await f.ok('lancamentoEstornar', 'carlos', {
      params: { id: l!.id },
      corpo: { justificativa: 'Cheque devolvido' },
    });
    expect((await acordo()).status).toBe('vigente');
  });

  it('a quebra vence só o saldo em aberto, sem reabrir as originais', async () => {
    const a = (await criar(pedido(4))).json();
    const [entrada] = await varias(a.cobrancasAcordo);
    await pagar(entrada!.id, 12_567, '2026-11-20');
    const quebrar = () => f.noJardim((tx) => quebrarAcordos(tx, ID.jardim, f.amb.relogio.agora()));
    await f.irPara('2027-02-09');
    expect(await quebrar()).not.toContain(a.id);
    await f.irPara('2027-02-10');
    expect(await quebrar()).toContain(a.id);
    expect(await quebrar()).toEqual([]);

    const parcelas = await varias(a.cobrancasAcordo);
    const abertas = parcelas.filter((p) => p.status === 'vencida');
    expect(parcelas.find((p) => p.id === entrada!.id)!.status).toBe('paga');
    expect(total(abertas)).toBe(100_000);
    expect(abertas.map((p) => p.vencimento).sort()).toEqual([
      '2027-01-10',
      '2027-02-10',
      '2027-02-10',
    ]);
    expect((await cobranca(cobrancaSeed(4))).status).toBe('em_acordo');
    const devedora = (await f.ok('inadimplencia', 'marta')).unidades.find(
      (u) => u.unidadeId === a.unidadeId,
    );
    expect(devedora).toMatchObject({ cobrancasVencidas: 3, emAcordo: false });

    // O saldo de um acordo quebrado pode ser negociado de novo.
    const novo = await criar({
      ...pedido(4),
      cobrancaIds: abertas.map((p) => p.id),
      entradaCentavos: 0,
      primeiroVencimento: '2027-03-01',
    });
    expect(novo.statusCode, novo.body).toBe(200);
  });

  it('o balancete de um mês passado conta a original que só entrou em acordo depois', async () => {
    const balancete = () => f.noJardim((tx) => montarBalancete(tx, ID.jardim, '2026-12'));
    const antes = (await balancete()).inadimplenciaCentavos;
    const r = await criar(pedido(6, { entradaCentavos: 0, primeiroVencimento: '2027-02-20' }));
    expect(r.statusCode, r.body).toBe(200);
    expect((await balancete()).inadimplenciaCentavos).toBe(antes);
  });

  it('acordo quebrado com o saldo todo pago vira quitado', async () => {
    const a = (
      await criar(pedido(5, { entradaCentavos: 0, parcelas: 1, primeiroVencimento: '2027-02-15' }))
    ).json();
    const quebrar = () => f.noJardim((tx) => quebrarAcordos(tx, ID.jardim, f.amb.relogio.agora()));
    await f.irPara('2027-03-20');
    expect(await quebrar()).toContain(a.id);
    const [parcela] = await varias(a.cobrancasAcordo);
    // 33 dias de atraso: 2% de multa e 1,1% de juros sobre a parcela.
    const v = parcela!.valorCentavos;
    const devido = v + Math.round((v * 200) / 10_000) + Math.round((v * 100 * 33) / 300_000);
    // A assinatura do seed vence antes: a baixa vai direto pelo serviço, como a do banco.
    const baixa = await f.noJardim((tx) =>
      baixarCobranca(
        tx,
        ID.jardim,
        {
          cobrancaId: parcela!.id,
          pagoEm: '2027-03-20',
          valorPagoCentavos: devido,
          contaFinanceiraId: CONTA,
          origem: 'banco',
          usuarioId: null,
        },
        f.amb.relogio.agora(),
      ),
    );
    expect(baixa).toBe('baixada');
    const [acordo] = await f.noJardim((tx) =>
      tx.select().from(schema.acordos).where(eq(schema.acordos.id, a.id)),
    );
    expect(acordo!.status).toBe('quitado');
    await f.irPara('2027-02-10');
  });
});

describe('garantidora', () => {
  it('não sobrepõe períodos, encerra uma vez e não duplica o repasse', async () => {
    const criarCessao = (corpo: Record<string, unknown>) =>
      f.chamar('garantidoraCriar', 'carlos', {
        corpo: { unidadeId: unidadeId(1, '202'), garantidora: 'Garantidora Fictícia', ...corpo },
      });
    const g = (await criarCessao({ inicio: '2026-12-01' })).json();
    expect((await criarCessao({ inicio: '2027-06-01' })).statusCode).toBe(409);
    const alheia = { inicio: '2027-01-01', unidadeId: idFixo('unidade:aurora:-:11') };
    expect((await criarCessao(alheia)).statusCode).toBe(400);
    const encerrar = () =>
      f.chamar('garantidoraEncerrar', 'carlos', {
        params: { id: g.id },
        corpo: { fim: '2027-05-31' },
      });
    expect((await encerrar()).json()).toMatchObject({ fim: '2027-05-31' });
    expect((await encerrar()).statusCode).toBe(409);
    expect((await criarCessao({ inicio: '2027-06-01' })).statusCode).toBe(200);

    const repassar = (extra: Record<string, unknown> = {}) =>
      f.chamar('garantidoraRepasse', 'carlos', {
        corpo: {
          garantidoraId: g.id,
          competencia: '2027-01',
          valorCentavos: 110_000,
          contaFinanceiraId: CONTA,
          data: '2027-02-01',
          ...extra,
        },
      });
    const r = await Promise.all([repassar(), repassar()]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    const feito = r.find((x) => x.statusCode === 200)!.json();
    expect(feito).toMatchObject({ tipo: 'receita', valorCentavos: 110_000 });
    const contaAlheia = { contaFinanceiraId: idFixo('conta:aurora:corrente'), valorCentavos: 1 };
    expect((await repassar(contaAlheia)).statusCode).toBe(400);
    // Estornado, pode ser lançado de novo.
    await f.ok('lancamentoEstornar', 'carlos', {
      params: { id: feito.id },
      corpo: { justificativa: 'Data errada' },
    });
    expect((await repassar()).statusCode).toBe(200);
  });
});

it('no fim, os itens de toda cobrança somam exatamente o valor dela', async () => {
  const lista = await f.noJardim((tx) => tx.select().from(cobrancas));
  const itens = await f.noJardim((tx) => tx.select().from(schema.cobrancaItens));
  const somas = lista.map((c) =>
    itens.filter((i) => i.cobrancaId === c.id).reduce((s, i) => s + i.valorCentavos, 0),
  );
  expect(somas).toEqual(lista.map((c) => c.valorCentavos));
});
