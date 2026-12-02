import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { chamar } from '../../api/cliente';
import { definirCondominioAtivo } from '../../api/estado';
import { COND_A, criarMe, fetchFalso, membro, renderizar } from '../../test/utilitarios';
import { formatarSegredo } from './Configurar2fa';
import { QrCode } from './QrCode';
import { TEXTO_RECUPERACAO_ENVIADA } from './Recuperar';

const local = () => screen.getByTestId('local').textContent;
const digitar = (rotulo: string | RegExp, valor: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });

describe('/entrar', () => {
  it('e-mail + senha → etapa TOTP → entra e vai para a casa do papel', async () => {
    let logado = false;
    const f = fetchFalso({
      'POST /api/auth/entrar': { corpo: { etapa: 'totp' } },
      'POST /api/auth/2fa': () => {
        logado = true;
        return { corpo: { etapa: 'ok' } };
      },
      'GET /api/me': () =>
        logado ? { corpo: criarMe() } : { status: 401, corpo: { erro: 'Entre.' } },
    });
    renderizar('/entrar');
    digitar('E-mail', 'ana@kondify.test');
    digitar('Senha', 'senha-forte-123');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(
      await screen.findByRole('heading', { name: 'Verificação em duas etapas' }),
    ).toBeInTheDocument();
    digitar('Código do app autenticador', '12a3456');
    expect(screen.getByLabelText('Código do app autenticador')).toHaveValue('123456');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(local()).toBe('/m'));
    const corpo2fa = f.mock.calls.find(([u]) => String(u) === '/api/auth/2fa')?.[1]?.body;
    expect(JSON.parse(String(corpo2fa))).toEqual({ codigo: '123456' });
  });

  it('etapa ok direto (sem TOTP) respeita o voltar interno', async () => {
    fetchFalso({
      'POST /api/auth/entrar': { corpo: { etapa: 'ok' } },
      'GET /api/me': { corpo: criarMe() },
    });
    renderizar('/entrar?voltar=%2Fm%2Fcobrancas');
    digitar('E-mail', 'ana@kondify.test');
    digitar('Senha', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(local()).toBe('/m/cobrancas'));
  });

  it('voltar externo é ignorado', async () => {
    fetchFalso({
      'POST /api/auth/entrar': { corpo: { etapa: 'ok' } },
      'GET /api/me': { corpo: criarMe() },
    });
    renderizar('/entrar?voltar=%2F%2Fevil.com');
    digitar('E-mail', 'ana@kondify.test');
    digitar('Senha', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(local()).toBe('/m'));
  });

  it('mostra a mensagem neutra da API e valida no cliente', async () => {
    const f = fetchFalso({
      'POST /api/auth/entrar': {
        status: 401,
        corpo: { erro: 'E-mail ou senha incorretos.', codigo: 'credenciais_invalidas' },
      },
    });
    renderizar('/entrar');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByText('E-mail inválido.')).toBeInTheDocument();
    expect(f).not.toHaveBeenCalled();
    digitar('E-mail', 'ana@kondify.test');
    digitar('Senha', 'errada');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByText('E-mail ou senha incorretos.')).toBeInTheDocument();
    expect(local()).toBe('/entrar');
  });

  it('aceita um código de recuperação', async () => {
    const f = fetchFalso({
      'POST /api/auth/2fa': { corpo: { etapa: 'ok' } },
      'GET /api/me': { corpo: criarMe() },
    });
    renderizar('/entrar?etapa=totp');
    fireEvent.click(screen.getByRole('button', { name: 'Usar um código de recuperação' }));
    digitar('Código de recuperação', 'ab12-cd34');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(local()).toBe('/m'));
    const corpo = f.mock.calls.find(([u]) => String(u) === '/api/auth/2fa')?.[1]?.body;
    expect(JSON.parse(String(corpo))).toEqual({ codigoRecuperacao: 'AB12-CD34' });
  });
});

