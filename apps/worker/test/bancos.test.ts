/**
 * Jobs dos bancos (PRD §7.4, §8.4): registro sem duplicar, consulta, cancelamento, remessa e
 * agenda. O banco é um transporte falso: nenhum teste usa rede.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RequisicaoHttp } from '@kondify/bancos';
import { comCondominio, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { cifrarCampos } from '@kondify/financeiro/bancosConexao';
import { gravarEventos } from '@kondify/financeiro/bancosEventos';
import { cifrar, type ChavesMestras } from '@kondify/financeiro/cripto';
import {
  cancelarNoBanco,
  enfileirarBanco,
  seuNumeroDe,
  type TipoJobBanco,
} from '@kondify/financeiro/financeiroBanco';
import { criarHandlersBancos, lerConfigBancos } from '../src/bancos.js';
import { consultarCobrancas, gerarCobrancas } from '../src/bancosAgenda.js';
import { gerarRemessa } from '../src/bancosRemessa.js';
import { processarFila } from '../src/fila.js';
import { AGORA, criarLog, depois } from './apoio.js';

const { cobrancaItens, cobrancas, conciliacaoPendencias, conexoesBancarias } = schema;
const { jobs, lancamentos, remessasCnab, unidades, usuarios } = schema;

const JARDIM = idFixo('condominio:jardim');
const AURORA = idFixo('condominio:aurora');
const CARLOS = idFixo('usuario:carlos');
const JULIA = idFixo('usuario:julia');
const CONTA = idFixo('conta:jardim:corrente');
const UNIDADE = idFixo('unidade:jardim:0:101');
const CPF = '52998224725';
const SEGREDO = 'chave-pjbank-super-secreta';

const chaves: ChavesMestras = {
  chaveMestra: randomBytes(32).toString('hex'),
  chaveMestraVersao: 1,
  chaveMestraAnterior: null,
};

let b: BancoTeste;
let log: ReturnType<typeof criarLog>;
let agora = AGORA;
const arquivosDir = mkdtempSync(join(tmpdir(), 'kondify-remessas-'));

type Resposta = { status?: number; corpo?: unknown } | Error;
/** Banco falso: responde pela operação e guarda o que foi chamado. */
let responder: (req: RequisicaoHttp) => Resposta;
let chamadas: RequisicaoHttp[] = [];
const vezes = (metodo: string) =>
  chamadas.filter((c) => c.metodo === metodo && !/\/token$/.test(c.url)).length;

/** APP_URL pública dos testes que precisam dela (a URL de aviso da Efí). */
let appUrl: string | undefined;
const config = () => ({
  db: b.db,
  chaves,
  ambiente: 'test' as const,
  arquivosDir,
  ...(appUrl ? { appUrl } : {}),
  transporte: async (req: RequisicaoHttp) => {
    chamadas.push(req);
    const r = responder(req);
    if (r instanceof Error) throw r;
    return {
      status: r.status ?? 200,
      cabecalhos: {},
      corpo: r.corpo === undefined ? '' : JSON.stringify(r.corpo),
    };
  },
});
const prazo = () => Object.assign(new Error('x'), { name: 'TimeoutError' });

const noJardim = <T>(fn: Parameters<typeof comCondominio<T>>[2]) =>
  comCondominio(b.db, { condominioId: JARDIM, usuarioId: null }, fn);

async function rodar(tipo: TipoJobBanco, id: string, condominioId = JARDIM) {
  await comCondominio(b.db, { condominioId, usuarioId: null }, (tx) =>
    enfileirarBanco(tx, condominioId, tipo, [id], agora),
  );
  await rodarFila();
  return jobDe(tipo, id);
}
const rodarFila = () =>
  processarFila({ db: b.db, log, handlers: criarHandlersBancos(config()), agora: () => agora });
const jobDe = async (tipo: TipoJobBanco, id: string) =>
  (
    await b.db
      .select()
      .from(jobs)
      .where(eq(jobs.chaveUnica, `${tipo}:${id}`))
  )[0];
