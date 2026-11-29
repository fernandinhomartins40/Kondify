import { describe, expect, it } from 'vitest';
import { calcularEncargos } from './encargos.js';
import {
  fracaoEmMilionesimos,
  fracoesSomamUm,
  parcelar,
  ratearIgual,
  ratearPorFracao,
  ratearPorPesos,
} from './rateio.js';

/** Gerador determinístico (LCG) para o teste de propriedade: reproduzível. */
function gerador(semente: number) {
  let s = BigInt(semente);
  return (max: number) => {
    s = (s * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
    return Number((s >> 33n) % BigInt(max));
  };
}

describe('rateio pelo maior resto (PRD §7.2)', () => {
  it('fração ideal e soma 1,000000 ± 0,000001', () => {
    expect(fracaoEmMilionesimos('0.125')).toBe(125_000n);
    expect(fracaoEmMilionesimos('1')).toBe(1_000_000n);
    expect(() => fracaoEmMilionesimos('0,5')).toThrow('Fração ideal inválida');
    expect(fracoesSomamUm(['0.333333', '0.333333', '0.333334'])).toBe(true);
    expect(fracoesSomamUm(['0.333333', '0.333333', '0.333333'])).toBe(true);
    expect(fracoesSomamUm(['0.5', '0.4'])).toBe(false);
  });

  it('distribui o resíduo para as maiores partes fracionárias', () => {
    expect(ratearIgual(100, 3)).toEqual([34, 33, 33]);
    expect(ratearPorFracao(1000, ['0.333333', '0.333333', '0.333334'])).toEqual([333, 333, 334]);
    expect(ratearPorPesos(10, [1n, 0n, 1n])).toEqual([5, 0, 5]);
    expect(ratearPorPesos(0, [1n, 2n])).toEqual([0, 0]);
    expect(parcelar(100_000, 3)).toEqual([33_334, 33_333, 33_333]);
  });

  it('recusa entradas inválidas', () => {
    expect(() => ratearPorPesos(-1, [1n])).toThrow('negativo');
    expect(() => ratearPorPesos(10, [1n, -1n])).toThrow('Peso negativo');
    expect(() => ratearPorPesos(10, [0n, 0n])).toThrow('nenhum peso');
    expect(() => ratearPorPesos(10.5, [1n])).toThrow();
    expect(() => ratearIgual(10, 0)).toThrow('Quantidade');
  });

  it('propriedade: soma = total, centavo a centavo, em 10 mil cenários', () => {
    const r = gerador(2026);
    let falhas = 0;
    for (let c = 0; c < 10_000; c++) {
      const n = 1 + r(120);
      const pesos: bigint[] = Array.from({ length: n }, () => BigInt(r(1_000_000)));
      if (pesos.every((p) => p <= 0n)) pesos[0] = 1n;
      const total = r(100_000_000);
      const partes = ratearPorPesos(total, pesos);
      const soma = pesos.reduce((s, p) => s + p, 0n);
      if (partes.reduce((s, p) => s + p, 0) !== total) falhas++;
      for (let i = 0; i < n; i++) {
        const dif = BigInt(partes[i]!) - (BigInt(total) * pesos[i]!) / soma;
        if (dif < 0n || dif > 1n) falhas++;
      }
    }
    expect(falhas).toBe(0);
  }, 60_000);
});

describe('encargos de atraso (PRD §7.3)', () => {
  const base = { valorCentavos: 100_000, multaPontosBase: 200, jurosMensalPontosBase: 100 };

  it('sem encargos até o vencimento ou o próximo dia útil', () => {
    expect(
      calcularEncargos({ ...base, vencimento: '2026-03-10', pagamento: '2026-03-10' }).emAtraso,
    ).toBe(false);
    expect(
      calcularEncargos({ ...base, vencimento: '2026-03-10', pagamento: '2026-03-01' })
        .totalCentavos,
    ).toBe(100_000);
    // Sexta-feira Santa 03/04/2026: paga na segunda 06/04 sem encargos.
    expect(
      calcularEncargos({ ...base, vencimento: '2026-04-03', pagamento: '2026-04-06' }).emAtraso,
    ).toBe(false);
    // Sábado 28/11/2026: paga na segunda 30/11 sem encargos; terça já atrasa 3 dias.
    expect(
      calcularEncargos({ ...base, vencimento: '2026-11-28', pagamento: '2026-11-30' }).emAtraso,
    ).toBe(false);
    expect(
      calcularEncargos({ ...base, vencimento: '2026-11-28', pagamento: '2026-12-01' }).diasAtraso,
    ).toBe(3);
  });

  it('multa de 2% e juros pro rata die', () => {
    const e = calcularEncargos({ ...base, vencimento: '2026-03-10', pagamento: '2026-03-25' });
    // 15 dias: 1%/30 × 15 = 0,5% de R$ 1.000,00 = R$ 5,00; multa R$ 20,00.
    expect(e).toEqual({
      emAtraso: true,
      diasAtraso: 15,
      multaCentavos: 2000,
      jurosCentavos: 500,
      correcaoCentavos: 0,
      descontoCentavos: 0,
      totalCentavos: 102_500,
    });
  });

  it('fronteiras de mês e ano bissexto', () => {
    // 2032 é bissexto e o Carnaval cai em 09–10/02: 27/02 (sexta) → 01/03 = 3 dias.
    expect(
      calcularEncargos({ ...base, vencimento: '2032-02-27', pagamento: '2032-03-01' }).diasAtraso,
    ).toBe(3);
    // 28 e 29/02/2028 são Carnaval: pagar em 01/03 não tem encargo.
    expect(
      calcularEncargos({ ...base, vencimento: '2028-02-28', pagamento: '2028-03-01' }).emAtraso,
    ).toBe(false);
    expect(
      calcularEncargos({ ...base, vencimento: '2027-02-26', pagamento: '2027-03-01' }).diasAtraso,
    ).toBe(3);
    expect(
      calcularEncargos({ ...base, vencimento: '2026-12-30', pagamento: '2027-01-04' }).diasAtraso,
    ).toBe(5);
    // Half-even: 12.345 × 1%/30 × 1 dia = 4,115 centavos -> 4.
    expect(
      calcularEncargos({
        ...base,
        valorCentavos: 12_345,
        vencimento: '2026-03-10',
        pagamento: '2026-03-11',
      }).jurosCentavos,
    ).toBe(4);
  });

  it('recusa multa acima de 2% e entradas inválidas', () => {
    const d = { vencimento: '2026-03-10', pagamento: '2026-03-20' };
    expect(() => calcularEncargos({ ...base, ...d, multaPontosBase: 201 })).toThrow('2%');
    expect(() => calcularEncargos({ ...base, ...d, multaPontosBase: -1 })).toThrow('2%');
    expect(() => calcularEncargos({ ...base, ...d, jurosMensalPontosBase: 1.5 })).toThrow('juros');
    expect(() => calcularEncargos({ ...base, ...d, valorCentavos: -1 })).toThrow('negativo');
  });

  it('correção monetária e desconto de pontualidade', () => {
    const d = { vencimento: '2026-03-10', pagamento: '2026-03-25' };
    // Correção de 0,5% (R$ 5,00) entra no principal antes de multa e juros.
    expect(calcularEncargos({ ...base, ...d, correcaoPontosBase: 50 })).toMatchObject({
      correcaoCentavos: 500,
      multaCentavos: 2010,
      jurosCentavos: 502, // 502,5 -> par
      totalCentavos: 103_012,
    });
    // Desconto só sem atraso.
    expect(
      calcularEncargos({
        ...base,
        vencimento: '2026-03-10',
        pagamento: '2026-03-10',
        descontoPontualidadePontosBase: 500,
      }),
    ).toMatchObject({ descontoCentavos: 5000, totalCentavos: 95_000 });
    expect(
      calcularEncargos({ ...base, ...d, descontoPontualidadePontosBase: 500 }).descontoCentavos,
    ).toBe(0);
    expect(() => calcularEncargos({ ...base, ...d, descontoPontualidadePontosBase: -1 })).toThrow(
      'Desconto',
    );
    expect(() => calcularEncargos({ ...base, ...d, correcaoPontosBase: 0.5 })).toThrow('correção');
  });
});
