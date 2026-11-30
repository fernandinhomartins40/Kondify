/** Telas do módulo condomínio: dados, permissões, envio e mensagens. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { PapelCondominio } from '@kondify/shared';
import { ConfiguracoesCondominio } from '@kondify/shared/api';
import { describe, expect, it, vi } from 'vitest';
import { condominioAtivo, definirCondominioAtivo } from '../../api/estado';
import {
  COND_A,
  COND_B,
  cabecalhos,
  criarMe,
  fetchFalso,
  membro,
  renderizar,
} from '../../test/utilitarios';
import { mudancas, paraTextos } from '../configuracoes/campos';

const ID = (n: number) => `55555555-5555-4555-8555-00000000000${n}`;
const me = (...papeis: PapelCondominio[]) =>
  criarMe({ membros: papeis.map((p) => membro(COND_A, 'Jardim', p)) });
const DATA = '2026-11-20T15:00:00.000Z';

type Rotas = Parameters<typeof fetchFalso>[0];
function abrir(rota: string, papel: PapelCondominio, rotas: Rotas) {
  const f = fetchFalso({ 'GET /api/me': { corpo: me(papel) }, ...rotas });
  renderizar(rota);
  return f;
}
/** Corpo JSON da última chamada ao método e caminho. */
function enviado(f: ReturnType<typeof fetchFalso>, metodo: string, caminho: string) {
  const c = f.mock.calls.findLast(([u, i]) => String(u) === caminho && i?.method === metodo);
  return c ? (JSON.parse(String(c[1]!.body)) as unknown) : undefined;
}
const preencher = (rotulo: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
const clicar = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

const CONDOMINIO = {
  id: COND_A,
  cnpj: '11444777000161',
  razaoSocial: 'Condomínio Jardim',
  nomeFantasia: 'Jardim',
  tipo: 'residencial',
  endereco: {
    cep: '01000-000',
    logradouro: 'Rua Fictícia',
    numero: '1',
    bairro: 'Centro',
    cidade: 'São Paulo',
    uf: 'SP',
  },
  configuracoes: ConfiguracoesCondominio.parse({}),
  statusAssinatura: 'piloto',
  convencaoDocumentoId: null,
  regimentoDocumentoId: null,
  criadoEm: DATA,
};

const PAINEL = {
  saldos: [{ contaId: ID(1), nome: 'Conta corrente', saldoCentavos: 123_456 }],
  inadimplencia: { valorCentavos: 660_000, percentual: 7.5 },
  arrecadacao: { realizadoCentavos: 1, previstoCentavos: 2 },
  despesasAAprovar: 3,
  proximasManutencoes: [{ id: ID(2), titulo: 'Extintores', vencimento: '2026-12-01' }],
  assembleiasAbertas: 0,
  alertas: [{ tipo: 'mes_aberto', mensagem: 'Há mês anterior ainda aberto para fechar.' }],
};

describe('painel', () => {
  it('abre em /gestao com os valores e os alertas', async () => {
    abrir('/gestao', 'conselheiro', { 'GET /api/gestao/painel': { corpo: PAINEL } });
    expect(await screen.findByText('R$ 1.234,56')).toBeInTheDocument();
    expect(screen.getByText(/7,5% do que venceu/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Há mês anterior');
    expect(screen.getByText('Extintores: 01/12/2026')).toBeInTheDocument();
  });

  it('ao trocar de condomínio não mostra o dado do anterior; erro permite tentar de novo', async () => {
    definirCondominioAtivo(COND_A);
    fetchFalso({
      'GET /api/me': {
        corpo: criarMe({
          membros: [membro(COND_A, 'Jardim', 'sindico'), membro(COND_B, 'Aurora', 'sindico')],
        }),
      },
      'GET /api/gestao/painel': (init) =>
        cabecalhos(init)['x-condominio'] === COND_A
          ? { corpo: PAINEL }
          : { status: 403, corpo: { erro: 'Sem permissão aqui.', codigo: 'proibido' } },
    });
    renderizar('/gestao');
    expect(await screen.findByText('R$ 1.234,56')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Condomínio' }), {
      target: { value: COND_B },
    });
    expect(await screen.findByText('Sem permissão aqui.')).toBeInTheDocument();
    expect(screen.queryByText('R$ 1.234,56')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });
});

describe('unidades', () => {
  const UNIDADE = {
    id: ID(3),
    blocoId: null,
    blocoNome: null,
    numero: '101',
    rotulo: '101',
    tipo: 'apartamento',
    fracaoIdeal: '0.500000',
    areaM2: null,
    responsavelFinanceiroId: null,
    cedidaGarantidora: false,
    moradores: [{ usuarioId: ID(4), nome: 'Pedro', subtipo: 'inquilino' }],
  };
  const rotas = {
    'GET /api/blocos': { corpo: { itens: [] } },
    'GET /api/unidades': { corpo: { itens: [UNIDADE], proximoCursor: null } },
    'GET /api/unidades/fracoes': { corpo: { soma: '0.500000', valida: false } },
    'PATCH /api/unidades/55555555-5555-4555-8555-000000000003': { corpo: UNIDADE },
  };

  it('síndico vê o alerta de frações e edita com vírgula decimal', async () => {
    const f = abrir('/gestao/unidades', 'sindico', rotas);
    expect(await screen.findByText('As frações somam 0,500000')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Editar 101' }));
    preencher('Fração ideal', '1,5');
    clicar('Salvar');
    expect(await screen.findByText(/Fração ideal entre 0 e 1/)).toBeInTheDocument();
    preencher('Fração ideal', '0,25');
    clicar('Salvar');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(enviado(f, 'PATCH', `/api/unidades/${UNIDADE.id}`)).toMatchObject({
      fracaoIdeal: '0.25',
      areaM2: null,
    });
  });

  it('conselheiro só lê', async () => {
    abrir('/gestao/unidades', 'conselheiro', rotas);
    expect(await screen.findByText('Pedro (inquilino)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nova unidade' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Veículos e pets/ })).not.toBeInTheDocument();
  });
});

describe('membros', () => {
  const pessoa = (n: number, nome: string, papel: PapelCondominio) => ({
    id: ID(n),
    usuarioId: ID(n + 4),
    nome,
    email: `${nome.toLowerCase()}@kondify.test`,
    papel,
    subtipo: null,
    unidadeId: null,
    ativo: true,
    totpAtivo: true,
    criadoEm: DATA,
  });
  const rotas = {
    'GET /api/membros': {
      corpo: {
        itens: [pessoa(1, 'Carlos', 'sindico'), pessoa(2, 'Antonio', 'porteiro')],
        proximoCursor: null,
      },
    },
    'GET /api/convites': { corpo: { itens: [], proximoCursor: null } },
    'GET /api/acessos-suporte': { corpo: { itens: [] } },
    'GET /api/documentos': { corpo: { itens: [], proximoCursor: null } },
  };

  it('confirma antes de revogar e nunca oferece alterar o síndico', async () => {
    const f = abrir('/gestao/membros', 'subsindico', {
      ...rotas,
      [`DELETE /api/membros/${ID(2)}`]: { status: 204 },
    });
    expect(await screen.findByRole('button', { name: /Alterar Antonio/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Alterar Carlos/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Trocar síndico' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conceder acesso' })).not.toBeInTheDocument();
    clicar('Revogar');
    const dialogo = screen.getByRole('dialog', { name: 'Revogar o acesso de Antonio?' });
    const removeu = () => f.mock.calls.some(([, i]) => i?.method === 'DELETE');
    expect(removeu()).toBe(false);
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(removeu()).toBe(true));
  });

  it('convite com link mostra o link uma vez; síndico não está entre os papéis', async () => {
    const link = 'https://www.kondify.com.br/convite/token-de-teste';
    const f = abrir('/gestao/membros', 'sindico', {
      ...rotas,
      'POST /api/convites': {
        corpo: {
          id: ID(3),
          nome: 'Rita',
          email: 'rita@kondify.test',
          papel: 'porteiro',
          unidadeId: null,
          status: 'pendente',
          expiraEm: DATA,
          link,
        },
      },
    });
    await screen.findByRole('button', { name: 'Trocar síndico' });
    const papel = screen.getByRole('combobox', { name: 'Papel' });
    expect(within(papel).queryByRole('option', { name: 'Síndico' })).not.toBeInTheDocument();
    fireEvent.change(papel, { target: { value: 'porteiro' } });
    preencher('Nome', 'Rita');
    fireEvent.click(screen.getByLabelText(/Gerar um link/));
    preencher('E-mail', 'rita@kondify.test');
    clicar('Convidar');
    expect(await screen.findByText(link)).toBeInTheDocument();
    expect(enviado(f, 'POST', '/api/convites')).toEqual({
      nome: 'Rita',
      email: 'rita@kondify.test',
      papel: 'porteiro',
      gerarLink: true,
    });
  });

  it('trocar síndico pede as duas escolhas antes de chamar a API', async () => {
    const f = abrir('/gestao/membros', 'sindico', rotas);
    fireEvent.click(await screen.findByRole('button', { name: 'Trocar síndico' }));
    expect(await screen.findByRole('option', { name: 'Nenhuma ata assinada' })).toBeInTheDocument();
    clicar('Confirmar troca');
    expect(await screen.findByText('Escolha o novo síndico.')).toBeInTheDocument();
    expect(screen.getByText('Escolha a ata assinada.')).toBeInTheDocument();
    expect(enviado(f, 'POST', '/api/membros/trocar-sindico')).toBeUndefined();
  });
});

describe('configurações', () => {
  it('manda só o que mudou e mostra o erro da API no campo', async () => {
    const f = abrir('/gestao/configuracoes', 'sindico', {
      'GET /api/condominio': { corpo: CONDOMINIO },
      'GET /api/documentos': { corpo: { itens: [], proximoCursor: null } },
      'PATCH /api/condominio': {
        status: 400,
        corpo: {
          erro: 'Confira os campos destacados.',
          campos: { 'configuracoes.cobranca.multaPontosBase': 'A multa não pode passar de 2%.' },
        },
      },
    });
    const multa = await screen.findByLabelText('Multa por atraso (%)');
    expect(multa).toHaveValue('2,00');
    fireEvent.change(multa, { target: { value: '2,5' } });
    clicar('Salvar regras');
    expect(await screen.findByText('A multa não pode passar de 2%.')).toBeInTheDocument();
    expect(enviado(f, 'PATCH', '/api/condominio')).toEqual({
      configuracoes: { cobranca: { multaPontosBase: 250 } },
    });
  });

  it('converte cada tipo de campo sem float e recusa valor inválido', () => {
    const antes = paraTextos(ConfiguracoesCondominio.parse({}));
    expect(antes['aprovacao.valorLimiteCentavos']).toBe('1.000,00');
    expect(mudancas(antes, antes)).toEqual({ configuracoes: {}, campos: {} });
    const r = mudancas(antes, {
      ...antes,
      'cobranca.valorOrdinariaMensal': '1.234,56',
      'cobranca.diaVencimento': '5',
      'regua.dias': '-3, 0',
      'ia.ligada': 'true',
      whatsapp: 'true',
      'voto.peso': 'unidade',
      'acordos.parcelasMaximas': 'x',
    });
    expect(r).toEqual({
      configuracoes: {
        cobranca: { valorOrdinariaMensal: 123_456, diaVencimento: 5 },
        regua: { dias: [-3, 0] },
        ia: { ligada: true },
        whatsapp: true,
        voto: { peso: 'unidade' },
      },
      campos: { 'acordos.parcelasMaximas': 'Valor inválido.' },
    });
  });
});

describe('transição, economia e auditoria', () => {
  it('transição marca o item e preenche os modelos com os dados do condomínio', async () => {
    const guia = (feito: boolean) => ({
      checklist: [{ chave: 'edital', titulo: 'Convocar a assembleia', feito }],
      documentosPorBanco: { Sicredi: ['Cartão CNPJ'] },
    });
    const f = abrir('/gestao/transicao', 'sindico', {
      'GET /api/transicao': { corpo: guia(false) },
      'PATCH /api/transicao': { corpo: guia(true) },
      'GET /api/condominio': { corpo: CONDOMINIO },
    });
    fireEvent.click(await screen.findByLabelText('Convocar a assembleia'));
    await waitFor(() =>
      expect(enviado(f, 'PATCH', '/api/transicao')).toEqual({ chave: 'edital', feito: true }),
    );
    preencher('Banco', 'Sicredi');
    expect(screen.getByText('Cartão CNPJ')).toBeInTheDocument();
    expect(await screen.findByText(/EDITAL DE CONVOCAÇÃO/)).toHaveTextContent('11.444.777/0001-61');
  });

  it('economia pede o custo antigo antes de mostrar um resultado', async () => {
    abrir('/gestao/economia', 'sindico', {
      'GET /api/economia': {
        corpo: {
          custoAdministradoraMensalCentavos: 0,
          custoKondifyMensalCentavos: 0,
          economiaAcumuladaCentavos: -5,
          meses: 1,
        },
      },
    });
    expect(await screen.findByText(/Informe quanto o condomínio pagava/)).toBeInTheDocument();
    expect(screen.queryByText('Economia acumulada')).not.toBeInTheDocument();
  });

  it('auditoria filtra por dia e carrega mais; contador não consulta', async () => {
    const item = (n: number) => ({
      id: ID(n),
      usuarioNome: 'Carlos',
      acao: `acao.${n}`,
      entidade: 'membro',
      entidadeId: null,
      antes: null,
      depois: { papel: 'porteiro' },
      ip: '10.0.0.1',
      porta: 4000,
      em: DATA,
    });
    const f = abrir('/gestao/auditoria', 'conselheiro', {
      'GET /api/auditoria': (_, url) => ({
        corpo: url.includes('cursor=c1')
          ? { itens: [item(2)], proximoCursor: null }
          : { itens: [item(1)], proximoCursor: 'c1' },
      }),
    });
    expect(await screen.findByText('10.0.0.1:4000')).toBeInTheDocument();
    clicar('Carregar mais');
    expect(await screen.findByText('acao.2')).toBeInTheDocument();
    clicar('Ver detalhes de acao.1');
    expect(screen.getByRole('dialog')).toHaveTextContent('"papel": "porteiro"');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    preencher(/^De/, '2026-11-01');
    clicar('Filtrar');
    await waitFor(() =>
      expect(f.mock.calls.some(([u]) => String(u).includes('de=2026-11-01'))).toBe(true),
    );
  });

  it('contador não vê nem consulta a auditoria', async () => {
    const f = abrir('/gestao/auditoria', 'contador', {});
    expect(await screen.findByText(/A auditoria é visível/)).toBeInTheDocument();
    expect(f.mock.calls.some(([u]) => String(u).includes('/api/auditoria'))).toBe(false);
  });
});

describe('importação', () => {
  const previa = (erros: unknown[]) => ({
    id: ID(6),
    tipo: 'fornecedores',
    status: 'pre_visualizada',
    totalLinhas: 2,
    linhasValidas: 2 - erros.length,
    erros,
    amostra: [{ nome: 'Limpeza' }],
  });
  const rotas = {
    'POST /api/arquivos': {
      corpo: { id: ID(7), nome: 'f.csv', tipo: 'text/csv', tamanho: 3, criadoEm: DATA },
    },
  };
  async function escolher(arquivo = new File(['a;b'], 'f.csv')) {
    fireEvent.change(await screen.findByLabelText(/^Planilha CSV ou XLSX/), {
      target: { files: [arquivo] },
    });
    preencher('O que importar', 'fornecedores');
    clicar('Conferir planilha');
  }

  it('com erro, mostra a linha e não deixa confirmar', async () => {
    const f = abrir('/gestao/importacao', 'sindico', {
      ...rotas,
      'POST /api/importacoes/preview': {
        corpo: previa([{ linha: 3, campo: 'documento', mensagem: 'CPF ou CNPJ inválido.' }]),
      },
    });
    await escolher();
    expect(await screen.findByText('CPF ou CNPJ inválido.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar importação' })).not.toBeInTheDocument();
    const envio = f.mock.calls.find(([u]) => String(u) === '/api/arquivos')![1]!;
    expect(envio.body).toBeInstanceOf(FormData);
    expect(cabecalhos(envio)).toEqual({
      'x-requested-with': 'kondify',
      'x-condominio': COND_A,
    });
  });

  it('sem erro, confirma e mostra o total; trocar o tipo descarta a conferência', async () => {
    abrir('/gestao/importacao', 'sindico', {
      ...rotas,
      'POST /api/importacoes/preview': { corpo: previa([]) },
      [`POST /api/importacoes/${ID(6)}/confirmar`]: {
        corpo: { id: ID(6), gravados: { fornecedores: 2 } },
      },
    });
    await escolher();
    expect(await screen.findByRole('button', { name: 'Confirmar importação' })).toBeInTheDocument();
    preencher('O que importar', 'inadimplencia');
    expect(screen.queryByRole('button', { name: 'Confirmar importação' })).not.toBeInTheDocument();
    await escolher();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar importação' }));
    expect(await screen.findByText('2 fornecedores')).toBeInTheDocument();
  });

  it('recusa arquivo grande antes de enviar e mostra o erro do upload', async () => {
    const f = abrir('/gestao/importacao', 'sindico', {
      'POST /api/arquivos': {
        status: 415,
        corpo: { erro: 'Tipo de arquivo não permitido.', codigo: 'arquivo_invalido' },
      },
    });
    const grande = new File(['x'], 'g.csv');
    Object.defineProperty(grande, 'size', { value: 5 * 1024 * 1024 + 1 });
    await escolher(grande);
    expect(await screen.findByText('A planilha pode ter no máximo 5 MB.')).toBeInTheDocument();
    expect(f.mock.calls.some(([u]) => String(u) === '/api/arquivos')).toBe(false);
    await escolher();
    expect(await screen.findByText('Tipo de arquivo não permitido.')).toBeInTheDocument();
  });

  it('baixa o modelo com o condomínio no cabeçalho', async () => {
    const f = abrir('/gestao/importacao', 'sindico', {
      'GET /api/importacoes/modelos/unidades_moradores': { corpo: {} },
    });
    const criarUrl = vi.fn(() => 'blob:modelo');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: criarUrl, revokeObjectURL: vi.fn() }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    fireEvent.click(await screen.findByRole('button', { name: 'Baixar modelo CSV' }));
    await waitFor(() => expect(criarUrl).toHaveBeenCalled());
    const c = f.mock.calls.find(([u]) => String(u).includes('/modelos/'))!;
    expect(cabecalhos(c[1])['x-condominio']).toBe(COND_A);
  });
});

