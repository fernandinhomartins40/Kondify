/** Planos e preços (A14): histórico, só para frente e nunca muda assinatura existente. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { configTeste } from '../src/app.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';

const { assinaturasSaas, emailsPlataforma } = schema;
let amb: Ambiente;
let admin: string;
let carlos: string;
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
const plano = (corpo: Record<string, unknown>) =>
  amb.chamar('superPlanoCriar', {
    cookie: admin,
    corpo: { diasTeste: 30, diasTolerancia: 10, motivo: 'Tabela 2027', ...corpo },
  });
const planoSindico = async () =>
  (await amb.chamar('assinaturaPlano', { cookie: carlos, condominio: ID.jardim })).json();

beforeAll(async () => {
  // Ambiente com preço: vale só enquanto não houver configuração no banco.
  amb = await criarAmbiente({
    rateLimit: false,
    config: configTeste({ versao: 'teste', precoBaseCentavos: 1000, precoPorUnidadeCentavos: 100 }),
  });
  await ativarTotp(amb, ID.super);
  await ativarTotp(amb, ID.carlos);
  admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
});
afterAll(() => amb.fechar());

describe('planos e preços', () => {
  it('ambiente até existir configuração; depois o banco, com histórico', async () => {
    expect((await amb.chamar('superPlanos', { cookie: admin })).json()).toMatchObject({
      origem: 'ambiente',
      vigente: { precoBaseCentavos: 1000, precoPorUnidadeCentavos: 100, diasTeste: null },
    });
    expect((await planoSindico()).valorMensalCentavos).toBe(1000 + 8 * 100);
    // Sem preço nenhum (zero) é recusado; tolerância acima do PRD também.
    expect((await plano({ precoBaseCentavos: 0, precoPorUnidadeCentavos: 0 })).statusCode).toBe(
      400,
    );
    expect(
      (await plano({ precoBaseCentavos: 1, precoPorUnidadeCentavos: 1, diasTolerancia: 16 }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await plano({
          precoBaseCentavos: 1,
          precoPorUnidadeCentavos: 1,
          vigenteDesde: '2020-01-01T00:00:00Z',
        })
      ).statusCode,
    ).toBe(400);
    const r = await plano({ precoBaseCentavos: 4990, precoPorUnidadeCentavos: 150 });
    expect(r.statusCode, r.body).toBe(200);
    const p = (await amb.chamar('superPlanos', { cookie: admin })).json();
    expect(p).toMatchObject({ origem: 'banco', vigente: { diasTeste: 30, diasTolerancia: 10 } });
    expect(p.historico).toHaveLength(1);
    expect((await planoSindico()).valorMensalCentavos).toBe(4990 + 8 * 150);
  });

  it('mudar o preço não muda a assinatura existente: vira pendência', async () => {
    await db((tx) =>
      tx.insert(assinaturasSaas).values({
        condominioId: ID.jardim,
        asaasAssinaturaId: 'sub_x',
        valorCentavos: 4990 + 8 * 150,
      }),
    );
    expect((await amb.chamar('superPlanos', { cookie: admin })).json().divergentes).toBe(0);
    await plano({ precoBaseCentavos: 5990, precoPorUnidadeCentavos: 150 });
    const [a] = await db((tx) =>
      tx.select().from(assinaturasSaas).where(eq(assinaturasSaas.condominioId, ID.jardim)),
    );
    expect(a!.valorCentavos).toBe(4990 + 8 * 150);
    expect((await amb.chamar('superPlanos', { cookie: admin })).json().divergentes).toBe(1);
    // O síndico continua vendo o valor do Asaas.
    expect((await planoSindico()).valorMensalCentavos).toBe(4990 + 8 * 150);
  });

  it('preço do cliente: valor fixo ou desconto, com validade e revogação', async () => {
    const preco = (corpo: Record<string, unknown>) =>
      amb.chamar('superPrecoCliente', {
        cookie: admin,
        params: { id: ID.aurora },
        corpo: { validoAte: null, motivo: 'Negociação', ...corpo },
      });
    expect((await preco({ valorMensalCentavos: 100, descontoPercentual: 10 })).statusCode).toBe(
      400,
    );
    const d = await preco({ descontoPercentual: 10 });
    expect(d.statusCode, d.body).toBe(200);
    // Aurora não está vinculada: o síndico recebe o aviso do valor novo.
    const e = await db((tx) =>
      tx.select().from(emailsPlataforma).where(eq(emailsPlataforma.tipo, 'valor_alterado')),
    );
    expect(e.length).toBeGreaterThanOrEqual(1);
    const det = (
      await amb.chamar('superClienteDetalhe', { cookie: admin, params: { id: ID.aurora } })
    ).json();
    const cheio = 5990 + det.numeros.unidades * 150;
    expect(det.preco.calculadoCentavos).toBe(Math.floor((cheio * 90 + 50) / 100));
    const rev = await amb.chamar('superPrecoClienteRevogar', {
      cookie: admin,
      params: { id: ID.aurora, precoId: d.json().id },
      corpo: { motivo: 'Fim' },
    });
    expect(rev.json().revogadoEm).not.toBeNull();
    const det2 = (
      await amb.chamar('superClienteDetalhe', { cookie: admin, params: { id: ID.aurora } })
    ).json();
    expect(det2.preco.calculadoCentavos).toBe(cheio);
    // Revogar de novo, ou com o cliente errado: 404.
    expect(
      (
        await amb.chamar('superPrecoClienteRevogar', {
          cookie: admin,
          params: { id: ID.jardim, precoId: d.json().id },
          corpo: { motivo: 'x' },
        })
      ).statusCode,
    ).toBe(404);
  });
});
