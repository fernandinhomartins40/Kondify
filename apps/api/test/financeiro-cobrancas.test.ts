/** Cobranças (PRD §7.2 a §7.4, §7.9 e §19): geração, emissão, segunda via, baixa e morador. */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarProvedorSimulado } from '@kondify/bancos';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import {
  baixarCobranca,
  gerarCobrancasMensais,
  limiteEmAtraso,
} from '../src/servicos/financeiroCobrancas.js';
import { ID } from './ajuda.js';
import {
  CONTA,
  cobrancaSeed,
  criarFinanceiro,
  unidadeId,
  type Cobranca,
  type Financeiro,
} from './financeiro-ajuda.js';

const { cobrancas, conciliacaoPendencias, lancamentos, multas, reservas } = schema;
const DEZ = '2026-12';
const DA_JULIA = unidadeId(0, '201');
const DO_PEDRO = unidadeId(0, '202');

let f: Financeiro;
beforeAll(async () => {
  f = await criarFinanceiro();
});
afterAll(async () => {
  await f.amb.fechar();
});

const lote = (competencia = DEZ) => f.ok('cobrancasLote', 'carlos', { corpo: { competencia } });
const soma = (lista: Cobranca[], tipo?: string) =>
  lista
    .flatMap((c) => c.itens)
    .filter((i) => !tipo || i.tipo === tipo)
    .reduce((s, i) => s + i.valorCentavos, 0);
const recebimentos = (cobrancaId: string) =>
  f.noJardim((tx) => tx.select().from(lancamentos).where(eq(lancamentos.cobrancaId, cobrancaId)));
const pendenciasDe = (cobrancaId: string) =>
  f.noJardim((tx) =>
    tx.select().from(conciliacaoPendencias).where(eq(conciliacaoPendencias.cobrancaId, cobrancaId)),
  );
const obter = (id: string) => f.ok('cobrancaObter', 'carlos', { params: { id } });

it('o atraso só começa depois do próximo dia útil', () => {
  // 20/11/2026 (sexta) é feriado: quem vence nele, no sábado ou no domingo paga na segunda.
  expect(limiteEmAtraso('2026-11-20')).toBe('2026-11-19');
  expect(limiteEmAtraso('2026-11-23')).toBe('2026-11-19');
  expect(limiteEmAtraso('2026-11-24')).toBe('2026-11-23');
});

