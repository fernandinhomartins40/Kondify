import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import * as destinosApp from './destinos.app';
import { rotasSoWeb } from './rotas.app';

function Local() {
  return <output data-testid="local">{useLocation().pathname}</output>;
}

/** Os stubs do build `app` (lojas): sem /super, assinatura, cadastro nem marketing. */
describe('stubs do app nativo', () => {
  it('a raiz vai para /entrar', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          {rotasSoWeb()}
          <Route path="/entrar" element={<p>login</p>} />
        </Routes>
        <Local />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('local')).toHaveTextContent('/entrar');
  });

  it('sem rota do super nem link de assinatura ou cadastro', () => {
    expect(destinosApp.ROTA_SUPER).toBeNull();
    const { container } = render(
      <>
        <destinosApp.LinkAssinatura />
        <destinosApp.LinkNovoCondominio />
      </>,
    );
    expect(container.querySelector('a')).toBeNull();
  });
});
