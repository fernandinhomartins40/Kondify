/**
 * Código de barras e linha digitável de boleto (padrão Febraban) e Pix copia e cola (EMV/BR Code).
 * Usados pelo adaptador `simulado` para emitir documentos FALSOS com formato válido, e pelos
 * testes para conferir linhas devolvidas pelos bancos.
 */
import { diasEntre } from '@kondify/shared';
import { ErroBancario, type Centavos, type Dia } from '../tipos.js';

export function modulo10(numero: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    let p = Number(numero[i]) * peso;
    if (p > 9) p = Math.trunc(p / 10) + (p % 10);
    soma += p;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

/** DV geral do código de barras: módulo 11, pesos 2 a 9; 0, 10 e 11 viram 1. */
export function modulo11Barras(numero: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    soma += Number(numero[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dv = 11 - (soma % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

/**
 * Fator de vencimento: dias desde 07/10/1997; ao passar de 9999 (21/02/2025) recomeça em 1000
 * (regra Febraban vigente desde 22/02/2025).
 */
export function fatorVencimento(vencimento: Dia): string {
  const dias = diasEntre('1997-10-07', vencimento);
  if (dias < 1000) throw new ErroBancario('entrada_invalida', 'Vencimento anterior ao suportado.');
  return String(((dias - 1000) % 9000) + 1000).padStart(4, '0');
}

export function montarCodigoBarras(
  banco: string,
  vencimento: Dia,
  valor: Centavos,
  campoLivre: string,
): string {
  if (!/^\d{3}$/.test(banco) || !/^\d{25}$/.test(campoLivre)) {
    throw new ErroBancario('entrada_invalida', 'Dados do código de barras inválidos.');
  }
  if (!Number.isSafeInteger(valor) || valor < 0 || valor > 99_999_999_99) {
    throw new ErroBancario('entrada_invalida', 'Valor fora do limite do boleto.');
  }
  const semDv = `${banco}9${fatorVencimento(vencimento)}${String(valor).padStart(10, '0')}${campoLivre}`;
  const dv = modulo11Barras(semDv);
  return `${semDv.slice(0, 4)}${dv}${semDv.slice(4)}`;
}

export function linhaDigitavel(codigoBarras: string): string {
  if (!/^\d{44}$/.test(codigoBarras)) {
    throw new ErroBancario('entrada_invalida', 'Código de barras inválido.');
  }
  const livre = codigoBarras.slice(19);
  const c1 = codigoBarras.slice(0, 4) + livre.slice(0, 5);
  const c2 = livre.slice(5, 15);
  const c3 = livre.slice(15, 25);
  return `${c1}${modulo10(c1)}${c2}${modulo10(c2)}${c3}${modulo10(c3)}${codigoBarras[4]}${codigoBarras.slice(5, 19)}`;
}

/** CRC16-CCITT-FALSE (polinômio 0x1021, inicial 0xFFFF), exigido pelo BR Code. */
export function crc16(texto: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(texto, 'utf8')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function campoEmv(id: string, valor: string): string {
  return `${id}${String(valor.length).padStart(2, '0')}${valor}`;
}

function semAcento(t: string, max: number): string {
  return t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .toUpperCase()
    .slice(0, max);
}

export function pixCopiaECola(dados: {
  chave: string;
  valor: Centavos;
  nome: string;
  cidade: string;
  txid: string;
}): string {
  const inteiro = Math.trunc(dados.valor / 100);
  const valor = `${inteiro}.${String(dados.valor % 100).padStart(2, '0')}`;
  const conta = campoEmv('00', 'br.gov.bcb.pix') + campoEmv('01', dados.chave);
  const corpo =
    campoEmv('00', '01') +
    campoEmv('26', conta) +
    campoEmv('52', '0000') +
    campoEmv('53', '986') +
    campoEmv('54', valor) +
    campoEmv('58', 'BR') +
    campoEmv('59', semAcento(dados.nome, 25) || 'KONDIFY') +
    campoEmv('60', semAcento(dados.cidade, 15) || 'SAO PAULO') +
    campoEmv('62', campoEmv('05', dados.txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***')) +
    '6304';
  return corpo + crc16(corpo);
}