describe('geração do mês', () => {
  it('soma exata por item, com rateio, consumo, reserva e multa; repetir não duplica', async () => {
    await f.configurar({ cobranca: { diaVencimento: 10, valorOrdinariaMensal: 100_003 } });
    const rateio = await f.ok('rateioCriar', 'carlos', {
      corpo: {
        descricao: 'Fachada',
        totalCentavos: 10_001,
        parcelas: 2,
        criterio: 'igual',
        primeiraCompetencia: DEZ,
        planoContaId: idFixo('plano:jardim:1.3'),
      },
    });
    expect(rateio.cronograma.map((p) => p.valorCentavos)).toEqual([5001, 5000]);
    const leitura = (atual: string) =>
      f.chamar('consumoRegistrar', 'carlos', {
        corpo: {
          tipo: 'agua',
          competencia: DEZ,
          tarifaCentavosPorUnidadeMedida: 1001,
          leituras: [{ unidadeId: DA_JULIA, leituraAnterior: '10.5', leituraAtual: atual }],
        },
      });
    expect((await leitura('9')).statusCode).toBe(400);
    expect((await leitura('12')).statusCode).toBe(200);
    const corrigida = (await leitura('13')).json();
    expect(corrigida.itens[0]).toMatchObject({ consumo: '2.500', valorCentavos: 2502 });

    await f.noJardim(async (tx) => {
      await tx.insert(reservas).values({
        condominioId: ID.jardim,
        areaId: idFixo('area:jardim:salao'),
        unidadeId: DA_JULIA,
        usuarioId: ID.julia,
        inicio: new Date('2026-12-05T15:00:00-03:00'),
        fim: new Date('2026-12-05T18:00:00-03:00'),
        status: 'aprovada',
        taxaCentavos: 15_000,
      });
      await tx.insert(multas).values({
        condominioId: ID.jardim,
        unidadeId: DA_JULIA,
        tipo: 'multa',
        artigoRegimento: 'art. 5',
        descricao: 'Barulho',
        valorCentavos: 30_000,
        status: 'mantida',
        prazoDefesa: '2026-11-01',
        criadoPor: ID.carlos,
      });
    });

    const tentativas = await Promise.all([lote(), lote(), lote()]);
    const [a] = tentativas;
    for (const t of tentativas)
      expect(t.cobrancas.map((c) => c.id)).toEqual(a!.cobrancas.map((c) => c.id));
    expect(a!.quantidade).toBe(8);
    expect(soma(a!.cobrancas, 'ordinaria')).toBe(100_003);
    expect(soma(a!.cobrancas, 'fundo_reserva')).toBe(10_000);
    expect(soma(a!.cobrancas, 'rateio_extra')).toBe(5001);
    expect(a!.totalCentavos).toBe(100_003 + 10_000 + 5001 + 2502 + 15_000 + 30_000);
    expect(a!.totalCentavos).toBe(soma(a!.cobrancas));
    for (const c of a!.cobrancas) {
      expect(c).toMatchObject({ status: 'rascunho', vencimento: '2026-12-10' });
      expect(c.valorCentavos).toBe(c.itens.reduce((s, i) => s + i.valorCentavos, 0));
    }
    const daJulia = a!.cobrancas.find((c) => c.unidadeId === DA_JULIA)!;
    expect(daJulia.itens.map((i) => i.tipo)).toEqual([
      'ordinaria',
      'fundo_reserva',
      'rateio_extra',
      'consumo_agua',
      'reserva',
      'multa_regimental',
    ]);
    const [multa] = await f.noJardim((tx) => tx.select().from(multas));
    expect(multa).toMatchObject({ status: 'lancada', cobrancaId: daJulia.id });

    // Depois de gerado, o que ficaria de fora da cobrança é recusado.
    expect((await leitura('14')).statusCode).toBe(409);
    const tarde = await f.chamar('rateioCriar', 'carlos', {
      corpo: { ...rateio, primeiraCompetencia: DEZ, planoContaId: idFixo('plano:jardim:1.3') },
    });
    expect(tarde.statusCode).toBe(409);
  });

  it('descartar todos os rascunhos devolve multas e reservas e permite gerar de novo', async () => {
    const antes = await lote();
    for (const c of antes.cobrancas)
      await f.ok('cobrancaCancelar', 'carlos', {
        params: { id: c.id },
        corpo: { motivo: 'Refazer' },
      });
    const [multa] = await f.noJardim((tx) => tx.select().from(multas));
    expect(multa).toMatchObject({ status: 'mantida', cobrancaId: null });
    const depois = await lote();
    expect(depois.totalCentavos).toBe(antes.totalCentavos);
    expect(depois.cobrancas.some((c) => antes.cobrancas.some((x) => x.id === c.id))).toBe(false);
  });

  it('não gera de novo o mês que já tinha cobranças, nem com frações erradas', async () => {
    const nov = await lote('2026-11');
    expect(nov.cobrancas.map((c) => c.id).sort()).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7].map(cobrancaSeed).sort(),
    );
    const mudar = (fracaoIdeal: string) =>
      f.noJardim((tx) =>
        tx
          .update(schema.unidades)
          .set({ fracaoIdeal })
          .where(eq(schema.unidades.id, unidadeId(1, '202'))),
      );
    await mudar('0.100000');
    const r = await f.chamar('cobrancasLote', 'carlos', { corpo: { competencia: '2027-01' } });
    expect(r.json().codigo).toBe('fracoes_invalidas');
    await mudar('0.125000');
    const marta = await f.chamar('cobrancasLote', 'marta', { corpo: { competencia: '2027-01' } });
    expect(marta.statusCode).toBe(403);
  });

  it('avulsa: confere unidade, valores e não repete a taxa ordinária do mês', async () => {
    const avulsa = (corpo: Record<string, unknown>) =>
      f.chamar('cobrancaAvulsa', 'carlos', {
        corpo: {
          unidadeId: DA_JULIA,
          competencia: DEZ,
          vencimento: '2026-12-20',
          itens: [{ tipo: 'outro', descricao: 'Chaveiro', valorCentavos: 5000 }],
          ...corpo,
        },
      });
    const item = (tipo: string, valorCentavos: number) => ({ tipo, descricao: 'x', valorCentavos });
    expect((await avulsa({ unidadeId: idFixo('unidade:aurora:-:11') })).statusCode).toBe(400);
    expect((await avulsa({ vencimento: '2026-11-01' })).statusCode).toBe(400);
    expect((await avulsa({ itens: [item('desconto', 10)] })).statusCode).toBe(400);
    expect((await avulsa({ itens: [item('outro', 5), item('desconto', -5)] })).statusCode).toBe(
      400,
    );
    expect((await avulsa({ itens: [item('parcela_acordo', 5)] })).statusCode).toBe(400);
    expect((await avulsa({ itens: [item('ordinaria', 5)] })).statusCode).toBe(409);
    expect(
      (await avulsa({ itens: [item('ordinaria', 5)], competencia: '2027-03' })).statusCode,
    ).toBe(409);
    const boa = await avulsa({ itens: [item('outro', 5000), item('desconto', -1000)] });
    expect(boa.json(), boa.body).toMatchObject({ valorCentavos: 4000, status: 'rascunho' });
    await f.ok('cobrancaCancelar', 'carlos', {
      params: { id: boa.json().id },
      corpo: { motivo: 'teste' },
    });
  });
});

