import { describe, expect, it } from 'vitest';
import { comoResultado, idEventoDerivado, lerJsonWebhook, lerResposta } from '../src/comum.js';
import { criarProvedor } from '../src/registro.js';
import { compararConstante, cabecalho, hmacSha256Hex } from '../src/util/seguranca.js';
import {
  centavosParaDecimal,
  centavosParaReaisJson,
  ddmmaaParaDia,
  ddmmaaaaParaDia,
  decimalParaCentavos,
  diaParaDdmmaa,
  ehDia,
  exigirCentavos,
  partesEmSaoPaulo,
} from '../src/util/valores.js';
import { PROVEDORES_BANCARIOS } from '@kondify/shared';
import { z } from 'zod';
import { transporteFixture } from './apoio.js';

describe('dinheiro sem float', () => {
  it.each([
    [0, '0.00'],
    [5, '0.05'],
    [35075, '350.75'],
    [-199, '-1.99'],
    [123456789012, '1234567890.12'],
  ])('%i centavos -> "%s"', (c, t) => {
    expect(centavosParaDecimal(c)).toBe(t);
    expect(decimalParaCentavos(t)).toBe(c);
  });

  it('conversões em lote não perdem centavo (0,00 a 10.000,00)', () => {
    // Um expect só no fim: 285 mil chamadas estouravam o limite de 5 s.
    const divergentes: number[] = [];
    for (let c = 0; c <= 1_000_000; c += 7) {
      const reais = centavosParaReaisJson(c);
      if (
        decimalParaCentavos(reais) !== c ||
        JSON.stringify({ v: reais }) !== `{"v":${Number(centavosParaDecimal(c))}}`
      )
        divergentes.push(c);
    }
    expect(divergentes).toEqual([]);
  });

  it('lê formatos dos bancos e recusa o resto', () => {
    expect(decimalParaCentavos(350.7)).toBe(35070);
    expect(decimalParaCentavos('350,7')).toBe(35070);
    expect(decimalParaCentavos(' 10 ')).toBe(1000);
    expect(decimalParaCentavos('1.005')).toBeNull();
    expect(decimalParaCentavos('1e3')).toBeNull();
    expect(decimalParaCentavos(Number.NaN)).toBeNull();
    expect(decimalParaCentavos(null)).toBeNull();
    expect(decimalParaCentavos('9'.repeat(20))).toBeNull();
    expect(() => centavosParaDecimal(1.5)).toThrow();
    expect(exigirCentavos('1.00', 'x')).toBe(100);
    expect(() => exigirCentavos('abc', 'valor')).toThrow(/valor/);
  });
});

describe('datas', () => {
  it('validação e formatos CNAB', () => {
    expect(ehDia('2028-02-29')).toBe(true);
    expect(ehDia('2026-02-29')).toBe(false);
    expect(ehDia(20260101)).toBe(false);
    expect(diaParaDdmmaa('2026-12-05')).toBe('051226');
    expect(ddmmaaaaParaDia('00000000')).toBeUndefined();
    expect(ddmmaaaaParaDia('31022026')).toBeUndefined();
    expect(ddmmaaParaDia('      ')).toBeUndefined();
    expect(ddmmaaParaDia('051226')).toBe('2026-12-05');
  });
  it('data e hora em São Paulo', () => {
    expect(partesEmSaoPaulo(new Date('2026-12-01T02:59:59Z'))).toEqual({
      dia: '2026-11-30',
      hora: '235959',
    });
  });
});

describe('segurança', () => {
  it('comparação constante', () => {
    expect(compararConstante('abc', 'abc')).toBe(true);
    expect(compararConstante('abc', 'abd')).toBe(false);
    expect(compararConstante('abc', 'abcd')).toBe(false);
    expect(compararConstante('', '')).toBe(false);
    expect(compararConstante(Buffer.from('x'), 'x')).toBe(true);
  });
  it('HMAC e cabeçalhos', () => {
    expect(hmacSha256Hex('k', 'm')).toMatch(/^[0-9a-f]{64}$/);
    expect(cabecalho({ 'x-a': ['1', '2'] }, 'X-A')).toBe('1');
  });
  it('erros neutros e respostas fora do formato', async () => {
    expect(
      await comoResultado(async () => {
        throw new Error('segredo interno');
      }),
    ).toEqual({ ok: false, erro: 'Falha inesperada na integração bancária.', codigo: 'interno' });
    expect(() => lerResposta(z.object({ a: z.string() }), { a: 1 })).toThrow(/fora do formato/);
    expect(() => lerJsonWebhook('{')).toThrow(/ilegível/);
    expect(idEventoDerivado('a', undefined, 1)).toBe(idEventoDerivado('a', '', '1'));
  });
});

describe('fábrica de provedores', () => {
  it('cria todos os provedores do PRD §8.2 com a interface completa', () => {
    const { transporte } = transporteFixture([]);
    for (const id of PROVEDORES_BANCARIOS) {
      const p = criarProvedor(id, { transporte, simulado: { nodeEnv: 'test' } });
      expect(p.id).toBe(id);
      expect(typeof p.testarConexao).toBe('function');
      expect(typeof p.registrarCobranca).toBe('function');
      expect(typeof p.consultarCobranca).toBe('function');
      expect(typeof p.cancelarCobranca).toBe('function');
      expect(Object.keys(p.capacidades).sort()).toEqual([
        'alterarVencimento',
        'api',
        'boletoHibrido',
        'cnab',
        'pix',
        'webhook',
      ]);
      expect(Boolean(p.alterarVencimento)).toBe(p.capacidades.alterarVencimento);
      expect(Boolean(p.validarWebhook)).toBe(p.capacidades.webhook);
      expect(Boolean(p.gerarRemessa && p.lerRetorno)).toBe(p.capacidades.cnab);
      for (const c of p.camposCredenciais) expect(c.rotulo.length).toBeGreaterThan(0);
    }
    expect(criarProvedor('sicredi').id).toBe('sicredi');
  });
});
