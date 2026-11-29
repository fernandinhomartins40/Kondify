/** Validação de formulário com os mesmos schemas Zod da API (@kondify/shared/api). */
import type { z } from 'zod';
import { erroDeValidacao } from '@kondify/shared/api';

export type ResultadoValidacao<T> =
  | { ok: true; dados: T }
  | { ok: false; campos: Record<string, string> };

export function validar<S extends z.ZodTypeAny>(
  schema: S,
  valores: unknown,
): ResultadoValidacao<z.output<S>> {
  const r = schema.safeParse(valores);
  if (r.success) return { ok: true, dados: r.data };
  return { ok: false, campos: erroDeValidacao(r.error).campos ?? {} };
}
