/**
 * Criptografia (plano §9.1.6, PRD §13.1):
 *
 * - `cifrar`/`decifrar`: AES-256-GCM com nonce aleatório de 12 bytes e prefixo de versão da
 *   chave (`CHAVE_MESTRA`/`CHAVE_MESTRA_VERSAO`): "v<versao>.<nonce>.<tag>.<dados>" em
 *   base64url. Um `contexto` opcional entra como AAD (ex.: `totp:<usuarioId>`), para que um
 *   valor cifrado não possa ser copiado de uma linha para outra.
 * - Rotação: a chave anterior (`CHAVE_MESTRA_ANTERIOR` + `_VERSAO`) só decifra; `precisaRecifrar`
 *   diz quando regravar com a atual (procedimento em docs/SEGURANCA.md §5).
 * - `hashToken`: HMAC-SHA256 com `SESSION_SECRET` (sessão, recuperação de senha, convite,
 *   códigos de recuperação). O banco guarda só o hash.
 * - `hashCpf`: HMAC-SHA256 com chave derivada da `CHAVE_MESTRA` por HKDF; busca só por
 *   igualdade (lição R1-11).
 */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { somenteDigitos } from '@kondify/shared';

/** Chaves usadas para cifrar (a `Config` da API e o ambiente do worker têm este formato). */
export interface ChavesMestras {
  chaveMestra: string;
  chaveMestraVersao: number;
  chaveMestraAnterior: { chave: string; versao: number } | null;
}

const ALGORITMO = 'aes-256-gcm';
const RE_CIFRADO = /^v(\d{1,6})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]*)$/;

function chaveBytes(hex: string): Buffer {
  const b = Buffer.from(hex, 'hex');
  if (b.length !== 32) throw new Error('Chave mestra inválida (32 bytes em hex).');
  return b;
}

function chaveDaVersao(config: ChavesMestras, versao: number): Buffer | null {
  if (versao === config.chaveMestraVersao) return chaveBytes(config.chaveMestra);
  const ant = config.chaveMestraAnterior;
  if (ant && ant.versao === versao) return chaveBytes(ant.chave);
  return null;
}

/** Cifra `texto` com a chave atual. `contexto` (opcional) vira AAD e precisa ser o mesmo ao decifrar. */
export function cifrar(config: ChavesMestras, texto: string, contexto = ''): string {
  const nonce = randomBytes(12);
  const c = createCipheriv(ALGORITMO, chaveBytes(config.chaveMestra), nonce);
  c.setAAD(Buffer.from(contexto, 'utf8'));
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [
    `v${config.chaveMestraVersao}`,
    nonce.toString('base64url'),
    c.getAuthTag().toString('base64url'),
    dados.toString('base64url'),
  ].join('.');
}

/** Decifra; devolve null se o formato, a versão, o contexto ou a autenticação não conferirem. */
export function decifrar(config: ChavesMestras, cifrado: string, contexto = ''): string | null {
  const m = RE_CIFRADO.exec(cifrado);
  if (!m) return null;
  const chave = chaveDaVersao(config, Number(m[1]));
  if (!chave) return null;
  try {
    const d = createDecipheriv(ALGORITMO, chave, Buffer.from(m[2]!, 'base64url'), {
      authTagLength: 16,
    });
    d.setAAD(Buffer.from(contexto, 'utf8'));
    d.setAuthTag(Buffer.from(m[3]!, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(m[4]!, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** O valor foi cifrado com uma versão diferente da atual (regravar na rotação). */
export function precisaRecifrar(config: ChavesMestras, cifrado: string): boolean {
  const m = RE_CIFRADO.exec(cifrado);
  return !m || Number(m[1]) !== config.chaveMestraVersao;
}

/** HMAC-SHA256 em hex. */
export function hmac(chave: string | Buffer, valor: string): string {
  return createHmac('sha256', chave).update(valor, 'utf8').digest('hex');
}

/** Token aleatório (32 bytes por padrão) em base64url. */
export function gerarToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Hash de token guardado no banco (sessão, recuperação, convite, código de recuperação). */
export function hashToken(config: { segredoSessao: string }, token: string): string {
  return hmac(config.segredoSessao, token);
}

function chaveCpf(config: Pick<ChavesMestras, 'chaveMestra'>): Buffer {
  return Buffer.from(
    hkdfSync('sha256', chaveBytes(config.chaveMestra), 'kondify', 'cpf-hash-v1', 32),
  );
}

/** HMAC do CPF (só dígitos). Busca por CPF = igualdade deste hash (R1-11). */
export function hashCpf(config: Pick<ChavesMestras, 'chaveMestra'>, cpf: string): string {
  return hmac(chaveCpf(config), somenteDigitos(cpf));
}

/** Hash neutro de e-mail para chaves de rate limit (não guarda o e-mail em claro). */
export function hashEmail(config: { segredoSessao: string }, email: string): string {
  return hmac(config.segredoSessao, `email:${email.trim().toLowerCase()}`);
}

/** Comparação em tempo constante de textos. */
export function iguaisSeguro(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) {
    // Gasta o mesmo tempo antes de recusar.
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}
