/** Assinatura do SaaS com um Asaas falso, por trás do cliente HTTP de verdade (PRD §15). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import { processarFila } from '../src/fila.js';
import { expirarTokens } from '../src/jobs/limpeza.js';
import {
  atualizarAssinaturas,
  criarHandlersSaas,
  referenciaDe,
  situacaoPorAtraso,
} from '../src/saas.js';
import { centavosParaReais, criarClienteAsaas, reaisParaCentavos } from '../src/saasAsaas.js';
import { AGORA, criarLog, depois, inserirJob, lerJob } from './apoio.js';

const { assinaturasSaas, condominios, faturasSaas, jobs, webhookAsaasEventos } = schema;

const JARDIM = idFixo('condominio:jardim');
const AURORA = idFixo('condominio:aurora');
const CARLOS = idFixo('usuario:carlos');
const HOJE = diaEmSaoPaulo(AGORA);
const CHAVE = '$aact_chave_secreta_de_teste';
const BASE = 'https://api-sandbox.asaas.com/v3';

type Objeto = Record<string, unknown>;

/** Asaas em memória. `antes` roda antes de responder (corridas) e pode devolver outra resposta. */
function criarAsaasFalso() {
  const f = {
    clientes: [] as Objeto[],
    assinaturas: [] as Objeto[],
    cobrancas: [] as Objeto[],
    chamadas: [] as string[],
    opcoes: [] as RequestInit[],
    antes: null as null | ((chamada: string) => Promise<Response | void> | Response | void),
    depoisDeCriar: null as null | (() => void),
    cobrar(id: string, campos: Objeto = {}) {
      f.cobrancas.push({
        id,
        subscription: 'sub_1',
        value: 99.9,
        status: 'PENDING',
        dueDate: somarDias(HOJE, 3),
        deleted: false,
        ...campos,
      });
    },
  };
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });
  const fetchFalso = (async (entrada: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(entrada));
    const caminho = url.pathname.replace('/v3', '');
    const chamada = `${init.method} ${caminho}`;
    f.chamadas.push(chamada);
    f.opcoes.push(init);
    const outra = await f.antes?.(chamada);
    if (outra) return outra;
    const [, recurso, id, sub] = caminho.split('/');
    const tabela = { customers: f.clientes, subscriptions: f.assinaturas, payments: f.cobrancas }[
      recurso as 'payments'
    ];
    if (sub === 'pixQrCode') return json({ payload: `pix-${id}` });
    if (init.method === 'GET' && !id) {
      const data = tabela.filter(
        (o) =>
          !o.deleted &&
          ['externalReference', 'subscription'].every(
            (k) => !url.searchParams.has(k) || o[k] === url.searchParams.get(k),
          ),
      );
      return json({ data, hasMore: false });
    }
    if (init.method === 'POST') {
      const prefixo = recurso === 'customers' ? 'cus' : 'sub';
      const novo = {
        status: 'ACTIVE',
        ...(JSON.parse(String(init.body)) as Objeto),
        id: `${prefixo}_${tabela.length + 1}`,
        deleted: false,
      };
      tabela.push(novo);
      if (recurso === 'subscriptions') f.depoisDeCriar?.();
      return json(novo);
    }
    const alvo = tabela.find((o) => o.id === id);
    if (!alvo) return json({ errors: [{ description: 'dado pessoal' }] }, 404);
    if (init.method === 'DELETE') {
      alvo.deleted = true;
      for (const c of f.cobrancas) if (c.subscription === id) c.deleted = true;
    }
    return json(alvo);
  }) as typeof fetch;
  return { f, cliente: criarClienteAsaas({ baseUrl: BASE, apiKey: CHAVE, fetch: fetchFalso }) };
}

let b: BancoTeste;
let falso: ReturnType<typeof criarAsaasFalso>;
let log: ReturnType<typeof criarLog>;

beforeAll(async () => {
  b = await criarBancoTeste({ seed: true });
});
afterAll(() => b.fechar());
beforeEach(async () => {
  for (const t of [jobs, faturasSaas, assinaturasSaas, webhookAsaasEventos]) await b.db.delete(t);
  await b.db.update(condominios).set({ statusAssinatura: 'piloto', pilotoAte: null });
  falso = criarAsaasFalso();
  log = criarLog();
});