/** Passa o tempo de espera da repetição. */
const avancar = (ms = 60 * 60_000) => {
  agora = depois(ms, agora);
};

async function criarConexao(
  provedor: string,
  campos: Record<string, string>,
  extra: Partial<typeof conexoesBancarias.$inferInsert> = {},
) {
  const id = crypto.randomUUID();
  const [c] = await b.db
    .insert(conexoesBancarias)
    .values({
      id,
      condominioId: JARDIM,
      contaFinanceiraId: CONTA,
      provedor,
      credenciaisCifradas: cifrarCampos(chaves, id, campos),
      chaveVersao: 1,
      status: 'ativa',
      criadoPor: CARLOS,
      ...extra,
    })
    .returning();
  return c!;
}
const pjbank = () => criarConexao('pjbank', { credencial: 'cred', chave: SEGREDO });
const sicredi = (extra = {}) =>
  criarConexao('sicredi', {
    apiKey: 'chave',
    codigoAcesso: 'codigo',
    cooperativa: '0100',
    posto: '02',
    codigoBeneficiario: '12345',
    ...extra,
  });

async function criarCobranca(dados: Partial<typeof cobrancas.$inferInsert> = {}) {
  const [c] = await b.db
    .insert(cobrancas)
    .values({
      condominioId: JARDIM,
      unidadeId: UNIDADE,
      competencia: '2030-01',
      vencimento: '2026-12-10',
      valorCentavos: 35_075,
      status: 'emitida',
      emitidaEm: AGORA,
      criadoEm: AGORA,
      ...dados,
    })
    .returning();
  await b.db.insert(cobrancaItens).values({
    condominioId: JARDIM,
    cobrancaId: c!.id,
    tipo: 'outro',
    descricao: 'Taxa de teste',
    valorCentavos: 35_075,
  });
  return c!;
}
const ler = async (id: string) =>
  (await b.db.select().from(cobrancas).where(eq(cobrancas.id, id)))[0]!;
const pendenciasDe = (id: string) =>
  b.db.select().from(conciliacaoPendencias).where(eq(conciliacaoPendencias.cobrancaId, id));

const REGISTRO = {
  nossonumero: '555001',
  linkBoleto: 'https://api.pjbank.com.br/boletos/1',
  linhaDigitavel: '0339',
  pedido_numero: 'pedido-1',
  qrcode: 'pix',
};
const NAO_EXISTE = { status: 404, corpo: {} };

beforeAll(async () => {
  b = await criarBancoTeste({ seed: true });
  await b.db
    .update(usuarios)
    .set({ cpfCifrado: cifrar(chaves, CPF, `cpf:${JULIA}`) })
    .where(eq(usuarios.id, JULIA));
  await b.db
    .update(unidades)
    .set({ responsavelFinanceiroId: JULIA })
    .where(eq(unidades.id, UNIDADE));
});
afterAll(() => b.fechar());
beforeEach(async () => {
  log = criarLog();
  agora = AGORA;
  chamadas = [];
  responder = () => {
    throw new Error('chamada inesperada');
  };
  await b.db.delete(jobs);
  await b.db.update(conexoesBancarias).set({ status: 'pendente' });
  // As emitidas de um teste não podem entrar na varredura do próximo.
  await b.db
    .update(cobrancas)
    .set({ status: 'cancelada' })
    .where(and(eq(cobrancas.condominioId, JARDIM), eq(cobrancas.status, 'emitida')));
});

