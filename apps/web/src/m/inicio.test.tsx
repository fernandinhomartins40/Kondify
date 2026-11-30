/** /m: resumo, estados de erro e troca de condomínio sem dados antigos. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { definirCondominioAtivo } from '../api/estado';
import { COND_A, COND_B, cabecalhos, criarMe, membro } from '../test/utilitarios';
import {
  ACESSIVEL,
  SEM_REDE,
  abrir,
  clicar,
  cobranca,
  comunicado,
  conferirAcessibilidade,
  id,
} from './ajudaTeste';

const inicio = {
  proximaCobranca: cobranca,
  avisos: [comunicado],
  encomendasPendentes: 2,
  assembleiaAberta: { id: id(9), titulo: 'Pintura' },
};

describe('/m', () => {
  it('mostra cobrança, encomendas, avisos e a assembleia aberta', async () => {
    abrir('/m', { 'GET /api/m': { corpo: inicio } });
    expect(await screen.findByText('R$ 550,00')).toBeInTheDocument();
    expect(screen.getByText('2 encomendas esperando na portaria.')).toBeInTheDocument();
    expect(screen.getByText('Obra na garagem (novo)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Participar' })).toHaveAttribute(
      'href',
      `/m/assembleias/${id(9)}`,
    );
    expect(screen.queryByRole('link', { name: 'Assistente' })).not.toBeInTheDocument();
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it('mostra o vazio', async () => {
    abrir('/m', {
      'GET /api/m': {
        corpo: {
          proximaCobranca: null,
          avisos: [],
          encomendasPendentes: 0,
          assembleiaAberta: null,
        },
      },
    });
    expect(await screen.findByText('Nenhuma cobrança em aberto.')).toBeInTheDocument();
    expect(screen.getByText('Nenhuma encomenda esperando.')).toBeInTheDocument();
    expect(screen.getByText('Nenhum aviso.')).toBeInTheDocument();
  });

  it('mostra o erro da API e tenta de novo', async () => {
    let falhar = true;
    abrir('/m', {
      'GET /api/m': () =>
        falhar ? { status: 409, corpo: { erro: 'Deu errado aqui.' } } : { corpo: inicio },
    });
    expect(await screen.findByText('Deu errado aqui.')).toBeInTheDocument();
    falhar = false;
    await clicar('Tentar de novo');
    expect(await screen.findByText('R$ 550,00')).toBeInTheDocument();
  });

  it('sem rede, avisa em vez de carregar para sempre', async () => {
    abrir('/m', { 'GET /api/m': SEM_REDE });
    expect(
      await screen.findByText(/Sem conexão com a internet/, {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  });

  it('ao trocar de condomínio, nada do anterior continua na tela nem no cache', async () => {
    definirCondominioAtivo(COND_A);
    let liberar: (() => void) | undefined;
    const espera = new Promise<void>((r) => (liberar = r));
    const { cliente, fetch } = abrir('/m', {
      'GET /api/me': {
        corpo: criarMe({
          membros: [membro(COND_A, 'Jardim', 'morador'), membro(COND_B, 'Aurora', 'morador')],
        }),
      },
      'GET /api/m': { corpo: inicio },
    });
    expect(await screen.findByText('R$ 550,00')).toBeInTheDocument();
    const original = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (url, init) => {
      if (String(url) === '/api/m' && cabecalhos(init)['x-condominio'] === COND_B) await espera;
      return original(url, init);
    });
    fireEvent.change(screen.getByLabelText('Condomínio'), { target: { value: COND_B } });
    await waitFor(() => expect(screen.queryByText('R$ 550,00')).not.toBeInTheDocument());
    expect(
      JSON.stringify(
        cliente
          .getQueryCache()
          .getAll()
          .map((q) => q.queryKey),
      ),
    ).not.toContain(COND_A);
    liberar!();
    expect(await screen.findByText('R$ 550,00')).toBeInTheDocument();
  });

  it('ao sair, o cache e o condomínio ativo são apagados', async () => {
    const { cliente } = abrir('/m', {
      'GET /api/m': { corpo: inicio },
      'POST /api/auth/sair': { corpo: { ok: true } },
    });
    await screen.findByText('R$ 550,00');
    await clicar('Sair');
    await waitFor(() => expect(screen.getByTestId('local')).toHaveTextContent('/entrar'));
    await waitFor(() =>
      expect(cliente.getQueryCache().find({ queryKey: ['financeiro'], exact: false })).toBe(
        undefined,
      ),
    );
    expect(localStorage.getItem('kondify:condominio')).toBeNull();
  });
});
