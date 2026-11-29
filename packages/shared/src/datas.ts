/**
 * Datas de negócio no fuso America/Sao_Paulo (PRD §2.6). Um "dia" é a string 'AAAA-MM-DD'
 * e uma "competência" é 'AAAA-MM'. Nunca use `new Date()` solto em SQL cru (lição A-02 do
 * Fuse Aprova): passe `Dia` ou ISO com `dataSql` (packages/db).
 *
 * As contas de dia trabalham em UTC sobre 'AAAA-MM-DD' (sem horário), o que evita qualquer
 * efeito de horário de verão.
 */

export const FUSO = 'America/Sao_Paulo';

export type Dia = string;
export type Competencia = string;

const RE_DIA = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_COMPETENCIA = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MS_DIA = 86_400_000;

const formatoDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** O dia (AAAA-MM-DD) em São Paulo no instante `agora`. */
export function diaEmSaoPaulo(agora: Date): Dia {
  return formatoDia.format(agora);
}

export function ehDiaValido(dia: string): boolean {
  const m = RE_DIA.exec(dia);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === dia;
}

export function ehCompetenciaValida(c: string): boolean {
  return RE_COMPETENCIA.test(c);
}

function paraUtc(dia: Dia): Date {
  if (!ehDiaValido(dia)) throw new RangeError(`Dia inválido: ${dia}`);
  return new Date(`${dia}T00:00:00Z`);
}

function deUtc(d: Date): Dia {
  return d.toISOString().slice(0, 10);
}

export function somarDias(dia: Dia, n: number): Dia {
  return deUtc(new Date(paraUtc(dia).getTime() + n * MS_DIA));
}

/** Dias corridos de `de` até `ate` (positivo se `ate` é depois). */
export function diasEntre(de: Dia, ate: Dia): number {
  return Math.round((paraUtc(ate).getTime() - paraUtc(de).getTime()) / MS_DIA);
}

/** 0 = domingo … 6 = sábado. */
export function diaDaSemana(dia: Dia): number {
  return paraUtc(dia).getUTCDay();
}

export function ehFimDeSemana(dia: Dia): boolean {
  const d = diaDaSemana(dia);
  return d === 0 || d === 6;
}

export function ehAnoBissexto(ano: number): boolean {
  return (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
}

export function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

export function competenciaDoDia(dia: Dia): Competencia {
  paraUtc(dia);
  return dia.slice(0, 7);
}

function partesCompetencia(c: Competencia): [number, number] {
  const m = RE_COMPETENCIA.exec(c);
  if (!m) throw new RangeError(`Competência inválida: ${c}`);
  return [Number(m[1]), Number(m[2])];
}

export function somarMeses(c: Competencia, n: number): Competencia {
  const [ano, mes] = partesCompetencia(c);
  const total = ano * 12 + (mes - 1) + n;
  const a = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return `${a}-${String(m).padStart(2, '0')}`;
}

/**
 * Dia de vencimento numa competência (dia configurado 1–28, PRD §6.1). Com dia acima do
 * último do mês (só por segurança), usa o último dia.
 */
export function vencimentoNaCompetencia(c: Competencia, diaVencimento: number): Dia {
  const [ano, mes] = partesCompetencia(c);
  if (!Number.isInteger(diaVencimento) || diaVencimento < 1) {
    throw new RangeError('Dia de vencimento inválido.');
  }
  const d = Math.min(diaVencimento, diasNoMes(ano, mes));
  return `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function primeiroDiaDaCompetencia(c: Competencia): Dia {
  partesCompetencia(c);
  return `${c}-01`;
}

export function ultimoDiaDaCompetencia(c: Competencia): Dia {
  const [ano, mes] = partesCompetencia(c);
  return `${c}-${String(diasNoMes(ano, mes)).padStart(2, '0')}`;
}

/** "05/03/2026" */
export function formatarDia(dia: Dia): string {
  paraUtc(dia);
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
}

/** "03/2026" */
export function formatarCompetencia(c: Competencia): string {
  partesCompetencia(c);
  return `${c.slice(5, 7)}/${c.slice(0, 4)}`;
}
