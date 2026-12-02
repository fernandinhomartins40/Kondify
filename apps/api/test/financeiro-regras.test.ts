/**
 * Regras de atraso gravadas na cobrança (D62): emissão, desconto com boleto, estorno de boleto
 * liquidado e cancelamento de cobrança emitida.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { baixarCobranca } from '../src/servicos/financeiroCobrancas.js';
import { ID } from './ajuda.js';
import { CONTA, criarFinanceiro, unidadeId, type Financeiro } from './financeiro-ajuda.js';

const { cobrancaItens, cobrancas, conciliacaoPendencias, lancamentos, multas, reservas } = schema;
const DA_JULIA = unidadeId(0, '201');

let f: Financeiro;
beforeAll(async () => {
  f = await criarFinanceiro();
});
afterAll(async () => {
  await f.amb.fechar();
});

const ler = async (id: string) =>
  (await f.noJardim((tx) => tx.select().from(cobrancas).where(eq(cobrancas.id, id))))[0]!;
const receber = (cobrancaId: string, pagoEm: string, valorPagoCentavos: number) =>
  f.noJardim((tx) =>
    baixarCobranca(
      tx,
      ID.jardim,
      {
        cobrancaId,
        pagoEm,
        valorPagoCentavos,
        contaFinanceiraId: CONTA,
        origem: 'banco',
        usuarioId: null,
      },
      f.amb.relogio.agora(),
    ),
  );
/** Cobrança emitida de 1.000,00 da Júlia, com as colunas pedidas. */
async function cobrancaDe(dados: Partial<typeof cobrancas.$inferInsert> = {}) {
  const [c] = await f.noJardim((tx) =>
    tx
      .insert(cobrancas)
      .values({
        condominioId: ID.jardim,
        unidadeId: DA_JULIA,
        competencia: '2026-12',
        vencimento: '2026-12-10',
        valorCentavos: 100_000,
        status: 'emitida',
        ...dados,
      })
      .returning(),
  );
  await f.noJardim((tx) =>
    tx.insert(cobrancaItens).values({
      condominioId: ID.jardim,
      cobrancaId: c!.id,
      tipo: 'outro',
      descricao: 'Taxa',
      valorCentavos: 100_000,
    }),
  );
  return c!;
}

describe('regras gravadas na emissão', () => {
  it('a emissão grava multa, juros e desconto; mudar a configuração depois não muda o devido', async () => {
    await f.configurar({
      cobranca: {
        valorOrdinariaMensal: 80_000,
        multaPontosBase: 100,
        jurosMensalPontosBase: 50,
        descontoPontualidadePontosBase: 1000,
      },
    });
    await f.ok('cobrancasLote', 'carlos', { corpo: { competencia: '2026-12' } });
    const { cobrancas: emitidas } = await f.ok('cobrancasAprovarLote', 'carlos', {
      corpo: { competencia: '2026-12' },
    });
    expect(emitidas).toHaveLength(8);
    const [a, b] = await Promise.all(emitidas.slice(0, 2).map((c) => ler(c.id)));
    expect(a).toMatchObject({
      multaPontosBase: 100,
      jurosMensalPontosBase: 50,
      descontoPontualidadePontosBase: 1000,
      nossoNumero: null,
    });
    // 80.000 por fração (1/8) = 10.000 + 10% de fundo de reserva.
    expect([a!.valorCentavos, b!.valorCentavos]).toEqual([11_000, 11_000]);

    await f.configurar({
      cobranca: {
        valorOrdinariaMensal: 80_000,
        multaPontosBase: 200,
        jurosMensalPontosBase: 100,
        descontoPontualidadePontosBase: 0,
      },
    });
    // Em dia: o desconto de 10% da emissão continua valendo (sem boleto).
    await f.irPara('2026-12-10');
    expect(await receber(a!.id, '2026-12-10', 11_000)).toBe('pendencia');
    expect(await receber(a!.id, '2026-12-10', 9_900)).toBe('baixada');
    // 30 dias de atraso: 1% de multa (110) + 0,5% de juros (55), não 2% e 1%.
    await f.irPara('2027-01-09');
    expect(await receber(b!.id, '2027-01-09', 11_330)).toBe('pendencia');
    expect(await receber(b!.id, '2027-01-09', 11_165)).toBe('baixada');
  });

  it('com boleto no banco, quem paga o valor do boleto em dia não vira divergência', async () => {
    const c = await cobrancaDe({
      vencimento: '2027-01-20',
      status: 'registrada',
      provedor: 'simulado',
      nossoNumero: 'SIMREGRAS1',
      descontoPontualidadePontosBase: 1000,
    });
    expect(await receber(c.id, '2027-01-09', 100_000)).toBe('baixada');
    expect(await ler(c.id)).toMatchObject({ status: 'paga', valorPagoCentavos: 100_000 });
    const pendencias = await f.noJardim((tx) =>
      tx.select().from(conciliacaoPendencias).where(eq(conciliacaoPendencias.cobrancaId, c.id)),
    );
    expect(pendencias).toEqual([]);
  });
});