describe('emissão e registro', () => {
  const aprovar = (corpo: Record<string, unknown> = {}) =>
    f.chamar('cobrancasAprovarLote', 'carlos', { corpo: { competencia: DEZ, ...corpo } });

  it('sem banco conectado, emite com o motivo visível; com o simulado, sai com boleto e Pix', async () => {
    const { cobrancas: rascunhos } = await lote();
    expect((await aprovar({ ids: [idFixo('cobranca:aurora:2026-11:0')] })).statusCode).toBe(404);
    const negado = await f.chamar('cobrancasAprovarLote', 'marta', { corpo: { competencia: DEZ } });
    expect(negado.statusCode).toBe(403);

    const [primeira] = rascunhos;
    const uma = (await aprovar({ ids: [primeira!.id] })).json();
    expect(uma).toMatchObject({ quantidade: 1 });
    expect(uma.cobrancas[0]).toMatchObject({ status: 'emitida', nossoNumero: null });
    expect(uma.cobrancas[0].erroRegistro).toContain('conexão bancária');

    await f.conectarSimulado();
    // Cessão à garantidora: a cobrança não é registrada nem cobrada pelo condomínio.
    const garantidora = {
      unidadeId: DO_PEDRO,
      garantidora: 'Garantidora Fictícia',
      inicio: '2026-12-01',
    };
    await f.ok('garantidoraCriar', 'carlos', { corpo: garantidora });
    const repetida = await f.chamar('garantidoraCriar', 'carlos', { corpo: garantidora });
    expect(repetida.statusCode).toBe(409);

    const [x, y] = await Promise.all([aprovar(), aprovar()]);
    expect([x!.json().quantidade, y!.json().quantidade].sort()).toEqual([0, 7]);
    const resto = [...x!.json().cobrancas, ...y!.json().cobrancas] as Cobranca[];
    for (const c of resto) {
      if (c.unidadeId === DO_PEDRO)
        expect(c).toMatchObject({ status: 'cedida', cedida: true, nossoNumero: null });
      else {
        expect(c).toMatchObject({ status: 'registrada', provedor: 'simulado' });
        expect(c.linhaDigitavel && c.pixCopiaECola && c.nossoNumero).toBeTruthy();
      }
    }
    // Alterar o vencimento tenta registrar de novo a que ficou sem boleto.
    const nova = await f.ok('cobrancaVencimento', 'carlos', {
      params: { id: primeira!.id },
      corpo: { novoVencimento: '2026-12-15', motivo: 'Feriado' },
    });
    expect(nova).toMatchObject({
      status: 'registrada',
      vencimento: '2026-12-15',
      erroRegistro: null,
    });
  });

  it('o simulado nunca é usado em produção', async () => {
    const [c] = await f.noJardim((tx) =>
      tx
        .insert(cobrancas)
        .values({
          condominioId: ID.jardim,
          unidadeId: DA_JULIA,
          competencia: '2027-05',
          vencimento: '2027-05-10',
          valorCentavos: 100,
        })
        .returning(),
    );
    const { emitirCobrancas } = await import('../src/servicos/financeiroCobrancas.js');
    await f.noJardim((tx) =>
      emitirCobrancas(tx, ID.jardim, [c!.id], f.amb.relogio.agora(), 'production', {
        usuarioId: null,
      }),
    );
    const depois = await obter(c!.id);
    expect(depois).toMatchObject({ status: 'emitida', linhaDigitavel: null, provedor: null });
    expect(depois.erroRegistro).toContain('produção');
  });
});

