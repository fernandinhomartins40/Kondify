/** Assinatura do SaaS pela API (PRD §15): preço, pedido único, faturas, webhook e 402. */
import { readFileSync } from 'node:fs';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import { configTeste, lerConfig } from '../src/app.js';
import { EVENTOS_ASAAS } from '../src/servicos/saas.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

const { assinaturasSaas, condominios, faturasSaas, jobs, webhookAsaasEventos } = schema;
const TOKEN = 't'.repeat(40);
const CONFIG = configTeste({
  asaasWebhookToken: TOKEN,
  asaasConfigurado: true,
  precoBaseCentavos: 4990,
  precoPorUnidadeCentavos: 150,
});
/** 8 unidades no Jardim. */
const VALOR = 4990 + 8 * 150;

let amb: Ambiente;
let carlos: string;
let julia: string;

beforeAll(async () => {
  amb = await criarAmbiente({ config: CONFIG, rateLimit: false });
  await ativarTotp(amb, ID.carlos);
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
  julia = await sessaoDe(amb, ID.julia);
});
afterAll(async () => {
  await amb.fechar();
});
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
beforeEach(async () => {
  await db(async (tx) => {
    for (const t of [jobs, faturasSaas, assinaturasSaas, webhookAsaasEventos]) await tx.delete(t);
    await tx.update(condominios).set({ statusAssinatura: 'piloto', pilotoAte: null });
  });
});

const contratar = (cookie = carlos, formaPagamento = 'pix') =>
  amb.chamar('assinaturaContratar', {
    cookie,
    condominio: ID.jardim,
    corpo: { formaPagamento, valorCentavos: 1, valorMensalCentavos: 1 },
  });
const plano = (c: Chamada = {}) =>
  amb.chamar('assinaturaPlano', { cookie: carlos, condominio: ID.jardim, ...c });
const pedidos = () =>
  db((tx) => tx.select().from(jobs).where(like(jobs.tipo, 'saas.%')).orderBy(jobs.id));
const vincular = (proximoVencimento: string, condominioId = ID.jardim) =>
  db((tx) =>
    tx
      .insert(assinaturasSaas)
      .values({
        condominioId,
        asaasAssinaturaId: `sub_${condominioId}`,
        formaPagamento: 'boleto',
        valorCentavos: 1234,
        proximoVencimento,
      })
      .returning(),
  ).then((l) => l[0]!);

describe('configuração', () => {
  it('preço vazio ou inválido nunca vira zero, e só o host oficial vale', () => {
    for (const v of [undefined, '', '10.5', '-1', 'abc'])
      expect(lerConfig({ NODE_ENV: 'test', PRECO_BASE_CENTAVOS: v }).precoBaseCentavos).toBeNull();
    const asaas = (ASAAS_BASE_URL: string, ASAAS_API_KEY = 'x') =>
      lerConfig({ NODE_ENV: 'test', ASAAS_BASE_URL, ASAAS_API_KEY }).asaasConfigurado;
    expect(asaas('https://api.asaas.com/v3/')).toBe(true);
    expect(asaas('https://api.asaas.com/v3', '')).toBe(false);
    expect(asaas('https://api.asaas.com.evil.com/v3')).toBe(false);
  });

  it('sem preço ou sem chave: erro claro e nada na fila', async () => {
    await amb.reiniciar({ config: { ...CONFIG, precoPorUnidadeCentavos: null } });
    expect((await plano()).json().erro).toContain('preço da assinatura');
    expect((await contratar()).statusCode).toBe(409);
    await amb.reiniciar({ config: { ...CONFIG, asaasConfigurado: false } });
    expect((await contratar()).json().erro).toContain('pagamento da assinatura');
    await amb.reiniciar({
      config: { ...CONFIG, precoBaseCentavos: 0, precoPorUnidadeCentavos: 0 },
    });
    expect((await contratar()).json().erro).toContain('ainda não foi configurado');
    expect(await pedidos()).toEqual([]);
    await amb.reiniciar();
  });
});

