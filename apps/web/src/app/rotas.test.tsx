import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { condominioAtivo, definirCondominioAtivo } from '../api/estado';
import { TEXTOS } from '../soweb/Landing';
import {
  COND_A,
  COND_B,
  cabecalhos,
  criarMe,
  fetchFalso,
  membro,
  renderizar,
} from '../test/utilitarios';

const local = () => screen.getByTestId('local').textContent;

describe('páginas públicas', () => {
  it('landing com a proposta do PRD §18', () => {
    fetchFalso({});
    renderizar('/');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(TEXTOS.titulo);
    expect(screen.getByText(TEXTOS.transparencia)).toBeInTheDocument();
    expect(screen.getByText(/Quanto pode voltar para o seu condomínio/)).toBeInTheDocument();
  });

  it.each([
    ['/precos', 'Preços'],
    ['/privacidade', 'Política de privacidade'],
    ['/termos', 'Termos de uso'],
    ['/verificar/ABC123', 'Verificar documento'],
    ['/qualquer', 'Página não encontrada'],
  ])('%s', (rota, titulo) => {
    fetchFalso({});
    renderizar(rota);
    expect(screen.getByRole('heading', { level: 1, name: titulo })).toBeInTheDocument();
  });
});

describe('guarda por papel', () => {
  it('sem sessão: área logada vai para /entrar com voltar', async () => {
    fetchFalso({
      'GET /api/me': { status: 401, corpo: { erro: 'Entre.', codigo: 'nao_autenticado' } },
    });
    renderizar('/gestao/unidades');
    await waitFor(() => expect(local()).toBe('/entrar?voltar=%2Fgestao%2Funidades'));
    expect(screen.getByRole('heading', { name: 'Entrar' })).toBeInTheDocument();
  });

  it('morador entra em /m e não em /gestao', async () => {
    fetchFalso({ 'GET /api/me': { corpo: criarMe() } });
    renderizar('/gestao');
    await waitFor(() => expect(local()).toBe('/m'));
    expect(screen.getByRole('heading', { level: 1, name: 'Início' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Menu da área Morador' })).toBeInTheDocument();
    expect(condominioAtivo()).toBe(COND_A);
  });

  it('síndico sem 2FA vai configurar o 2FA antes da gestão (D7)', async () => {
    fetchFalso({
      'GET /api/me': {
        corpo: criarMe({ totpAtivo: false, membros: [membro(COND_A, 'Jardim', 'sindico')] }),
      },
      'GET /api/me/2fa': { corpo: { ativo: false, obrigatorio: true, codigosRestantes: 0 } },
    });
    renderizar('/gestao/financeiro');
    await waitFor(() => expect(local()).toBe('/2fa/configurar?voltar=%2Fgestao%2Ffinanceiro'));
    expect(
      await screen.findByText(
        'Ative a verificação em duas etapas para acessar os dados do condomínio.',
      ),
    ).toBeInTheDocument();
  });

  it('síndico com 2FA vê a seção da gestão', async () => {
    fetchFalso({
      'GET /api/me': { corpo: criarMe({ membros: [membro(COND_A, 'Jardim', 'sindico')] }) },
    });
    renderizar('/gestao/financeiro');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Financeiro' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Prestação de contas')).toBeInTheDocument();
  });

  it('porteiro não entra na área do morador', async () => {
    fetchFalso({
      'GET /api/me': { corpo: criarMe({ membros: [membro(COND_A, 'Jardim', 'porteiro')] }) },
    });
    renderizar('/m/cobrancas');
    await waitFor(() => expect(local()).toBe('/portaria'));
  });

  it('sessão com TOTP pendente volta para o código', async () => {
    fetchFalso({ 'GET /api/me': { corpo: criarMe({ sessaoVerificada: false }) } });
    renderizar('/m');
    await waitFor(() => expect(local()).toBe('/entrar?etapa=totp&voltar=%2Fm'));
    expect(screen.getByRole('heading', { name: 'Verificação em duas etapas' })).toBeInTheDocument();
  });

  it('/super só para superadmin', async () => {
    fetchFalso({ 'GET /api/me': { corpo: criarMe() } });
    renderizar('/super');
    await waitFor(() => expect(local()).toBe('/m'));
  });

  it('superadmin vê o painel /super', async () => {
    fetchFalso({
      'GET /api/me': { corpo: criarMe({ papelPlataforma: 'superadmin', membros: [] }) },
    });
    renderizar('/inicio');
    await waitFor(() => expect(local()).toBe('/super'));
    // A14: o painel é carregado sob demanda e abre na Visão geral.
    // O import sob demanda passa de 1 s com a suíte inteira rodando: espera maior só aqui.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Visão geral' }, { timeout: 15_000 }),
    ).toBeInTheDocument();
  });

  it('prestador entra em /p; quem não é, não', async () => {
    fetchFalso({ 'GET /api/me': { corpo: criarMe({ membros: [], ehPrestador: true }) } });
    renderizar('/p');
    expect(await screen.findByRole('heading', { level: 1, name: 'Cotações' })).toBeInTheDocument();
  });

  it('sem condomínio: página explicativa', async () => {
    fetchFalso({ 'GET /api/me': { corpo: criarMe({ membros: [] }) } });
    renderizar('/inicio');
    expect(
      await screen.findByRole('heading', { name: 'Você ainda não participa de um condomínio' }),
    ).toBeInTheDocument();
  });
});

