import { describe, expect, it } from 'vitest';
import {
  aplicarPontosBase,
  centavos,
  dividirMeioPar,
  ehCentavos,
  ErroDinheiro,
  formatarReais,
  lerReais,
  somarCentavos,
} from './dinheiro.js';

describe('centavos', () => {
  it('aceita só inteiros seguros', () => {
    expect(ehCentavos(10)).toBe(true);
    expect(ehCentavos(10.5)).toBe(false);
    expect(ehCentavos('10')).toBe(false);
    expect(ehCentavos(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(centavos(-3)).toBe(-3);
    expect(() => centavos(0.1)).toThrow(ErroDinheiro);
  });

  it('soma com checagem de estouro', () => {
    expect(somarCentavos([100, 250, -50])).toBe(300);
    expect(somarCentavos([])).toBe(0);
    expect(() => somarCentavos([Number.MAX_SAFE_INTEGER, 1])).toThrow('limite seguro');
    expect(() => somarCentavos([1.5])).toThrow(ErroDinheiro);
  });
});

describe('dividirMeioPar (half-even)', () => {
  it('arredonda para o par no empate', () => {
    expect(dividirMeioPar(5n, 2n)).toBe(2n);
    expect(dividirMeioPar(7n, 2n)).toBe(4n);
    expect(dividirMeioPar(-5n, 2n)).toBe(-2n);
    expect(dividirMeioPar(-7n, 2n)).toBe(-4n);
    expect(dividirMeioPar(10n, 3n)).toBe(3n);
    expect(dividirMeioPar(11n, 3n)).toBe(4n);
    expect(dividirMeioPar(7n, -2n)).toBe(-4n);
  });
  it('recusa divisão por zero', () => {
    expect(() => dividirMeioPar(1n, 0n)).toThrow('zero');
  });
});

describe('aplicarPontosBase', () => {
  it('calcula percentuais em centavos', () => {
    expect(aplicarPontosBase(10_000, 200)).toBe(200); // 2% de R$ 100
    expect(aplicarPontosBase(12_345, 1000)).toBe(1234); // 10% de 123,45 = 12,345 -> 12,34 (par)
    expect(aplicarPontosBase(12_355, 1000)).toBe(1236); // 12,355 -> 12,36 (par)
    expect(() => aplicarPontosBase(100, 1.5)).toThrow('Percentual');
  });
});

describe('formatação e leitura', () => {
  it('formata em reais', () => {
    expect(formatarReais(0)).toBe('R$ 0,00');
    expect(formatarReais(5)).toBe('R$ 0,05');
    expect(formatarReais(123_456_789)).toBe('R$ 1.234.567,89');
    expect(formatarReais(-1050)).toBe('-R$ 10,50');
  });
  it('lê texto digitado sem float', () => {
    expect(lerReais('1.234,56')).toBe(123_456);
    expect(lerReais('R$ 10')).toBe(1000);
    expect(lerReais('10,5')).toBe(1050);
    expect(lerReais('-3,00')).toBe(-300);
    expect(lerReais('0,1')).toBe(10);
    expect(lerReais('abc')).toBeNull();
    expect(lerReais('1,234')).toBeNull();
    expect(lerReais('99999999999999999999')).toBeNull();
  });
});