describe('baixa', () => {
  const pagar = (id: string, valorPagoCentavos: number, comprovanteArquivoId: string) =>
    f.chamar('cobrancaBaixaManual', 'carlos', {
      params: { id },
      corpo: {
        pagoEm: '2026-11-20',
        valorPagoCentavos,
        contaFinanceiraId: CONTA,
        comprovanteArquivoId,
      },
    });

  it('com o valor devido baixa uma vez só e divide o dinheiro pelas contas sem perder centavo', async () => {
    const comprovante = await f.arquivo();
    const alheio = await f.arquivo(ID.aurora);
    const id = cobrancaSeed(2);
    expect((await pagar(id, 116_967, alheio)).statusCode).toBe(400);
    // 1.100,00 + multa de 2% (22,00) + juros de 10 dias (110.000 × 1% × 10/30 = 3,67).
    const devido = 110_000 + 2200 + 367;
    const r = await Promise.all([1, 2, 3].map(() => pagar(id, devido, comprovante)));
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409, 409]);
    expect(await obter(id)).toMatchObject({
      status: 'paga_em_atraso',
      valorPagoCentavos: devido,
      pagoEm: '2026-11-20',
    });
    const linhas = await recebimentos(id);
    expect(linhas.map((l) => l.valorCentavos).sort((a, b) => a - b)).toEqual([
      2567, 10_000, 100_000,
    ]);
    // Estornar um dos três estorna todos e reabre só esta cobrança.
    await f.ok('lancamentoEstornar', 'carlos', {
      params: { id: linhas[0]!.id },
      corpo: { justificativa: 'Cheque devolvido' },
    });
    const todos = await recebimentos(id);
    const saldo = todos.reduce(
      (s, l) => s + (l.tipo === 'receita' ? l.valorCentavos : -l.valorCentavos),
      0,
    );
    expect([todos.length, saldo]).toEqual([6, 0]);
    expect(await obter(id)).toMatchObject({ status: 'vencida', pagoEm: null });
    expect(await obter(cobrancaSeed(1))).toMatchObject({ status: 'paga' });
    expect((await pagar(id, devido, comprovante)).json().status).toBe('paga_em_atraso');
  });

  it('valor diferente gera uma pendência crítica; só baixa depois de justificada', async () => {
    const comprovante = await f.arquivo();
    const id = cobrancaSeed(3);
    for (let i = 0; i < 2; i++) {
      const r = await pagar(id, 110_000, comprovante);
      expect(r.json(), r.body).toMatchObject({ status: 'vencida', valorPagoCentavos: null });
    }
    expect(await recebimentos(id)).toHaveLength(0);
    const [p, ...outras] = await pendenciasDe(id);
    expect(outras).toHaveLength(0);
    expect(p).toMatchObject({ tipo: 'valor_divergente', criticidade: 'critica', status: 'aberta' });

    await f.noJardim((tx) =>
      tx
        .update(conciliacaoPendencias)
        .set({ status: 'justificada' })
        .where(eq(conciliacaoPendencias.id, p!.id)),
    );
    // A justificativa vale para aquele valor, não para qualquer outro.
    expect((await pagar(id, 109_999, comprovante)).json().status).toBe('vencida');
    expect((await pagar(id, 110_000, comprovante)).json().status).toBe('paga_em_atraso');
    const linhas = await recebimentos(id);
    expect(linhas.reduce((s, l) => s + l.valorCentavos, 0)).toBe(110_000);
  });

  it('evento do banco simulado repetido não baixa duas vezes; pagamento a mais vira pendência', async () => {
    const id = cobrancaSeed(4);
    const c = await obter(id);
    const banco = criarProvedorSimulado({ nodeEnv: 'test' });
    const cred = { campos: { segredoWebhook: 'segredo-de-teste' } };
    const { nossoNumero } = await banco.registrarCobranca(cred, {
      id,
      seuNumero: '1',
      valorCentavos: c.valorCentavos,
      vencimento: c.vencimento,
      emissao: '2026-11-01',
      pagador: { nome: 'x', documento: '' },
    });
    const { evento } = banco.pagar(
      cred,
      { nossoNumero },
      { data: '2026-11-10', valorPagoCentavos: 110_000 },
    );
    const receber = (valorPagoCentavos = evento.valorPagoCentavos!) =>
      f.noJardim((tx) =>
        baixarCobranca(
          tx,
          ID.jardim,
          {
            cobrancaId: id,
            pagoEm: evento.dataCredito!,
            valorPagoCentavos,
            contaFinanceiraId: CONTA,
            origem: 'banco',
            usuarioId: null,
          },
          f.amb.relogio.agora(),
        ),
      );
    expect((await Promise.all([receber(), receber()])).sort()).toEqual(['baixada', 'ja_baixada']);
    expect(await obter(id)).toMatchObject({ status: 'paga', valorPagoCentavos: 110_000 });
    expect(await receber(5000)).toBe('pendencia');
    expect(await receber(5000)).toBe('pendencia');
    expect(await pendenciasDe(id)).toHaveLength(1);
    const linhas = await recebimentos(id);
    expect(linhas.reduce((s, l) => s + l.valorCentavos, 0)).toBe(110_000);
    const cedida = (await f.ok('cobrancasListar', 'carlos', { query: { status: 'cedida' } }))
      .itens[0]!;
    expect((await pagar(cedida.id, 1, await f.arquivo())).json().codigo).toBe('estado_invalido');
  });
});

