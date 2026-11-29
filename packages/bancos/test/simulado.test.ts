import { describe, expect, it } from 'vitest';
import { criarProvedorSimulado, nossoNumeroSimulado } from '../src/adaptadores/simulado.js';
import { criarProvedor } from '../src/registro.js';
import {
  crc16,
  fatorVencimento,
  linhaDigitavel,
  modulo10,
  modulo11Barras,
  montarCodigoBarras,
} from '../src/util/boleto.js';
import { hmacSha256Hex } from '../src/util/seguranca.js';
import { cobrancaExemplo } from './apoio.js';

const cred = { campos: { segredoWebhook: 'segredo-de-teste-simulado-1234567890' } };

describe('boleto e Pix (formato Febraban/BR Code)', () => {
  it('módulo 10 e 11 conferem com exemplos conhecidos', () => {
    expect(modulo10('001905009')).toBe(5);
    expect(modulo10('4014481606')).toBe(9);
    expect(modulo11Barras('0019373700000001000500940144816060680935031')).toBe(3);
    expect(modulo11Barras('0000000000000000000000000000000000000000000')).toBe(1);
  });

  it('fator de vencimento com o reinício de 22/02/2025', () => {
    expect(fatorVencimento('2025-02-21')).toBe('9999');
    expect(fatorVencimento('2025-02-22')).toBe('1000');
    expect(fatorVencimento('2026-12-05')).toBe('1651');
    expect(() => fatorVencimento('1997-10-08')).toThrow();
  });

  it('código de barras e linha digitável', () => {
    const cb = montarCodigoBarras('999', '2026-12-05', 35075, '0'.repeat(15) + '1234567890');
    expect(cb).toHaveLength(44);
    expect(Number(cb[4])).toBe(modulo11Barras(cb.slice(0, 4) + cb.slice(5)));
    const ld = linhaDigitavel(cb);
    expect(ld).toHaveLength(47);
    expect(Number(ld[9])).toBe(modulo10(ld.slice(0, 9)));
    expect(ld.slice(33)).toBe('16510000035075');
    expect(() => montarCodigoBarras('99', '2026-12-05', 1, '0'.repeat(25))).toThrow();
    expect(() => montarCodigoBarras('999', '2026-12-05', -1, '0'.repeat(25))).toThrow();
    expect(() => linhaDigitavel('123')).toThrow();
  });

  it('CRC16 do BR Code', () => {
    expect(crc16('123456789')).toBe('29B1');
  });
});

