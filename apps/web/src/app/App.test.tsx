import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Rotas } from './App';
import { TEXTOS } from './paginas';

const abrir = (rota: string) =>
  render(
    <MemoryRouter initialEntries={[rota]}>
      <Rotas />
    </MemoryRouter>,
  );

describe('web (Onda 0)', () => {
  it('landing com a proposta do PRD §18, em português', () => {
    abrir('/');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TEXTOS.landing);
    expect(screen.getByText(TEXTOS.transparencia)).toBeInTheDocument();
    expect(screen.getByText(/R\$ 10\.000,00/)).toBeInTheDocument();
  });

  it('rota desconhecida mostra página não encontrada', () => {
    abrir('/qualquer');
    expect(screen.getByRole('heading', { name: 'Página não encontrada' })).toBeInTheDocument();
  });
});