describe('/recuperar', () => {
  it('sempre a mesma resposta neutra', async () => {
    fetchFalso({ 'POST /api/auth/recuperar': { corpo: { ok: true } } });
    renderizar('/recuperar');
    digitar('E-mail', 'quem@kondify.test');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar link' }));
    expect(await screen.findByText(TEXTO_RECUPERACAO_ENVIADA)).toBeInTheDocument();
  });

  it('nova senha: confere a confirmação e salva', async () => {
    const token = 'a'.repeat(43);
    const f = fetchFalso({ 'POST /api/auth/redefinir': { corpo: { ok: true } } });
    renderizar(`/recuperar/${token}`);
    digitar('Nova senha', 'senha-muito-boa');
    digitar('Confirme a nova senha', 'outra-coisa');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
    expect(await screen.findByText('As senhas não coincidem.')).toBeInTheDocument();
    expect(f).not.toHaveBeenCalled();
    digitar('Confirme a nova senha', 'senha-muito-boa');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
    expect(await screen.findByText('Senha alterada. Entre com a nova senha.')).toBeInTheDocument();
    expect(JSON.parse(String(f.mock.calls[0]![1]!.body))).toEqual({
      token,
      senha: 'senha-muito-boa',
    });
  });

  it('nova senha: senha curta mostra o erro do schema', async () => {
    fetchFalso({});
    renderizar(`/recuperar/${'b'.repeat(43)}`);
    digitar('Nova senha', 'curta');
    digitar('Confirme a nova senha', 'curta');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
    expect(
      await screen.findByText('A senha precisa ter pelo menos 10 caracteres.'),
    ).toBeInTheDocument();
  });

  it('token expirado oferece um novo link', async () => {
    fetchFalso({
      'POST /api/auth/redefinir': {
        status: 400,
        corpo: { erro: 'Este link é inválido ou expirou. Peça um novo.', codigo: 'token_invalido' },
      },
    });
    renderizar(`/recuperar/${'c'.repeat(43)}`);
    digitar('Nova senha', 'senha-muito-boa');
    digitar('Confirme a nova senha', 'senha-muito-boa');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar nova senha' }));
    expect(await screen.findByRole('link', { name: 'Pedir um novo link' })).toHaveAttribute(
      'href',
      '/recuperar',
    );
  });
});

