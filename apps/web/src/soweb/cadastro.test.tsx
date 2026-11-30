import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { fetchFalso, renderizar } from '../test/utilitarios';
import { TEXTO_CADASTRO_ENVIADO } from './Cadastro';
import { rotasSoWeb } from './rotas.app';

const digitar = (rotulo: string, value: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
const clicar = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('cadastro de conta (só no site)', () => {
  it('exige o aceite e mostra uma mensagem neutra', async () => {
    const f = fetchFalso({ 'POST /api/auth/cadastro': { corpo: { ok: true } } });
    renderizar('/cadastro');
    digitar('Seu nome', 'Ana Lima');
    digitar('E-mail', 'ana@kondify.test');
    clicar('Criar conta');
    expect(await screen.findByText('Aceite os termos para continuar.')).toBeInTheDocument();
    const chamadas = () => f.mock.calls.filter(([u]) => String(u).includes('/auth/cadastro'));
    expect(chamadas()).toHaveLength(0);
    fireEvent.click(screen.getByRole('checkbox'));
    clicar('Criar conta');
    expect(await screen.findByText(TEXTO_CADASTRO_ENVIADO)).toBeInTheDocument();
    expect(JSON.parse(String(chamadas()[0]![1]!.body))).toEqual({
      nome: 'Ana Lima',
      email: 'ana@kondify.test',
      aceiteTermos: true,
    });
  });

  it('confere a senha, confirma o e-mail e segue para o condomínio depois do login', async () => {
    const f = fetchFalso({ 'POST /api/auth/redefinir': { corpo: { ok: true } } });
    const token = 'a'.repeat(43);
    renderizar(`/cadastro/${token}`);
    digitar('Senha', 'uma frase bem longa');
    digitar('Confirme a senha', 'outra frase');
    clicar('Confirmar e-mail e criar senha');
    expect(await screen.findByText('As senhas não coincidem.')).toBeInTheDocument();
    digitar('Confirme a senha', 'uma frase bem longa');
    clicar('Confirmar e-mail e criar senha');
    const entrar = await screen.findByRole('link', { name: 'Entrar e continuar' });
    expect(entrar).toHaveAttribute('href', '/entrar?voltar=%2Fnovo-condominio');
    const chamada = f.mock.calls.find(([u]) => String(u).includes('/auth/redefinir'))!;
    expect(JSON.parse(String(chamada[1]!.body))).toEqual({ token, senha: 'uma frase bem longa' });
  });

  it('não existe no build do app', () => {
    for (const rota of ['/cadastro', '/cadastro/x']) {
      const { unmount } = render(
        <MemoryRouter initialEntries={[rota]}>
          <Routes>
            {rotasSoWeb()}
            <Route path="*" element={<p>sem rota</p>} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByText('sem rota')).toBeInTheDocument();
      unmount();
    }
  });
});
