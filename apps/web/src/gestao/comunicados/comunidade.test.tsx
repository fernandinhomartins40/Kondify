/** Telas da comunidade na gestão: o que é enviado à API, horário de São Paulo e ações por papel. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PapelCondominio } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { COND_A, criarMe, fetchFalso, membro, renderizar } from '../../test/utilitarios';
import { deSaoPaulo, paraSaoPaulo } from './comum';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const UNIDADE = id(2);
const EM = '2026-11-20T15:00:00.000Z';
const ARQUIVO = { id: id(9), nome: 'a.pdf', tipo: 'application/pdf', tamanho: 3 };

const unidade: RespostaDe<'unidadeObter'> = {
  id: UNIDADE,
  blocoId: null,
  blocoNome: null,
  numero: '101',
  rotulo: 'Bloco A · 101',
  tipo: 'apartamento',
  fracaoIdeal: '0.125000',
  areaM2: null,
  responsavelFinanceiroId: null,
  cedidaGarantidora: false,
  moradores: [],
};
const comunicado: RespostaDe<'comunicadoObter'> = {
  id: id(3),
  titulo: 'Obra na garagem',
  corpo: 'Das 8h às 17h.',
  publico: 'todos',
  fixado: false,
  agendadoPara: null,
  publicadoEm: EM,
  exigeConfirmacao: true,
  anexos: [],
  lido: false,
};
const area: RespostaDe<'areaCriar'> = {
  id: id(4),
  nome: 'Salão',
  descricao: null,
  antecedenciaMinimaHoras: 24,
  antecedenciaMaximaDias: 60,
  duracaoMaximaHoras: 6,
  limitePorUnidadeMes: 2,
  taxaCentavos: 123_456,
  aprovacaoManual: true,
  bloquearInadimplente: false,
  prazoCancelamentoHoras: 48,
  termoUso: 'Deixe limpo.',
  ativa: true,
};
const reserva: RespostaDe<'reservaCriar'> = {
  id: id(5),
  areaId: area.id,
  areaNome: 'Salão',
  unidadeId: UNIDADE,
  unidadeRotulo: 'Bloco A · 101',
  inicio: '2099-12-01T01:00:00.000Z',
  fim: '2099-12-01T03:00:00.000Z',
  status: 'pendente',
  taxaCentavos: 123_456,
  cobrancaId: null,
};
const ocorrencia: RespostaDe<'ocorrenciaObter'> = {
  id: id(6),
  categoria: 'Barulho',
  descricao: 'Festa',
  privada: true,
  status: 'aberta',
  autorNome: 'Júlia',
  fotos: [],
  mensagens: [],
  criadoEm: EM,
};
const documento: RespostaDe<'documentoObter'> = {
  id: id(7),
  titulo: 'Regimento',
  pasta: 'regimento',
  visibilidade: 'publica',
  versao: 2,
  hashSha256: 'a'.repeat(64),
  arquivo: ARQUIVO,
  assinado: false,
  criadoEm: EM,
};
const multa: RespostaDe<'multaCriar'> = {
  id: id(8),
  unidadeId: UNIDADE,
  tipo: 'multa',
  artigoRegimento: 'Art. 1',
  descricao: 'Barulho',
  valorCentavos: 10_000,
  status: 'em_defesa',
  prazoDefesa: '2099-12-01',
  defesa: 'Não fui eu',
  defesaAnexos: [],
  decisao: null,
  cobrancaId: null,
  criadoEm: EM,
};
const item: RespostaDe<'manutencaoCriar'> = {
  id: id(10),
  titulo: 'Elevador social',
  categoria: 'elevador',
  recorrencia: 'mensal',
  proximoVencimento: '2020-01-31',
  responsavel: 'Zelador',
  fornecedorId: null,
  ultimaExecucao: null,
};
const contrato: RespostaDe<'contratoCriar'> = {
  id: id(11),
  titulo: 'Limpeza',
  fornecedorId: null,
  inicio: '2026-01-01',
  fim: '2026-12-31',
  valorMensalCentavos: 123_456,
  status: 'vigente',
  documentoId: null,
};
const pagina = (...itens: unknown[]) => ({ corpo: { itens, proximoCursor: null } });

function abrir(
  caminho: string,
  rotas: Parameters<typeof fetchFalso>[0] = {},
  papel: PapelCondominio = 'sindico',
) {
  const fetch = fetchFalso({
    'GET /api/me': { corpo: criarMe({ membros: [membro(COND_A, 'Jardim', papel)] }) },
    'GET /api/unidades': pagina(unidade),
    [`GET /api/unidades/${UNIDADE}`]: { corpo: unidade },
    'GET /api/fornecedores': pagina(),
    'GET /api/blocos': pagina(),
    'GET /api/comunicados': pagina(comunicado),
    'GET /api/areas': pagina(area),
    'GET /api/reservas': pagina(reserva),
    'GET /api/ocorrencias': pagina(ocorrencia),
    'GET /api/documentos': pagina(documento),
    'GET /api/multas': pagina(multa),
    'GET /api/manutencao': pagina(item),
    'GET /api/contratos': pagina(contrato),
    'POST /api/arquivos': { corpo: { ...ARQUIVO, criadoEm: EM } },
    ...rotas,
  });
  renderizar(`/gestao/${caminho}`);
  const corpos = (chave: string) =>
    fetch.mock.calls
      .filter(([url, init]) => `${init?.method ?? 'GET'} ${String(url).split('?')[0]}` === chave)
      .map(([, init]) =>
        typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null,
      );
  return { corpos };
}

const clicar = async (nome: string) =>
  fireEvent.click(await screen.findByRole('button', { name: nome }));
const dialogo = () => within(screen.getByRole('dialog'));
const digitar = (rotulo: RegExp | string, valor: string) =>
  fireEvent.change(dialogo().getByLabelText(rotulo), { target: { value: valor } });
const confirmar = () => {
  const botao = dialogo().getByRole('button', { name: 'Confirmar' });
  fireEvent.click(botao);
  fireEvent.click(botao);
};

it('converte horários de São Paulo', () => {
  expect(new Date(deSaoPaulo('2026-11-30T22:00')).toISOString()).toBe('2026-12-01T01:00:00.000Z');
  expect(paraSaoPaulo('2026-12-01T01:00:00.000Z')).toBe('2026-11-30T22:00');
});

it.each([
  ['comunicados', 'Comunicados', 'Obra na garagem'],
  ['reservas', 'Reservas', 'Bloco A · 101'],
  ['ocorrencias', 'Ocorrências', 'Barulho'],
  ['documentos', 'Documentos', 'Regimento'],
  ['multas', 'Multas e advertências', 'Art. 1'],
  ['manutencao', 'Manutenção', 'Elevador social'],
  ['contratos', 'Contratos', 'Limpeza'],
])('/gestao/%s abre a tela com os dados', async (caminho, titulo, dado) => {
  abrir(caminho);
  expect(await screen.findByRole('heading', { level: 1, name: titulo })).toBeInTheDocument();
  expect((await screen.findAllByRole('cell', { name: dado })).length).toBeGreaterThan(0);
});

it.each<[string, PapelCondominio, string[], string[]]>([
  ['comunicados', 'conselheiro', ['Ler', 'Confirmar leitura'], ['Novo comunicado', 'Remover']],
  ['reservas', 'administrativo', ['Nova reserva', 'Aprovar'], ['Nova área', 'Termo de uso']],
  ['reservas', 'conselheiro', [], ['Nova reserva', 'Aprovar', 'Recusar', 'Editar']],
  ['ocorrencias', 'administrativo', ['Abrir'], ['Responder']],
  ['documentos', 'contador', ['Novo documento', 'Baixar'], ['Nova versão', 'Remover']],
  ['documentos', 'administrativo', ['Novo documento', 'Nova versão'], ['Remover']],
  ['multas', 'conselheiro', ['Ver'], ['Nova notificação', 'Manter', 'Cancelar']],
  ['manutencao', 'conselheiro', [], ['Novo item', 'Registrar execução', 'Editar']],
  ['contratos', 'conselheiro', [], ['Novo contrato', 'Editar']],
])('%s como %s: só as ações permitidas', async (caminho, papel, tem, naoTem) => {
  abrir(caminho, {}, papel);
  await screen.findAllByRole('cell');
  for (const nome of tem)
    expect((await screen.findAllByRole('button', { name: nome })).length).toBeGreaterThan(0);
  for (const nome of naoTem)
    expect(screen.queryByRole('button', { name: nome })).not.toBeInTheDocument();
});

describe('comunicados', () => {
  const ROTA = 'POST /api/comunicados';

  it('envia público, anexo e agendamento uma vez; se falhar, não reenvia o anexo', async () => {
    const { corpos } = abrir('comunicados', {
      [ROTA]: {
        status: 400,
        corpo: { erro: 'Confira os campos.', campos: { titulo: 'Título repetido.' } },
      },
    });
    await clicar('Novo comunicado');
    digitar('Título', 'Aviso');
    digitar('Texto', 'Linha 1\nLinha 2');
    digitar('Quem recebe', 'unidades');
    await screen.findByRole('option', { name: 'Bloco A · 101' });
    digitar('Unidades', UNIDADE);
    expect(dialogo().getByRole('button', { name: 'Remover Bloco A · 101' })).toBeInTheDocument();
    fireEvent.change(dialogo().getByLabelText(/Anexos/), {
      target: { files: [new File(['pdf'], 'a.pdf')] },
    });
    digitar(/Publicar em/, '2099-11-30T22:00');
    for (const vezes of [1, 2]) {
      confirmar();
      await waitFor(() => expect(corpos(ROTA)).toHaveLength(vezes));
      expect(await screen.findByText('Título repetido.')).toBeInTheDocument();
      await waitFor(() =>
        expect(dialogo().getByRole('button', { name: 'Confirmar' })).not.toBeDisabled(),
      );
    }
    expect(corpos('POST /api/arquivos')).toHaveLength(1);
    expect(corpos(ROTA)[0]).toEqual({
      titulo: 'Aviso',
      corpo: 'Linha 1\nLinha 2',
      publico: 'unidades',
      unidadeIds: [UNIDADE],
      anexoIds: [ARQUIVO.id],
      fixado: false,
      exigeConfirmacao: false,
      agendadoPara: '2099-11-30T22:00:00-03:00',
    });
  });

  it('o agendado pode ser editado sem mudar quem recebe; o publicado, não', async () => {
    const agendado = { ...comunicado, publicadoEm: null, agendadoPara: '2099-12-01T01:00:00.000Z' };
    const rota = `PATCH /api/comunicados/${comunicado.id}`;
    const { corpos } = abrir('comunicados', {
      'GET /api/comunicados': pagina(agendado),
      [rota]: { corpo: agendado },
    });
    expect(await screen.findByText(/Agendado para 30\/11\/(20)?99,? 22:00/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar leitura' })).not.toBeInTheDocument();
    await clicar('Editar');
    digitar('Texto', 'Novo texto');
    confirmar();
    await waitFor(() => expect(corpos(rota)).toHaveLength(1));
    expect(corpos(rota)[0]).toEqual({
      titulo: comunicado.titulo,
      corpo: 'Novo texto',
      agendadoPara: '2099-11-30T22:00:00-03:00',
    });
  });

  it('o publicado só pode ser fixado ou removido', async () => {
    const rota = `PATCH /api/comunicados/${comunicado.id}`;
    const { corpos } = abrir('comunicados', { [rota]: { corpo: comunicado } });
    await clicar('Fixar');
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument();
    confirmar();
    await waitFor(() => expect(corpos(rota)).toEqual([{ fixado: true }]));
  });
});

describe('reservas', () => {
  it('reserva no horário de São Paulo, mostrando taxa e termo', async () => {
    const rota = 'POST /api/reservas';
    const { corpos } = abrir('reservas', { [rota]: { corpo: reserva } });
    expect(await screen.findByText(/30\/11\/(20)?99,? 22:00/)).toBeInTheDocument();
    await clicar('Nova reserva');
    digitar('Área', area.id);
    expect(dialogo().getByText('Taxa: R$ 1.234,56')).toBeInTheDocument();
    expect(dialogo().getByText('Deixe limpo.')).toBeInTheDocument();
    await dialogo().findByRole('option', { name: 'Bloco A · 101' });
    digitar('Unidade', UNIDADE);
    digitar('Início', '2099-11-30T22:00');
    digitar('Fim', '2099-11-30T23:00');
    fireEvent.click(dialogo().getByRole('checkbox'));
    confirmar();
    await waitFor(() => expect(corpos(rota)).toHaveLength(1));
    expect(corpos(rota)[0]).toEqual({
      areaId: area.id,
      unidadeId: UNIDADE,
      inicio: '2099-11-30T22:00:00-03:00',
      fim: '2099-11-30T23:00:00-03:00',
      aceiteTermo: true,
      observacao: '',
    });
  });

  it('editar a área sem mudar nada envia os mesmos valores, em centavos', async () => {
    const rota = `PATCH /api/areas/${area.id}`;
    const { corpos } = abrir('reservas', { [rota]: { corpo: area } });
    await clicar('Editar');
    confirmar();
    await waitFor(() => expect(corpos(rota)).toHaveLength(1));
    const { id: _id, termoUso: _termo, ...igual } = area;
    expect(corpos(rota)[0]).toEqual({ ...igual, descricao: '' });
  });

  it('avisa que a taxa já cobrada continua na cobrança', async () => {
    abrir('reservas', {
      'GET /api/reservas': pagina({ ...reserva, status: 'aprovada', cobrancaId: id(12) }),
    });
    await clicar('Cancelar');
    expect(dialogo().getByText(/A taxa já está em uma cobrança/)).toBeInTheDocument();
  });
});

it('ocorrência: oferece só a próxima situação válida', async () => {
  const rota = `POST /api/ocorrencias/${ocorrencia.id}/mensagens`;
  const { corpos } = abrir('ocorrencias', { [rota]: { corpo: ocorrencia } });
  await clicar('Responder');
  const opcoes = within(dialogo().getByLabelText(/Mudar a situação/)).getAllByRole('option');
  expect(opcoes.map((o) => o.textContent)).toEqual(['Manter: Aberta', 'Em andamento']);
  digitar('Resposta', 'Vamos ver');
  digitar(/Mudar a situação/, 'em_andamento');
  confirmar();
  await waitFor(() =>
    expect(corpos(rota)).toEqual([{ texto: 'Vamos ver', novoStatus: 'em_andamento' }]),
  );
});

describe('documentos', () => {
  it('a nova versão fica na mesma pasta e aponta para a atual', async () => {
    const rota = 'POST /api/documentos';
    const { corpos } = abrir('documentos', { [rota]: { corpo: documento } });
    await clicar('Nova versão');
    fireEvent.change(dialogo().getByLabelText('Arquivo'), {
      target: { files: [new File(['pdf'], 'b.pdf')] },
    });
    confirmar();
    await waitFor(() => expect(corpos(rota)).toHaveLength(1));
    expect(corpos(rota)[0]).toEqual({
      titulo: 'Regimento',
      visibilidade: 'publica',
      arquivoId: ARQUIVO.id,
      pasta: 'regimento',
      versaoDe: documento.id,
    });
  });

  it('o assinado não pode ser removido', async () => {
    abrir('documentos', { 'GET /api/documentos': pagina({ ...documento, assinado: true }) });
    await screen.findByRole('button', { name: 'Baixar' });
    expect(screen.queryByRole('button', { name: 'Remover' })).not.toBeInTheDocument();
  });

  it('o contador só publica em pastas fiscais', async () => {
    abrir('documentos', {}, 'contador');
    await clicar('Novo documento');
    const opcoes = within(dialogo().getByLabelText('Pasta')).getAllByRole('option');
    expect(opcoes.map((o) => o.textContent)).toEqual([
      'Selecione',
      'Prestações de contas',
      'Outros',
    ]);
  });
});

describe('multas', () => {
  const ROTA = 'POST /api/multas';

  it('o modelo precisa ser completado antes do envio, e o valor vai em centavos', async () => {
    const { corpos } = abrir('multas', { [ROTA]: { corpo: multa } });
    await clicar('Nova notificação');
    await dialogo().findByRole('option', { name: 'Bloco A · 101' });
    digitar('Unidade', UNIDADE);
    expect(dialogo().queryByLabelText('Valor')).not.toBeInTheDocument();
    digitar('Tipo', 'multa');
    digitar(/^Modelo/, 'Barulho');
    digitar('Artigo do regimento', 'Art. 12');
    digitar('Valor', '1.234,56');
    confirmar();
    expect(await screen.findAllByText(/Complete os trechos entre colchetes/)).toHaveLength(2);
    expect(corpos(ROTA)).toHaveLength(0);
    digitar('Descrição', 'Barulho no dia 20/11.');
    await waitFor(() =>
      expect(dialogo().getByRole('button', { name: 'Confirmar' })).not.toBeDisabled(),
    );
    confirmar();
    await waitFor(() => expect(corpos(ROTA)).toHaveLength(1));
    expect(corpos(ROTA)[0]).toEqual({
      unidadeId: UNIDADE,
      tipo: 'multa',
      artigoRegimento: 'Art. 12',
      descricao: 'Barulho no dia 20/11.',
      valorCentavos: 123_456,
      prazoDefesaDias: 15,
      modelo: 'Barulho',
    });
  });

  it('com defesa, dá para manter mesmo dentro do prazo', async () => {
    const rota = `POST /api/multas/${multa.id}/decidir`;
    const { corpos } = abrir('multas', { [rota]: { corpo: multa } });
    await clicar('Manter');
    digitar('Justificativa', 'Conforme o regimento');
    confirmar();
    await waitFor(() =>
      expect(corpos(rota)).toEqual([{ manter: true, justificativa: 'Conforme o regimento' }]),
    );
  });

  it('dentro do prazo e sem defesa, "Manter" não aparece', async () => {
    abrir('multas', { 'GET /api/multas': pagina({ ...multa, status: 'notificada' }) });
    expect(await screen.findByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manter' })).not.toBeInTheDocument();
  });
});

describe('manutenção e contratos', () => {
  it('mostra o vencido, limpa o campo apagado e leva à cotação', async () => {
    const rota = `PATCH /api/manutencao/${item.id}`;
    const { corpos } = abrir('manutencao', { [rota]: { corpo: item } });
    expect(await screen.findByRole('cell', { name: 'Vencida' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pedir cotação' })).toHaveAttribute(
      'href',
      `/gestao/cotacoes?manutencao=${item.id}`,
    );
    await clicar('Editar');
    digitar(/Responsável/, '');
    confirmar();
    await waitFor(() => expect(corpos(rota)).toHaveLength(1));
    expect(corpos(rota)[0]).toEqual({
      titulo: item.titulo,
      categoria: 'elevador',
      recorrencia: 'mensal',
      proximoVencimento: '2020-01-31',
      responsavel: '',
      fornecedorId: null,
    });
  });

  it('editar o contrato mantém o valor e o alerta, e apagar o fim o remove', async () => {
    const rota = `PATCH /api/contratos/${contrato.id}`;
    const { corpos } = abrir('contratos', { [rota]: { corpo: contrato } });
    await clicar('Editar');
    digitar(/^Fim/, '');
    confirmar();
    await waitFor(() => expect(corpos(rota)).toHaveLength(1));
    expect(corpos(rota)[0]).toEqual({
      titulo: 'Limpeza',
      fornecedorId: null,
      inicio: '2026-01-01',
      fim: null,
      valorMensalCentavos: 123_456,
    });
  });
});
