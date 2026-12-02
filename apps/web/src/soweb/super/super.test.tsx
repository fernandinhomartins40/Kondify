/** Painel /super (A14): acesso, menu, filtros na URL, ação crítica e operação em processamento. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { definirCondominioAtivo, reiniciarEstado } from '../../api/estado';
import { COND_A, criarMe, fetchFalso, renderizar } from '../../test/utilitarios';
import { rotuloAcao, rotuloEmail } from './comum';

// O painel é carregado sob demanda: com a suíte inteira rodando, o primeiro import é lento.
const LAZY = { timeout: 5000 };
const admin = { corpo: criarMe({ papelPlataforma: 'superadmin', membros: [] }) };
const CLIENTE = {
  id: COND_A,
  nomeFantasia: 'Residencial Jardim',
  cnpj: '11222333000181',
  statusAssinatura: 'ativa',
  unidades: 8,
  membrosAtivos: 5,
  pilotoAte: null,
  criadoEm: '2026-11-01T12:00:00.000Z',
  acessoManual: null,
  acessoManualAte: null,
  escrita: true,
  motivoAcesso: 'em_dia',
};
const VISAO = {
  calculadoEm: '2026-12-01T12:00:00.000Z',
  competencia: '2026-12',
  receitaRecorrenteCentavos: 34900,
  clientesPagantes: 1,
  recebidoMesCentavos: 34900,
  emAbertoCentavos: 0,
  vencidoCentavos: 0,
  testesVencendo: 0,
  cortesias: 0,
  porSituacao: { ativa: 1 },
  novosMes: 1,
  canceladosMes: 0,
  alertas: [{ tipo: 'worker', gravidade: 'falha', texto: 'O worker parou.', link: '/super/saude' }],
};
const METRICAS = {
  condominiosAtivos: 1,
  unidadesAtivas: 8,
  moradoresAtivosSemana: 3,
  cobrancasEmitidasMes: 8,
  cobrancasPagasMes: 2,
};

afterEach(() => {
  definirCondominioAtivo(null);
  reiniciarEstado();
});

describe('/super', () => {
  it('quem não é superadmin não vê nem consulta', async () => {
    const f = fetchFalso({ 'GET /api/me': { corpo: criarMe() } });
    renderizar('/super');
    await waitFor(() => expect(screen.getByTestId('local')).not.toHaveTextContent('/super'));
    expect(f.mock.calls.some(([u]) => String(u).includes('/api/super'))).toBe(false);
  });

  it('visão geral com valores do servidor, alertas com link e menu completo', async () => {
    fetchFalso({
      'GET /api/me': admin,
      'GET /api/super/visao-geral': { corpo: VISAO },
      'GET /api/super/metricas': { corpo: METRICAS },
    });
    renderizar('/super');
    expect(await screen.findByText('O worker parou.', {}, LAZY)).toBeInTheDocument();
    expect(screen.getAllByText('R$ 349,00').length).toBeGreaterThanOrEqual(2);
    const menu = screen.getByRole('navigation', { name: /Menu do painel/ });
    for (const r of ['Visão geral', 'Clientes', 'Pagamentos', 'Asaas', 'Saúde', 'Administradores'])
      expect(within(menu).getByRole('link', { name: r })).toBeInTheDocument();
    // Gaveta: o botão diz se está aberta.
    const botao = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(botao);
    expect(botao).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(botao).toHaveAttribute('aria-expanded', 'false');
  });

  it('filtros dos clientes vão para a URL e para a API', async () => {
    const f = fetchFalso({
      'GET /api/me': admin,
      'GET /api/super/condominios': { corpo: { itens: [CLIENTE], proximoCursor: null } },
    });
    renderizar('/super/clientes?status=ativa');
    expect(
      await screen.findByRole('link', { name: 'Residencial Jardim' }, LAZY),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Acesso'), { target: { value: 'bloqueado' } });
    await waitFor(() => expect(screen.getByTestId('local')).toHaveTextContent('acesso=bloqueado'));
    await waitFor(() =>
      expect(
        f.mock.calls.some(
          ([u]) => String(u).includes('status=ativa') && String(u).includes('acesso=bloqueado'),
        ),
      ).toBe(true),
    );
  });

  it('ação crítica pede motivo e manda a mesma chave no toque duplo', async () => {
    const f = fetchFalso({
      'GET /api/me': admin,
      'GET /api/super/condominios': { corpo: { itens: [], proximoCursor: null } },
      'POST /api/super/administradores': {
        corpo: {
          id: COND_A,
          nome: 'Ana',
          email: 'a@b.c',
          totpAtivo: true,
          ultimoAcessoEm: null,
          euMesmo: false,
        },
      },
      'GET /api/super/administradores': { corpo: { itens: [] } },
      'GET /api/super/alertas': { corpo: { categorias: [] } },
    });
    renderizar('/super/administradores');
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar superadmin' }, LAZY));
    const dialogo = await screen.findByRole('dialog');
    const confirmar = within(dialogo).getByRole('button', { name: 'Confirmar' });
    fireEvent.change(within(dialogo).getByLabelText('E-mail da conta'), {
      target: { value: 'ana@exemplo.com' },
    });
    expect(confirmar).toBeDisabled();
    fireEvent.change(within(dialogo).getByLabelText(/Motivo/), { target: { value: 'Sócia' } });
    fireEvent.click(confirmar);
    fireEvent.click(confirmar);
    await waitFor(() =>
      expect(f.mock.calls.filter(([, i]) => i?.method === 'POST').length).toBeGreaterThanOrEqual(1),
    );
    const posts = f.mock.calls.filter(([, i]) => i?.method === 'POST');
    expect(JSON.parse(String(posts[0]![1]!.body))).toEqual({
      email: 'ana@exemplo.com',
      motivo: 'Sócia',
    });
    expect(posts.length).toBe(1);
  });

  it('operação de dinheiro mostra "em processamento", nunca sucesso antecipado', async () => {
    const FATURA = {
      id: COND_A,
      condominioId: COND_A,
      condominioNome: 'Residencial Jardim',
      competencia: '2026-12',
      valorCentavos: 34900,
      vencimento: '2026-12-10',
      status: 'pendente',
      pagoEm: null,
      formaPagamento: 'pix',
      pixCopiaECola: '000201',
      urlBoleto: null,
      operacao: { id: COND_A, tipo: 'saas.fatura', status: 'executando', ultimoErro: null },
    };
    fetchFalso({ 'GET /api/me': admin, [`GET /api/super/faturas/${COND_A}`]: { corpo: FATURA } });
    renderizar(`/super/pagamentos/${COND_A}`);
    expect(await screen.findByText('Em processamento', {}, LAZY)).toBeInTheDocument();
    expect(screen.queryByText(/Concluído/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancelar cobrança' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Estornar' })).toBeNull();
  });

  it('erro da API aparece com "Tentar de novo"', async () => {
    fetchFalso({
      'GET /api/me': admin,
      'GET /api/super/saude': {
        status: 409,
        corpo: { erro: 'Algo deu errado do nosso lado.', codigo: 'conflito' },
      },
    });
    renderizar('/super/saude');
    expect(await screen.findByText('Algo deu errado do nosso lado.', {}, LAZY)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tentar de novo/ })).toBeInTheDocument();
  });
});

describe('rótulos do painel', () => {
  it('e-mails e ações aparecem em português, sem código cru', () => {
    expect(rotuloEmail('fatura_disponivel')).toBe('Fatura disponível');
    expect(rotuloEmail('teste_perto_fim')).toBe('Teste perto do fim');
    expect(rotuloEmail('teste_fatura_vencida')).toBe('Teste: Fatura vencida');
    expect(rotuloEmail('situacao_suspensa')).toBe('Assinatura suspensa');
    expect(rotuloEmail('alerta_job_morto')).toBe('Alerta: job morto');
    expect(rotuloEmail('algo_novo')).toBe('Algo novo');
    expect(rotuloAcao('super.acesso_liberar')).toBe('Acesso liberado manualmente');
    expect(rotuloAcao('saas.situacao')).toBe('Situação da assinatura mudou');
    expect(rotuloAcao('super.outra_coisa')).toBe('Outra coisa');
    expect(rotuloAcao('convite.aceito')).toBe('convite.aceito');
  });
});
