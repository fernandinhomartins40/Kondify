import { describe, expect, it } from 'vitest';
import { acordoQuebrado, saldoRemanescente, segundaVia, simularAcordo } from './acordos.js';

const regras = { multaPontosBase: 200, jurosMensalPontosBase: 100 };

describe('segunda via (PRD §7.4)', () => {
  it('recalcula encargos até a nova data', () => {
    const r = segundaVia(
      { valorCentavos: 100_000, vencimento: '2026-03-10' },
      '2026-04-09',
      regras,
    );
    expect(r).toMatchObject({
      diasAtraso: 30,
      multaCentavos: 2000,
      jurosCentavos: 1000,
      totalCentavos: 103_000,
    });
    expect(
      segundaVia({ valorCentavos: 100_000, vencimento: '2026-03-10' }, '2026-03-10', regras)
        .totalCentavos,
    ).toBe(100_000);
    expect(() =>
      segundaVia({ valorCentavos: 1, vencimento: '2026-03-10' }, '2026-03-09', regras),
    ).toThrow('anterior');
  });
});

describe('acordos (PRD §7.7)', () => {
  const base = {
    ...regras,
    cobrancas: [
      { valorCentavos: 50_000, vencimento: '2026-01-10' },
      { valorCentavos: 50_000, vencimento: '2026-02-10' },
    ],
    dataBase: '2026-03-12',
    parcelasMaximas: 12,
    primeiroVencimento: '2026-03-31',
  };

  it('entrada + parcelas mensais que somam o total atualizado', () => {
    const s = simularAcordo({ ...base, entradaCentavos: 10_000, parcelas: 3 });
    // jan: 61 dias (1000 multa + 1017 juros); fev: 30 dias (1000 + 500).
    expect(s.totalAtualizadoCentavos).toBe(103_517);
    expect(s.parcelas.map((p) => p.vencimento)).toEqual(['2026-04-30', '2026-05-31', '2026-06-30']);
    expect(s.entradaCentavos + s.parcelas.reduce((t, p) => t + p.valorCentavos, 0)).toBe(103_517);
    const sem = simularAcordo({ ...base, entradaCentavos: 0, parcelas: 2 });
    expect(sem.parcelas[0]!.vencimento).toBe('2026-03-31');
  });

  it('cada cobrança usa as regras gravadas nela, se houver', () => {
    const [jan, fev] = base.cobrancas;
    const s = simularAcordo({
      ...base,
      cobrancas: [{ ...jan!, multaPontosBase: 0, jurosMensalPontosBase: 0 }, fev!],
      entradaCentavos: 0,
      parcelas: 1,
    });
    // jan sem encargos (50.000); fev com as gerais: 50.000 + 1000 + 500.
    expect(s.totalAtualizadoCentavos).toBe(101_500);
  });

  it('valida parcelas, entrada e datas', () => {
    expect(() => simularAcordo({ ...base, entradaCentavos: 0, parcelas: 13 })).toThrow('1 a 12');
    expect(() => simularAcordo({ ...base, entradaCentavos: 0, parcelas: 0 })).toThrow('1 a 12');
    expect(() => simularAcordo({ ...base, entradaCentavos: 200_000, parcelas: 2 })).toThrow(
      'entrada',
    );
    expect(() => simularAcordo({ ...base, entradaCentavos: -1, parcelas: 2 })).toThrow('entrada');
    expect(() =>
      simularAcordo({ ...base, cobrancas: [], entradaCentavos: 0, parcelas: 2 }),
    ).toThrow('ao menos');
    expect(() =>
      simularAcordo({ ...base, primeiroVencimento: '2026-03-01', entradaCentavos: 0, parcelas: 2 }),
    ).toThrow('primeiro vencimento');
  });

  it('quebra com parcela em aberto vencida há mais de 30 dias e devolve o saldo', () => {
    const parcelas = [
      { vencimento: '2026-04-30', paga: true, valorCentavos: 100 },
      { vencimento: '2026-05-31', paga: false, valorCentavos: 200 },
      { vencimento: '2026-06-30', paga: false, valorCentavos: 300 },
    ];
    expect(acordoQuebrado(parcelas, '2026-06-30')).toBe(false);
    expect(acordoQuebrado(parcelas, '2026-07-01')).toBe(true);
    expect(saldoRemanescente(parcelas)).toBe(500);
  });
});