describe('adaptador simulado', () => {
  it('recusa produção sem a flag de demonstração', () => {
    expect(() => criarProvedorSimulado({ nodeEnv: 'production' })).toThrowError(
      /não está disponível em produção/,
    );
    expect(() => criarProvedor('simulado', { simulado: { nodeEnv: 'production' } })).toThrow();
    expect(
      criarProvedorSimulado({ nodeEnv: 'production', permitirDemonstracaoEmProducao: true }).id,
    ).toBe('simulado');
  });

  it('registro determinístico com boleto e Pix falsos', async () => {
    const p = criarProvedorSimulado({ nodeEnv: 'test' });
    const r1 = await p.registrarCobranca(cred, cobrancaExemplo);
    const r2 = await criarProvedorSimulado({ nodeEnv: 'test' }).registrarCobranca(
      cred,
      cobrancaExemplo,
    );
    expect(r1).toEqual(r2);
    expect(r1.nossoNumero).toBe(nossoNumeroSimulado(cobrancaExemplo.id));
    expect(r1.nossoNumero).toMatch(/^\d{10}$/);
    expect(r1.codigoBarras!.slice(0, 3)).toBe('999');
    expect(r1.linhaDigitavel).toBe(linhaDigitavel(r1.codigoBarras!));
    expect(r1.pixCopiaECola!.startsWith('000201')).toBe(true);
    expect(r1.pixCopiaECola).toContain('5406350.75');
    const semCrc = r1.pixCopiaECola!.slice(0, -4);
    expect(r1.pixCopiaECola!.slice(-4)).toBe(crc16(semCrc));
    // Registrar de novo não altera o estado.
    await p.registrarCobranca(cred, cobrancaExemplo);
    expect((await p.consultarCobranca(cred, { nossoNumero: r1.nossoNumero })).situacao).toBe(
      'registrada',
    );
  });

  it('valida a entrada', async () => {
    const p = criarProvedorSimulado({ nodeEnv: 'test' });
    await expect(
      p.registrarCobranca(cred, { ...cobrancaExemplo, valorCentavos: 10.5 }),
    ).rejects.toMatchObject({ codigo: 'entrada_invalida' });
    await expect(
      p.registrarCobranca(cred, { ...cobrancaExemplo, vencimento: '2026-02-30' }),
    ).rejects.toMatchObject({ codigo: 'entrada_invalida' });
    await expect(p.consultarCobranca(cred, { nossoNumero: 'x' })).rejects.toMatchObject({
      codigo: 'nao_encontrado',
    });
  });

  it('testar conexão exige o segredo do webhook', async () => {
    const p = criarProvedorSimulado({ nodeEnv: 'test' });
    expect((await p.testarConexao(cred)).ok).toBe(true);
    expect(await p.testarConexao({ campos: {} })).toMatchObject({
      ok: false,
      codigo: 'credenciais_invalidas',
    });
  });

  it('pagar gera webhook assinado; consulta, cancelamento e vencimento', async () => {
    const p = criarProvedorSimulado({ nodeEnv: 'test' });
    const { nossoNumero } = await p.registrarCobranca(cred, cobrancaExemplo);
    const ref = { nossoNumero };
    expect(await p.alterarVencimento!(cred, ref, '2026-12-10')).toEqual({ ok: true });
    expect(await p.alterarVencimento!(cred, ref, '2026-13-10')).toMatchObject({
      ok: false,
      codigo: 'entrada_invalida',
    });

    const pg = p.pagar(cred, ref, { data: '2026-12-08', valorPagoCentavos: 35777 });
    expect(p.validarWebhook!(pg.cabecalhos, pg.corpo, cred)).toBe(true);
    expect(p.validarWebhook!(pg.cabecalhos, Buffer.from(pg.corpo), cred)).toBe(true);
    const eventos = p.interpretarWebhook!(pg.corpo);
    expect(eventos).toEqual([pg.evento]);
    expect(eventos[0]).toMatchObject({
      tipo: 'paga',
      valorPagoCentavos: 35777,
      dataOcorrencia: '2026-12-08',
      exigeConfirmacao: false,
    });

    expect(await p.consultarCobranca(cred, ref)).toEqual({
      situacao: 'paga',
      valorTituloCentavos: 35075,
      valorPagoCentavos: 35777,
      dataPagamento: '2026-12-08',
      dataCredito: '2026-12-08',
    });
    expect(await p.cancelarCobranca(cred, ref)).toMatchObject({ ok: false, codigo: 'recusado' });
    expect(await p.alterarVencimento!(cred, ref, '2026-12-20')).toMatchObject({
      ok: false,
      codigo: 'recusado',
    });
  });

  it('webhook inválido: corpo alterado, assinatura ausente, outro segredo', async () => {
    const p = criarProvedorSimulado({ nodeEnv: 'test' });
    const { nossoNumero } = await p.registrarCobranca(cred, cobrancaExemplo);
    const pg = p.pagar(cred, { nossoNumero }, { data: '2026-12-08' });
    const alterado = pg.corpo.replace('35075', '99999');
    expect(p.validarWebhook!(pg.cabecalhos, alterado, cred)).toBe(false);
    expect(p.validarWebhook!({}, pg.corpo, cred)).toBe(false);
    expect(
      p.validarWebhook!(
        { 'x-kondify-assinatura': hmacSha256Hex('outro', pg.corpo) },
        pg.corpo,
        cred,
      ),
    ).toBe(false);
    expect(
      p.validarWebhook!(pg.cabecalhos, pg.corpo, { campos: { segredoWebhook: 'outro' } }),
    ).toBe(false);
    expect(p.validarWebhook!(pg.cabecalhos, pg.corpo, { campos: {} })).toBe(false);
    expect(p.interpretarWebhook!('{"tipo":"paga"}')).toEqual([]);
    expect(() => p.interpretarWebhook!('não é json')).toThrow();
  });

  it('cancelar e não pagar cobrança cancelada', async () => {
    const p = criarProvedorSimulado({ nodeEnv: 'test' });
    const { nossoNumero } = await p.registrarCobranca(cred, {
      ...cobrancaExemplo,
      nossoNumero: '77',
    });
    expect(nossoNumero).toBe('77');
    expect(await p.cancelarCobranca(cred, { nossoNumero })).toEqual({ ok: true });
    expect((await p.consultarCobranca(cred, { nossoNumero })).situacao).toBe('cancelada');
    expect(() => p.pagar(cred, { nossoNumero }, { data: '2026-12-08' })).toThrow(/cancelada/);
    const outra = await p.registrarCobranca(cred, { ...cobrancaExemplo, nossoNumero: '78' });
    expect(() => p.pagar(cred, outra, { data: '2026-12-08', valorPagoCentavos: 0 })).toThrow(
      /inválido/,
    );
    expect(() => p.pagar({ campos: {} }, outra, { data: '2026-12-08' })).toThrow(/segredoWebhook/);
  });
});
