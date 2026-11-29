import { describe, expect, it } from 'vitest';
import { ehDiaUtil, ehFeriado, feriadosDoAno, pascoa, proximoDiaUtil } from './feriados.js';

/** Domingos de Páscoa de referência (calendário gregoriano). */
const PASCOAS: Record<number, string> = {
  2026: '2026-04-05',
  2027: '2027-03-28',
  2028: '2028-04-16',
  2029: '2029-04-01',
  2030: '2030-04-21',
  2031: '2031-04-13',
  2032: '2032-03-28',
  2033: '2033-04-17',
  2034: '2034-04-09',
  2035: '2035-03-25',
};

describe('feriados móveis de 2026 a 2035 (PRD §19)', () => {
  for (const [ano, dia] of Object.entries(PASCOAS)) {
    it(`Páscoa ${ano}`, () => {
      expect(pascoa(Number(ano))).toBe(dia);
      const nomes = Object.fromEntries(feriadosDoAno(Number(ano)).map((f) => [f.nome, f.dia]));
      expect(nomes['Sexta-feira Santa']).toBeDefined();
      expect(feriadosDoAno(Number(ano))).toHaveLength(13);
    });
  }

  it('datas conhecidas de 2026', () => {
    const f = Object.fromEntries(feriadosDoAno(2026).map((x) => [x.nome, x.dia]));
    expect(f['Carnaval (segunda-feira)']).toBe('2026-02-16');
    expect(f['Carnaval (terça-feira)']).toBe('2026-02-17');
    expect(f['Sexta-feira Santa']).toBe('2026-04-03');
    expect(f['Corpus Christi']).toBe('2026-06-04');
    expect(f['Dia Nacional de Zumbi e da Consciência Negra']).toBe('2026-11-20');
  });

  it('recusa ano fora do calendário gregoriano', () => {
    expect(() => pascoa(1500)).toThrow('Ano inválido');
    expect(() => pascoa(2026.5)).toThrow('Ano inválido');
  });
});

describe('dia útil', () => {
  it('reconhece feriados, fins de semana e dias úteis', () => {
    expect(ehFeriado('2026-12-25')).toBe(true);
    expect(ehFeriado('2026-12-24')).toBe(false);
    expect(ehDiaUtil('2026-12-25')).toBe(false);
    expect(ehDiaUtil('2026-11-28')).toBe(false); // sábado
    expect(ehDiaUtil('2026-11-27')).toBe(true);
  });

  it('próximo dia útil pula fim de semana e feriado', () => {
    // Sexta-feira Santa 03/04/2026 -> segunda 06/04.
    expect(proximoDiaUtil('2026-04-03')).toBe('2026-04-06');
    // Sábado de Carnaval 14/02/2026 -> quarta de cinzas 18/02.
    expect(proximoDiaUtil('2026-02-14')).toBe('2026-02-18');
    expect(proximoDiaUtil('2026-11-27')).toBe('2026-11-27');
  });
});
