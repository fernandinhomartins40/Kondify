/**
 * Feriados nacionais e dias sem expediente bancário (PRD §7.3): vencimento em fim de semana
 * ou feriado é pago no próximo dia útil sem encargos.
 *
 * - Fixos (Lei 662/1949, Lei 6.802/1980, Lei 14.759/2023): 01/01, 21/04, 01/05, 07/09,
 *   12/10, 02/11, 15/11, 20/11 e 25/12.
 * - Móveis, a partir da Páscoa (algoritmo de Meeus/Jones/Butcher): Carnaval (segunda e terça),
 *   Sexta-feira Santa e Corpus Christi. Carnaval e Corpus Christi não são feriados nacionais
 *   em lei, mas não têm expediente bancário (calendário da Febraban); como a regra é de
 *   pagamento, entram como dia não útil (docs/DECISOES.md D8).
 * - Feriados estaduais e municipais ficam fora da 1.0 (cada condomínio pode cadastrar depois).
 */
import { diaDaSemana, somarDias, type Dia } from '../datas.js';

export type TipoFeriado = 'nacional' | 'bancario';

export interface Feriado {
  dia: Dia;
  nome: string;
  tipo: TipoFeriado;
}

const FIXOS: readonly [string, string][] = [
  ['01-01', 'Confraternização Universal'],
  ['04-21', 'Tiradentes'],
  ['05-01', 'Dia do Trabalho'],
  ['09-07', 'Independência do Brasil'],
  ['10-12', 'Nossa Senhora Aparecida'],
  ['11-02', 'Finados'],
  ['11-15', 'Proclamação da República'],
  ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'],
  ['12-25', 'Natal'],
];

/** Domingo de Páscoa (calendário gregoriano). */
export function pascoa(ano: number): Dia {
  if (!Number.isInteger(ano) || ano < 1583) throw new RangeError(`Ano inválido: ${ano}`);
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const cache = new Map<number, Feriado[]>();

/** Todos os feriados e dias sem expediente bancário do ano, em ordem. */
export function feriadosDoAno(ano: number): Feriado[] {
  const pronto = cache.get(ano);
  if (pronto) return pronto;
  const p = pascoa(ano);
  const lista: Feriado[] = [
    ...FIXOS.map(([md, nome]) => ({ dia: `${ano}-${md}`, nome, tipo: 'nacional' as const })),
    { dia: somarDias(p, -48), nome: 'Carnaval (segunda-feira)', tipo: 'bancario' },
    { dia: somarDias(p, -47), nome: 'Carnaval (terça-feira)', tipo: 'bancario' },
    { dia: somarDias(p, -2), nome: 'Sexta-feira Santa', tipo: 'nacional' },
    { dia: somarDias(p, 60), nome: 'Corpus Christi', tipo: 'bancario' },
  ];
  lista.sort((x, y) => (x.dia < y.dia ? -1 : 1));
  cache.set(ano, lista);
  return lista;
}

export function ehFeriado(dia: Dia): boolean {
  return feriadosDoAno(Number(dia.slice(0, 4))).some((f) => f.dia === dia);
}

/** Dia útil bancário: não é sábado, domingo nem feriado. */
export function ehDiaUtil(dia: Dia): boolean {
  const s = diaDaSemana(dia);
  return s !== 0 && s !== 6 && !ehFeriado(dia);
}

/** O próprio dia, se útil; senão o próximo dia útil. */
export function proximoDiaUtil(dia: Dia): Dia {
  let d = dia;
  while (!ehDiaUtil(d)) d = somarDias(d, 1);
  return d;
}
