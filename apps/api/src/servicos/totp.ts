/**
 * TOTP (RFC 6238 sobre o HOTP da RFC 4226), com node:crypto e sem serviço externo, como no
 * Fuse Aprova. Padrão dos apps autenticadores: SHA-1, 6 dígitos, passo de 30 s; aceita o passo
 * anterior e o seguinte (relógio do celular). O segredo fica cifrado no banco (AES-256-GCM com
 * versão de chave, `cripto.ts`) e os 10 códigos de recuperação ficam só como HMAC.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { Config } from '../config.js';
import { cifrar, decifrar, hashToken, iguaisSeguro } from './cripto.js';

export const PASSO_TOTP_S = 30;
export const DIGITOS_TOTP = 6;
export const JANELA_TOTP = 1;
export const EMISSOR_TOTP = 'Kondify';
export const QTD_CODIGOS_RECUPERACAO = 10;

export type AlgoritmoTotp = 'sha1' | 'sha256' | 'sha512';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let valor = 0;
  let saida = '';
  for (const b of bytes) {
    valor = ((valor << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      saida += BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += BASE32[(valor << (5 - bits)) & 31];
  return saida;
}

export function deBase32(texto: string): Buffer {
  const limpo = texto.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let valor = 0;
  const out: number[] = [];
  for (const c of limpo) {
    const i = BASE32.indexOf(c);
    if (i < 0) throw new Error('base32 inválido');
    valor = ((valor << 5) | i) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Novo segredo de 160 bits em base32. */
export function gerarSegredoTotp(): string {
  return base32(randomBytes(20));
}

export function passoTotp(agora: Date): number {
  return Math.floor(agora.getTime() / 1000 / PASSO_TOTP_S);
}

/** HOTP (RFC 4226) de um passo, com a chave em bytes. */
export function hotp(
  chave: Buffer,
  passo: number,
  digitos = DIGITOS_TOTP,
  algoritmo: AlgoritmoTotp = 'sha1',
): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const h = createHmac(algoritmo, chave).update(contador).digest();
  const o = h[h.length - 1]! & 0x0f;
  const bin = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(bin % 10 ** digitos).padStart(digitos, '0');
}

export function codigoDoPasso(segredoBase32: string, passo: number): string {
  return hotp(deBase32(segredoBase32), passo);
}

/** Código TOTP do instante (testes e E2E). */
export function gerarCodigoTotp(segredoBase32: string, agora: Date = new Date()): string {
  return codigoDoPasso(segredoBase32, passoTotp(agora));
}

/**
 * Confere o código e devolve o passo aceito, ou null. `ultimoPasso`: último passo já aceito
 * desta conta; códigos desse passo ou anteriores são recusados (sem reuso).
 */
export function verificarTotp(
  segredoBase32: string,
  codigo: string,
  agora: Date,
  ultimoPasso: number | null = null,
): number | null {
  if (!/^\d{6}$/.test(codigo)) return null;
  const atual = passoTotp(agora);
  let aceito: number | null = null;
  // Percorre a janela inteira (tempo constante em relação a qual passo confere).
  for (let d = -JANELA_TOTP; d <= JANELA_TOTP; d++) {
    const passo = atual + d;
    const ok = iguaisSeguro(codigoDoPasso(segredoBase32, passo), codigo);
    if (ok && aceito === null && (ultimoPasso === null || passo > ultimoPasso)) aceito = passo;
  }
  return aceito;
}

export function uriTotp(segredoBase32: string, conta: string, emissor = EMISSOR_TOTP): string {
  const rotulo = encodeURIComponent(`${emissor}:${conta}`);
  const p = new URLSearchParams({
    secret: segredoBase32,
    issuer: emissor,
    algorithm: 'SHA1',
    digits: String(DIGITOS_TOTP),
    period: String(PASSO_TOTP_S),
  });
  return `otpauth://totp/${rotulo}?${p.toString()}`;
}

/* --------------------------------------------------------- segredo cifrado */

const contextoTotp = (usuarioId: string) => `totp:${usuarioId}`;

export function cifrarSegredoTotp(config: Config, usuarioId: string, segredo: string): string {
  return cifrar(config, segredo, contextoTotp(usuarioId));
}

export function decifrarSegredoTotp(
  config: Config,
  usuarioId: string,
  cifrado: string | null,
): string | null {
  return cifrado ? decifrar(config, cifrado, contextoTotp(usuarioId)) : null;
}

/* --------------------------------------------------- códigos de recuperação */

/** Sem 0/O/1/I (formato do contrato: `XXXX-XXXX`). */
const ALFABETO_RECUPERACAO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** "ABCD-EFGH" (8 caracteres de um alfabeto de 32 = 40 bits; 32 divide 256, sem viés). */
export function gerarCodigoRecuperacao(): string {
  const b = randomBytes(8);
  let s = '';
  for (const x of b) s += ALFABETO_RECUPERACAO[x % ALFABETO_RECUPERACAO.length];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function normalizarCodigoRecuperacao(codigo: string): string {
  return codigo.replace(/[\s-]+/g, '').toUpperCase();
}

/** HMAC (com SESSION_SECRET) do código normalizado: um vazamento do banco não basta. */
export function hashCodigoRecuperacao(config: Config, codigo: string): string {
  return hashToken(config, `recuperacao:${normalizarCodigoRecuperacao(codigo)}`);
}
