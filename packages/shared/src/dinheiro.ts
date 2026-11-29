/**
 * Dinheiro sempre em CENTAVOS inteiros (PRD §2.3). Nada de float: `parseFloat`/`Number(x) * 100`
 * em valor monetário é proibido (regra Semgrep `kondify-parsefloat-dinheiro`).
 *
 * No banco: `bigint` (`*_centavos`). No TypeScript: `number` inteiro seguro (|v| < 2^53).
 */

export type Centavos = number;

export class ErroDinheiro extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroDinheiro';
  }
}

/** true se `v` é um inteiro seguro (centavos válidos). */
export function ehCentavos(v: unknown): v is Centavos {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

/** Garante centavos válidos ou lança `ErroDinheiro`. */
export function centavos(v: unknown): Centavos {
  if (!ehCentavos(v)) throw new ErroDinheiro(`Valor monetário inválido: ${String(v)}`);
  return v;
}

/** Soma de centavos com checagem de estouro (somas acima de 2^53 são impossíveis no domínio). */
export function somarCentavos(valores: readonly Centavos[]): Centavos {
  let total = 0;
  for (const v of valores) {
    total += centavos(v);
    if (!Number.isSafeInteger(total))
      throw new ErroDinheiro('Soma monetária fora do limite seguro.');
  }
  return total;
}

/**
 * Divisão inteira com arredondamento half-even (banqueiro), em BigInt para não perder
 * precisão: `dividirMeioPar(5n, 2n) = 2n`, `dividirMeioPar(7n, 2n) = 4n`.
 */
export function dividirMeioPar(numerador: bigint, denominador: bigint): bigint {
  if (denominador === 0n) throw new ErroDinheiro('Divisão por zero.');
  if (denominador < 0n) return dividirMeioPar(-numerador, -denominador);
  const negativo = numerador < 0n;
  const n = negativo ? -numerador : numerador;
  let q = n / denominador;
  const resto = n % denominador;
  const dobro = resto * 2n;
  if (dobro > denominador || (dobro === denominador && q % 2n === 1n)) q += 1n;
  return negativo ? -q : q;
}

/** Percentual em pontos-base (1% = 100) aplicado a centavos, arredondado half-even. */
export function aplicarPontosBase(valor: Centavos, pontosBase: number): Centavos {
  centavos(valor);
  if (!Number.isSafeInteger(pontosBase)) throw new ErroDinheiro('Percentual inválido.');
  return Number(dividirMeioPar(BigInt(valor) * BigInt(pontosBase), 10_000n));
}

/** "R$ 1.234,56" (negativo: "-R$ 1.234,56"). Formatação só na borda (PRD §2.3). */
export function formatarReais(valor: Centavos): string {
  centavos(valor);
  const negativo = valor < 0;
  const abs = Math.abs(valor);
  const reais = Math.floor(abs / 100).toString();
  const cents = (abs % 100).toString().padStart(2, '0');
  const milhar = reais.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}R$ ${milhar},${cents}`;
}

/**
 * Converte texto digitado ("1.234,56", "R$ 10", "10,5", "-3,00") em centavos, sem float.
 * Devolve `null` se o texto não for um valor válido.
 */
export function lerReais(texto: string): Centavos | null {
  const limpo = texto.replace(/R\$/gi, '').replace(/\s/g, '');
  const m = /^(-)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(limpo);
  if (!m) return null;
  const inteiro = BigInt(m[2]!.replace(/\./g, ''));
  const frac = BigInt((m[3] ?? '').padEnd(2, '0'));
  const total = inteiro * 100n + frac;
  const valor = Number(m[1] ? -total : total);
  return Number.isSafeInteger(valor) ? valor : null;
}
