/** Recorrência e pagamentos pelo /super (A14): fila, idempotência, ambiente e cancelamento. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import type { NomeRota } from '@kondify/shared/api';
import { configTeste } from '../src/app.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

const { assinaturasSaas, condominios, estadoPlataforma, faturasSaas, jobs } = schema;
let amb: Ambiente;
let admin: string;
let carlos: string;
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
const chamar = (nome: NomeRota, c: Chamada = {}) => amb.chamar(nome, { cookie: admin, ...c });
const hoje = () => diaEmSaoPaulo(amb.relogio.agora());

beforeAll(async () => {
  amb = await criarAmbiente({
    rateLimit: false,
    config: configTeste({
      versao: 'teste',
      asaasConfigurado: true,
      precoBaseCentavos: 4990,
      precoPorUnidadeCentavos: 150,
    }),
  });
  await ativarTotp(amb, ID.super);
  await ativarTotp(amb, ID.carlos);
  admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true, reautenticado: true });
});
afterAll(() => amb.fechar());
beforeEach(async () => {
  await amb.banco.db.transaction(async (tx) => {
    for (const t of [faturasSaas, assinaturasSaas, jobs, estadoPlataforma]) await tx.delete(t);
    await tx.update(condominios).set({ statusAssinatura: 'piloto', pilotoAte: '2027-02-28' });
  });
});

async function vincular(forma = 'pix', ambiente: string | null = 'producao') {
  return db(async (tx) => {
    const [a] = await tx
      .insert(assinaturasSaas)
      .values({
        condominioId: ID.jardim,
        asaasAssinaturaId: 'sub_1',
        valorCentavos: 6190,
        formaPagamento: forma,
        asaasAmbiente: ambiente,
      })
      .returning();
    const [f] = await tx
      .insert(faturasSaas)
      .values({
        condominioId: ID.jardim,
        assinaturaId: a!.id,
        asaasCobrancaId: 'pay_1',
        competencia: hoje().slice(0, 7),
        valorCentavos: 6190,
        vencimento: somarDias(hoje(), 5),
        status: 'pendente',
      })
      .returning();
    return f!;
  });
}
const acao = (faturaId: string, corpo: Record<string, unknown>) =>
  chamar('superFaturaAcao', {
    params: { id: faturaId },
    corpo: { motivo: 'Pedido do cliente', chave: randomUUID(), ...corpo },
  });

describe('assinatura pelo painel', () => {
  it('cria pela fila uma vez só, com a mesma proteção da tela do síndico', async () => {
    const chave = randomUUID();
    const corpo = { formaPagamento: 'boleto', motivo: 'Venda', chave };
    const [a, b, c] = await Promise.all([
      chamar('superAssinaturaCriar', { params: { id: ID.jardim }, corpo }),
      chamar('superAssinaturaCriar', { params: { id: ID.jardim }, corpo }),
      chamar('superAssinaturaCriar', {
        params: { id: ID.jardim },
        corpo: { ...corpo, chave: randomUUID() },
      }),
    ]);
    expect([a, b, c].map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(new Set([a, b, c].map((r) => r.json().id)).size).toBe(1);
    expect(a.json()).toMatchObject({ tipo: 'saas.contratar', status: 'pendente' });
    const fila = await db((tx) => tx.select().from(jobs).where(eq(jobs.tipo, 'saas.contratar')));
    expect(fila).toHaveLength(1);
    // O cliente no Asaas leva o e-mail do síndico, não o do superadmin.
    expect(fila[0]!.payload).toMatchObject({ usuarioId: ID.carlos, valorCentavos: 4990 + 8 * 150 });
  });

  it('alterar exige vínculo no mesmo ambiente do worker', async () => {
    await vincular('pix', 'sandbox');
    await db((tx) =>
      tx.insert(estadoPlataforma).values({ chave: 'asaas', valor: { ambiente: 'producao' } }),
    );
    const r = await chamar('superAssinaturaAlterar', {
      params: { id: ID.jardim },
      corpo: { formaPagamento: 'boleto', motivo: 'x', chave: randomUUID() },
    });
    expect(r.json().erro).toMatch(/ambiente sandbox/);
    const p = (await chamar('superPendencias')).json().itens;
    expect(p).toContainEqual(expect.objectContaining({ tipo: 'ambiente_divergente' }));
    await db((tx) => tx.update(assinaturasSaas).set({ asaasAmbiente: 'producao' }));
    const ok = await chamar('superAssinaturaAlterar', {
      params: { id: ID.jardim },
      corpo: { proximoVencimento: somarDias(hoje(), 10), motivo: 'x', chave: randomUUID() },
    });
    expect(ok.json()).toMatchObject({ tipo: 'saas.alterar', status: 'pendente' });
  });
});

describe('faturas', () => {
  it('operação de dinheiro: uma por chave, nunca outra enquanto a primeira não terminar', async () => {
    const f = await vincular();
    const chave = randomUUID();
    const [a, b] = await Promise.all([
      acao(f.id, { acao: 'prorrogar', vencimento: somarDias(hoje(), 10), chave }),
      acao(f.id, { acao: 'prorrogar', vencimento: somarDias(hoje(), 10), chave }),
    ]);
    expect(a.json().id).toBe(b.json().id);
    expect(a.json()).toMatchObject({ tipo: 'saas.fatura', status: 'pendente' });
    // Mesma chave para outra ação: recusada.
    expect((await acao(f.id, { acao: 'cancelar', chave })).statusCode).toBe(409);
    // Outra chave enquanto a primeira anda: recusada.
    expect((await acao(f.id, { acao: 'cancelar' })).statusCode).toBe(409);
    // Parada sem resposta certa: continua travando até alguém decidir.
    await db((tx) => tx.update(jobs).set({ status: 'morto' }).where(eq(jobs.id, a.json().id)));
    expect((await acao(f.id, { acao: 'cancelar' })).json().erro).toMatch(/Pendências/);
    const det = (await chamar('superFatura', { params: { id: f.id } })).json();
    expect(det.operacao).toMatchObject({ id: a.json().id, status: 'morto' });
    expect(det.pixCopiaECola).toBeNull();
  });

  it('valida cada ação e o estorno só vale para Pix pago', async () => {
    const f = await vincular('boleto');
    expect((await acao(f.id, { acao: 'estornar' })).statusCode).toBe(409);
    await db((tx) => tx.update(faturasSaas).set({ status: 'paga' }));
    expect((await acao(f.id, { acao: 'estornar' })).json().erro).toMatch(/Pix/);
    expect((await acao(f.id, { acao: 'cancelar' })).statusCode).toBe(409);
    await db((tx) => tx.update(faturasSaas).set({ status: 'pendente' }));
    expect(
      (await acao(f.id, { acao: 'receber_dinheiro', pagoEm: somarDias(hoje(), 1) })).statusCode,
    ).toBe(400);
    expect((await acao(f.id, { acao: 'prorrogar', vencimento: hoje() })).statusCode).toBe(400);
    const r = await acao(f.id, { acao: 'reenviar_email' });
    expect(r.json()).toMatchObject({ tipo: 'plataforma.email' });
  });

  it('lista com totais e CSV', async () => {
    await vincular();
    const l = (await chamar('superFaturas', { query: { status: 'pendente' } })).json();
    expect(l.totais).toEqual({ quantidade: 1, valorCentavos: 6190 });
    expect(l.itens[0]).toMatchObject({ condominioId: ID.jardim, valorCentavos: 6190 });
    const csv = (await chamar('superFaturasCsv')).json();
    expect(csv.conteudo).toContain('"61,90"');
  });
});

describe('cancelamento pelo síndico', () => {
  it('pede reautenticação, cancela uma vez e avisa', async () => {
    const semReauth = await sessaoDe(amb, ID.carlos, { doisFatores: true });
    const cancelar = (cookie: string) =>
      amb.chamar('assinaturaCancelar', {
        cookie,
        condominio: ID.jardim,
        corpo: { motivo: 'Vamos parar' },
      });
    expect((await cancelar(semReauth)).json().codigo).toBe('reautenticar');
    // Nada contratado: nada a cancelar.
    expect((await cancelar(carlos)).statusCode).toBe(409);
    await vincular();
    const r = await cancelar(carlos);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().status).toBe('cancelada');
    expect((await cancelar(carlos)).statusCode).toBe(409);
    const fila = await db((tx) => tx.select().from(jobs));
    expect(fila.filter((j) => j.tipo === 'saas.cancelar')).toHaveLength(1);
    expect(fila.some((j) => j.tipo === 'plataforma.email')).toBe(true);
  });
});
