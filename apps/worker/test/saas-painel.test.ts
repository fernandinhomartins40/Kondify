/** Operações do /super no Asaas e regras da A14 no worker, com um Asaas falso (sem rede). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import { processarFila } from '../src/fila.js';
import { avisosDoDia, handlerComunicado, sinalDeVida, zerarSinal } from '../src/plataforma.js';
import { handlerEmailPlataforma } from '../src/plataformaEmail.js';
import { atualizarAssinaturas, criarHandlersSaas, referenciaDe } from '../src/saas.js';
import { criarClienteAsaas } from '../src/saasAsaas.js';
import { ErroEnvio } from '../src/envio.js';
import { AGORA, criarLog, depois, inserirJob, lerJob } from './apoio.js';

const { assinaturasSaas, condominios, emailsPlataforma, estadoPlataforma, faturasSaas, jobs } =
  schema;
const JARDIM = idFixo('condominio:jardim');
const HOJE = diaEmSaoPaulo(AGORA);
const BASE = 'https://api-sandbox.asaas.com/v3';
type Objeto = Record<string, unknown>;

function asaasFalso() {
  const f = {
    cobrancas: [] as Objeto[],
    chamadas: [] as string[],
    /** Falha de rede na próxima chamada deste tipo (resposta incerta). */
    cair: null as string | null,
    /** O Asaas aplica antes de "cair" (a resposta se perde depois do efeito). */
    aplicarAntesDeCair: false,
  };
  const json = (c: unknown, status = 200) => new Response(JSON.stringify(c), { status });
  const assinatura = {
    id: 'sub_1',
    externalReference: referenciaDe(JARDIM),
    value: 99.9,
    billingType: 'PIX',
    cycle: 'MONTHLY',
    status: 'ACTIVE',
    nextDueDate: somarDias(HOJE, 3),
    deleted: false,
  };
  const fetchFalso = (async (entrada: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(entrada));
    const caminho = url.pathname.replace('/v3', '');
    const chamada = `${init.method} ${caminho}`;
    f.chamadas.push(chamada);
    const [, recurso, id, sub] = caminho.split('/');
    const corpo = init.body ? (JSON.parse(String(init.body)) as Objeto) : {};
    const aplicar = () => {
      const c = f.cobrancas.find((x) => x.id === id);
      if (sub === 'receiveInCash' && c) c.status = 'RECEIVED_IN_CASH';
      if (sub === 'refund' && c) c.status = 'REFUNDED';
      if (recurso === 'payments' && init.method === 'PUT' && c) c.dueDate = corpo.dueDate;
      if (recurso === 'payments' && init.method === 'DELETE' && c) c.deleted = true;
      if (recurso === 'subscriptions' && init.method === 'PUT') {
        if (corpo.billingType) assinatura.billingType = String(corpo.billingType);
        if (corpo.nextDueDate) assinatura.nextDueDate = String(corpo.nextDueDate);
      }
    };
    if (f.cair && chamada.startsWith(f.cair)) {
      f.cair = null;
      if (f.aplicarAntesDeCair) aplicar();
      throw new TypeError('fetch failed');
    }
    if (recurso === 'customers')
      return json({
        data: [{ id: 'cus_1', externalReference: referenciaDe(JARDIM) }],
        hasMore: false,
      });
    if (recurso === 'webhooks') return json({ data: [], hasMore: false });
    if (recurso === 'subscriptions') {
      if (init.method === 'PUT') aplicar();
      return json(assinatura);
    }
    if (recurso === 'payments' && !id)
      return json({ data: f.cobrancas.filter((c) => !c.deleted), hasMore: false });
    const c = f.cobrancas.find((x) => x.id === id);
    if (!c) return json({}, 404);
    if (sub === 'pixQrCode') return json({ payload: 'pix' });
    aplicar();
    return json(c);
  }) as typeof fetch;
  return {
    f,
    cliente: criarClienteAsaas({ baseUrl: BASE, apiKey: '$aact_teste', fetch: fetchFalso }),
  };
}

let b: BancoTeste;
let falso: ReturnType<typeof asaasFalso>;
let log: ReturnType<typeof criarLog>;
beforeAll(async () => {
  b = await criarBancoTeste({ seed: true });
});
afterAll(() => b.fechar());
beforeEach(async () => {
  for (const t of [jobs, faturasSaas, assinaturasSaas, emailsPlataforma, estadoPlataforma])
    await b.db.delete(t);
  await b.db
    .update(condominios)
    .set({ statusAssinatura: 'ativa', pilotoAte: null, acessoManual: null, acessoManualAte: null });
  falso = asaasFalso();
  log = criarLog();
});

const processar = (agora = AGORA) =>
  processarFila({
    db: b.db,
    log,
    handlers: criarHandlersSaas({ db: b.db, asaas: falso.cliente, appUrl: 'https://app.test' }),
    agora: () => agora,
  });

