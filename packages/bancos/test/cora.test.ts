import { describe, expect, it } from 'vitest';
import { criarProvedorCora, situacaoCora } from '../src/adaptadores/cora.js';
import { cobrancaExemplo, fixture, TOKEN_WEBHOOK, transporteFixture, type Rota } from './apoio.js';

const BASE = 'https://matls-clients.api.cora.com.br';
const certificado = {
  tipo: 'pem' as const,
  certificado: '-----BEGIN CERTIFICATE-----teste',
  chavePrivada: '-----BEGIN PRIVATE KEY-----teste',
};
const cred = { campos: { clientId: 'int-teste', tokenWebhook: TOKEN_WEBHOOK }, certificado };
const token: Rota = { metodo: 'POST', url: `${BASE}/token`, corpo: fixture('cora/token.json') };
const ID = 'inv_7Qm2kZr9TbS4xY1aB3cD5e';

describe('Cora', () => {
  it('registro: mTLS em todas as chamadas, valores em centavos e Idempotency-Key estável', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      { metodo: 'POST', url: `${BASE}/v2/invoices/`, corpo: fixture('cora/registro.json') },
    ]);
    const p = criarProvedorCora({ transporte });
    expect(await p.registrarCobranca(cred, cobrancaExemplo)).toEqual({
      nossoNumero: '12345678',
      idExterno: ID,
      linhaDigitavel: '40391234567890123456789012345678901000000035075',
      codigoBarras: '40390000000350751234567890123456789012345678',
      urlPdf: `https://boleto.cora.com.br/${ID}`,
      pixCopiaECola: '00020101021226900014br.gov.bcb.pix5204000053039865802BR6304A1B2',
    });
    expect(chamadas.every((c) => c.certificado === certificado)).toBe(true);
    expect(new URLSearchParams(chamadas[0]!.corpo).get('client_id')).toBe('int-teste');
    const corpo = JSON.parse(chamadas[1]!.corpo!);
    expect(corpo.services[0].amount).toBe(35075);
    expect(corpo.payment_terms).toEqual({
      due_date: '2026-12-05',
      fine: { rate: 2 },
      interest: { rate: 1 },
    });
    expect(corpo.customer.document).toEqual({ identity: '52998224725', type: 'CPF' });
    const chave = chamadas[1]!.cabecalhos!['idempotency-key'];
    expect(chave).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    await p.registrarCobranca(cred, cobrancaExemplo);
    expect(chamadas[3]!.cabecalhos!['idempotency-key']).toBe(chave);
  });

  it('registro mínimo (PJ, sem endereço) e fatura sem boleto', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      { metodo: 'POST', url: `${BASE}/v2/invoices/`, corpo: '{"id":"inv_1","status":"DRAFT"}' },
    ]);
    const p = criarProvedorCora({ transporte });
    const r = await p.registrarCobranca(cred, {
      ...cobrancaExemplo,
      descricao: undefined,
      multaPontosBase: 0,
      jurosMensalPontosBase: undefined,
      pagador: { nome: 'Empresa', documento: '11222333000181' },
    });
    expect(r).toEqual({ nossoNumero: 'inv_1', idExterno: 'inv_1' });
    const corpo = JSON.parse(chamadas[1]!.corpo!);
    expect(corpo.customer).toEqual({
      name: 'Empresa',
      document: { identity: '11222333000181', type: 'CNPJ' },
    });
    expect(corpo.payment_terms).toEqual({ due_date: '2026-12-05' });
  });

  it('exige certificado e client id', async () => {
    const p = criarProvedorCora({ transporte: transporteFixture([token]).transporte });
    expect(await p.testarConexao({ campos: { clientId: 'x' } })).toMatchObject({
      ok: false,
      codigo: 'credenciais_invalidas',
    });
    expect(await p.testarConexao({ campos: {}, certificado })).toMatchObject({
      ok: false,
      codigo: 'credenciais_invalidas',
    });
    expect(await p.testarConexao(cred)).toMatchObject({ ok: true });
  });

  it('consulta paga e homologação', async () => {
    const stage = 'https://matls-clients.api.stage.cora.com.br';
    const { transporte, chamadas } = transporteFixture([
      { metodo: 'POST', url: `${stage}/token`, corpo: fixture('cora/token.json') },
      {
        metodo: 'GET',
        url: `${stage}/v2/invoices/${ID}`,
        corpo: fixture('cora/consulta-paga.json'),
      },
    ]);
    const p = criarProvedorCora({ transporte });
    expect(
      await p.consultarCobranca(
        { ...cred, ambiente: 'homologacao' },
        { nossoNumero: '12345678', idExterno: ID },
      ),
    ).toEqual({
      situacao: 'paga',
      valorTituloCentavos: 35075,
      valorPagoCentavos: 35777,
      dataPagamento: '2026-12-08',
    });
    expect(chamadas[1]!.cabecalhos).toMatchObject({ authorization: 'Bearer tok-cora-teste' });
    await expect(p.consultarCobranca(cred, { nossoNumero: '1' })).rejects.toMatchObject({
      codigo: 'entrada_invalida',
    });
  });

  it('cancelamento por DELETE', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      { metodo: 'DELETE', url: `${BASE}/v2/invoices/${ID}`, status: 204 },
    ]);
    const p = criarProvedorCora({ transporte });
    expect(await p.cancelarCobranca(cred, { nossoNumero: '1', idExterno: ID })).toEqual({
      ok: true,
    });
    expect(chamadas[1]!.metodo).toBe('DELETE');
  });

  it('webhook válido: evento nos cabeçalhos, exige confirmação', () => {
    const p = criarProvedorCora();
    const headers = {
      'webhook-event-id': 'evt_123',
      'webhook-event-type': 'invoice.paid',
      'webhook-resource-id': ID,
    };
    expect(p.validarWebhook!(headers, '', cred, { token: TOKEN_WEBHOOK })).toBe(true);
    expect(p.interpretarWebhook!('', headers)).toEqual([
      {
        idEvento: 'evt_123',
        provedor: 'cora',
        tipo: 'paga',
        ref: { idExterno: ID },
        codigo: 'invoice.paid',
        exigeConfirmacao: true,
      },
    ]);
    const cancelado = p.interpretarWebhook!('', {
      'webhook-event-type': 'invoice.canceled',
      'webhook-resource-id': 'inv_2',
    });
    expect(cancelado[0]).toMatchObject({ tipo: 'cancelada' });
    expect(cancelado[0]!.idEvento).toMatch(/^[0-9a-f]{64}$/);
    expect(
      p.interpretarWebhook!('', {
        'webhook-event-type': ['invoice.created'],
        'webhook-resource-id': 'inv_3',
      })[0]!.tipo,
    ).toBe('aviso');
  });

  it('webhook inválido', () => {
    const p = criarProvedorCora();
    expect(p.validarWebhook!({}, '', cred, { token: 'x'.repeat(48) })).toBe(false);
    expect(p.interpretarWebhook!('')).toEqual([]);
  });

  it('mapa de situações', () => {
    expect(['CANCELLED', 'LATE', 'OPEN', 'XYZ'].map(situacaoCora)).toEqual([
      'cancelada',
      'vencida',
      'registrada',
      'desconhecida',
    ]);
  });
});