describe('seletor de condomínio (PRD §5.1)', () => {
  const me = criarMe({
    membros: [
      membro(COND_A, 'Jardim das Flores', 'sindico'),
      membro(COND_B, 'Edifício Aurora', 'morador'),
    ],
  });

  it('aparece com mais de um condomínio e troca o X-Condominio e a área', async () => {
    definirCondominioAtivo(COND_A);
    fetchFalso({ 'GET /api/me': { corpo: me } });
    renderizar('/gestao');
    const seletor = await screen.findByRole('combobox', { name: 'Condomínio' });
    expect(seletor).toHaveValue(COND_A);
    fireEvent.change(seletor, { target: { value: COND_B } });
    await waitFor(() => expect(local()).toBe('/m'));
    expect(condominioAtivo()).toBe(COND_B);
    expect(window.localStorage.getItem('kondify:condominio')).toBe(COND_B);
  });

  it('não aparece com um condomínio só', async () => {
    fetchFalso({ 'GET /api/me': { corpo: criarMe() } });
    renderizar('/m');
    await screen.findByRole('heading', { level: 1, name: 'Início' });
    expect(screen.queryByRole('combobox', { name: 'Condomínio' })).not.toBeInTheDocument();
  });

  it('sair limpa o condomínio ativo e volta ao login', async () => {
    definirCondominioAtivo(COND_A);
    const f = fetchFalso({
      'GET /api/me': { corpo: criarMe() },
      'POST /api/auth/sair': { corpo: { ok: true } },
    });
    renderizar('/m');
    fireEvent.click(await screen.findByRole('button', { name: 'Sair' }));
    await waitFor(() => expect(local()).toBe('/entrar'));
    // Dá tempo de uma consulta indevida responder e regravar o condomínio.
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(local()).toBe('/entrar');
    expect(condominioAtivo()).toBeNull();
    expect(f.mock.calls.filter(([u]) => String(u) === '/api/me')).toHaveLength(1);
    const sair = f.mock.calls.find(([u]) => String(u) === '/api/auth/sair');
    expect(cabecalhos(sair?.[1])['x-requested-with']).toBe('kondify');
  });
});

describe('assinatura vencida (402)', () => {
  it('mostra o aviso na área do condomínio', async () => {
    const { marcarAssinaturaVencida } = await import('../api/estado');
    fetchFalso({ 'GET /api/me': { corpo: criarMe() } });
    renderizar('/m');
    await screen.findByRole('heading', { level: 1, name: 'Início' });
    act(() => marcarAssinaturaVencida(true));
    expect(await screen.findByText('Assinatura vencida')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver assinatura e faturas' })).toHaveAttribute(
      'href',
      '/assinatura',
    );
  });
});
