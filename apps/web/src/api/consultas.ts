/** Consultas compartilhadas (TanStack Query). */
import { QueryClient, useQuery } from '@tanstack/react-query';
import { ErroApi, chamar } from './cliente';
import type { RespostaDe } from './tipos';

export type Me = RespostaDe<'me'>;
export type Membro = Me['membros'][number];

export const CHAVE_ME = ['me'] as const;

/** Sessão atual (GET /me). Não redireciona: as guardas decidem o que fazer com o 401. */
export function useMe() {
  return useQuery({
    queryKey: CHAVE_ME,
    queryFn: ({ signal }) => chamar('me', { semRedirecionar: true, signal }),
    staleTime: 60_000,
    retry: (falhas, e) => !(e instanceof ErroApi && e.status > 0 && e.status < 500) && falhas < 2,
  });
}

/** Erros 4xx não se repetem (permissão, validação, sessão); rede e 5xx tentam mais uma vez. */
export function criarQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (falhas, e) =>
          !(e instanceof ErroApi && e.status >= 400 && e.status < 500) && falhas < 1,
      },
      mutations: { retry: false },
    },
  });
}

/** Ao trocar de condomínio, nada do anterior pode ficar no cache (só a sessão). */
export function limparDadosDeCondominio(cliente: QueryClient) {
  cliente.removeQueries({ predicate: (q) => q.queryKey[0] !== CHAVE_ME[0] });
}