describe('registro no banco', () => {
  it('registra uma vez, com os dados do pagador, e nada secreto fica no job ou no log', async () => {
    const conexao = await pjbank();
    const c = await criarCobranca();
    responder = () => ({ corpo: REGISTRO });
    expect(await rodar('banco.registrar', c.id)).toMatchObject({
      status: 'concluido',
      payload: {},
    });
    expect(await ler(c.id)).toMatchObject({
      status: 'registrada',
      provedor: 'pjbank',
      conexaoId: conexao.id,
      nossoNumero: '555001',
      pixCopiaCola: 'pix',
      erroRegistro: null,
    });
    expect(JSON.parse(chamadas[0]!.corpo!)).toMatchObject({
      cpf_cliente: CPF,
      valor: '350.75',
      pedido_numero: seuNumeroDe(c.id),
    });
    await rodar('banco.registrar', c.id);
    expect(vezes('POST')).toBe(1);
    const visivel = JSON.stringify([await b.db.select().from(jobs), log.linhas]);
    for (const segredo of [SEGREDO, CPF, '0339']) expect(visivel.includes(segredo)).toBe(false);
  });

  it('Efí: a cobrança leva a URL de aviso da conexão com o token; sem APP_URL, não', async () => {
    const TOKEN = 'token-webhook-ficticio-efi';
    const conexao = await criarConexao('efi', {
      clientId: 'Client_Id_teste',
      clientSecret: 'Client_Secret_teste',
      tokenWebhook: TOKEN,
    });
    responder = (req) =>
      req.url.endsWith('/v1/authorize')
        ? { corpo: { access_token: 'tok-efi-teste', expires_in: 600, token_type: 'Bearer' } }
        : { corpo: { code: 200, data: { charge_id: 4217058, barcode: '1', link: 'https://l' } } };
    const metadata = () =>
      JSON.parse(chamadas.find((c) => c.url.endsWith('/v1/charge/one-step'))!.corpo!).metadata;
    try {
      appUrl = 'https://www.exemplo.com.br';
      const c = await criarCobranca();
      expect(await rodar('banco.registrar', c.id)).toMatchObject({ status: 'concluido' });
      expect(metadata()).toEqual({
        custom_id: c.id,
        notification_url: `https://www.exemplo.com.br/api/webhooks/bancos/efi/${conexao.id}?token=${TOKEN}`,
      });

      appUrl = undefined;
      chamadas = [];
      const sem = await criarCobranca();
      await rodar('banco.registrar', sem.id);
      expect(metadata()).toEqual({ custom_id: sem.id });
    } finally {
      appUrl = undefined;
    }
    expect(JSON.stringify([await b.db.select().from(jobs), log.linhas])).not.toContain(TOKEN);
  });

  it('multa e juros do boleto: os gravados na cobrança; zero na segunda via com encargos', async () => {
    await pjbank();
    responder = () => ({ corpo: REGISTRO });
    const corpoDe = async (id: string) => {
      chamadas = [];
      await rodar('banco.registrar', id);
      return JSON.parse(chamadas.find((c) => c.metodo === 'POST')!.corpo!);
    };
    // A configuração é 2% e 1% a.m.; a cobrança foi emitida com 1% e 0,5% a.m.
    const gravada = await criarCobranca({ multaPontosBase: 100, jurosMensalPontosBase: 50 });
    expect(await corpoDe(gravada.id)).toMatchObject({ multa: '1.00', juros: '0.50' });
    responder = () => ({ corpo: { ...REGISTRO, nossonumero: '555009' } });
    const segunda = await criarCobranca({ valorCentavos: 36_000 });
    await b.db.insert(cobrancaItens).values({
      condominioId: JARDIM,
      cobrancaId: segunda.id,
      tipo: 'encargos',
      descricao: 'Encargos de atraso',
      valorCentavos: 925,
      referenciaId: gravada.id,
    });
    expect(await corpoDe(segunda.id)).toMatchObject({
      valor: '360.00',
      multa: '0.00',
      juros: '0.00',
    });
  });

  it('resposta perdida: consulta antes e só registra de novo se o boleto não existir', async () => {
    await pjbank();
    const c = await criarCobranca();
    responder = () => prazo();
    expect((await rodar('banco.registrar', c.id))!.status).toBe('falhou');
    expect(await ler(c.id)).toMatchObject({ provedor: 'pjbank', nossoNumero: null });
    expect(vezes('POST')).toBe(1);

    // O banco está fora do ar também na consulta: nenhum registro.
    avancar();
    await rodarFila();
    expect([vezes('GET'), vezes('POST')]).toEqual([1, 1]);

    avancar();
    const corpo = { ...REGISTRO, nossonumero: '555002' };
    responder = (req) => (req.metodo === 'GET' ? NAO_EXISTE : { corpo });
    await rodarFila();
    expect([vezes('GET'), vezes('POST')]).toEqual([2, 2]);
    expect(await ler(c.id)).toMatchObject({ status: 'registrada', nossoNumero: '555002' });
  });

  it('resposta perdida de um boleto que existe: nunca emite outro', async () => {
    await pjbank();
    const c = await criarCobranca();
    responder = () => ({ status: 500 });
    await rodar('banco.registrar', c.id);
    responder = () => ({ corpo: [{ registro_sistema_bancario: 'pendente', valor: '350.75' }] });
    // Nem com a fila, nem com a varredura, nem com um pedido novo.
    for (let i = 0; i < 3; i++) {
      avancar();
      await rodarFila();
      await consultarCobrancas(b.db, log, agora, 'test');
      await rodar('banco.registrar', c.id);
    }
    expect(vezes('POST')).toBe(1);
    expect(await ler(c.id)).toMatchObject({ nossoNumero: null, provedor: 'pjbank' });
    expect(await pendenciasDe(c.id)).toMatchObject([{ criticidade: 'critica', status: 'aberta' }]);
  });

  it('banco que não permite consultar sem o número: uma pessoa confere', async () => {
    await sicredi();
    const c = await criarCobranca();
    responder = (req) => (/\/token$/.test(req.url) ? { corpo: { access_token: 't' } } : prazo());
    await rodar('banco.registrar', c.id);
    expect(vezes('POST')).toBe(1);
    avancar();
    await rodarFila();
    expect((await jobDe('banco.registrar', c.id))!.status).toBe('morto');
    expect(vezes('POST')).toBe(1);
    expect(await pendenciasDe(c.id)).toHaveLength(1);
    expect((await ler(c.id)).erroRegistro).toContain('não registra de novo');
  });

  it('resposta perdida na última tentativa: a varredura cria a pendência, sem registrar', async () => {
    await sicredi();
    const c = await criarCobranca();
    responder = (req) => (/\/token$/.test(req.url) ? { corpo: { access_token: 't' } } : prazo());
    await noJardim((tx) => enfileirarBanco(tx, JARDIM, 'banco.registrar', [c.id], agora));
    await b.db.update(jobs).set({ maxTentativas: 1 });
    await rodarFila();
    expect((await jobDe('banco.registrar', c.id))!.status).toBe('morto');
    expect(await pendenciasDe(c.id)).toHaveLength(0);
    for (let i = 0; i < 2; i++) {
      avancar();
      await consultarCobrancas(b.db, log, agora, 'test');
      await rodarFila();
    }
    expect(await pendenciasDe(c.id)).toHaveLength(1);
    expect(vezes('POST')).toBe(1);
  });

  it('falha antes de pedir o boleto ou recusa clara não deixa dúvida e volta ao início', async () => {
    const conexao = await sicredi();
    const semLogin = await criarCobranca();
    responder = () => prazo();
    expect((await rodar('banco.registrar', semLogin.id))!.status).toBe('falhou');
    expect(await ler(semLogin.id)).toMatchObject({ provedor: null, conexaoId: null });

    const recusada = await criarCobranca();
    responder = (req) =>
      /\/token$/.test(req.url) ? { corpo: { access_token: 't' } } : { status: 422 };
    expect((await rodar('banco.registrar', recusada.id))!.status).toBe('morto');
    expect(await ler(recusada.id)).toMatchObject({ provedor: null, status: 'emitida' });
    expect((await ler(recusada.id)).erroRegistro).toContain('recusou');

    const semSenha = await criarCobranca();
    responder = () => ({ status: 401 });
    await rodar('banco.registrar', semSenha.id);
    const [atual] = await b.db
      .select()
      .from(conexoesBancarias)
      .where(eq(conexoesBancarias.id, conexao.id));
    expect(atual).toMatchObject({ status: 'erro' });
    expect(atual!.ultimoErro).toContain('credenciais');
  });

  it('sem CPF, com desconto, vencida ou de outro condomínio: não chama o banco', async () => {
    await pjbank();
    const outraUnidade = idFixo('unidade:jardim:0:102');
    const semCpf = await criarCobranca({ unidadeId: outraUnidade });
    await b.db
      .update(unidades)
      .set({ responsavelFinanceiroId: null })
      .where(eq(unidades.id, outraUnidade));
    await rodar('banco.registrar', semCpf.id);
    expect((await ler(semCpf.id)).erroRegistro).toContain('CPF');

    const vencida = await criarCobranca({ vencimento: '2026-11-01' });
    await rodar('banco.registrar', vencida.id);
    const doJardim = await criarCobranca();
    await rodar('banco.registrar', doJardim.id, AURORA);
    expect((await ler(doJardim.id)).provedor).toBeNull();

    const [antes] = await b.db
      .select({ c: schema.condominios.configuracoes })
      .from(schema.condominios)
      .where(eq(schema.condominios.id, JARDIM));
    const configurar = (configuracoes: unknown) =>
      b.db
        .update(schema.condominios)
        .set({ configuracoes })
        .where(eq(schema.condominios.id, JARDIM));
    await configurar({ cobranca: { descontoPontualidadePontosBase: 500 } });
    const comDesconto = await criarCobranca();
    await rodar('banco.registrar', comDesconto.id);
    await configurar(antes!.c);
    expect((await ler(comDesconto.id)).erroRegistro).toContain('desconto');
    expect(chamadas).toHaveLength(0);
  });
});

