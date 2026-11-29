import { describe, expect, it } from 'vitest';
import { criarProvedorSicredi, situacaoSicredi } from '../src/adaptadores/sicredi.js';
import { cobrancaExemplo, fixture, TOKEN_WEBHOOK, transporteFixture, type Rota } from './apoio.js';

const BASE = 'https://api-parceiro.sicredi.com.br';
const cred = {
  campos: {
    apiKey: 'chave-api-teste',
    codigoAcesso: 'codigo-acesso-teste',
    cooperativa: '0100',
    posto: '02',
    codigoBeneficiario: '12345',
    tokenWebhook: TOKEN_WEBHOOK,
  },
};
const token: Rota = {
  metodo: 'POST',
  url: `${BASE}/auth/openapi/token`,
  corpo: fixture('sicredi/token.json'),
};

describe('Sicredi', () => {
  it('registro: token OAuth e boleto híbrido com valor em reais exato', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      {
        metodo: 'POST',
        url: `${BASE}/cobranca/boleto/v1/boletos`,
        corpo: fixture('sicredi/registro.json'),
      },
    ]);
    const p = criarProvedorSicredi({ transporte });
    const r = await p.registrarCobranca(cred, cobrancaExemplo);
    expect(r).toMatchObject({
      nossoNumero: '211001290',
      idExterno: '3f9a1c2b7d4e4f0a9b8c7d6e5f4a3b2c',
      linhaDigitavel: '74891121100129001001502010001014300000035075',
    });
    expect(r.pixCopiaECola).toMatch(/^000201/);

    const [auth, reg] = chamadas;
    expect(auth!.cabecalhos).toMatchObject({ 'x-api-key': 'chave-api-teste', context: 'COBRANCA' });
    expect(new URLSearchParams(auth!.corpo).get('username')).toBe('123450100');
    expect(new URLSearchParams(auth!.corpo).get('grant_type')).toBe('password');
    expect(reg!.cabecalhos).toMatchObject({
      authorization: 'Bearer tok-sicredi-teste',
      cooperativa: '0100',
      posto: '02',
    });
    expect(reg!.corpo).toContain('"valor":350.75');
    const corpo = JSON.parse(reg!.corpo!);
    expect(corpo).toMatchObject({
      tipoCobranca: 'HIBRIDO',
      codigoBeneficiario: '12345',
      dataVencimento: '2026-12-05',
      seuNumero: '2026120001',
      pagador: { tipoPessoa: 'PESSOA_FISICA', documento: '52998224725', uf: 'SP', cep: '01001000' },
    });
  });

  it('registro com pagador PJ e sem endereço', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      { metodo: 'POST', url: `${BASE}/cobranca/boleto/v1/boletos`, corpo: '{"nossoNumero":1}' },
    ]);
    const p = criarProvedorSicredi({ transporte });
    const r = await p.registrarCobranca(cred, {
      ...cobrancaExemplo,
      nossoNumero: '1',
      pagador: { nome: 'Empresa', documento: '11.222.333/0001-81' },
    });
    expect(r).toEqual({ nossoNumero: '1' });
    expect(JSON.parse(chamadas[1]!.corpo!).pagador).toEqual({
      tipoPessoa: 'PESSOA_JURIDICA',
      documento: '11222333000181',
      nome: 'Empresa',
    });
  });

  it('consulta: liquidado em centavos e em carteira', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      {
        metodo: 'GET',
        url: /nossoNumero=211001290/,
        corpo: fixture('sicredi/consulta-liquidado.json'),
      },
      { metodo: 'GET', url: /nossoNumero=2$/, corpo: fixture('sicredi/consulta-em-carteira.json') },
    ]);
    const p = criarProvedorSicredi({ transporte });
    expect(await p.consultarCobranca(cred, { nossoNumero: '211001290' })).toEqual({
      situacao: 'paga',
      valorTituloCentavos: 35075,
      valorPagoCentavos: 35777,
      dataPagamento: '2026-12-08',
    });
    expect(chamadas[1]!.url).toBe(
      `${BASE}/cobranca/boleto/v1/boletos?codigoBeneficiario=12345&nossoNumero=211001290`,
    );
    expect(await p.consultarCobranca(cred, { nossoNumero: '2' })).toEqual({
      situacao: 'registrada',
      valorTituloCentavos: 35075,
    });
  });

  it('cancelamento (baixa) e alteração de vencimento', async () => {
    const { transporte, chamadas } = transporteFixture([
      token,
      { metodo: 'PATCH', url: `${BASE}/cobranca/boleto/v1/boletos/211001290/baixa`, corpo: '{}' },
      {
        metodo: 'PATCH',
        url: `${BASE}/cobranca/boleto/v1/boletos/211001290/data-vencimento`,
        corpo: '{}',
      },
    ]);
    const p = criarProvedorSicredi({ transporte });
    expect(await p.cancelarCobranca(cred, { nossoNumero: '211001290' })).toEqual({ ok: true });
    expect(chamadas[1]!.cabecalhos).toMatchObject({ codigoBeneficiario: '12345' });
    expect(await p.alterarVencimento!(cred, { nossoNumero: '211001290' }, '2026-12-20')).toEqual({
      ok: true,
    });
    expect(JSON.parse(chamadas[3]!.corpo!)).toEqual({ dataVencimento: '2026-12-20' });
  });

  it('homologação usa a base /sb e testarConexao reporta credencial recusada', async () => {
    const { transporte, chamadas } = transporteFixture([
      { metodo: 'POST', url: `${BASE}/sb/auth/openapi/token`, status: 401, corpo: '{"error":"x"}' },
    ]);
    const p = criarProvedorSicredi({ transporte });
    expect(await p.testarConexao({ ...cred, ambiente: 'homologacao' })).toMatchObject({
      ok: false,
      codigo: 'credenciais_invalidas',
    });
    expect(chamadas[0]!.url).toBe(`${BASE}/sb/auth/openapi/token`);
    expect(await p.testarConexao({ campos: { apiKey: 'x' } })).toMatchObject({
      ok: false,
      erro: expect.stringContaining('codigoAcesso'),
    });
    const ok = criarProvedorSicredi({ transporte: transporteFixture([token]).transporte });
    expect(await ok.testarConexao(cred)).toMatchObject({ ok: true });
  });

  it('webhook válido: token da URL confere e liquidação vira evento que exige confirmação', () => {
    const p = criarProvedorSicredi();
    const corpo = fixture('sicredi/webhook-liquidacao.json');
    expect(p.validarWebhook!({}, corpo, cred, { token: TOKEN_WEBHOOK })).toBe(true);
    expect(p.validarWebhook!({ 'x-kondify-token': TOKEN_WEBHOOK }, corpo, cred)).toBe(true);
    expect(p.interpretarWebhook!(corpo)).toEqual([
      {
        idEvento: 'evt-sicredi-0001',
        provedor: 'sicredi',
        tipo: 'paga',
        ref: { nossoNumero: '211001290' },
        valorPagoCentavos: 35777,
        dataOcorrencia: '2026-12-08',
        codigo: 'LIQUIDACAO_PIX',
        exigeConfirmacao: true,
      },
    ]);
    const outro = p.interpretarWebhook!(
      JSON.stringify([{ nossoNumero: 9, movimento: 'ALTERACAO' }, { x: 1 }]),
    );
    expect(outro).toHaveLength(1);
    expect(outro[0]).toMatchObject({ tipo: 'aviso', ref: { nossoNumero: '9' } });
    expect(outro[0]!.idEvento).toMatch(/^[0-9a-f]{64}$/);
  });

  it('webhook inválido: token errado, ausente ou conexão sem token', () => {
    const p = criarProvedorSicredi();
    const corpo = fixture('sicredi/webhook-liquidacao.json');
    expect(p.validarWebhook!({}, corpo, cred, { token: TOKEN_WEBHOOK.slice(0, -1) + 'x' })).toBe(
      false,
    );
    expect(p.validarWebhook!({}, corpo, cred, {})).toBe(false);
    expect(p.validarWebhook!({}, corpo, cred)).toBe(false);
    expect(
      p.validarWebhook!({}, corpo, { campos: { tokenWebhook: 'curto' } }, { token: 'curto' }),
    ).toBe(false);
    expect(p.validarWebhook!({}, corpo, { campos: {} }, { token: '' })).toBe(false);
  });

  it('mapa de situações', () => {
    expect(situacaoSicredi('BAIXADO POR SOLICITACAO')).toBe('cancelada');
    expect(situacaoSicredi('VENCIDO')).toBe('vencida');
    expect(situacaoSicredi('PROTESTADO')).toBe('desconhecida');
  });
});