const processar = (agora = AGORA) =>
  processarFila({
    db: b.db,
    log,
    handlers: criarHandlersSaas({ db: b.db, asaas: falso.cliente }),
    agora: () => agora,
  });
const PEDIDO = { forma: 'pix', valorCentavos: 9990, usuarioId: CARLOS };
const pedir = (payload: Objeto = PEDIDO, condominioId = JARDIM) =>
  inserirJob(b.db, {
    tipo: 'saas.contratar',
    condominioId,
    payload,
    chaveUnica: `saas.contratar:${condominioId}`,
  });
const pedirCancelamento = async () => {
  await situar('cancelada');
  return inserirJob(b.db, {
    tipo: 'saas.cancelar',
    condominioId: JARDIM,
    chaveUnica: `saas.cancelar:${JARDIM}`,
  });
};
const situar = (statusAssinatura: string, id = JARDIM) =>
  b.db.update(condominios).set({ statusAssinatura }).where(eq(condominios.id, id));
const situacao = async (id = JARDIM) =>
  (await b.db.select().from(condominios).where(eq(condominios.id, id)))[0]!.statusAssinatura;
const assinatura = async (id = JARDIM) =>
  (await b.db.select().from(assinaturasSaas).where(eq(assinaturasSaas.condominioId, id)))[0];
const faturas = async () =>
  Object.fromEntries((await b.db.select().from(faturasSaas)).map((x) => [x.asaasCobrancaId, x]));
const criacoes = () => falso.f.chamadas.filter((c) => c === 'POST /subscriptions').length;

/** Assinatura já contratada e vinculada. */
async function vincular(status: string, proximoVencimento = somarDias(HOJE, 3)) {
  falso.f.clientes.push({ id: 'cus_1', externalReference: referenciaDe(JARDIM) });
  falso.f.assinaturas.push({
    id: 'sub_1',
    externalReference: referenciaDe(JARDIM),
    value: 99.9,
    billingType: 'PIX',
    cycle: 'MONTHLY',
    status: 'ACTIVE',
    nextDueDate: somarDias(HOJE, 33),
    deleted: false,
  });
  await situar(status);
  const [a] = await b.db
    .insert(assinaturasSaas)
    .values({
      condominioId: JARDIM,
      asaasClienteId: 'cus_1',
      asaasAssinaturaId: 'sub_1',
      status,
      formaPagamento: 'pix',
      valorCentavos: 9990,
      proximoVencimento,
    })
    .returning();
  return a!;
}
const faturar = (assinaturaId: string, id: string, status: string, vencimento: string) =>
  b.db.insert(faturasSaas).values({
    condominioId: JARDIM,
    assinaturaId,
    asaasCobrancaId: id,
    competencia: vencimento.slice(0, 7),
    valorCentavos: 9990,
    vencimento,
    status,
  });
let eventoSeq = 0;
async function avisar(resumo: Objeto, evento = 'PAYMENT_RECEIVED') {
  const [e] = await b.db
    .insert(webhookAsaasEventos)
    .values({ idEvento: `evt_${++eventoSeq}`, evento, payloadResumido: resumo })
    .returning();
  const jobId = await inserirJob(b.db, { tipo: 'saas.evento', payload: { id: e!.id } });
  const processado = async () =>
    (await b.db.select().from(webhookAsaasEventos).where(eq(webhookAsaasEventos.id, e!.id)))[0]!
      .processadoEm;
  return { jobId, processado };
}
const doPagamento = (cobranca: string) => ({ cobranca, assinatura: 'sub_1' });

