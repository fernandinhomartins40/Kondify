import { describe, expect, it } from 'vitest';
import { criarProvedorPjbank, dataPjbankParaDia } from '../src/adaptadores/pjbank.js';
import { cobrancaExemplo, fixture, TOKEN_WEBHOOK, transporteFixture } from './apoio.js';

const BASE = 'https://api.pjbank.com.br/recebimentos/cred-teste/transacoes';
const cred = {
  campos: { credencial: 'cred-teste', chave: 'chave-teste', tokenWebhook: TOKEN_WEBHOOK },
};

describe('PJBank', () => {
  it('registro com X-CHAVE, datas MM/DD/AAAA e valores em reais por texto', async () => {
    const { transporte, chamadas } = transporteFixture([
      { metodo: 'POST', url: BASE, status: 201, corpo: fixture('pjbank/registro.json') },
    ]);
    const p = criarProvedorPjbank({ transporte });
    expect(await p.registrarCobranca(cred, cobrancaExemplo)).toEqual({
      nossoNumero: '98765432',
      idExterno: '2026120001',
      linhaDigitavel: '03399876543210000000000000000000100000035075',
      urlPdf: 'https://api.pjbank.com.br/boletos/abcdef123456',
      pixCopiaECola: '00020101021226870014br.gov.bcb.pix5204000053039865802BR6304EF01',
    });
    expect(chamadas[0]!.cabecalhos).toMatchObject({ 'x-chave': 'chave-teste' });
    expect(JSON.parse(chamadas[0]!.corpo!)).toMatchObject({
      vencimento: '12/05/2026',
      valor: '350.75',
      multa: '2.00',
      juros: '1.00',
      cpf_cliente: '52998224725',
      cep_cliente: '01001000',
      pedido_numero: '2026120001',
      pix: 'pix-e-boleto',
    });
  });

  it('registro mínimo (sem endereço/e-mail/descrição)', async () => {
    const { transporte, chamadas } = transporteFixture([
      {
        metodo: 'POST',
        url: 'https://sandbox.pjbank.com.br/recebimentos/cred-teste/transacoes',
        corpo: '{"nossonumero":5}',
      },
    ]);
    const p = criarProvedorPjbank({ transporte });
    const r = await p.registrarCobranca(
      { ...cred, ambiente: 'homologacao' },
      {
        ...cobrancaExemplo,
        multaPontosBase: undefined,
        jurosMensalPontosBase: undefined,
        descricao: undefined,
        pagador: { nome: 'Fulano', documento: '52998224725' },
      },
    );
    expect(r).toEqual({ nossoNumero: '5', idExterno: '2026120001' });
    expect(JSON.parse(chamadas[0]!.corpo!)).toMatchObject({
      multa: '0.00',
      juros: '0.00',
      texto: '',
    });
  });

  it('consulta: pago com valor, data de pagamento e crédito em centavos', async () => {
    const { transporte, chamadas } = transporteFixture([
      { metodo: 'GET', url: `${BASE}/2026120001`, corpo: fixture('pjbank/consulta-pago.json') },
    ]);
    const p = criarProvedorPjbank({ transporte });
    expect(
      await p.consultarCobranca(cred, { nossoNumero: '98765432', idExterno: '2026120001' }),
    ).toEqual({
      situacao: 'paga',
      valorTituloCentavos: 35075,
      valorPagoCentavos: 35777,
      dataPagamento: '2026-12-08',
      dataCredito: '2026-12-09',
    });
    expect(chamadas[0]!.metodo).toBe('GET');
    await expect(p.consultarCobranca(cred, { nossoNumero: '1' })).rejects.toMatchObject({
      codigo: 'entrada_invalida',
    });
  });

  it.each([
    ['confirmado', 'registrada'],
    ['pendente', 'registrada'],
    ['baixado', 'cancelada'],
    ['rejeitado', 'rejeitada'],
    ['outro', 'desconhecida'],
  ])('consulta: registro "%s" vira %s', async (reg, situacao) => {
    const { transporte } = transporteFixture([
      {
        metodo: 'GET',
        url: `${BASE}/7`,
        corpo: JSON.stringify({ valor: 10, registro_sistema_bancario: reg }),
      },
    ]);
    const p = criarProvedorPjbank({ transporte });
    expect(await p.consultarCobranca(cred, { nossoNumero: 'x', seuNumero: '7' })).toEqual({
      situacao,
      valorTituloCentavos: 1000,
    });
  });

  it('cancelamento e teste de conexão', async () => {
    const { transporte, chamadas } = transporteFixture([
      { metodo: 'DELETE', url: `${BASE}/2026120001`, corpo: '{"status":"200","msg":"Cancelado"}' },
      { metodo: 'GET', url: BASE, corpo: '[]' },
    ]);
    const p = criarProvedorPjbank({ transporte });
    expect(
      await p.cancelarCobranca(cred, { nossoNumero: '98765432', idExterno: '2026120001' }),
    ).toEqual({ ok: true });
    expect(chamadas[0]!.metodo).toBe('DELETE');
    expect(await p.testarConexao(cred)).toMatchObject({ ok: true });
    expect(p.alterarVencimento).toBeUndefined();
  });

  it('webhook válido: token confere e pagamento vira evento que exige confirmação', () => {
    const p = criarProvedorPjbank();
    const corpo = fixture('pjbank/webhook-pago.json');
    expect(p.validarWebhook!({}, corpo, cred, { token: TOKEN_WEBHOOK })).toBe(true);
    const [e] = p.interpretarWebhook!(corpo);
    expect(e).toMatchObject({
      provedor: 'pjbank',
      tipo: 'paga',
      ref: { nossoNumero: '98765432', idExterno: '2026120001' },
      valorPagoCentavos: 35777,
      dataOcorrencia: '2026-12-08',
      dataCredito: '2026-12-09',
      exigeConfirmacao: true,
    });
    // Mesmo evento, mesmo id (idempotência).
    expect(p.interpretarWebhook!(Buffer.from(corpo))[0]!.idEvento).toBe(e!.idEvento);
    const lista = p.interpretarWebhook!(
      JSON.stringify([
        { nosso_numero: '1', registro_sistema_bancario: 'baixado' },
        { nosso_numero: '2' },
        {},
      ]),
    );
    expect(lista.map((x) => x.tipo)).toEqual(['cancelada', 'aviso']);
  });

  it('webhook inválido', () => {
    const p = criarProvedorPjbank();
    expect(p.validarWebhook!({}, '{}', cred, { token: 'errado' })).toBe(false);
    expect(p.validarWebhook!({}, '{}', { campos: {} }, { token: TOKEN_WEBHOOK })).toBe(false);
  });

  it('datas do PJBank', () => {
    expect(dataPjbankParaDia('02/30/2026')).toBeUndefined();
    expect(dataPjbankParaDia(null)).toBeUndefined();
  });
});