describe('segunda via e alterações', () => {
  it('troca a cobrança uma única vez e nunca cobra multa sobre multa', async () => {
    const id = cobrancaSeed(5);
    const pedir = (alvo: string, novoVencimento: string) =>
      f.chamar('cobrancaSegundaVia', 'carlos', {
        params: { id: alvo },
        corpo: { novoVencimento },
      });
    expect((await pedir(id, '2026-11-19')).statusCode).toBe(400);
    const r = await Promise.all([pedir(id, '2026-11-25'), pedir(id, '2026-11-25')]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    const primeira = r.find((x) => x.statusCode === 200)!.json() as Cobranca;
    // 15 dias: 22,00 de multa + 5,50 de juros.
    expect(primeira).toMatchObject({
      status: 'registrada',
      valorCentavos: 112_750,
      vencimento: '2026-11-25',
    });
    expect(primeira.itens.at(-1)).toMatchObject({ tipo: 'encargos', valorCentavos: 2750 });
    expect(await obter(id)).toMatchObject({ status: 'cancelada' });
    // A mesma data de novo só devolve a cobrança que já vale.
    expect((await pedir(primeira.id, '2026-11-25')).json().id).toBe(primeira.id);

    // Continua inadimplente até pagar, pela data original.
    const devedores = await f.ok('inadimplencia', 'marta');
    expect(devedores.unidades.map((u) => u.unidadeId)).toContain(primeira.unidadeId);

    // 30 dias depois do vencimento original: 22,00 + 11,00 sobre 1.100,00, e não sobre 1.127,50.
    const segunda = (await pedir(primeira.id, '2026-12-10')).json() as Cobranca;
    expect(segunda.valorCentavos).toBe(113_300);
    expect(segunda.itens.filter((i) => i.tipo === 'encargos')).toHaveLength(1);
    const mudar = await f.chamar('cobrancaVencimento', 'carlos', {
      params: { id: segunda.id },
      corpo: { novoVencimento: '2026-12-30', motivo: 'x' },
    });
    expect(mudar.json().codigo).toBe('estado_invalido');
  });

  it('cobrança vencida, paga ou registrada em banco real não muda por fora do banco', async () => {
    const params = { id: cobrancaSeed(6) };
    const adiar = () =>
      f.chamar('cobrancaVencimento', 'carlos', {
        params,
        corpo: { novoVencimento: '2026-12-30', motivo: 'x' },
      });
    expect((await adiar()).json().codigo).toBe('estado_invalido');
    const cancelar = (id: string) =>
      f.chamar('cobrancaCancelar', 'carlos', { params: { id }, corpo: { motivo: 'x' } });
    expect((await cancelar(cobrancaSeed(0))).json().codigo).toBe('estado_invalido');
    const provedor = (p: string) =>
      f.noJardim((tx) =>
        tx.update(cobrancas).set({ provedor: p }).where(eq(cobrancas.id, params.id)),
      );
    await provedor('sicredi');
    expect((await cancelar(params.id)).json().erro).toContain('sicredi');
    await provedor('simulado');
    expect((await cancelar(idFixo('cobranca:aurora:2026-11:0'))).statusCode).toBe(404);
  });

  it('filtra pela situação real (vencida) e pagina sem repetir', async () => {
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string> = { limite: '3', ...(cursor ? { cursor } : {}) };
      const p = await f.ok('cobrancasListar', 'marta', { query });
      ids.push(...p.itens.map((c) => c.id));
      cursor = p.proximoCursor;
    } while (cursor && ids.length < 100);
    expect(new Set(ids).size).toBe(ids.length);
    const total = await f.noJardim((tx) => tx.$count(cobrancas));
    expect(ids).toHaveLength(total);
    const vencidas = await f.ok('cobrancasListar', 'marta', { query: { status: 'vencida' } });
    expect(vencidas.itens.length).toBeGreaterThan(0);
    expect(new Set(vencidas.itens.map((c) => c.status))).toEqual(new Set(['vencida']));
    const registradas = await f.ok('cobrancasListar', 'marta', { query: { status: 'registrada' } });
    expect(registradas.itens.every((c) => c.status === 'registrada')).toBe(true);
  });
});

