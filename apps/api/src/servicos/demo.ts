/**
 * Contas da demonstração (D51, D58): `demo.*@kondify.test`, com senha pública. O seed de
 * desenvolvimento também usa `@kondify.test`, por isso a regra olha o prefixo `demo.`.
 */
import { falha } from '../http/erros.js';

export function ehContaDemo(email: string): boolean {
  return /^demo\.[^@]*@kondify\.test$/i.test(email);
}

/** Ações que estragariam as contas compartilhadas ou sairiam da demonstração. */
export function recusarNaDemo(email: string, acao: string): void {
  if (ehContaDemo(email))
    throw falha('proibido', `Na conta de demonstração não é possível ${acao}.`);
}