describe('consulta, webhook e cancelamento', () => {
  const comBoleto = async (conexaoId: string, nossoNumero: string, extra = {}) =>
    criarCobranca({
      provedor: 'sicredi',
      conexaoId,
      nossoNumero,
      status: 'registrada',
      registradaEm: depois(-3 * 60 * 60_000),
      ...extra,
    });
  const sicrediResponde = (consulta: () => Resposta) => {
    responder = (req) => {
      if (/\/token$/.test(req.url)) return { corpo: { access_token: 't' } };
      return req.metodo === 'GET' ? consulta() : { corpo: {} };
    };
  };
  const liquidado = (valor: number) => ({
    corpo: { situacao: 'LIQUIDADO', dadosLiquidacao: { data: '2026-11-12', valor } },
  });

  it('o aviso sem assinatura só baixa com o valor da consulta (D24)', async () => {
    const conexao = await sicredi();
    const c = await comBoleto(conexao.id, '7001');
    const [evento] = await noJardim((tx) =>
      gravarEventos(
        tx,
        conexao,
        [
          {
            idEvento: 'aviso-1',
            provedor: 'sicredi',
            tipo: 'paga',
            ref: { nossoNumero: '7001' },
            // Valor e data falsos: não podem ser usados.
            valorPagoCentavos: 1,
            dataOcorrencia: '2026-01-01',
            exigeConfirmacao: true,
          },
        ],
        agora,
      ),
    );
    sicrediResponde(() => liquidado(350.75));
    await rodar('banco.evento', evento!.id);
    expect(await ler(c.id)).toMatchObject({
      status: 'paga',
      pagoEm: '2026-11-12',
      valorPagoCentavos: 35_075,
    });
    await rodar('banco.evento', evento!.id);
    await rodar('banco.consultar', c.id);
    const linhas = await b.db.select().from(lancamentos).where(eq(lancamentos.cobrancaId, c.id));
    expect(linhas.reduce((s, l) => s + l.valorCentavos, 0)).toBe(35_075);
  });

  it('aviso falso não baixa; consulta com valor divergente vira pendência', async () => {
    const conexao = await sicredi();
    const c = await comBoleto(conexao.id, '7010');
    const [evento] = await noJardim((tx) =>
      gravarEventos(
        tx,
        conexao,
        [
          {
            idEvento: 'falso',
            provedor: 'sicredi',
            tipo: 'paga',
            ref: { nossoNumero: '7010' },
            valorPagoCentavos: 35_075,
            dataOcorrencia: '2026-11-12',
            exigeConfirmacao: true,
          },
        ],
        agora,
      ),
    );
    sicrediResponde(() => ({ corpo: { situacao: 'EM CARTEIRA' } }));
    await rodar('banco.evento', evento!.id);
    expect((await ler(c.id)).status).toBe('registrada');
    expect(await pendenciasDe(c.id)).toHaveLength(0);

    sicrediResponde(() => liquidado(300));
    for (let i = 0; i < 2; i++) await rodar('banco.consultar', c.id);
    expect((await ler(c.id)).status).toBe('registrada');
    expect(await pendenciasDe(c.id)).toMatchObject([{ tipo: 'valor_divergente' }]);
  });

  it('só libera a cobrança nova quando a consulta confirma o cancelamento', async () => {
    const conexao = await sicredi();
    const antiga = await comBoleto(conexao.id, '7020', { status: 'cancelada' });
    const nova = await criarCobranca();
    await noJardim((tx) => cancelarNoBanco(tx, [antiga], [nova], agora));
    let situacao = 'EM CARTEIRA';
    let registros = 0;
    responder = (req) => {
      if (/\/token$/.test(req.url)) return { corpo: { access_token: 't' } };
      if (req.metodo === 'GET') return { corpo: { situacao } };
      if (req.metodo === 'POST') {
        registros++;
        return { corpo: { nossoNumero: '7021' } };
      }
      return { corpo: {} };
    };
    await rodarFila();
    expect(vezes('PATCH')).toBe(1);
    // O banco aceitou o pedido, mas o boleto ainda pode ser pago.
    await rodar('banco.registrar', nova.id);
    await consultarCobrancas(b.db, log, agora, 'test');
    await rodarFila();
    expect(registros).toBe(0);
    expect((await ler(nova.id)).erroRegistro).toContain('cancelamento');

    situacao = 'BAIXADO POR SOLICITACAO';
    avancar();
    await rodarFila();
    await rodarFila();
    expect(registros).toBe(1);
    expect(await ler(nova.id)).toMatchObject({ status: 'registrada', nossoNumero: '7021' });
    expect(await ler(antiga.id)).toMatchObject({ provedor: null, nossoNumero: '7020' });
  });

  it('boleto antigo pago no meio da troca vira pendência, e a nova fica sem boleto', async () => {
    const conexao = await sicredi();
    const antiga = await comBoleto(conexao.id, '7030', { status: 'cancelada' });
    const nova = await criarCobranca();
    await noJardim((tx) => cancelarNoBanco(tx, [antiga], [nova], agora));
    sicrediResponde(() => liquidado(350.75));
    await rodarFila();
    expect(vezes('PATCH')).toBe(0);
    expect(await pendenciasDe(antiga.id)).toMatchObject([{ tipo: 'evento_sem_cobranca' }]);
    await rodar('banco.registrar', nova.id);
    expect((await ler(nova.id)).provedor).toBeNull();
  });

  it('a agenda consulta só os boletos de banco com API, vencidos ou sem notícia há 2 h', async () => {
    const conexao = await sicredi();
    const semNoticia = await comBoleto(conexao.id, '7040');
    const recente = await comBoleto(conexao.id, '7041', { registradaEm: AGORA });
    const vencida = await comBoleto(conexao.id, '7042', {
      registradaEm: AGORA,
      vencimento: '2026-11-03',
    });
    const paga = await comBoleto(conexao.id, '7043', { status: 'paga' });
    expect(await consultarCobrancas(b.db, log, agora, 'test')).toBe(true);
    const ids = [semNoticia.id, recente.id, vencida.id, paga.id];
    const pedidas = await b.db
      .select({ chave: jobs.chaveUnica })
      .from(jobs)
      .where(
        inArray(
          jobs.chaveUnica,
          ids.map((id) => `banco.consultar:${id}`),
        ),
      );
    expect(pedidas.map((p) => p.chave).sort()).toEqual(
      [semNoticia.id, vencida.id].map((id) => `banco.consultar:${id}`).sort(),
    );
    const simuladas = await b.db
      .select({ id: cobrancas.id })
      .from(cobrancas)
      .where(eq(cobrancas.provedor, 'simulado'));
    const todas = await b.db.select().from(jobs).where(like(jobs.chaveUnica, 'banco.consultar:%'));
    expect(
      todas.some((j) => simuladas.some((s) => j.chaveUnica === `banco.consultar:${s.id}`)),
    ).toBe(false);
  });
});

