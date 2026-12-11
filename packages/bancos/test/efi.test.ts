import { describe, expect, it } from 'vitest';
import { criarProvedorEfi, situacaoEfi } from '../src/adaptadores/efi.js';
import { cobrancaExemplo, fixture, TOKEN_WEBHOOK, transporteFixture, type Rota } from './apoio.js';

const BASE = 'https://cobrancas.api.efipay.com.br';
const cred = {
  campos: {
    clientId: 'Client_Id_teste',
    clientSecret: 'Client_Secret_teste',
    tokenWebhook: TOKEN_WEBHOOK,
  },
};
const token: Rota = {
  metodo: 'POST',
  url: `${BASE}/v1/authorize`,
  corpo: fixture('efi/token.json'),
};

describe('Efí', () => {
  it('registro one-step: Basic no token, valores em centavos, custom_id', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      { metodo: 'POST', url: `${BASE}/v1/charge/one-step`, corpo: fixture('efi/registro.json') },
    ]);
    const p = criarProvedorEfi({ transporte });
    expect(await p.registrarCobranca(cred, cobrancaExemplo)).toEqual({
      nossoNumero: '4217058',
      idExterno: '4217058',
      linhaDigitavel: '36490.00019 00000.000000 00004.217058 1 12340000035075',
      pixCopiaECola:
        '00020101021226830014BR.GOV.BCB.PIX2561qrcodespix.sejaefi.com.br/v2/abc5204000053039865802BR6304C0FE',
      pixQrBase64: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      urlPdf: 'https://download.gerencianet.com.br/123_4_ABC.pdf',
    });
    const basic = Buffer.from('Client_Id_teste:Client_Secret_teste').toString('base64');
    expect(chamadas[0]!.cabecalhos).toMatchObject({ authorization: `Basic ${basic}` });
    expect(chamadas[0]!.certificado).toBeUndefined();
    const corpo = JSON.parse(chamadas[1]!.corpo!);
    expect(corpo.items).toEqual([
      { name: 'Taxa condominial 12/2026 - Apto 101', value: 35075, amount: 1 },
    ]);
    expect(corpo.metadata).toEqual({ custom_id: cobrancaExemplo.id });
    expect(corpo.payment.banking_billet).toMatchObject({
      expire_at: '2026-12-05',
      customer: { name: 'Maria da Conceição Teste', cpf: '52998224725' },
      configurations: { fine: 200, interest: 33 },
    });
  });

  it('registro com URL de aviso: notification_url leva o token da conexão; sem token, não vai', async () => {
    const rotas = (): Rota[] => [
      token,
      { metodo: 'POST', url: `${BASE}/v1/charge/one-step`, corpo: fixture('efi/registro.json') },
    ];
    const urlAviso = 'https://www.exemplo.com.br/api/webhooks/bancos/efi/conexao-ficticia';
    const com = transporteFixture(rotas());
    await criarProvedorEfi({ transporte: com.transporte }).registrarCobranca(cred, {
      ...cobrancaExemplo,
      urlAviso,
    });
    expect(JSON.parse(com.chamadas[1]!.corpo!).metadata).toEqual({
      custom_id: cobrancaExemplo.id,
      notification_url: `${urlAviso}?token=${encodeURIComponent(TOKEN_WEBHOOK)}`,
    });

    const semToken = transporteFixture(rotas());
    await criarProvedorEfi({ transporte: semToken.transporte }).registrarCobranca(
      { campos: { clientId: 'Client_Id_teste', clientSecret: 'Client_Secret_teste' } },
      { ...cobrancaExemplo, urlAviso },
    );
    expect(JSON.parse(semToken.chamadas[1]!.corpo!).metadata).toEqual({
      custom_id: cobrancaExemplo.id,
    });
  });

  it('registro PJ, sem multa/juros, com certificado opcional', async () => {
    const certificado = { tipo: 'pfx' as const, pfx: new Uint8Array([1]) };
    const { transporte, chamadas } = transporteFixture([
      {
        metodo: 'POST',
        url: 'https://cobrancas-h.api.efipay.com.br/v1/authorize',
        corpo: fixture('efi/token.json'),
      },
      {
        metodo: 'POST',
        url: 'https://cobrancas-h.api.efipay.com.br/v1/charge/one-step',
        corpo: '{"data":{"charge_id":9,"barcode":"x","link":"https://l"}}',
      },
    ]);
    const p = criarProvedorEfi({ transporte });
    const r = await p.registrarCobranca(
      { ...cred, ambiente: 'homologacao', certificado },
      {
        ...cobrancaExemplo,
        descricao: undefined,
        multaPontosBase: undefined,
        jurosMensalPontosBase: undefined,
        pagador: { nome: 'Empresa', documento: '11222333000181' },
      },
    );
    expect(r).toEqual({
      nossoNumero: '9',
      idExterno: '9',
      linhaDigitavel: 'x',
      urlPdf: 'https://l',
    });
    expect(chamadas.every((c) => c.certificado === certificado)).toBe(true);
    const billet = JSON.parse(chamadas[1]!.corpo!).payment.banking_billet;
    expect(billet.customer).toEqual({
      juridical_person: { corporate_name: 'Empresa', cnpj: '11222333000181' },
    });
    expect(billet.configurations).toBeUndefined();
  });

  it('consulta paga', async () => {
    const { transporte } = transporteFixture([
      token,
      { metodo: 'GET', url: `${BASE}/v1/charge/4217058`, corpo: fixture('efi/consulta-paga.json') },
      {
        metodo: 'GET',
        url: `${BASE}/v1/charge/5`,
        corpo: '{"data":{"charge_id":5,"status":"paid","total":100}}',
      },
    ]);
    const p = criarProvedorEfi({ transporte });
    expect(await p.consultarCobranca(cred, { nossoNumero: '4217058' })).toEqual({
      situacao: 'paga',
      valorTituloCentavos: 35075,
      valorPagoCentavos: 35777,
      dataPagamento: '2026-12-08',
    });
    expect(await p.consultarCobranca(cred, { nossoNumero: 'x', idExterno: '5' })).toEqual({
      situacao: 'paga',
      valorTituloCentavos: 100,
      valorPagoCentavos: 100,
    });
  });

  it('cancelamento e alteração de vencimento', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      { metodo: 'PUT', url: `${BASE}/v1/charge/4217058/cancel`, corpo: '{"code":200}' },
      { metodo: 'PUT', url: `${BASE}/v1/charge/4217058/billet`, corpo: '{"code":200}' },
    ]);
    const p = criarProvedorEfi({ transporte });
    expect(await p.cancelarCobranca(cred, { nossoNumero: '4217058' })).toEqual({ ok: true });
    expect(await p.alterarVencimento!(cred, { nossoNumero: '4217058' }, '2026-12-20')).toEqual({
      ok: true,
    });
    expect(JSON.parse(chamadas[3]!.corpo!)).toEqual({ expire_at: '2026-12-20' });
    expect(await p.testarConexao(cred)).toMatchObject({ ok: true });
  });

  it('webhook válido: token da notificação vira aviso e a leitura autenticada traz o pagamento', async () => {
    const p = criarProvedorEfi({
      transporte: transporteFixture([
        token,
        {
          metodo: 'GET',
          url: `${BASE}/v1/notification/a1b2c3d4-e5f6-7890`,
          corpo: fixture('efi/notificacao.json'),
        },
      ]).transporte,
    });
    const corpo = 'notification=a1b2c3d4-e5f6-7890';
    expect(p.validarWebhook!({}, corpo, cred, { token: TOKEN_WEBHOOK })).toBe(true);
    expect(p.interpretarWebhook!(corpo)).toEqual([
      {
        idEvento: 'notificacao:a1b2c3d4-e5f6-7890',
        provedor: 'efi',
        tipo: 'aviso',
        ref: {},
        codigo: 'a1b2c3d4-e5f6-7890',
        exigeConfirmacao: true,
      },
    ]);
    const eventos = await p.buscarNotificacao(cred, 'a1b2c3d4-e5f6-7890');
    expect(eventos.map((e) => e.tipo)).toEqual(['aviso', 'aviso', 'paga']);
    expect(eventos[2]).toEqual({
      idEvento: '3',
      provedor: 'efi',
      tipo: 'paga',
      ref: { nossoNumero: '4217058', idExterno: '4217058' },
      valorPagoCentavos: 35777,
      dataOcorrencia: '2026-12-08',
      codigo: 'paid',
      exigeConfirmacao: false,
    });
  });

  it('webhook inválido e token de notificação malformado', async () => {
    const p = criarProvedorEfi({ transporte: transporteFixture([]).transporte });
    expect(p.validarWebhook!({}, 'notification=x', cred, { token: 'nao' })).toBe(false);
    expect(p.interpretarWebhook!('notification=../../x')).toEqual([]);
    expect(p.interpretarWebhook!('outra=1')).toEqual([]);
    await expect(p.buscarNotificacao(cred, '../admin')).rejects.toMatchObject({
      codigo: 'entrada_invalida',
    });
  });

  it('mapa de situações', () => {
    expect(
      ['settled', 'canceled', 'expired', 'unpaid', 'waiting', 'link', 'new', 'contested'].map(
        situacaoEfi,
      ),
    ).toEqual([
      'paga',
      'cancelada',
      'cancelada',
      'vencida',
      'registrada',
      'registrada',
      'registrada',
      'desconhecida',
    ]);
  });
});