describe('estorno e cancelamento', () => {
  it('estornar a baixa de um boleto real liquidado não mostra a linha de novo e pede segunda via', async () => {
    const [conexao] = await f.noJardim((tx) =>
      tx
        .insert(schema.conexoesBancarias)
        .values({
          condominioId: ID.jardim,
          contaFinanceiraId: CONTA,
          provedor: 'sicredi',
          credenciaisCifradas: 'nao-usada',
          chaveVersao: 1,
          status: 'ativa',
          criadoPor: ID.carlos,
        })
        .returning(),
    );
    const c = await cobrancaDe({
      vencimento: '2027-01-20',
      status: 'registrada',
      provedor: 'sicredi',
      conexaoId: conexao!.id,
      nossoNumero: '991',
      linhaDigitavel: '7489',
      pixCopiaCola: 'pix',
    });
    expect(await receber(c.id, '2027-01-09', 100_000)).toBe('baixada');
    const [l] = await f.noJardim((tx) =>
      tx.select().from(lancamentos).where(eq(lancamentos.cobrancaId, c.id)),
    );
    await f.ok('lancamentoEstornar', 'carlos', {
      params: { id: l!.id },
      corpo: { justificativa: 'Pagamento devolvido pelo banco' },
    });
    const reaberta = await ler(c.id);
    expect(reaberta).toMatchObject({
      status: 'emitida',
      provedor: null,
      conexaoId: conexao!.id,
      nossoNumero: '991',
      linhaDigitavel: null,
      pixCopiaCola: null,
    });
    expect(reaberta.erroRegistro).toContain('segunda via');
    const doMorador = await f.ok('mCobranca', 'julia', { params: { id: c.id } });
    expect(doMorador).toMatchObject({ linhaDigitavel: null, pixCopiaECola: null, urlPdf: null });
    // A segunda via na mesma data sai mesmo assim, porque o boleto anterior não vale mais.
    const nova = await f.ok('cobrancaSegundaVia', 'carlos', {
      params: { id: c.id },
      corpo: { novoVencimento: '2027-01-20' },
    });
    expect(nova.id).not.toBe(c.id);
    expect(nova.valorCentavos).toBe(100_000);
    await f.noJardim((tx) =>
      tx
        .update(schema.conexoesBancarias)
        .set({ status: 'desativada' })
        .where(eq(schema.conexoesBancarias.id, conexao!.id)),
    );
  });

  it('cancelar cobrança emitida devolve reserva, multa, parcela de rateio e consumo', async () => {
    const c = await cobrancaDe({ vencimento: '2027-01-25', emitidaEm: f.amb.relogio.agora() });
    const rateio = crypto.randomUUID();
    const leitura = crypto.randomUUID();
    await f.noJardim((tx) =>
      tx.insert(cobrancaItens).values([
        {
          condominioId: ID.jardim,
          cobrancaId: c.id,
          tipo: 'rateio_extra',
          descricao: 'Fachada (1/2)',
          valorCentavos: 5_001,
          referenciaId: rateio,
        },
        {
          condominioId: ID.jardim,
          cobrancaId: c.id,
          tipo: 'consumo_agua',
          descricao: 'Consumo de água',
          valorCentavos: 2_502,
          referenciaId: leitura,
        },
      ]),
    );
    const [reserva] = await f.noJardim((tx) =>
      tx
        .insert(reservas)
        .values({
          condominioId: ID.jardim,
          areaId: idFixo('area:jardim:salao'),
          unidadeId: DA_JULIA,
          usuarioId: ID.julia,
          inicio: new Date('2027-01-15T15:00:00-03:00'),
          fim: new Date('2027-01-15T18:00:00-03:00'),
          status: 'aprovada',
          taxaCentavos: 15_000,
          cobrancaId: c.id,
        })
        .returning(),
    );
    const [multa] = await f.noJardim((tx) =>
      tx
        .insert(multas)
        .values({
          condominioId: ID.jardim,
          unidadeId: DA_JULIA,
          tipo: 'multa',
          artigoRegimento: 'art. 5',
          descricao: 'Barulho',
          valorCentavos: 30_000,
          status: 'lancada',
          prazoDefesa: '2026-11-01',
          criadoPor: ID.carlos,
          cobrancaId: c.id,
        })
        .returning(),
    );
    const r = await f.chamar('cobrancaCancelar', 'carlos', {
      params: { id: c.id },
      corpo: { motivo: 'Lançada errado' },
    });
    expect(r.statusCode, r.body).toBe(200);
    const [rv] = await f.noJardim((tx) =>
      tx.select().from(reservas).where(eq(reservas.id, reserva!.id)),
    );
    const [m] = await f.noJardim((tx) =>
      tx.select().from(multas).where(and(eq(multas.id, multa!.id))),
    );
    expect(rv!.cobrancaId).toBeNull();
    expect(m).toMatchObject({ cobrancaId: null, status: 'mantida' });

    // Na próxima geração, tudo volta na cobrança da unidade, uma vez só.
    const { cobrancas: lote } = await f.ok('cobrancasLote', 'carlos', {
      corpo: { competencia: '2027-01' },
    });
    const daJulia = lote.find((x) => x.unidadeId === DA_JULIA)!;
    const extras = daJulia.itens
      .filter((i) => i.tipo !== 'ordinaria' && i.tipo !== 'fundo_reserva')
      .map((i) => [i.tipo, i.valorCentavos]);
    expect(extras).toEqual([
      ['rateio_extra', 5_001],
      ['consumo_agua', 2_502],
      ['reserva', 15_000],
      ['multa_regimental', 30_000],
    ]);
    const deNovo = await f.noJardim((tx) =>
      tx.select().from(cobrancaItens).where(eq(cobrancaItens.referenciaId, rateio)),
    );
    expect(deNovo.map((i) => i.cobrancaId).sort()).toEqual([c.id, daJulia.id].sort());
  });
});