describe('dinheiro e prazos', () => {
  it('converte reais e centavos sem perder nada', () => {
    for (const c of [1, 10, 99, 100, 9990, 1999, 110, 29, 57, 123456789])
      expect(reaisParaCentavos(JSON.parse(JSON.stringify(centavosParaReais(c))))).toBe(c);
    for (const v of ['99.90', 1.234, -1, NaN, null, 1e21]) expect(reaisParaCentavos(v)).toBeNull();
  });

  it('muda exatamente depois do 15º e do 45º dia', () => {
    const em = (dias: number) => situacaoPorAtraso(somarDias(HOJE, -dias), HOJE);
    expect([0, 15, 16, 45, 46].map(em)).toEqual([
      'ativa',
      'ativa',
      'inadimplente',
      'inadimplente',
      'suspensa',
    ]);
  });
});

describe('cliente HTTP', () => {
  it('só fala com os hosts oficiais, com prazo e sem seguir redirecionamento', async () => {
    for (const baseUrl of [
      'http://api.asaas.com/v3',
      'https://api.asaas.com.evil.com/v3',
      'https://evil.com',
      '',
    ])
      expect(() => criarClienteAsaas({ baseUrl, apiKey: CHAVE })).toThrow('oficial');
    falso.f.antes = () => new Response(null, { status: 302, headers: { location: 'https://x' } });
    await expect(falso.cliente.obterAssinatura('sub_1')).rejects.toThrow('Asaas 302');
    expect(falso.f.opcoes[0]).toMatchObject({ redirect: 'manual' });
    expect(falso.f.opcoes[0]!.signal).toBeInstanceOf(AbortSignal);
  });

  it('o erro não leva a chave nem o corpo da resposta', async () => {
    const id = await pedir();
    falso.f.antes = (c) =>
      c === 'POST /customers'
        ? new Response('{"errors":[{"description":"CNPJ 11444777000161"}]}', { status: 400 })
        : undefined;
    await processar();
    const job = await lerJob(b.db, id);
    expect(job).toMatchObject({ status: 'morto', ultimoErro: 'Asaas 400 em /customers' });
    expect(log.linhas.join()).not.toMatch(/aact|11444777/);
  });
});