describe('plano e contratação', () => {
  it('o valor sai do servidor, não do cliente, e só a gestão contrata', async () => {
    expect((await contratar(julia)).statusCode).toBe(403);
    expect((await plano()).json()).toMatchObject({
      status: 'piloto',
      unidadesAtivas: 8,
      valorMensalCentavos: VALOR,
      formaPagamento: null,
    });
    const r = await contratar();
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ valorMensalCentavos: VALOR, formaPagamento: 'pix' });
    expect(await pedidos()).toMatchObject([
      {
        tipo: 'saas.contratar',
        condominioId: ID.jardim,
        payload: { forma: 'pix', valorCentavos: VALOR, usuarioId: ID.carlos },
      },
    ]);
  });

  it('(a) pedidos simultâneos, e repetidos enquanto o primeiro anda, geram um só', async () => {
    const rs = await Promise.all([contratar(), contratar(carlos, 'boleto'), contratar()]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(new Set(rs.map((r) => r.json().formaPagamento)).size).toBe(1);
    const [antes, ...resto] = await pedidos();
    expect(resto).toEqual([]);
    for (const status of ['executando', 'falhou']) {
      await db((tx) =>
        tx
          .update(jobs)
          .set({ status, payload: { ...(antes!.payload as object), criacaoIniciada: true } }),
      );
      expect((await contratar(carlos, 'boleto')).statusCode).toBe(200);
      const [j] = await pedidos();
      expect(j).toMatchObject({ status, payload: { criacaoIniciada: true } });
    }
  });

  it('(b) criação sem resposta no dead-letter trava o pedido novo; recusa comum, não', async () => {
    await contratar();
    await db((tx) => tx.update(jobs).set({ status: 'morto', payload: { criacaoIniciada: true } }));
    const travado = await contratar();
    expect(travado.statusCode).toBe(409);
    expect(travado.json().erro).toContain('não confirmou');
    expect(await pedidos()).toMatchObject([
      { status: 'morto', payload: { criacaoIniciada: true } },
    ]);
    await db((tx) => tx.update(jobs).set({ payload: { forma: 'pix' } }));
    expect((await contratar(carlos, 'boleto')).statusCode).toBe(200);
    expect(await pedidos()).toMatchObject([{ status: 'pendente', payload: { forma: 'boleto' } }]);
  });

  it('já contratada ou com cancelamento em andamento: 409', async () => {
    await vincular('2026-12-01');
    expect((await plano()).json()).toMatchObject({
      valorMensalCentavos: 1234,
      proximoVencimento: '2026-12-01',
      formaPagamento: 'boleto',
    });
    expect((await contratar()).json().erro).toContain('já foi contratada');
    await db((tx) =>
      tx.insert(jobs).values({
        tipo: 'saas.cancelar',
        condominioId: ID.jardim,
        chaveUnica: `saas.cancelar:${ID.jardim}`,
        status: 'morto',
      }),
    );
    expect((await contratar()).json().erro).toContain('cancelamento');
  });

  it('funciona com a assinatura vencida, para regularizar', async () => {
    await db((tx) => tx.update(condominios).set({ statusAssinatura: 'suspensa' }));
    expect((await contratar()).statusCode).toBe(200);
  });
});

describe('402 no limite exato', () => {
  it('o 15º dia depois do vencimento ainda vale; o 16º, não', async () => {
    const hoje = diaEmSaoPaulo(amb.relogio.agora());
    await db((tx) => tx.update(condominios).set({ statusAssinatura: 'ativa' }));
    await vincular(somarDias(hoje, -15));
    const criar = (nome: string) =>
      amb.chamar('blocoCriar', { cookie: carlos, condominio: ID.jardim, corpo: { nome } });
    expect((await criar('Bloco 15')).statusCode).toBe(200);
    await db((tx) => tx.update(assinaturasSaas).set({ proximoVencimento: somarDias(hoje, -16) }));
    const r = await criar('Bloco 16');
    expect(r.statusCode).toBe(402);
    expect(r.json().codigo).toBe('assinatura_vencida');
    expect((await plano()).statusCode).toBe(200);
  });
});

