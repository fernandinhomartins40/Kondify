import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fetchFalso, renderizar } from '../../test/utilitarios';

describe('landing aprovada', () => {
  it('navega pelo menu mobile, fecha com Escape e mantém o caminho de cadastro', () => {
    fetchFalso({});
    renderizar('/');
    const abrir = screen.getByRole('button', { name: 'Abrir menu' });
    fireEvent.click(abrir);
    const menu = screen.getByRole('navigation', { name: 'Navegação mobile' });
    expect(abrir).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByRole('link', { name: 'Começar a autogestão' })).toHaveAttribute(
      'href',
      '/novo-condominio',
    );
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(abrir).toHaveAttribute('aria-expanded', 'false');
    expect(abrir).toHaveFocus();
    fireEvent.click(abrir);
    fireEvent.click(within(menu).getByRole('link', { name: 'Simular economia' }));
    expect(abrir).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link', { name: 'Começar com o Kondify' })).toHaveAttribute(
      'href',
      '/novo-condominio',
    );
  });

  it('calcula centavos exatos com premissas explícitas, sem inventar tarifa ou economia negativa', () => {
    fetchFalso({});
    renderizar('/');
    const detalhe = document.getElementById('economia') as HTMLDetailsElement;
    fireEvent.click(detalhe.querySelector('summary')!);
    const atual = screen.getByLabelText('Administradora por mês (R$)');
    const estimado = screen.getByLabelText('Autogestão estimada por mês (R$)');
    expect(estimado).toHaveValue('');
    fireEvent.change(atual, { target: { value: '10000,01' } });
    fireEvent.change(estimado, { target: { value: '1500,02' } });
    expect(screen.getByText('R$ 8.499,99')).toBeInTheDocument();
    expect(screen.getByText(/R\$ 101\.999,88 em um ano/)).toBeInTheDocument();
    expect(screen.getByText(/não representam uma proposta do Kondify/)).toBeInTheDocument();
    fireEvent.change(estimado, { target: { value: '20000' } });
    expect(screen.getByText(/não há economia estimada/)).toBeInTheDocument();
    fireEvent.change(estimado, { target: { value: '-10' } });
    expect(screen.getByText(/Preencha os dois custos/)).toBeInTheDocument();
    expect(screen.queryByText(/Economia estimada de/)).not.toBeInTheDocument();
  });
});