describe('contratação', () => {
  it('cria uma assinatura mensal, com o valor do servidor, e tira do piloto', async () => {
    await pedir();
    falso.f.depoisDeCriar = () => falso.f.cobrar('pay_1');
    await processar();
    expect(falso.f.assinaturas).toMatchObject([
      {
        customer: 'cus_1',
        billingType: 'PIX',
        value: 99.9,
        cycle: 'MONTHLY',
        nextDueDate: somarDias(HOJE, 3),
        externalReference: referenciaDe(JARDIM),
      },
    ]);
    expect(await assinatura()).toMatchObject({
      asaasClienteId: 'cus_1',
      asaasAssinaturaId: 'sub_1',
      valorCentavos: 9990,
      formaPagamento: 'pix',
      status: 'ativa',
      proximoVencimento: somarDias(HOJE, 3),
    });
    expect(await situacao()).toBe('ativa');
    expect(await faturas()).toMatchObject({
      pay_1: { status: 'pendente', valorCentavos: 9990, pixCopiaCola: 'pix-pay_1' },
    });
    expect(await situacao(AURORA)).toBe('piloto');
  });

  it('a cobrança começa depois do piloto', async () => {
    const pilotoAte = somarDias(HOJE, 20);
    await b.db.update(condominios).set({ pilotoAte }).where(eq(condominios.id, JARDIM));
    await pedir();
    await processar();
    expect(falso.f.assinaturas[0]!.nextDueDate).toBe(somarDias(pilotoAte, 1));
  });

  it('quem está bloqueado não volta só por contratar, só por pagar', async () => {
    await situar('suspensa');
    await pedir();
    falso.f.depoisDeCriar = () => falso.f.cobrar('pay_1');
    await processar();
    expect(await situacao()).toBe('suspensa');
    falso.f.cobrancas[0]!.status = 'RECEIVED';
    await avisar(doPagamento('pay_1'));
    await processar();
    expect(await situacao()).toBe('ativa');
  });

  it('resposta perdida: acha a assinatura criada e não cria outra', async () => {
    const id = await pedir();
    falso.f.depoisDeCriar = () => {
      throw new Error('conexão caiu depois de criar');
    };
    await processar();
    expect(await lerJob(b.db, id)).toMatchObject({
      status: 'falhou',
      payload: { criacaoIniciada: true },
    });
    falso.f.depoisDeCriar = null;
    await processar(depois(60_000));
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    expect((await assinatura())!.asaasAssinaturaId).toBe('sub_1');
    expect(criacoes()).toBe(1);
  });

  it('(b) criação sem resposta e sem assinatura: nunca cria outra e vai para o dead-letter', async () => {
    const id = await pedir();
    falso.f.antes = (c) => {
      if (c === 'POST /subscriptions') throw new TypeError('sem resposta');
    };
    for (let i = 0; i < 10; i++) await processar(depois(i * 2 * 60 * 60_000));
    falso.f.antes = null;
    const job = await lerJob(b.db, id);
    expect(job).toMatchObject({ status: 'morto', payload: { criacaoIniciada: true } });
    expect(job.ultimoErro).toContain('criação sem resposta');
    expect(criacoes()).toBe(1);

    // Reprocessar mantém o payload: só consulta.
    await b.db.update(jobs).set({ status: 'pendente', tentativas: 0 }).where(eq(jobs.id, id));
    await processar(depois(48 * 60 * 60_000));
    expect(criacoes()).toBe(1);

    // Cancelar confirma no Asaas que não há assinatura e destrava um novo pedido.
    await b.db.update(jobs).set({ status: 'morto' }).where(eq(jobs.id, id));
    await pedirCancelamento();
    await processar(depois(49 * 60 * 60_000));
    expect(await lerJob(b.db, id)).toMatchObject({ status: 'concluido', payload: {} });
  });

  it('recusa certa (429) não deixa marca: a tentativa seguinte cria', async () => {
    const id = await pedir();
    falso.f.antes = (c) =>
      c === 'POST /subscriptions' ? new Response(null, { status: 429 }) : undefined;
    await processar();
    expect((await lerJob(b.db, id)).payload).toEqual(PEDIDO);
    falso.f.antes = null;
    await processar(depois(60_000));
    expect((await assinatura())!.asaasAssinaturaId).toBe('sub_1');
  });

  it('dois workers e um pedido repetido não criam outra assinatura', async () => {
    const id = await pedir();
    await Promise.all([processar(), processar()]);
    await b.db.update(jobs).set({ status: 'pendente', payload: PEDIDO }).where(eq(jobs.id, id));
    await processar();
    expect(criacoes()).toBe(1);
  });

  it('assinatura existente com outro valor, ou duas, param para o superadmin', async () => {
    const id = await pedir({ ...PEDIDO, valorCentavos: 5000 });
    await vincular('piloto');
    await b.db.update(assinaturasSaas).set({ asaasAssinaturaId: null });
    await processar();
    expect(await lerJob(b.db, id)).toMatchObject({ status: 'morto' });
    expect((await assinatura())!.asaasAssinaturaId).toBeNull();
    falso.f.assinaturas.push({ ...falso.f.assinaturas[0], id: 'sub_2' });
    await b.db
      .update(jobs)
      .set({ status: 'pendente', tentativas: 0, payload: PEDIDO })
      .where(eq(jobs.id, id));
    await processar();
    expect((await lerJob(b.db, id)).ultimoErro).toContain('mais de uma');
    expect(criacoes()).toBe(0);
  });
});