describe('faturas', () => {
  it('só as do próprio condomínio, sem oferecer pagamento das encerradas', async () => {
    const jardim = await vincular('2026-12-01');
    const aurora = await vincular('2026-12-01', ID.aurora);
    const nova = (a: typeof jardim, id: string, status: string) => ({
      condominioId: a.condominioId,
      assinaturaId: a.id,
      asaasCobrancaId: id,
      competencia: '2026-12',
      valorCentavos: 1234,
      vencimento: '2026-12-01',
      status,
      pixCopiaCola: `pix-${id}`,
      urlBoleto: 'https://www.asaas.com/b/pdf/x',
    });
    for (const f of [
      nova(jardim, 'pay_1', 'paga'),
      nova(jardim, 'pay_2', 'pendente'),
      nova(aurora, 'pay_3', 'pendente'),
    ])
      await db((tx) => tx.insert(faturasSaas).values(f));
    const listar = (query: Record<string, string>) =>
      amb.chamar('assinaturaFaturas', { cookie: carlos, condominio: ID.jardim, query });
    const p1 = (await listar({ limite: '1' })).json();
    expect(p1.itens).toMatchObject([{ status: 'pendente', pixCopiaECola: 'pix-pay_2' }]);
    const p2 = (await listar({ limite: '1', cursor: p1.proximoCursor })).json();
    expect(p2).toMatchObject({
      itens: [{ status: 'paga', pixCopiaECola: null, urlBoleto: null }],
      proximoCursor: null,
    });
  });
});

describe('webhook', () => {
  const corpo = (id: string, event = 'PAYMENT_RECEIVED') => ({
    id,
    event,
    payment: {
      id: 'pay_1',
      subscription: 'sub_1',
      value: 99.9,
      status: 'RECEIVED',
      creditCard: { numero: 'dado-sensivel' },
    },
  });
  const enviar = (dados: object, token: string | null = TOKEN) =>
    amb.chamar('webhookAsaas', {
      corpo: dados,
      semCsrf: true,
      headers: token === null ? {} : { 'asaas-access-token': token },
    });
  const eventos = () => db((tx) => tx.select().from(webhookAsaasEventos));

  it('token ausente ou errado: 401 e nada gravado', async () => {
    for (const token of [null, '', 'errado', TOKEN.slice(1)])
      expect((await enviar(corpo('evt_0'), token)).statusCode).toBe(401);
    expect(await eventos()).toEqual([]);
    expect(await pedidos()).toEqual([]);
  });

  it('repetido e simultâneo: um evento e um job, só com os ids, e nada muda na hora', async () => {
    const rs = await Promise.all([1, 2, 3].map(() => enviar(corpo('evt_1'))));
    rs.push(await enviar(corpo('evt_1')));
    for (const r of rs) expect(r.json()).toEqual({ recebido: true });
    const [e, ...resto] = await eventos();
    expect(resto).toEqual([]);
    expect(e).toMatchObject({
      evento: 'PAYMENT_RECEIVED',
      payloadResumido: { cobranca: 'pay_1', assinatura: 'sub_1' },
      processadoEm: null,
    });
    expect(JSON.stringify(e)).not.toContain('sensivel');
    expect(await pedidos()).toMatchObject([{ tipo: 'saas.evento', payload: { id: e!.id } }]);
    const [c] = await db((tx) =>
      tx.select().from(condominios).where(eq(condominios.id, ID.jardim)),
    );
    expect(c!.statusAssinatura).toBe('piloto');
  });

  it('corpo inválido: 400; evento sem uso ou com id estranho: 200, sem gravar', async () => {
    expect((await enviar({ event: 'PAYMENT_RECEIVED' })).statusCode).toBe(400);
    expect((await enviar(corpo('evt_2', 'PAYMENT_CHECKOUT_VIEWED'))).statusCode).toBe(200);
    const estranho = corpo('evt_3');
    estranho.payment.id = '../../x';
    estranho.payment.subscription = 'a b';
    expect((await enviar(estranho)).statusCode).toBe(200);
    expect(await eventos()).toEqual([]);
  });

  it('evento de assinatura também é aceito', async () => {
    await enviar({ id: 'evt_4', event: 'SUBSCRIPTION_DELETED', subscription: { id: 'sub_1' } });
    expect(await eventos()).toMatchObject([
      { payloadResumido: { cobranca: null, assinatura: 'sub_1' } },
    ]);
  });

  it('o script do webhook cadastra os mesmos eventos que a API trata', () => {
    const script = readFileSync(
      new URL('../../../deploy/asaas-webhook.sh', import.meta.url),
      'utf8',
    );
    const lista = /^EVENTOS=\(([^)]+)\)/m.exec(script)![1]!.trim().split(/\s+/);
    expect(lista).toEqual(EVENTOS_ASAAS);
  });
});