async function vincular(ambiente: string | null = 'sandbox', status = 'pendente') {
  const [a] = await b.db
    .insert(assinaturasSaas)
    .values({
      condominioId: JARDIM,
      asaasAssinaturaId: 'sub_1',
      asaasClienteId: 'cus_1',
      status: 'ativa',
      formaPagamento: 'pix',
      valorCentavos: 9990,
      proximoVencimento: somarDias(HOJE, 3),
      asaasAmbiente: ambiente,
    })
    .returning();
  falso.f.cobrancas.push({
    id: 'pay_1',
    subscription: 'sub_1',
    value: 99.9,
    status: status === 'paga' ? 'RECEIVED' : 'PENDING',
    dueDate: somarDias(HOJE, 3),
    deleted: false,
  });
  const [f] = await b.db
    .insert(faturasSaas)
    .values({
      condominioId: JARDIM,
      assinaturaId: a!.id,
      asaasCobrancaId: 'pay_1',
      competencia: HOJE.slice(0, 7),
      valorCentavos: 9990,
      vencimento: somarDias(HOJE, 3),
      status,
    })
    .returning();
  return f!;
}
const operar = (faturaId: string, payload: Objeto) =>
  inserirJob(b.db, {
    tipo: 'saas.fatura',
    condominioId: JARDIM,
    chaveUnica: `op:${Math.random()}`,
    payload: { faturaId, ...payload },
  });
const posts = (sufixo: string) => falso.f.chamadas.filter((c) => c.endsWith(sufixo)).length;

describe('operações de fatura', () => {
  it('receber em dinheiro com resposta perdida: confere o Asaas e não repete', async () => {
    const f = await vincular();
    falso.f.cair = 'POST /payments/pay_1/receiveInCash';
    falso.f.aplicarAntesDeCair = true;
    const id = await operar(f.id, { acao: 'receber_dinheiro', pagoEm: HOJE });
    await processar();
    expect((await lerJob(b.db, id)).status).toBe('falhou');
    await processar(depois(60_000));
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    expect(posts('/receiveInCash')).toBe(1);
  });

  it('estorno incerto que o Asaas não mostra: para como pendência, sem segundo pedido', async () => {
    const f = await vincular('sandbox', 'paga');
    falso.f.cair = 'POST /payments/pay_1/refund';
    const id = await operar(f.id, { acao: 'estornar' });
    await processar();
    await processar(depois(60_000));
    const j = await lerJob(b.db, id);
    expect(j.status).toBe('morto');
    expect(j.ultimoErro).toMatch(/resposta incerta/);
    expect(posts('/refund')).toBe(1);
  });

  it('prorrogar e cancelar já feitos contam como feitos; ambiente diferente não chama nada', async () => {
    const f = await vincular();
    const p = await operar(f.id, { acao: 'prorrogar', vencimento: somarDias(HOJE, 10) });
    await processar();
    expect((await lerJob(b.db, p)).status).toBe('concluido');
    expect(falso.f.cobrancas[0]!.dueDate).toBe(somarDias(HOJE, 10));
    const c = await operar(f.id, { acao: 'cancelar' });
    await processar(depois(1000));
    expect((await lerJob(b.db, c)).status).toBe('concluido');
    // Sincronização pedida e auditoria gravada.
    expect((await b.db.select().from(jobs).where(eq(jobs.tipo, 'saas.sincronizar'))).length).toBe(
      1,
    );

    await b.db.update(assinaturasSaas).set({ asaasAmbiente: 'producao' });
    const antes = falso.f.chamadas.length;
    const x = await operar(f.id, { acao: 'cancelar' });
    await processar(depois(2000));
    expect((await lerJob(b.db, x)).ultimoErro).toMatch(/ambiente producao/);
    expect(falso.f.chamadas.slice(antes).filter((s) => !s.startsWith('GET /payments?'))).toEqual(
      [],
    );
  });

  it('alterar forma e vencimento da assinatura', async () => {
    await vincular();
    const id = await inserirJob(b.db, {
      tipo: 'saas.alterar',
      condominioId: JARDIM,
      payload: { formaPagamento: 'boleto', proximoVencimento: somarDias(HOJE, 20) },
    });
    await processar();
    expect((await lerJob(b.db, id)).status).toBe('concluido');
    expect(falso.f.chamadas).toContain('PUT /subscriptions/sub_1');
    const [e] = await b.db
      .select()
      .from(estadoPlataforma)
      .where(eq(estadoPlataforma.chave, 'asaas'));
    expect(e!.valor).toMatchObject({ ambiente: 'sandbox', ultimoContatoEm: AGORA.toISOString() });
  });
});