describe('cancelamento', () => {
  it('remove no Asaas, cancela as faturas abertas e libera nova contratação', async () => {
    const a = await vincular('ativa');
    falso.f.cobrar('pay_1');
    await faturar(a.id, 'pay_0', 'paga', somarDias(HOJE, -30));
    await faturar(a.id, 'pay_1', 'pendente', somarDias(HOJE, 3));
    await pedirCancelamento();
    await processar();
    expect(falso.f.assinaturas[0]!.deleted).toBe(true);
    expect(await assinatura()).toMatchObject({ asaasAssinaturaId: null, proximoVencimento: null });
    expect(await faturas()).toMatchObject({
      pay_0: { status: 'paga' },
      pay_1: { status: 'cancelada' },
    });
    expect(await situacao()).toBe('cancelada');
  });

  it('fatura paga antes da remoção fica paga; com cobrança aberta, nada é dado como feito', async () => {
    const a = await vincular('ativa');
    falso.f.cobrar('pay_1', { subscription: 'outra', status: 'PENDING' });
    await faturar(a.id, 'pay_1', 'pendente', somarDias(HOJE, 3));
    const id = await pedirCancelamento();
    await processar();
    expect((await lerJob(b.db, id)).ultimoErro).toContain('cobrança em aberto');
    expect((await assinatura())!.asaasAssinaturaId).toBe('sub_1');

    falso.f.cobrancas[0]!.status = 'RECEIVED';
    await processar(depois(60_000));
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    expect(await faturas()).toMatchObject({ pay_1: { status: 'paga' } });
    expect((await assinatura())!.asaasAssinaturaId).toBeNull();
    expect(await situacao()).toBe('cancelada');
  });

  it('(c) pedido antes de a contratação começar: nada é criado', async () => {
    const id = await pedir();
    await pedirCancelamento();
    await processar();
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    expect(criacoes()).toBe(0);
    expect(await situacao()).toBe('cancelada');
  });

  it('(c) pedido durante a criação: espera o vínculo e então remove', async () => {
    const id = await pedir();
    let cancelamento = '';
    falso.f.antes = async (c) => {
      if (c !== 'POST /subscriptions') return;
      cancelamento = await pedirCancelamento();
      // Outro worker pega o cancelamento enquanto a criação está em andamento.
      await processar();
      expect(await lerJob(b.db, cancelamento)).toMatchObject({
        status: 'pendente',
        tentativas: 0,
      });
    };
    await processar();
    falso.f.antes = null;
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    expect(await situacao()).toBe('cancelada');
    await processar(depois(61_000));
    expect((await lerJob(b.db, cancelamento)).status).toBe('concluido');
    expect(falso.f.assinaturas).toMatchObject([{ deleted: true }]);
    expect((await assinatura())!.asaasAssinaturaId).toBeNull();
  });

  it('(c) criação sem resposta: o cancelamento espera e remove a que aparecer', async () => {
    const id = await pedir();
    falso.f.depoisDeCriar = () => {
      throw new Error('conexão caiu depois de criar');
    };
    await processar();
    const cancelamento = await pedirCancelamento();
    await processar();
    expect((await lerJob(b.db, cancelamento)).status).toBe('pendente');
    await processar(depois(61_000));
    await processar(depois(3 * 61_000));
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    expect((await lerJob(b.db, cancelamento)).status).toBe('concluido');
    expect(falso.f.assinaturas).toMatchObject([{ deleted: true }]);
  });

  it('com a conta errada do Asaas, nada é dado como cancelado', async () => {
    await vincular('ativa');
    falso.f.clientes.length = 0;
    falso.f.assinaturas.length = 0;
    const id = await pedirCancelamento();
    await processar();
    expect((await lerJob(b.db, id)).status).toBe('morto');
    expect((await assinatura())!.asaasAssinaturaId).toBe('sub_1');
  });

  it('pagamento durante o cancelamento é registrado, mas não reativa', async () => {
    await vincular('ativa');
    const id = await pedirCancelamento();
    await b.db
      .update(jobs)
      .set({ executarEm: depois(60_000) })
      .where(eq(jobs.id, id));
    falso.f.cobrar('pay_1', { status: 'RECEIVED' });
    await avisar(doPagamento('pay_1'));
    await processar();
    expect(await faturas()).toMatchObject({ pay_1: { status: 'paga' } });
    expect(await situacao()).toBe('cancelada');
  });

  it('assinatura removida no painel do Asaas fica cancelada aqui', async () => {
    await vincular('ativa');
    falso.f.assinaturas[0]!.deleted = true;
    await avisar({ assinatura: 'sub_1', cobranca: null }, 'SUBSCRIPTION_DELETED');
    await processar();
    expect(await situacao()).toBe('cancelada');
    expect((await assinatura())!.asaasAssinaturaId).toBeNull();
  });
});

