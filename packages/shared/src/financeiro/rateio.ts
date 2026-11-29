/**
 * Rateio de um total em centavos entre unidades (PRD §7.2): a parte exata de cada unidade é
 * truncada e o resíduo vai, 1 centavo por vez, para as maiores partes fracionárias (método do
 * maior resto; empate decidido pela ordem de entrada). Soma das partes = total, sempre.
 * Tudo em BigInt: nada de float.
 */
import { centavos, ErroDinheiro, type Centavos } from '../dinheiro.js';

/** Fração ideal 'D.DDDDDD' (até 6 casas) em milionésimos. */
export function fracaoEmMilionesimos(fracao: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(fracao);
  if (!m) throw new ErroDinheiro(`Fração ideal inválida: ${fracao}`);
  return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
}

/** Soma das frações confere com 1,000000 ± 0,000001 (PRD §6.2). */
export function fracoesSomamUm(fracoes: readonly string[]): boolean {
  const soma = fracoes.reduce((s, f) => s + fracaoEmMilionesimos(f), 0n);
  return soma >= 999_999n && soma <= 1_000_001n;
}

/** Divide `total` proporcionalmente a `pesos` (inteiros não negativos, ao menos um positivo). */
export function ratearPorPesos(total: Centavos, pesos: readonly bigint[]): Centavos[] {
  centavos(total);
  if (total < 0) throw new ErroDinheiro('O total do rateio não pode ser negativo.');
  if (pesos.some((p) => p < 0n)) throw new ErroDinheiro('Peso negativo no rateio.');
  const soma = pesos.reduce((s, p) => s + p, 0n);
  if (soma === 0n) throw new ErroDinheiro('Rateio sem nenhum peso positivo.');
  const t = BigInt(total);
  const partes = pesos.map((p) => (t * p) / soma);
  const restos = pesos.map((p, i) => ({ i, resto: (t * p) % soma }));
  let residuo = t - partes.reduce((s, p) => s + p, 0n);
  restos.sort((a, b) => (a.resto === b.resto ? a.i - b.i : a.resto > b.resto ? -1 : 1));
  for (let k = 0; residuo > 0n; k++, residuo--) partes[restos[k]!.i]! += 1n;
  return partes.map(Number);
}

/** Rateio por fração ideal (strings com até 6 casas, como no banco). */
export function ratearPorFracao(total: Centavos, fracoes: readonly string[]): Centavos[] {
  return ratearPorPesos(total, fracoes.map(fracaoEmMilionesimos));
}

/** Rateio em partes iguais entre `quantidade` unidades. */
export function ratearIgual(total: Centavos, quantidade: number): Centavos[] {
  if (!Number.isInteger(quantidade) || quantidade < 1)
    throw new ErroDinheiro('Quantidade de unidades inválida.');
  return ratearPorPesos(
    total,
    Array.from({ length: quantidade }, () => 1n),
  );
}

/** Parcelas de um rateio extra (PRD §7.2): N parcelas que somam o total exato. */
export function parcelar(total: Centavos, parcelas: number): Centavos[] {
  return ratearIgual(total, parcelas);
}