describe('teste de conexão', () => {
  it('ativa a conexão e pede o registro das emitidas antes dela, menos as importadas', async () => {
    const conexao = await criarConexao(
      'pjbank',
      { credencial: 'cred', chave: SEGREDO },
      { status: 'pendente' },
    );
    const emitida = await criarCobranca();
    const vencida = await criarCobranca({ vencimento: '2026-11-01' });
    const importada = await criarCobranca();
    await b.db
      .update(cobrancaItens)
      .set({ descricao: 'Cobrança importada da administradora anterior' })
      .where(eq(cobrancaItens.cobrancaId, importada.id));
    responder = () => ({ status: 401 });
    const situacao = async () =>
      (await b.db.select().from(conexoesBancarias).where(eq(conexoesBancarias.id, conexao.id)))[0]!;
    await rodar('banco.testar', conexao.id);
    expect(await situacao()).toMatchObject({ status: 'erro' });

    responder = (req) => ({ corpo: req.metodo === 'GET' ? [] : REGISTRO });
    await rodar('banco.testar', conexao.id);
    expect(await situacao()).toMatchObject({ status: 'ativa', ultimoErro: null });
    expect(await jobDe('banco.registrar', emitida.id)).toBeDefined();
    expect(await jobDe('banco.registrar', vencida.id)).toBeUndefined();
    expect(await jobDe('banco.registrar', importada.id)).toBeUndefined();
  });

  it('sem chave mestra válida, os jobs dos bancos ficam desligados em produção', () => {
    const env = { NODE_ENV: 'production', ARQUIVOS_DIR: arquivosDir };
    expect(lerConfigBancos(env, log)).toBeUndefined();
    expect(lerConfigBancos({ ...env, CHAVE_MESTRA: 'curta' }, log)).toBeUndefined();
    expect(
      lerConfigBancos({ ...env, CHAVE_MESTRA: chaves.chaveMestra }, log)?.chaves.chaveMestra,
    ).toBe(chaves.chaveMestra);
    expect(log.linhas.join()).not.toContain('curta');
  });

  it('a URL de aviso dos bancos só vale com APP_URL https fora da máquina local', () => {
    const env = { NODE_ENV: 'test', ARQUIVOS_DIR: arquivosDir };
    const url = (APP_URL?: string) => lerConfigBancos({ ...env, APP_URL }, log)?.appUrl;
    expect(url('https://www.kondify.com.br/')).toBe('https://www.kondify.com.br');
    expect(url('http://www.kondify.com.br')).toBeUndefined();
    expect(url('https://localhost:5173')).toBeUndefined();
    expect(url('nao e url')).toBeUndefined();
    expect(url()).toBeUndefined();
  });
});