describe('webhook e sincronização', () => {
  it('o evento sozinho não libera: vale o que o Asaas responde', async () => {
    const a = await vincular('inadimplente', somarDias(HOJE, -20));
    await faturar(a.id, 'pay_1', 'vencida', somarDias(HOJE, -20));
    falso.f.cobrar('pay_1', { status: 'OVERDUE', dueDate: somarDias(HOJE, -20) });
    const e = await avisar(doPagamento('pay_1'));
    await processar();
    expect(await e.processado()).not.toBeNull();
    expect(await situacao()).toBe('inadimplente');
    expect(await faturas()).toMatchObject({ pay_1: { status: 'vencida' } });
  });

  it('fora de ordem e repetido: o vencido que chega depois do pago não volta atrás', async () => {
    const a = await vincular('inadimplente', somarDias(HOJE, -20));
    await faturar(a.id, 'pay_1', 'vencida', somarDias(HOJE, -20));
    falso.f.cobrar('pay_1', {
      status: 'RECEIVED',
      dueDate: somarDias(HOJE, -20),
      paymentDate: HOJE,
    });
    await avisar(doPagamento('pay_1'));
    await avisar(doPagamento('pay_1'));
    await avisar(doPagamento('pay_1'), 'PAYMENT_OVERDUE');
    await processar();
    expect(await situacao()).toBe('ativa');
    const f = await faturas();
    expect(Object.keys(f)).toEqual(['pay_1']);
    expect(f.pay_1).toMatchObject({ status: 'paga' });
    expect(diaEmSaoPaulo(f.pay_1!.pagoEm!)).toBe(HOJE);
    expect(await assinatura()).toMatchObject({ proximoVencimento: somarDias(HOJE, 33) });
  });

  it('valor divergente não paga a fatura nem libera, e aparece no dead-letter', async () => {
    const a = await vincular('inadimplente', somarDias(HOJE, -20));
    await faturar(a.id, 'pay_1', 'vencida', somarDias(HOJE, -20));
    for (const campos of [{ value: 1 }, { value: 99.9, originalValue: 200 }]) {
      falso.f.cobrancas.length = 0;
      falso.f.cobrar('pay_1', { status: 'RECEIVED', ...campos });
      const e = await avisar(doPagamento('pay_1'));
      await processar();
      expect(await faturas()).toMatchObject({ pay_1: { status: 'vencida' } });
      expect(await situacao()).toBe('inadimplente');
      expect(await lerJob(b.db, e.jobId)).toMatchObject({ status: 'morto' });
      expect((await lerJob(b.db, e.jobId)).ultimoErro).toContain('valor divergente');
      expect(await e.processado()).toBeNull();
    }
  });

  it('cobrança de outra assinatura ou assinatura de outra referência não vale', async () => {
    await vincular('inadimplente');
    falso.f.cobrar('pay_9', { status: 'RECEIVED', subscription: 'sub_9' });
    await avisar(doPagamento('pay_9'));
    await processar();
    expect(await faturas()).toEqual({});
    falso.f.assinaturas[0]!.externalReference = referenciaDe(AURORA);
    falso.f.cobrar('pay_1', { status: 'RECEIVED' });
    const e = await avisar(doPagamento('pay_1'));
    await processar();
    expect((await lerJob(b.db, e.jobId)).status).toBe('morto');
    expect(await situacao()).toBe('inadimplente');
  });

  it('cobrança removida sai das abertas', async () => {
    const a = await vincular('ativa');
    await faturar(a.id, 'pay_1', 'pendente', somarDias(HOJE, 3));
    await faturar(a.id, 'pay_2', 'pendente', somarDias(HOJE, 4));
    falso.f.cobrar('pay_1', { deleted: true });
    await avisar(doPagamento('pay_1'), 'PAYMENT_DELETED');
    await processar();
    expect(await faturas()).toMatchObject({
      pay_1: { status: 'cancelada' },
      pay_2: { status: 'cancelada' },
    });
  });

  it('(d) evento que chega antes de o id ser gravado espera e é processado depois', async () => {
    const id = await pedir();
    let e!: Awaited<ReturnType<typeof avisar>>;
    falso.f.depoisDeCriar = () => falso.f.cobrar('pay_1', { status: 'RECEIVED' });
    falso.f.antes = async (c) => {
      // A assinatura já existe no Asaas, mas a contratação ainda não gravou o id.
      if (c !== 'POST /subscriptions') return;
      falso.f.antes = null;
      falso.f.assinaturas.push({ id: 'sub_1', externalReference: referenciaDe(JARDIM) });
      e = await avisar(doPagamento('pay_1'));
      await processar();
      expect(await e.processado()).toBeNull();
      expect(await lerJob(b.db, e.jobId)).toMatchObject({ status: 'pendente', tentativas: 0 });
      falso.f.assinaturas.length = 0;
    };
    await processar();
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    await processar(depois(61_000));
    expect(await e.processado()).not.toBeNull();
    expect(await faturas()).toMatchObject({ pay_1: { status: 'paga' } });
  });

  it('(d) assinatura nossa sem vínculo não é dada como processada; a de outro projeto é', async () => {
    falso.f.assinaturas.push(
      { id: 'sub_1', externalReference: referenciaDe(JARDIM) },
      { id: 'sub_8', externalReference: 'outro-projeto' },
    );
    const nossa = await avisar(doPagamento('pay_1'));
    const alheia = await avisar({ cobranca: 'pay_8', assinatura: 'sub_8' });
    const avulsa = await avisar({ cobranca: 'pay_7', assinatura: null });
    await processar();
    expect(await lerJob(b.db, nossa.jobId)).toMatchObject({ status: 'morto' });
    expect(await nossa.processado()).toBeNull();
    expect(await alheia.processado()).not.toBeNull();
    expect(await avulsa.processado()).not.toBeNull();
  });

  it('(e) aviso durante uma sincronização: a leitura antiga não apaga a nova', async () => {
    await vincular('inadimplente', somarDias(HOJE, -20));
    falso.f.cobrar('pay_1', { status: 'OVERDUE', dueDate: somarDias(HOJE, -20) });
    const lento = await inserirJob(b.db, {
      tipo: 'saas.sincronizar',
      condominioId: JARDIM,
      chaveUnica: `saas.sincronizar:${JARDIM}`,
    });
    falso.f.antes = async (c) => {
      // A lista antiga (vencida) já foi lida; agora o pagamento entra e outro worker o processa.
      if (c !== 'GET /payments/pay_1/pixQrCode') return;
      falso.f.antes = null;
      falso.f.cobrancas[0]!.status = 'RECEIVED';
      await avisar(doPagamento('pay_1'));
      await processar();
      expect(await situacao()).toBe('ativa');
    };
    await processar();
    expect(await lerJob(b.db, lento)).toMatchObject({ status: 'falhou' });
    expect(await faturas()).toMatchObject({ pay_1: { status: 'paga' } });
    expect(await situacao()).toBe('ativa');
    await processar(depois(60_000));
    expect((await lerJob(b.db, lento)).status).toBe('concluido');
    expect(await faturas()).toMatchObject({ pay_1: { status: 'paga' } });
  });

  describe('(f) estorno e pagamento na mesma sincronização', () => {
    const rodar = async (
      inicial: string,
      cobrancas: [id: string, status: string, dias: number][],
    ) => {
      const a = await vincular(inicial);
      for (const [id, status, dias] of cobrancas) {
        const vencimento = somarDias(HOJE, dias);
        falso.f.cobrar(id, { status, dueDate: vencimento });
        await faturar(a.id, id, status === 'REFUNDED' ? 'paga' : 'pendente', vencimento);
      }
      await avisar(doPagamento(cobrancas[0]![0]));
      await processar();
      return situacao();
    };

    it('o estorno da mais nova bloqueia, mesmo com a antiga paga', async () => {
      const r = await rodar('ativa', [
        ['pay_a', 'RECEIVED', -40],
        ['pay_b', 'REFUNDED', -5],
      ]);
      expect(r).toBe('inadimplente');
    });

    it('o estorno de uma antiga não afeta a mais nova paga', async () => {
      const r = await rodar('inadimplente', [
        ['pay_a', 'REFUNDED', -40],
        ['pay_b', 'RECEIVED', -5],
      ]);
      expect(r).toBe('ativa');
    });

    it('outra vencida há 20 ou 50 dias continua valendo', async () => {
      expect(
        await rodar('suspensa', [
          ['pay_a', 'REFUNDED', -60],
          ['pay_b', 'RECEIVED', -5],
          ['pay_c', 'OVERDUE', -20],
        ]),
      ).toBe('inadimplente');
      expect((await assinatura())!.proximoVencimento).toBe(somarDias(HOJE, -20));
    });

    it('outra vencida há 50 dias suspende, mesmo com o pagamento', async () => {
      const r = await rodar('ativa', [
        ['pay_a', 'REFUNDED', -60],
        ['pay_b', 'RECEIVED', -5],
        ['pay_c', 'OVERDUE', -50],
      ]);
      expect(r).toBe('suspensa');
    });

    it('outra pendente no prazo não bloqueia', async () => {
      const r = await rodar('inadimplente', [
        ['pay_a', 'REFUNDED', -60],
        ['pay_b', 'RECEIVED', -5],
        ['pay_c', 'PENDING', 10],
      ]);
      expect(r).toBe('ativa');
    });

    it('no mesmo vencimento, o estorno pesa mais', async () => {
      const r = await rodar('suspensa', [
        ['pay_a', 'REFUNDED', -5],
        ['pay_b', 'RECEIVED', -5],
      ]);
      expect(r).toBe('suspensa');
    });
  });
});

