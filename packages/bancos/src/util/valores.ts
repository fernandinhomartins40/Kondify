/**
 * Conversões de dinheiro e datas sem float (PRD §2.3). As APIs bancárias usam reais com ponto
 * decimal ("123.45"); aqui a conversão é feita por texto, nunca por multiplicação de float.
 */
import { ErroBancario, type Centavos, type Dia } from '../tipos.js';

/** Centavos -> "123.45" (texto exato). */
export function centavosParaDecimal(valor: Centavos): string {
  if (!Number.isSafeInteger(valor)) {
    throw new ErroBancario('entrada_invalida', 'Valor em centavos inválido.');
  }
  const negativo = valor < 0;
  const abs = Math.abs(valor);
  const texto = `${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return negativo ? `-${texto}` : texto;
}

/**
 * Centavos -> número JSON em reais. Seguro: o JavaScript imprime o menor decimal que representa
 * o double, então `Number("123.45")` serializa exatamente como 123.45.
 */
export function centavosParaReaisJson(valor: Centavos): number {
  return Number(centavosParaDecimal(valor));
}

/**
 * Reais (número JSON ou texto "123.45", "123,45", "-0.5") -> centavos, por texto.
 * Devolve `null` se não for um valor com até 2 casas decimais.
 */
export function decimalParaCentavos(v: unknown): Centavos | null {
  let texto: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    texto = String(v);
  } else if (typeof v === 'string') {
    texto = v.trim();
  } else {
    return null;
  }
  const m = /^(-|\+)?(\d+)(?:[.,](\d{1,2}))?$/.exec(texto);
  if (!m) return null;
  const total = BigInt(m[2]!) * 100n + BigInt((m[3] ?? '').padEnd(2, '0'));
  const valor = Number(m[1] === '-' ? -total : total);
  return Number.isSafeInteger(valor) ? valor : null;
}

export function exigirCentavos(v: unknown, campo: string): Centavos {
  const c = decimalParaCentavos(v);
  if (c === null) {
    throw new ErroBancario(
      'resposta_invalida',
      `O banco devolveu um valor inválido em "${campo}".`,
    );
  }
  return c;
}

const RE_DIA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function ehDia(d: unknown): d is Dia {
  if (typeof d !== 'string') return false;
  const m = RE_DIA.exec(d);
  if (!m) return false;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  return dt.getUTCFullYear() === ano && dt.getUTCMonth() === mes - 1 && dt.getUTCDate() === dia;
}

export function exigirDia(d: unknown, campo: string): Dia {
  if (!ehDia(d)) throw new ErroBancario('entrada_invalida', `Data inválida em "${campo}".`);
  return d;
}

/** 'AAAA-MM-DD' -> 'DDMMAAAA' (CNAB 240) ou 'DDMMAA' (CNAB 400). */
export function diaParaDdmmaaaa(d: Dia): string {
  const [a, m, dd] = exigirDia(d, 'data').split('-');
  return `${dd}${m}${a}`;
}
export function diaParaDdmmaa(d: Dia): string {
  return diaParaDdmmaaaa(d).slice(0, 4) + d.slice(2, 4);
}

/** 'DDMMAAAA' -> 'AAAA-MM-DD'; zeros/brancos -> undefined. */
export function ddmmaaaaParaDia(t: string): Dia | undefined {
  if (!/^\d{8}$/.test(t) || /^0+$/.test(t)) return undefined;
  const d = `${t.slice(4, 8)}-${t.slice(2, 4)}-${t.slice(0, 2)}`;
  return ehDia(d) ? d : undefined;
}

/** 'DDMMAA' -> 'AAAA-MM-DD' (século 2000; CNAB 400). */
export function ddmmaaParaDia(t: string): Dia | undefined {
  if (!/^\d{6}$/.test(t) || /^0+$/.test(t)) return undefined;
  return ddmmaaaaParaDia(`${t.slice(0, 4)}20${t.slice(4, 6)}`);
}

/** Data e hora em São Paulo, para cabeçalhos de arquivo (servidor é a fonte da verdade). */
export function partesEmSaoPaulo(agora: Date): { dia: Dia; hora: string } {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(agora).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}${p.minute}${p.second}` };
}

export function soDigitos(t: string): string {
  return t.replace(/\D/g, '');
}