describe('morador', () => {
  it('vê só as cobranças da própria unidade, sem rascunhos nem dados internos', async () => {
    const lista = await f.ok('mCobrancas', 'pedro');
    expect(lista.itens.length).toBeGreaterThan(0);
    expect(new Set(lista.itens.map((c) => c.unidadeId))).toEqual(new Set([DO_PEDRO]));
    expect(JSON.stringify(lista)).not.toContain('erroRegistro');
    const daJulia = (await f.ok('mCobrancas', 'julia')).itens.find(
      (c) => c.status === 'registrada',
    )!;
    const params = { id: daJulia.id };
    expect((await f.chamar('mCobranca', 'pedro', { params })).statusCode).toBe(404);
    expect((await f.chamar('mCobrancaPdf', 'pedro', { params })).statusCode).toBe(404);
    const roubo = await f.chamar('mCobrancaSegundaVia', 'pedro', {
      params,
      corpo: { novoVencimento: '2026-11-25' },
    });
    expect(roubo.statusCode).toBe(404);
    expect(
      (await f.chamar('mCobrancas', 'pedro', { query: { cursor: params.id } })).statusCode,
    ).toBe(404);
    const longe = await f.chamar('mCobrancaSegundaVia', 'julia', {
      params,
      corpo: { novoVencimento: '2027-11-25' },
    });
    expect(longe.statusCode).toBe(400);

    const pdf = await f.chamar('mCobrancaPdf', 'julia', { params });
    expect(pdf.statusCode, pdf.body.slice(0, 200)).toBe(200);
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('mostra o valor atualizado e esconde o pagamento de cobrança fechada', async () => {
    const paga = (await f.ok('mCobrancas', 'pedro')).itens.find((c) => c.pagoEm)!;
    expect(paga).toMatchObject({ linhaDigitavel: null, pixCopiaECola: null, urlPdf: null });
    expect(paga.valorAtualizadoCentavos).toBe(paga.valorPagoCentavos);
  });

  it('a transparência soma por dia e categoria e nunca identifica quem pagou ou deve', async () => {
    const t = await f.ok('mTransparencia', 'pedro');
    const texto = JSON.stringify(t);
    for (const proibido of [
      'Bloco',
      'cobranca',
      'unidade',
      'historico',
      DA_JULIA,
      'Júlia',
      'nadimpl',
    ])
      expect(texto, proibido).not.toContain(proibido);
    const chaves = t.entradas.map((e) => `${e.dia} ${e.categoria}`);
    expect(new Set(chaves).size).toBe(chaves.length);
    expect(t.entradas).toContainEqual({
      dia: '2026-11-08',
      categoria: 'Taxa ordinária',
      valorCentavos: 220_000,
    });
    expect(t.despesas).toEqual([
      {
        dia: '2026-11-05',
        categoria: 'Limpeza',
        fornecedor: 'Limpeza Fictícia Ltda',
        valorCentavos: 180_000,
        anexoPublicoId: null,
      },
    ]);
    const contas = await f.ok('contasFinanceirasListar', 'marta');
    expect(t.saldoAtualCentavos).toBe(contas.itens.reduce((s, c) => s + c.saldoCentavos, 0));
  });

  it('só o anexo marcado como público abre para o morador', async () => {
    const publico = await f.arquivo();
    const interno = await f.arquivo();
    for (const [documentoArquivoId, anexoPublico] of [
      [publico, true],
      [interno, false],
    ])
      await f.ok('lancamentoCriar', 'carlos', {
        corpo: {
          contaFinanceiraId: CONTA,
          planoContaId: idFixo('plano:jardim:2.8'),
          tipo: 'despesa',
          valorCentavos: 100,
          data: '2026-11-20',
          historico: 'Nota',
          documentoArquivoId,
          anexoPublico,
        },
      });
    const t = await f.ok('mTransparencia', 'pedro');
    expect(t.despesas.flatMap((d) => d.anexoPublicoId ?? [])).toEqual([publico]);
    const interna = await f.chamar('arquivoBaixar', 'pedro', { params: { id: interno } });
    expect(interna.statusCode).toBe(404);
    const { verificadorAnexoPublico } = await import('../src/rotas/financeiro.js');
    const abre = (id: string, papeis: ('morador' | 'porteiro')[]) =>
      f.noJardim((tx) =>
        verificadorAnexoPublico(tx, { id, enviadoPor: null }, { usuarioId: ID.pedro, papeis }),
      );
    expect([await abre(publico, ['morador']), await abre(publico, ['porteiro'])]).toEqual([
      true,
      false,
    ]);
  });

  it('minha unidade', async () => {
    expect(await f.ok('mUnidade', 'julia')).toMatchObject({
      unidadeId: DA_JULIA,
      rotulo: 'Bloco A · 201',
      moradores: [{ nome: 'Júlia Moradora', subtipo: 'proprietario' }],
      acordoVigente: null,
    });
  });
});

describe('geração mensal do worker', () => {
  const rodar = (dia: string) =>
    f.noJardim((tx) =>
      gerarCobrancasMensais(tx, ID.jardim, new Date(`${dia}T08:00:00-03:00`), 'test'),
    );

  it('gera na janela configurada, uma vez, e nunca refaz sozinha o que foi cancelado', async () => {
    expect(await rodar('2026-12-30')).toBeNull();
    const [a, b] = await Promise.all([rodar('2026-12-31'), rodar('2026-12-31')]);
    expect([a, b].filter(Boolean)).toEqual([
      { competencia: '2027-01', quantidade: 8, emitidas: 0 },
    ]);
    const doMes = and(eq(cobrancas.competencia, '2027-01'), eq(cobrancas.status, 'rascunho'));
    expect(await f.noJardim((tx) => tx.$count(cobrancas, doMes))).toBe(8);
    await f.noJardim((tx) => tx.update(cobrancas).set({ status: 'cancelada' }).where(doMes));
    expect(await rodar('2027-01-05')).toBeNull();
  });

  it('com aprovação automática, já emite e registra', async () => {
    await f.configurar({
      cobranca: { diaVencimento: 10, valorOrdinariaMensal: 80_000, aprovacaoAutomatica: true },
    });
    expect(await rodar('2027-02-10')).toEqual({
      competencia: '2027-02',
      quantidade: 8,
      emitidas: 8,
    });
    const linhas = await f.noJardim((tx) =>
      tx
        .select({ status: cobrancas.status })
        .from(cobrancas)
        .where(
          and(
            eq(cobrancas.competencia, '2027-02'),
            inArray(cobrancas.status, ['registrada', 'cedida']),
          ),
        ),
    );
    expect(linhas).toHaveLength(8);
  });
});
