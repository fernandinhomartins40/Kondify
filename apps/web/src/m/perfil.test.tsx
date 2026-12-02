/** Perfil (inclusive no app nativo, com plugins simulados) e assistente. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfiguracoesCondominio } from '@kondify/shared/api';
import { COND_A, criarMe, membro } from '../test/utilitarios';
import {
  ACESSIVEL,
  EM,
  SEM_REDE,
  abrir,
  clicar,
  conferirAcessibilidade,
  enviarDuasVezes,
  id,
  noDialogo,
  preencher,
} from './ajudaTeste';

const plataforma = vi.hoisted(() => ({ app: false }));
vi.mock('../nativo/plataforma', async (original) => ({
  ...(await original<object>()),
  get EH_APP() {
    return plataforma.app;
  },
}));
beforeEach(() => {
  plataforma.app = false;
});
afterEach(() => {
  plataforma.app = false;
  delete window.Capacitor;
});

const preferencias = {
  categorias: { cobranca: ['email'], manutencao: ['push'] },
  silencio: { inicio: '22:00', fim: '07:00' },
};
const ROTAS = {
  'GET /api/me/2fa': { corpo: { ativo: false, obrigatorio: false, codigosRestantes: 0 } },
  'GET /api/me/notificacoes': { corpo: preferencias },
};
const local = () => screen.getByTestId('local').textContent;

describe('perfil', () => {
  it('salva os dados e é acessível', async () => {
    const { corpos } = abrir('/m/perfil', {
      ...ROTAS,
      'PATCH /api/me': { status: 400, corpo: { erro: 'Telefone inválido.', campos: {} } },
    });
    expect(await screen.findByLabelText('Nome')).toHaveValue('Ana Souza');
    expect(await screen.findByRole('group', { name: 'Cobranças' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Ativar' })).toHaveAttribute(
      'href',
      '/2fa/configurar?voltar=/m/perfil',
    );
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
    preencher('Nome', 'Ana Lima');
    await clicar('Salvar dados');
    expect(await screen.findByText('Telefone inválido.')).toBeInTheDocument();
    expect(corpos('PATCH /api/me')).toEqual([{ nome: 'Ana Lima', telefone: null }]);
  });

  it('senha atual errada (401) mostra o erro e não tira a pessoa da conta', async () => {
    abrir('/m/perfil', {
      ...ROTAS,
      'PATCH /api/me': {
        status: 401,
        corpo: {
          erro: 'A senha atual não confere.',
          codigo: 'credenciais_invalidas',
          campos: { senhaAtual: 'A senha atual não confere.' },
        },
      },
    });
    await clicar('Trocar a senha');
    expect((await screen.findAllByText('Digite a nova senha.')).length).toBe(2);
    preencher('Senha atual', 'errada');
    preencher('Nova senha', 'uma frase bem longa');
    await clicar('Trocar a senha');
    expect((await screen.findAllByText('A senha atual não confere.')).length).toBe(2);
    expect(local()).toBe('/m/perfil');
  });

  it('preferências: muda só o canal escolhido e mantém as outras categorias', async () => {
    const rota = 'PATCH /api/me/notificacoes';
    const { corpos } = abrir('/m/perfil', { ...ROTAS, [rota]: { corpo: preferencias } });
    const caixa = async (grupo: string, canal: RegExp) =>
      within(await screen.findByRole('group', { name: grupo })).getByRole('checkbox', {
        name: canal,
      });
    expect(await caixa('Cobranças', /navegador/)).not.toBeChecked();
    // Sem escolha, valem e-mail e push.
    expect(await caixa('Reservas', /navegador/)).toBeChecked();
    fireEvent.click(await caixa('Reservas', /navegador/));
    preencher('Não incomodar até', '');
    await clicar('Salvar preferências');
    expect((await screen.findAllByText('Informe um horário (HH:MM).')).length).toBe(2);
    preencher('Não incomodar até', '08:00');
    await clicar('Salvar preferências');
    expect(await screen.findByText('Preferências salvas.')).toBeInTheDocument();
    expect(corpos(rota)).toEqual([
      {
        categorias: { cobranca: ['email'], manutencao: ['push'], reserva: ['email'] },
        silencio: { inicio: '22:00', fim: '08:00' },
      },
    ]);
  });

  it('2FA ativo: opcional desativa, obrigatório não mostra o botão', async () => {
    const rota = 'POST /api/me/2fa/desativar';
    const { corpos, unmount } = abrir('/m/perfil', {
      ...ROTAS,
      'GET /api/me/2fa': { corpo: { ativo: true, obrigatorio: false, codigosRestantes: 9 } },
      [rota]: { corpo: { ok: true } },
    });
    await clicar('Desativar');
    fireEvent.change(noDialogo().getByLabelText('Senha'), { target: { value: 'senha' } });
    preencher('Código do app autenticador', '123456');
    enviarDuasVezes();
    expect(await screen.findByText(/etapas desativada/)).toBeInTheDocument();
    expect(corpos(rota)).toEqual([{ senha: 'senha', codigo: '123456' }]);
    unmount();
    abrir('/m/perfil', {
      ...ROTAS,
      'GET /api/me/2fa': { corpo: { ativo: true, obrigatorio: true, codigosRestantes: 9 } },
    });
    expect(await screen.findByText(/É obrigatória/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Desativar' })).not.toBeInTheDocument();
  });

  it('gera novos códigos de recuperação e mostra uma vez', async () => {
    const rota = 'POST /api/me/2fa/codigos-recuperacao';
    const codigos = Array.from({ length: 10 }, (_, i) => `AB${i}C-D${i}EF`);
    const { corpos } = abrir('/m/perfil', {
      ...ROTAS,
      'GET /api/me/2fa': { corpo: { ativo: true, obrigatorio: true, codigosRestantes: 2 } },
      [rota]: { corpo: { codigosRecuperacao: codigos } },
    });
    expect(await screen.findByText(/restantes: 2/)).toBeInTheDocument();
    await clicar('Gerar novos códigos de recuperação');
    const lista = await screen.findByRole('list', { name: 'Códigos de recuperação' });
    expect(within(lista).getAllByRole('listitem').map((li) => li.textContent)).toEqual(codigos);
    expect(corpos(rota)).toHaveLength(1);
  });

  it.each([
    ['sindico', '/gestao/perfil'],
    ['porteiro', '/portaria/perfil'],
  ] as const)('%s também tem perfil, preferências e push', async (papel, caminho) => {
    // A gestão só entra com o 2FA ativo (D7).
    const me = { corpo: criarMe({ totpAtivo: true, membros: [membro(COND_A, 'Jardim', papel)] }) };
    abrir(caminho, { ...ROTAS, 'GET /api/me': me }, papel);
    expect(await screen.findByLabelText('Nome')).toHaveValue('Ana Souza');
    expect(await screen.findByText(/Este navegador não recebe notificações/)).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Ativar' })).toHaveAttribute(
      'href',
      `/2fa/configurar?voltar=${caminho}`,
    );
    const aprovacoes = screen.queryByRole('group', { name: 'Aprovações' });
    if (papel === 'sindico') expect(aprovacoes).toBeInTheDocument();
    else expect(aprovacoes).not.toBeInTheDocument();
  });

  it('abrir a tela não pede permissão de notificação', async () => {
    const pedir = vi.fn();
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: pedir });
    abrir('/m/perfil', ROTAS);
    expect(await screen.findByText(/Este navegador não recebe notificações/)).toBeInTheDocument();
    expect(pedir).not.toHaveBeenCalled();
  });
});

describe.each([false, true])('conta (app nativo: %s)', (app) => {
  it('exige a senha certa e EXCLUIR; depois apaga tudo do aparelho', async () => {
    plataforma.app = app;
    const rmdir = vi.fn().mockResolvedValue(undefined);
    window.Capacitor = { Plugins: { Filesystem: { rmdir, writeFile: vi.fn() } } };
    let senhaErrada = true;
    const rota = 'DELETE /api/me';
    const { corpos, cliente } = abrir('/m/perfil', {
      ...ROTAS,
      [rota]: () =>
        senhaErrada
          ? { status: 401, corpo: { erro: 'Senha incorreta.', codigo: 'credenciais_invalidas' } }
          : { corpo: { ok: true } },
      'POST /api/auth/sair': { status: 401, corpo: { erro: 'Entre.' } },
    });
    await clicar('Excluir a conta');
    preencher('Sua senha', 'segredo');
    enviarDuasVezes();
    expect((await screen.findAllByText('Digite EXCLUIR para confirmar.')).length).toBe(2);
    expect(corpos(rota)).toEqual([]);
    preencher('Digite EXCLUIR para confirmar', 'EXCLUIR');
    enviarDuasVezes();
    expect(await screen.findByText('Senha incorreta.')).toBeInTheDocument();
    expect(local()).toBe('/m/perfil');
    expect(localStorage.getItem('kondify:condominio')).toBe(COND_A);
    senhaErrada = false;
    enviarDuasVezes();
    await waitFor(() => expect(local()).toBe('/entrar'));
    expect(corpos(rota)).toEqual(Array(2).fill({ senha: 'segredo', confirmacao: 'EXCLUIR' }));
    await waitFor(() => expect(localStorage.getItem('kondify:condominio')).toBeNull());
    expect(
      JSON.stringify(
        cliente
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('Ana Souza');
    expect(rmdir).toHaveBeenCalledTimes(app ? 1 : 0);
  });

  it('exporta os dados pelo caminho da plataforma', async () => {
    plataforma.app = app;
    const criarUrl = vi.fn(() => 'blob:x');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: criarUrl, revokeObjectURL: vi.fn() }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const writeFile = vi.fn().mockResolvedValue({ uri: 'file:///x' });
    const share = vi.fn().mockResolvedValue(undefined);
    window.Capacitor = {
      Plugins: { Filesystem: { writeFile, rmdir: vi.fn() }, Share: { share } },
    };
    abrir('/m/perfil', {
      ...ROTAS,
      'GET /api/me/exportar': { corpo: { geradoEm: EM, dados: { nome: 'Ana' } } },
    });
    await clicar('Exportar meus dados');
    await waitFor(() => expect(app ? share : criarUrl).toHaveBeenCalledTimes(1));
    expect(app ? criarUrl : share).not.toHaveBeenCalled();
    if (app) expect(writeFile.mock.calls[0]![0].path).toMatch(/meus-dados-kondify-.*\.json$/);
  });
});

describe('assistente', () => {
  const condominio = (ligada: boolean) => ({
    corpo: {
      id: COND_A,
      cnpj: '11222333000181',
      razaoSocial: 'Jardim',
      nomeFantasia: 'Jardim',
      tipo: 'residencial',
      endereco: {
        cep: '01001000',
        logradouro: 'Rua A',
        numero: '1',
        bairro: 'Centro',
        cidade: 'São Paulo',
        uf: 'SP',
      },
      configuracoes: ConfiguracoesCondominio.parse({ ia: { ligada } }),
      statusAssinatura: 'ativa',
      convencaoDocumentoId: null,
      regimentoDocumentoId: null,
      criadoEm: EM,
    },
  });
  const POST = 'POST /api/ia/assistente';
  async function perguntar() {
    fireEvent.change(await screen.findByLabelText('Pergunta'), { target: { value: 'Pets?' } });
    await clicar('Perguntar');
  }

  it('o atalho e a tela aparecem só com a IA ligada', async () => {
    const inicio = {
      corpo: {
        proximaCobranca: null,
        avisos: [],
        encomendasPendentes: 0,
        assembleiaAberta: null,
      },
    };
    const tela = abrir('/m', { 'GET /api/condominio': condominio(true), 'GET /api/m': inicio });
    expect(await screen.findByRole('link', { name: 'Assistente' })).toBeInTheDocument();
    tela.unmount();
    abrir('/m/assistente', { 'GET /api/condominio': condominio(false) });
    expect(await screen.findByText(/não está disponível neste condomínio/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Pergunta')).not.toBeInTheDocument();
  });

  it('mostra a resposta e a citação só como texto', async () => {
    const perigoso = '<img src=x onerror=alert(1)> [clique](https://malicioso.test)';
    const { corpos, container } = abrir('/m/assistente', {
      'GET /api/condominio': condominio(true),
      [POST]: {
        corpo: {
          resposta: perigoso,
          citacoes: [{ documentoId: id(1), titulo: 'Regimento', trecho: '<b>Art. 5</b>' }],
        },
      },
    });
    await perguntar();
    expect(await screen.findByText(perigoso)).toBeInTheDocument();
    expect(screen.getByText('<b>Art. 5</b>')).toBeInTheDocument();
    expect(container.querySelector('main img, main b, main a[href^="http"]')).toBeNull();
    expect(corpos(POST)).toEqual([{ pergunta: 'Pets?' }]);
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it.each([
    [501, 'nao_implementado'],
    [503, 'ia_desligada'],
  ])('trata %s %s como indisponível', async (status, codigo) => {
    abrir('/m/assistente', {
      'GET /api/condominio': condominio(true),
      [POST]: { status, corpo: { erro: 'x', codigo } },
    });
    await perguntar();
    expect(await screen.findByText(/não está disponível neste condomínio/)).toBeInTheDocument();
  });

  it('sem conexão, mantém a pergunta', async () => {
    abrir('/m/assistente', { 'GET /api/condominio': condominio(true), [POST]: SEM_REDE });
    await perguntar();
    expect(await screen.findByText(/Sem conexão/)).toBeInTheDocument();
    expect(screen.getByLabelText('Pergunta')).toHaveValue('Pets?');
  });
});
