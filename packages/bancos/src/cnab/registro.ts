/**
 * Motor de registros de largura fixa (CNAB 240/400). Cada registro é descrito por campos com
 * posição inicial e final (1-based, inclusivas, como nos manuais). O montador confere que os
 * campos cobrem o registro inteiro, sem buraco nem sobreposição.
 */
import { ErroBancario } from '../tipos.js';

export interface Campo {
  de: number;
  ate: number;
  /** N: numérico (zeros à esquerda). A: alfanumérico (maiúsculas, brancos à direita). */
  tipo: 'N' | 'A';
  valor: string | number | bigint;
  /** Nome para mensagens de erro. */
  nome?: string;
}

export const N = (
  de: number,
  ate: number,
  valor: string | number | bigint,
  nome?: string,
): Campo => ({
  de,
  ate,
  tipo: 'N',
  valor,
  ...(nome ? { nome } : {}),
});
export const A = (de: number, ate: number, valor: string, nome?: string): Campo => ({
  de,
  ate,
  tipo: 'A',
  valor,
  ...(nome ? { nome } : {}),
});
/** Brancos. */
export const B = (de: number, ate: number): Campo => ({ de, ate, tipo: 'A', valor: '' });
/** Zeros. */
export const Z = (de: number, ate: number): Campo => ({ de, ate, tipo: 'N', valor: 0 });

/** Texto CNAB: sem acento, maiúsculas, só caracteres aceitos pelos bancos. */
export function textoCnab(t: string): string {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 .,/\-@&()]/g, ' ');
}

function formatar(c: Campo): string {
  const tam = c.ate - c.de + 1;
  if (c.tipo === 'N') {
    const t = String(c.valor);
    if (!/^\d*$/.test(t)) {
      throw new ErroBancario(
        'entrada_invalida',
        `Campo numérico inválido (${c.nome ?? `posição ${c.de}`}).`,
      );
    }
    if (t.length > tam) {
      throw new ErroBancario(
        'entrada_invalida',
        `Valor grande demais para o campo ${c.nome ?? `posição ${c.de}`}.`,
      );
    }
    return t.padStart(tam, '0');
  }
  return textoCnab(String(c.valor)).slice(0, tam).padEnd(tam, ' ');
}

export function montarRegistro(tamanho: 240 | 400, campos: readonly Campo[]): string {
  const ordenados = [...campos].sort((a, b) => a.de - b.de);
  let esperado = 1;
  let saida = '';
  for (const c of ordenados) {
    if (c.de !== esperado || c.ate < c.de) {
      throw new Error(`Layout CNAB inválido: campo em ${c.de}, esperado ${esperado}.`);
    }
    saida += formatar(c);
    esperado = c.ate + 1;
  }
  if (esperado !== tamanho + 1 || saida.length !== tamanho) {
    throw new Error(
      `Layout CNAB inválido: registro com ${saida.length} posições, esperado ${tamanho}.`,
    );
  }
  return saida;
}

/** Lê o campo [de, ate] (1-based, inclusivo). */
export function ler(linha: string, de: number, ate: number): string {
  return linha.slice(de - 1, ate);
}

/** Valor em centavos de um campo numérico com 2 casas implícitas. */
export function lerCentavos(linha: string, de: number, ate: number): number {
  const t = ler(linha, de, ate).trim();
  if (!/^\d+$/.test(t)) return 0;
  const v = Number(BigInt(t));
  if (!Number.isSafeInteger(v))
    throw new ErroBancario('entrada_invalida', 'Valor fora do limite no arquivo.');
  return v;
}

/** Quebra o arquivo em linhas do tamanho do layout (brancos finais podem ter sido cortados). */
export function linhasDoArquivo(conteudo: string, tamanho: 240 | 400): string[] {
  const linhas = conteudo
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\r$/, ''))
    .filter((l) => l.trim() !== '');
  return linhas.map((l, i) => {
    if (l.length > tamanho) {
      throw new ErroBancario('entrada_invalida', `Linha ${i + 1} com mais de ${tamanho} posições.`);
    }
    return l.padEnd(tamanho, ' ');
  });
}

/** Junta registros com CRLF (padrão dos bancos), com quebra no fim. */
export function juntarArquivo(registros: readonly string[]): string {
  return `${registros.join('\r\n')}\r\n`;
}

export function semZerosEsquerda(t: string): string {
  const s = t.trim();
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}
