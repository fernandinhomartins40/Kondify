import { describe, expect, it } from 'vitest';
import { criarProvedorCondoconta, HOSTS_CONDOCONTA } from '../src/adaptadores/condoconta.js';
import { cobrancaExemplo, fixture, TOKEN_WEBHOOK } from './apoio.js';

const cred = { campos: { chaveApi: 'x', tokenWebhook: TOKEN_WEBHOOK } };

describe('CondoConta (contrato não documentado: falha fechado)', () => {
  const p = criarProvedorCondoconta();

  it('não permite nenhuma chamada de saída', () => {
    expect(HOSTS_CONDOCONTA).toEqual([]);
    expect(p.validacao).toBe('nao_documentado');
  });

  it('registro, consulta, cancelamento e teste devolvem "não documentado"', async () => {
    await expect(p.registrarCobranca(cred, cobrancaExemplo)).rejects.toMatchObject({
      codigo: 'nao_documentado',
    });
    await expect(p.consultarCobranca(cred, { nossoNumero: '1' })).rejects.toMatchObject({
      codigo: 'nao_documentado',
    });
    expect(await p.cancelarCobranca(cred, { nossoNumero: '1' })).toMatchObject({
      ok: false,
      codigo: 'nao_documentado',
    });
    expect(await p.testarConexao(cred)).toMatchObject({ ok: false, codigo: 'nao_documentado' });
    expect(await p.testarConexao({ campos: {} })).toMatchObject({
      ok: false,
      codigo: 'credenciais_invalidas',
    });
  });

  it('webhook: token válido/inválido e nenhum evento extraído', () => {
    const corpo = fixture('condoconta/webhook-exemplo.json');
    expect(p.validarWebhook!({}, corpo, cred, { token: TOKEN_WEBHOOK })).toBe(true);
    expect(p.validarWebhook!({}, corpo, cred, { token: 'errado' })).toBe(false);
    expect(p.interpretarWebhook!(corpo)).toEqual([]);
  });
});