describe('/convite/:token', () => {
  const token = 'd'.repeat(43);
  const info = {
    condominioNome: 'Edifício Aurora',
    nome: 'Bia Lima',
    papel: 'morador',
    expiraEm: '2026-12-06T10:00:00-03:00',
    confirmarEmail: false,
  };

  it('aceita o convite com senha e termos e entra', async () => {
    let aceito = false;
    const f = fetchFalso({
      [`GET /api/auth/convite/${token}`]: { corpo: info },
      'POST /api/auth/convite/aceitar': () => {
        aceito = true;
        return { corpo: { etapa: 'ok' } };
      },
      'GET /api/me': () => (aceito ? { corpo: criarMe() } : { status: 401 }),
    });
    renderizar(`/convite/${token}`);
    expect(
      await screen.findByRole('heading', { name: 'Bem-vindo ao Edifício Aurora' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Nome completo')).toHaveValue('Bia Lima');
    digitar('Senha', 'senha-muito-boa');
    digitar('Confirme a senha', 'senha-muito-boa');
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta e entrar' }));
    expect(await screen.findByText('Aceite os termos para continuar.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta e entrar' }));
    await waitFor(() => expect(local()).toBe('/m'));
    const corpo = f.mock.calls.find(([u]) => String(u) === '/api/auth/convite/aceitar')?.[1]?.body;
    expect(JSON.parse(String(corpo))).toEqual({
      token,
      nome: 'Bia Lima',
      senha: 'senha-muito-boa',
      aceiteTermos: true,
    });
  });

  it('link manual sem conta: a senha é criada pelo e-mail do convite', async () => {
    const f = fetchFalso({
      [`GET /api/auth/convite/${token}`]: { corpo: { ...info, confirmarEmail: true } },
      'POST /api/auth/convite/aceitar': { corpo: { etapa: 'email' } },
    });
    renderizar(`/convite/${token}`);
    await screen.findByRole('heading', { name: 'Bem-vindo ao Edifício Aurora' });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Aceitar convite' }));
    expect(await screen.findByText(/Enviamos um link ao e-mail do convite/)).toBeInTheDocument();
    const corpo = f.mock.calls.find(([u]) => String(u) === '/api/auth/convite/aceitar')?.[1]?.body;
    expect(JSON.parse(String(corpo))).toEqual({ token, nome: 'Bia Lima', aceiteTermos: true });
  });

  it('convite inválido mostra o aviso', async () => {
    fetchFalso({});
    renderizar(`/convite/${token}`);
    expect(
      await screen.findByText(/Este convite é inválido, expirou ou já foi usado/),
    ).toBeInTheDocument();
  });
});

describe('/2fa/configurar', () => {
  it('pede a senha, gera o QR no aparelho, confirma o código e mostra os 10 códigos', async () => {
    const codigos = Array.from({ length: 10 }, (_, i) => `AB${i}C-D${i}EF`);
    let ativo = false;
    let reautenticado = false;
    const f = fetchFalso({
      'GET /api/me': () => ({
        corpo: criarMe({ totpAtivo: ativo, membros: [membro(COND_A, 'Jardim', 'sindico')] }),
      }),
      'GET /api/me/2fa': { corpo: { ativo: false, obrigatorio: true, codigosRestantes: 0 } },
      'POST /api/auth/reautenticar': () => {
        reautenticado = true;
        return { corpo: { validoAte: '2026-11-29T21:00:00-03:00' } };
      },
      'POST /api/me/2fa/iniciar': () =>
        reautenticado
          ? {
              corpo: {
                urlOtpauth:
                  'otpauth://totp/Kondify:ana%40kondify.test?secret=JBSWY3DPEHPK3PXP&issuer=Kondify',
                segredo: 'JBSWY3DPEHPK3PXP',
              },
            }
          : { status: 403, corpo: { erro: 'Confirme.', codigo: 'reautenticar' } },
      'POST /api/me/2fa/confirmar': () => {
        ativo = true;
        return { corpo: { codigosRecuperacao: codigos } };
      },
    });
    renderizar('/2fa/configurar?voltar=%2Fgestao');
    fireEvent.click(await screen.findByRole('button', { name: 'Começar' }));
    // Sem 2FA ativo, a confirmação é só a senha (D60).
    const dialogo = await screen.findByRole('dialog', { name: 'Confirme que é você' });
    expect(within(dialogo).queryByLabelText('Código do app autenticador')).toBeNull();
    fireEvent.change(within(dialogo).getByLabelText('Senha'), { target: { value: 'minha-senha' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar' }));
    const corpo = () =>
      f.mock.calls.find(([u]) => String(u) === '/api/auth/reautenticar')?.[1]?.body;
    await waitFor(() => expect(JSON.parse(String(corpo()))).toEqual({ senha: 'minha-senha' }));
    expect(
      await screen.findByRole('img', { name: 'QR code para o app autenticador' }),
    ).toBeInTheDocument();
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    digitar('Código de 6 dígitos do app', '654321');
    fireEvent.click(screen.getByRole('button', { name: 'Ativar verificação' }));
    const lista = await screen.findByRole('list', { name: 'Códigos de recuperação' });
    expect(within(lista).getAllByRole('listitem')).toHaveLength(10);
    const continuar = screen.getByRole('button', { name: 'Continuar' });
    expect(continuar).toBeDisabled();
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Guardei os códigos em um lugar seguro.' }),
    );
    fireEvent.click(continuar);
    await waitFor(() => expect(local()).toBe('/gestao'));
  });

  it('já ativo: informa e segue', async () => {
    fetchFalso({
      'GET /api/me': { corpo: criarMe() },
      'GET /api/me/2fa': { corpo: { ativo: true, obrigatorio: false, codigosRestantes: 7 } },
    });
    renderizar('/2fa/configurar');
    expect(
      await screen.findByText('A verificação em duas etapas já está ativa na sua conta.'),
    ).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('formata o segredo e o QR é um único path SVG', () => {
    expect(formatarSegredo('JBSWY3DPEHPK3PXPAB')).toBe('JBSW Y3DP EHPK 3PXP AB');
    const { container } = renderizarQr();
    const svg = container.querySelector('svg')!;
    expect(svg.querySelectorAll('path')).toHaveLength(1);
    expect(Number(svg.getAttribute('data-modulos'))).toBeGreaterThan(20);
    expect(svg.getAttribute('style')).toBeNull();
  });
});

function renderizarQr() {
  return renderizar('/', <QrCode texto="otpauth://totp/Kondify:a?secret=ABC" rotulo="QR" />);
}

describe('reautenticação (403 reautenticar)', () => {
  it('abre o modal, confirma senha + código e repete a ação', async () => {
    definirCondominioAtivo(COND_A);
    let reautenticado = false;
    const f = fetchFalso({
      'GET /api/me': { corpo: criarMe() },
      'POST /api/auth/reautenticar': () => {
        reautenticado = true;
        return { corpo: { validoAte: '2026-11-29T21:00:00-03:00' } };
      },
      'POST /api/auth/sair-todas': () =>
        reautenticado
          ? { corpo: { ok: true } }
          : { status: 403, corpo: { erro: 'Confirme.', codigo: 'reautenticar' } },
    });
    renderizar('/m');
    await screen.findByRole('heading', { level: 1, name: 'Início' });
    const resultado = vi.fn();
    void chamar('authSairTodas').then(resultado);
    const dialogo = await screen.findByRole('dialog', { name: 'Confirme que é você' });
    fireEvent.change(within(dialogo).getByLabelText('Senha'), { target: { value: 'minha-senha' } });
    fireEvent.change(within(dialogo).getByLabelText('Código do app autenticador'), {
      target: { value: '111222' },
    });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(resultado).toHaveBeenCalledWith({ ok: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const corpo = f.mock.calls.find(([u]) => String(u) === '/api/auth/reautenticar')?.[1]?.body;
    expect(JSON.parse(String(corpo))).toEqual({ senha: 'minha-senha', codigo: '111222' });
  });
});

describe('redirecionamento global', () => {
  it('401 numa ação leva ao login com voltar', async () => {
    let expirou = false;
    fetchFalso({
      'GET /api/me': () => (expirou ? { status: 401 } : { corpo: criarMe() }),
      'POST /api/auth/sair-todas': () => {
        expirou = true;
        return { status: 401, corpo: { erro: 'Entre.', codigo: 'nao_autenticado' } };
      },
    });
    renderizar('/m/reservas');
    await screen.findByRole('heading', { level: 1, name: 'Reservas' });
    await chamar('authSairTodas').catch(() => undefined);
    await waitFor(() => expect(local()).toBe('/entrar?voltar=%2Fm%2Freservas'));
  });
});
