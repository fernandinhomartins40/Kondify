/** Primitivas de segurança dos webhooks: comparação em tempo constante e HMAC. */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Cabecalhos } from '../tipos.js';

function paraBuffer(v: Uint8Array | string): Buffer {
  return typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v);
}

/**
 * Compara dois segredos em tempo constante. Os dois lados passam por SHA-256 antes do
 * `timingSafeEqual`, então tamanhos diferentes também não vazam por tempo.
 * Valores vazios nunca conferem.
 */
export function compararConstante(a: string | Uint8Array, b: string | Uint8Array): boolean {
  const ba = paraBuffer(a);
  const bb = paraBuffer(b);
  if (ba.length === 0 || bb.length === 0) return false;
  const ha = createHash('sha256').update(ba).digest();
  const hb = createHash('sha256').update(bb).digest();
  return timingSafeEqual(ha, hb);
}

export function hmacSha256Hex(segredo: string, corpo: Uint8Array | string): string {
  return createHmac('sha256', segredo).update(paraBuffer(corpo)).digest('hex');
}

export function sha256Hex(texto: string | Uint8Array): string {
  return createHash('sha256').update(paraBuffer(texto)).digest('hex');
}

/** Primeiro valor de um cabeçalho (nomes em minúsculas). */
export function cabecalho(headers: Cabecalhos, nome: string): string | undefined {
  const v = headers[nome.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

export function corpoComoTexto(corpo: Uint8Array | string): string {
  return typeof corpo === 'string' ? corpo : Buffer.from(corpo).toString('utf8');
}