describe('regras da A14 no worker', () => {
  it('o job de hora em hora e a sincronização nunca mexem na decisão manual', async () => {
    await b.db
      .update(condominios)
      .set({
        statusAssinatura: 'piloto',
        pilotoAte: somarDias(HOJE, -20),
        acessoManual: 'liberado',
        acessoManualAte: null,
      })
      .where(eq(condominios.id, JARDIM));
    await atualizarAssinaturas(b.db, log, AGORA, false, 'https://app.test');
    const [c] = await b.db.select().from(condominios).where(eq(condominios.id, JARDIM));
    expect(c).toMatchObject({ statusAssinatura: 'inadimplente', acessoManual: 'liberado' });
    // E o síndico recebe o aviso de acesso limitado.
    const e = await b.db.select().from(emailsPlataforma);
    expect(e.map((x) => x.tipo)).toContain('situacao_inadimplente');
  });

  it('pagamento confirmado gera um e-mail por cobrança, mesmo com a consulta repetida', async () => {
    await vincular(null);
    falso.f.cobrancas[0]!.status = 'RECEIVED';
    for (const i of [0, 1]) {
      await inserirJob(b.db, {
        tipo: 'saas.sincronizar',
        condominioId: JARDIM,
        payload: { condominioId: JARDIM },
      });
      await processar(depois(i * 1000));
    }
    const e = await b.db
      .select()
      .from(emailsPlataforma)
      .where(eq(emailsPlataforma.tipo, 'pagamento_confirmado'));
    expect(e).toHaveLength(1);
    // Vínculo anterior à A14 ganha o ambiente na primeira consulta.
    const [a] = await b.db.select().from(assinaturasSaas);
    expect(a!.asaasAmbiente).toBe('sandbox');
  });

  it('e-mail da plataforma: envia uma vez; resposta incerta não repete e fica como falha', async () => {
    const [r] = await b.db
      .insert(emailsPlataforma)
      .values({ tipo: 'teste', destinatarioMascarado: 'a***@x.com', chaveUnica: 't1' })
      .returning();
    const id = await inserirJob(b.db, {
      tipo: 'plataforma.email',
      payload: { registroId: r!.id, para: 'a@x.com', assunto: 'A', html: '<p>a</p>', texto: 'a' },
    });
    let n = 0;
    const handler = handlerEmailPlataforma(b.db, {
      nome: 'velomail',
      enviar: async () => {
        n++;
        throw new ErroEnvio('Velomail: prazo', true, true);
      },
    });
    for (const i of [0, 1])
      await processarFila({
        db: b.db,
        log,
        handlers: { 'plataforma.email': handler },
        agora: () => depois(i * 120_000),
      });
    expect(n).toBe(1);
    expect((await lerJob(b.db, id)).status).toBe('morto');
    const [h] = await b.db.select().from(emailsPlataforma).where(eq(emailsPlataforma.id, r!.id));
    expect(h!.status).toBe('falhou');
  });
});

describe('vigilância da plataforma', () => {
  it('avisos do dia saem uma vez e o sinal de vida fica gravado', async () => {
    await b.db
      .update(condominios)
      .set({
        statusAssinatura: 'piloto',
        pilotoAte: somarDias(HOJE, 2),
        acessoManual: 'liberado',
        acessoManualAte: somarDias(HOJE, -1),
        acessoManualEm: AGORA,
      })
      .where(eq(condominios.id, JARDIM));
    await avisosDoDia(b.db, 'https://app.test', AGORA);
    await avisosDoDia(b.db, 'https://app.test', depois(3_600_000));
    const tipos = (await b.db.select().from(emailsPlataforma)).map((e) => e.tipo).sort();
    expect(tipos.filter((t) => t === 'teste_perto_fim')).toHaveLength(1);
    expect(tipos.filter((t) => t === 'liberacao_encerrada')).toHaveLength(1);
    zerarSinal();
    await sinalDeVida(b.db, { email: null, push: null, whatsapp: null, appUrl: 'x' }, AGORA, 'v1');
    const [s] = await b.db
      .select()
      .from(estadoPlataforma)
      .where(eq(estadoPlataforma.chave, 'worker:vida'));
    expect(s!.valor).toMatchObject({ versao: 'v1', email: null });
  });
});

describe('comunicado aos síndicos', () => {
  it('grava um e-mail por pessoa e repetir não duplica', async () => {
    const CARLOS = idFixo('usuario:carlos');
    const [c] = await b.db
      .insert(schema.comunicadosPlataforma)
      .values({
        titulo: 'Oi',
        texto: '<b>texto</b>',
        filtro: { usuarioIds: [CARLOS] },
        destinatarios: 1,
        chaveIdempotencia: 'k1',
        criadoPor: CARLOS,
      })
      .returning();
    const h = handlerComunicado(b.db, 'https://app.test');
    for (const _ of [1, 2])
      await inserirJob(b.db, { tipo: 'plataforma.comunicado', payload: { comunicadoId: c!.id } });
    await processarFila({
      db: b.db,
      log,
      handlers: { 'plataforma.comunicado': h },
      agora: () => AGORA,
    });
    const e = await b.db
      .select()
      .from(emailsPlataforma)
      .where(eq(emailsPlataforma.tipo, 'comunicado'));
    expect(e).toHaveLength(1);
    const [j] = await b.db.select().from(jobs).where(eq(jobs.tipo, 'plataforma.email'));
    expect(String((j!.payload as { html: string }).html)).toContain('&lt;b&gt;texto&lt;/b&gt;');
  });
});
