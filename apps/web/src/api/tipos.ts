/** Tipos de entrada e saída de cada rota, derivados de `ROTAS` (@kondify/shared/api). */
import type { z } from 'zod';
import type { NomeRota, ROTAS } from '@kondify/shared/api';

type Def<N extends NomeRota> = (typeof ROTAS)[N];

/** Corpo da resposta já validado (saída do schema). `undefined` em 204. */
export type RespostaDe<N extends NomeRota> = Def<N>['resposta'] extends z.ZodTypeAny
  ? z.output<Def<N>['resposta']>
  : undefined;

/** Corpo enviado (entrada do schema, antes das transformações). */
export type CorpoDe<N extends NomeRota> =
  Def<N> extends { corpo: infer C extends z.ZodTypeAny } ? z.input<C> : never;

export type QueryDe<N extends NomeRota> =
  Def<N> extends { query: infer Q extends z.ZodTypeAny } ? z.input<Q> : never;

export type ParamsDe<N extends NomeRota> =
  Def<N> extends { params: infer P extends z.ZodTypeAny } ? z.input<P> : never;