describe('job assinaturas-saas', () => {
  const rodar = (temAsaas = false) => atualizarAssinaturas(b.db, log, AGORA, temAsaas);

  it('aplica os 15 e os 45 dias e nunca melhora a situação', async () => {
    await vincular('ativa', somarDias(HOJE, -15));
    await rodar();
    expect(await situacao()).toBe('ativa');
    await b.db.update(assinaturasSaas).set({ proximoVencimento: somarDias(HOJE, -16) });
    await rodar();
    expect(await situacao()).toBe('inadimplente');
    expect((await assinatura())!.status).toBe('inadimplente');
    await b.db.update(assinaturasSaas).set({ proximoVencimento: somarDias(HOJE, -46) });
    await rodar();
    expect(await situacao()).toBe('suspensa');
    await b.db.update(assinaturasSaas).set({ proximoVencimento: somarDias(HOJE, 10) });
    await rodar();
    expect(await situacao()).toBe('suspensa');
    const auditados = await b.db
      .select()
      .from(schema.auditoria)
      .where(
        and(eq(schema.auditoria.acao, 'saas.situacao'), eq(schema.auditoria.condominioId, JARDIM)),
      );
    expect(auditados.length).toBeGreaterThanOrEqual(2);
  });

  it('piloto vencido bloqueia; sem data, continua', async () => {
    await b.db
      .update(condominios)
      .set({ pilotoAte: somarDias(HOJE, -16) })
      .where(eq(condominios.id, JARDIM));
    await rodar();
    expect(await situacao()).toBe('inadimplente');
    expect(await situacao(AURORA)).toBe('piloto');
  });

  it('pede uma sincronização por assinatura, sem repetir a pendente', async () => {
    await vincular('ativa');
    await rodar(true);
    await rodar(true);
    expect(await b.db.select().from(jobs)).toMatchObject([
      { tipo: 'saas.sincronizar', condominioId: JARDIM },
    ]);
    await processar();
    await rodar(true);
    expect(await b.db.select().from(jobs)).toMatchObject([{ status: 'pendente' }]);
  });
});

describe('limpeza', () => {
  it('não apaga o token que marca o e-mail como confirmado', async () => {
    const { tokensSenha } = schema;
    const base = { usuarioId: CARLOS, usadoEm: AGORA };
    await b.db.insert(tokensSenha).values([
      { ...base, tokenHash: 'confirmado', expiraEm: new Date('9999-12-31T00:00:00Z') },
      { ...base, tokenHash: 'vencido', expiraEm: depois(-1) },
    ]);
    await expirarTokens(b.db, AGORA);
    expect(await b.db.select().from(tokensSenha)).toMatchObject([{ tokenHash: 'confirmado' }]);
  });
});