describe('/novo-condominio', () => {
  it('sem 2FA vai ativar antes', async () => {
    fetchFalso({
      'GET /api/me': { corpo: criarMe({ totpAtivo: false, membros: [] }) },
      'GET /api/me/2fa': { corpo: { ativo: false, obrigatorio: false, codigosRestantes: 0 } },
    });
    renderizar('/novo-condominio');
    await waitFor(() =>
      expect(screen.getByTestId('local')).toHaveTextContent(
        '/2fa/configurar?voltar=%2Fnovo-condominio',
      ),
    );
  });

  it('valida, cria, ativa o condomínio novo e abre a transição', async () => {
    let criado = false;
    const f = fetchFalso({
      'GET /api/me': () => ({
        corpo: criado ? me('sindico') : criarMe({ membros: [] }),
      }),
      'POST /api/condominios': () => {
        criado = true;
        return { corpo: CONDOMINIO };
      },
    });
    renderizar('/novo-condominio');
    expect(await screen.findByLabelText('CNPJ do condomínio')).toBeInTheDocument();
    clicar('Cadastrar condomínio');
    expect(await screen.findByText('CNPJ inválido.')).toBeInTheDocument();
    preencher('CNPJ do condomínio', '11.444.777/0001-61');
    preencher('Razão social', 'Condomínio Jardim');
    preencher('Nome do condomínio', 'Jardim');
    preencher('CEP', '01000-000');
    preencher('Rua ou avenida', 'Rua Fictícia');
    preencher('Número', '1');
    preencher('Bairro', 'Centro');
    preencher('Cidade', 'São Paulo');
    preencher('UF', 'sp');
    clicar('Cadastrar condomínio');
    await waitFor(() => expect(screen.getByTestId('local')).toHaveTextContent('/gestao/transicao'));
    expect(condominioAtivo()).toBe(COND_A);
    expect(enviado(f, 'POST', '/api/condominios')).toMatchObject({
      cnpj: '11444777000161',
      endereco: { uf: 'SP' },
      diaVencimento: 10,
    });
  });
});
