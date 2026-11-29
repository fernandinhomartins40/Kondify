import { describe, expect, it } from 'vitest';
import {
  competenciaDoDia,
  diaDaSemana,
  diaEmSaoPaulo,
  diasEntre,
  diasNoMes,
  ehAnoBissexto,
  ehCompetenciaValida,
  ehDiaValido,
  ehFimDeSemana,
  formatarCompetencia,
  formatarDia,
  primeiroDiaDaCompetencia,
  somarDias,
  somarMeses,
  ultimoDiaDaCompetencia,
  vencimentoNaCompetencia,
} from './datas.js';

describe('datas em São Paulo', () => {
  it('usa o fuso de São Paulo, não o do processo (TZ=UTC nos testes)', () => {
    // 02:30 UTC de 01/03 ainda é 28/02 em São Paulo (UTC-3).
    expect(diaEmSaoPaulo(new Date('2026-03-01T02:30:00Z'))).toBe('2026-02-28');
    expect(diaEmSaoPaulo(new Date('2026-03-01T03:00:00Z'))).toBe('2026-03-01');
  });

  it('valida dias e competências', () => {
    expect(ehDiaValido('2028-02-29')).toBe(true);
    expect(ehDiaValido('2027-02-29')).toBe(false);
    expect(ehDiaValido('2026-13-01')).toBe(false);
    expect(ehDiaValido('26-01-01')).toBe(false);
    expect(ehCompetenciaValida('2026-12')).toBe(true);
    expect(ehCompetenciaValida('2026-00')).toBe(false);
  });

  it('soma e conta dias atravessando meses e anos bissextos', () => {
    expect(somarDias('2028-02-28', 1)).toBe('2028-02-29');
    expect(somarDias('2027-02-28', 1)).toBe('2027-03-01');
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(somarDias('2026-01-01', -1)).toBe('2025-12-31');
    expect(diasEntre('2028-02-01', '2028-03-01')).toBe(29);
    expect(diasEntre('2026-03-01', '2026-02-01')).toBe(-28);
    expect(() => somarDias('2026-02-30', 1)).toThrow('Dia inválido');
  });

  it('dia da semana e fim de semana', () => {
    expect(diaDaSemana('2026-11-29')).toBe(0);
    expect(ehFimDeSemana('2026-11-28')).toBe(true);
    expect(ehFimDeSemana('2026-11-29')).toBe(true);
    expect(ehFimDeSemana('2026-11-30')).toBe(false);
  });

  it('bissexto e dias do mês', () => {
    expect(ehAnoBissexto(2028)).toBe(true);
    expect(ehAnoBissexto(2100)).toBe(false);
    expect(ehAnoBissexto(2000)).toBe(true);
    expect(ehAnoBissexto(2026)).toBe(false);
    expect(diasNoMes(2028, 2)).toBe(29);
    expect(diasNoMes(2026, 4)).toBe(30);
  });

  it('competências', () => {
    expect(competenciaDoDia('2026-07-15')).toBe('2026-07');
    expect(somarMeses('2026-11', 2)).toBe('2027-01');
    expect(somarMeses('2026-01', -1)).toBe('2025-12');
    expect(() => somarMeses('2026-13', 1)).toThrow('Competência inválida');
    expect(primeiroDiaDaCompetencia('2026-02')).toBe('2026-02-01');
    expect(ultimoDiaDaCompetencia('2028-02')).toBe('2028-02-29');
    expect(vencimentoNaCompetencia('2026-02', 10)).toBe('2026-02-10');
    expect(vencimentoNaCompetencia('2026-02', 31)).toBe('2026-02-28');
    expect(() => vencimentoNaCompetencia('2026-02', 0)).toThrow('vencimento');
  });

  it('formata para exibição', () => {
    expect(formatarDia('2026-03-05')).toBe('05/03/2026');
    expect(formatarCompetencia('2026-03')).toBe('03/2026');
  });
});