describe('remessa CNAB', () => {
  const CNAB = {
    agencia: '1234',
    conta: '56789',
    convenio: '4321',
    carteira: '9',
    nossoNumeroInicial: '500',
    remessaInicial: '42',
  };
  const cnab = (provedor = 'cnab240', bancoCnab = 'sicoob') =>
    criarConexao(provedor, CNAB, { bancoCnab });
  const remessasDe = (conexaoId: string) =>
    b.db
      .select()
      .from(remessasCnab)
      .where(eq(remessasCnab.conexaoId, conexaoId))
      .orderBy(remessasCnab.nomeArquivo);

  it('numera em sequência, não repete boletos e pede a baixa dos cancelados', async () => {
    const conexao = await cnab();
    const a = await criarCobranca();
    const c = await criarCobranca();
    expect((await rodar('banco.remessa', conexao.id))!.status).toBe('concluido');
    const numeros = [await ler(a.id), await ler(c.id)].map((x) => x.nossoNumero).sort();
    expect(numeros).toEqual(['500', '501']);
    expect(await ler(a.id)).toMatchObject({ status: 'emitida', provedor: 'cnab240' });
    // Nada pendente: repetir não gera outro arquivo.
    await rodar('banco.remessa', conexao.id);
    const [primeira, ...resto] = await remessasDe(conexao.id);
    expect(resto).toHaveLength(0);
    expect(primeira).toMatchObject({ quantidade: 2, status: 'gerada' });
    expect(primeira!.nomeArquivo).toMatch(/_000042\.REM$/);

    const antiga = await ler(a.id);
    const nova = await criarCobranca();
    await noJardim((tx) => cancelarNoBanco(tx, [antiga], [nova], agora));
    await rodarFila();
    const segunda = (await remessasDe(conexao.id))[1]!;
    expect(segunda).toMatchObject({ quantidade: 1 });
    expect(segunda.nomeArquivo).toMatch(/_000043\.REM$/);
    // A nova espera o retorno confirmar a baixa.
    expect((await ler(nova.id)).nossoNumero).toBeNull();
    const [arquivo] = await b.db
      .select()
      .from(schema.arquivos)
      .where(eq(schema.arquivos.id, segunda.arquivoId));
    const linhas = readFileSync(join(arquivosDir, arquivo!.caminho), 'latin1').split('\r\n');
    expect(linhas[2]!.slice(15, 17)).toBe('02');
    expect(Number(linhas[2]!.slice(37, 57))).toBe(Number(antiga.nossoNumero));
    const visivel = JSON.stringify([await b.db.select().from(jobs), log.linhas]);
    expect(visivel).not.toContain(CPF);
  });

  it('duas remessas ao mesmo tempo não repetem número nem boleto', async () => {
    // No PGlite as transações rodam uma por vez; a corrida de verdade só aparece no Postgres real.
    const x = await cnab();
    const criadas = [await criarCobranca(), await criarCobranca(), await criarCobranca()];
    await Promise.all([1, 2, 3, 4].map(() => gerarRemessa(config(), JARDIM, x.id, agora)));
    const numeros = await Promise.all(criadas.map(async (c) => (await ler(c.id)).nossoNumero));
    expect(new Set(numeros).size).toBe(3);
    expect(numeros).not.toContain(null);
    const geradas = await remessasDe(x.id);
    expect(geradas.reduce((s, r) => s + r.quantidade, 0)).toBe(3);
    expect(new Set(geradas.map((r) => r.nomeArquivo)).size).toBe(geradas.length);
  });

  it('erro na geração desfaz tudo e não deixa arquivo no disco', async () => {
    const conexao = await cnab('cnab400', 'sicoob');
    const c = await criarCobranca();
    const antes = readdirSync(arquivosDir, { recursive: true }).length;
    expect((await rodar('banco.remessa', conexao.id))!.status).toBe('morto');
    expect(await remessasDe(conexao.id)).toHaveLength(0);
    expect((await ler(c.id)).nossoNumero).toBeNull();
    expect(readdirSync(arquivosDir, { recursive: true })).toHaveLength(antes);
  });

  it('um condomínio não gera a remessa da conexão de outro', async () => {
    const conexao = await cnab();
    const c = await criarCobranca();
    await rodar('banco.remessa', conexao.id, AURORA);
    expect(await remessasDe(conexao.id)).toHaveLength(0);
    expect((await ler(c.id)).nossoNumero).toBeNull();
  });
});

describe('geração mensal', () => {
  it('gera o mês uma única vez em cada condomínio', async () => {
    const dia = new Date('2026-12-01T09:00:00Z');
    const total = () => b.db.$count(cobrancas, eq(cobrancas.competencia, '2026-12'));
    expect(await total()).toBe(0);
    expect(await gerarCobrancas(b.db, log, dia, 'test')).toBe(true);
    const primeira = await total();
    expect(primeira).toBeGreaterThan(0);
    expect(await gerarCobrancas(b.db, log, dia, 'test')).toBe(true);
    expect(await total()).toBe(primeira);
  });
});
