/** Utilitários de teste: fetch falso por rota e renderização com router, query e provedores. */
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { vi } from 'vitest';
import { criarQueryClient, type Me } from '../api/consultas';
import { ProvedorReautenticacao } from '../app/Reautenticacao';
import { Redirecionador } from '../app/Redirecionador';
import { Rotas } from '../app/rotas';
import { ProvedorToast } from '../ui';

export const COND_A = '11111111-1111-4111-8111-111111111111';
export const COND_B = '22222222-2222-4222-8222-222222222222';
const USUARIO = '33333333-3333-4333-8333-333333333333';
const UNIDADE = '44444444-4444-4444-8444-444444444444';

export function criarMe(parcial: Partial<Me> = {}): Me {
  return {
    id: USUARIO,
    nome: 'Ana Souza',
    email: 'ana@kondify.test',
    telefone: null,
    cpfMascarado: null,
    papelPlataforma: 'usuario',
    totpAtivo: true,
    sessaoVerificada: true,
    ehPrestador: false,
    membros: [
      {
        condominioId: COND_A,
        condominioNome: 'Residencial Jardim das Flores',
        papel: 'morador',
        subtipo: 'proprietario',
        unidadeId: UNIDADE,
        unidadeRotulo: 'A-101',
      },
    ],
    ...parcial,
  };
}

export function membro(
  condominioId: string,
  condominioNome: string,
  papel: Me['membros'][number]['papel'],
) {
  return {
    condominioId,
    condominioNome,
    papel,
    subtipo: papel === 'morador' ? ('proprietario' as const) : null,
    unidadeId: papel === 'morador' ? UNIDADE : null,
    unidadeRotulo: papel === 'morador' ? 'A-101' : null,
  };
}

export interface RespostaFalsa {
  status?: number;
  corpo?: unknown;
}
type Manipulador = RespostaFalsa | ((init: RequestInit, url: string) => RespostaFalsa);

/** `fetch` falso: chave "MÉTODO /api/caminho" (sem query). Rota não mapeada → 404. */
export function fetchFalso(rotas: Record<string, Manipulador>) {
  const fn = vi.fn(async (entrada: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(entrada);
    const caminho = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    const chave = `${init.method ?? 'GET'} ${caminho}`;
    const m = rotas[chave];
    const r =
      typeof m === 'function'
        ? m(init, url)
        : (m ?? { status: 404, corpo: { erro: 'Não encontrado.', codigo: 'nao_encontrado' } });
    const status = r.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(r.corpo ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

export function cabecalhos(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

function Local() {
  const l = useLocation();
  return <output data-testid="local">{l.pathname + l.search}</output>;
}

export function renderizar(rota: string, filhos?: ReactNode) {
  const cliente = criarQueryClient();
  const r = render(
    <QueryClientProvider client={cliente}>
      <ProvedorToast>
        <ProvedorReautenticacao>
          <MemoryRouter initialEntries={[rota]} useTransitions={false}>
            <Redirecionador />
            {filhos ?? <Rotas />}
            <Local />
          </MemoryRouter>
        </ProvedorReautenticacao>
      </ProvedorToast>
    </QueryClientProvider>,
  );
  return { ...r, cliente };
}
