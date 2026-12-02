/** Telas de assembleia, tempo real, ata, assinatura e verificação pública. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { PapelCondominio } from '@kondify/shared';
import {
  COND_A,
  cabecalhos,
  criarMe,
  fetchFalso,
  membro,
  renderizar,
} from '../../test/utilitarios';
import { lerEventos } from './eventos';
import { decisao, lerPercentual, paraCampo, paraIso, type Assembleia, type Item } from './rotulos';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = id(1);
const DOC = id(2);
const HASH = 'a'.repeat(64);

const item: Item = {
  id: id(3),
  ordem: 1,
  titulo: 'Aprovar a pintura',
  descricao: null,
  quorum: 'maioria_simples',
  secreto: false,
  opcoes: ['sim', 'nao', 'abstencao'],
  status: 'pendente',
  encerraEm: null,
  resultado: null,
  meuVoto: null,
};
const base: Assembleia = {
  id: A,
  tipo: 'AGE',
  titulo: 'Pintura da fachada',
  dataHora: '2026-12-01T22:00:00.000Z',
  modalidade: 'virtual',
  status: 'rascunho',
  instrucoes: null,
  linkVideo: null,
  convocadaEm: null,
  encerraEm: null,
  itens: [item],
  anexos: [],
  ataDocumentoId: null,
};
const EM = '2026-11-20T15:00:00.000Z';
const ata = {
  conteudo: '# Ata\nTexto',
  documentoId: null as string | null,
  hashSha256: null as string | null,
  signatariosPendentes: [] as string[],
};

type Rotas = Parameters<typeof fetchFalso>[0];

function abrir(
  caminho: string,
  assembleia: Partial<Assembleia>,
  rotas: Rotas = {},
  papel: PapelCondominio = 'sindico',
) {
  const raiz = `/api/assembleias/${A}`;
  const fetch = fetchFalso({
    'GET /api/me': { corpo: criarMe({ membros: [membro(COND_A, 'Jardim', papel)] }) },
    'GET /api/assembleias': {
      corpo: { itens: [{ ...base, ...assembleia }], proximoCursor: null },
    },
    [`GET ${raiz}`]: { corpo: { ...base, ...assembleia } },
    [`GET ${raiz}/presencas`]: { corpo: { itens: [] } },
    [`GET ${raiz}/fala`]: { corpo: { itens: [] } },
    [`GET ${raiz}/procuracoes`]: { corpo: { itens: [] } },
    ...rotas,
  });
  renderizar(`/gestao/assembleias${caminho}`);
  const corpos = (chave: string) =>
    fetch.mock.calls
      .filter(([url, init]) => `${init?.method ?? 'GET'} ${String(url).split('?')[0]}` === chave)
      .map(
        ([, init]) => (typeof init?.body === 'string' ? JSON.parse(init.body) : null) as unknown,
      );
  return { fetch, corpos, raiz };
}

const clicar = async (nome: string) =>
  fireEvent.click(await screen.findByRole('button', { name: nome }));
const preencher = (rotulo: RegExp | string, valor: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });
const confirmar = () =>
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirmar' }));

describe('conversões', () => {
  it('percentual vira pontos-base sem float, e as datas ficam no fuso de São Paulo', () => {
    expect(['66,67', '75', '100', '0.01', '33,3 %'].map(lerPercentual)).toEqual([
      6667, 7500, 10_000, 1, 3330,
    ]);
    expect(['0', '100,01', '', 'abc', '1,234'].map(lerPercentual)).toEqual(Array(5).fill(null));
    expect(paraIso('2026-12-01T19:00')).toBe('2026-12-01T19:00:00-03:00');
    expect(paraCampo('2026-12-02T01:30:00.000Z')).toBe('2026-12-01T22:30');
    expect(paraCampo(null)).toBe('');
  });

  it('mostra a decisão que veio do servidor', () => {
    const resultado = {
      pesoTotalVotante: '12.000000',
      porOpcao: [
        { opcao: 'Azul', peso: '9.000000', votos: 9 },
        { opcao: 'Verde', peso: '10.000000', votos: 10 },
        { opcao: 'abstencao', peso: '20.000000', votos: 20 },
      ],
      abstencoes: 20,
      quorumAtingido: true,
      aprovado: true,
    };
    const opcoes = ['Azul', 'Verde', 'abstencao'];
    expect(decisao({ ...item, opcoes, resultado })).toBe('Opção escolhida: Verde');
    expect(decisao({ ...item, opcoes, resultado: { ...resultado, aprovado: false } })).toBe(
      'Nenhuma opção atingiu o quórum',
    );
    expect(decisao({ ...item, resultado })).toBe('Aprovado');
  });

  it('lê eventos quebrados no meio e ignora ping e lixo', () => {
    const um = `data: ${JSON.stringify({ tipo: 'status', status: 'aberta' })}\n\n`;
    const r = lerEventos(`${um}: ping\n\ndata: {x\n\ndata: {"tipo":"outro"}\n\n${um.slice(0, 20)}`);
    expect(r).toEqual({ eventos: [{ tipo: 'status', status: 'aberta' }], resto: um.slice(0, 20) });
    expect(lerEventos(r.resto + um.slice(20)).eventos).toHaveLength(1);
  });
});

describe('edital', () => {
  it('só a gestão cria', async () => {
    abrir('', { status: 'convocada' }, {}, 'conselheiro');
    expect(await screen.findByRole('link', { name: /Pintura da fachada/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Nova assembleia' })).not.toBeInTheDocument();
  });

  it('mostra os erros e envia as datas em São Paulo, as opções e a confirmação legal', async () => {
    const { corpos } = abrir('/nova', {}, { 'POST /api/assembleias': { corpo: base } });
    await clicar('Criar rascunho');
    expect(await screen.findByText('Informe a data e a hora.')).toBeInTheDocument();
    expect(
      screen.getByText('Confirme os requisitos da assembleia eletrônica.'),
    ).toBeInTheDocument();
    expect(corpos('POST /api/assembleias')).toEqual([]);

    preencher('Título', 'Pintura');
    preencher('Início', '2026-12-01T19:00');
    preencher('O que será votado', 'Cor');
    preencher('Quórum', 'personalizado');
    preencher('Percentual do condomínio', '66,67');
    preencher(/^Opções de voto/, 'Azul\n\nVerde ');
    fireEvent.click(screen.getByLabelText(/confirmo estes requisitos/));
    await clicar('Criar rascunho');
    await waitFor(() => expect(corpos('POST /api/assembleias')).toHaveLength(1));
    expect(corpos('POST /api/assembleias')[0]).toEqual({
      tipo: 'AGE',
      titulo: 'Pintura',
      modalidade: 'virtual',
      dataHora: '2026-12-01T19:00:00-03:00',
      confirmouRequisitosLegais: true,
      anexoIds: [],
      pauta: [
        {
          titulo: 'Cor',
          quorum: 'personalizado',
          quorumPersonalizadoPontosBase: 6667,
          secreto: false,
          opcoes: ['Azul', 'Verde'],
        },
      ],
    });
    await waitFor(() =>
      expect(screen.getByTestId('local')).toHaveTextContent(`/gestao/assembleias/${A}`),
    );
  });

  it('convocar pede confirmação e mostra o erro do servidor', async () => {
    const { corpos, raiz } = abrir(
      `/${A}`,
      {},
      {
        [`POST /api/assembleias/${A}/convocar`]: {
          status: 409,
          corpo: { erro: 'O edital precisa sair antes.', codigo: 'estado_invalido' },
        },
      },
    );
    await clicar('Convocar');
    expect(corpos(`POST ${raiz}/convocar`)).toEqual([]);
    confirmar();
    expect(await screen.findByText('O edital precisa sair antes.')).toBeInTheDocument();
  });
});

describe('sessão ao vivo', () => {
  it('recebe os eventos, atualiza a tela e mostra o chat como texto', async () => {
    let enviar!: (e: unknown) => void;
    const corrente = new ReadableStream({
      start(c) {
        enviar = (e) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
      },
    });
    const { fetch, corpos, raiz } = abrir(`/${A}`, { status: 'em_votacao', convocadaEm: EM });
    const falso = fetch.getMockImplementation()!;
    const conexoes: RequestInit[] = [];
    fetch.mockImplementation(async (url, init) => {
      if (!String(url).endsWith('/eventos')) return falso(url, init);
      conexoes.push(init!);
      return new Response(corrente);
    });

    expect(await screen.findByText('Atualização em tempo real.')).toBeInTheDocument();
    expect(cabecalhos(conexoes[0])['x-condominio']).toBe(COND_A);
    await screen.findByText('Nenhuma presença registrada.');
    const antes = corpos(`GET ${raiz}/presencas`).length;
    enviar({ tipo: 'presenca', presentes: 1, pesoPresente: '0.125000' });
    await waitFor(() => expect(corpos(`GET ${raiz}/presencas`)).toHaveLength(antes + 1));

    const mensagem = { tipo: 'chat', id: id(9), autor: 'Júlia', texto: '<b>Oi</b>', em: EM };
    enviar(mensagem);
    enviar(mensagem);
    expect(await screen.findByText(/<b>Oi<\/b>/)).toBeInTheDocument();
    expect(screen.getAllByText('Júlia')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Abrir votação' })).toBeInTheDocument();
    expect(conexoes).toHaveLength(1);
  });

  it('sem permissão de gestão, não há botões de condução, e sem conexão a tela avisa', async () => {
    abrir(
      `/${A}`,
      { status: 'em_votacao', convocadaEm: EM, itens: [{ ...item, status: 'aberto' }] },
      {
        [`GET /api/assembleias/${A}/fala`]: {
          corpo: { itens: [{ id: id(5), nome: 'Júlia', status: 'aguardando', em: EM }] },
        },
      },
      'conselheiro',
    );
    expect(await screen.findByText('Júlia')).toBeInTheDocument();
    expect(screen.getByText(/Sem tempo real/)).toBeInTheDocument();
    for (const nome of ['Encerrar votação', 'Encerrar assembleia', 'Dar a palavra'])
      expect(screen.queryByRole('button', { name: nome })).not.toBeInTheDocument();
  });
});

describe('ata e assinatura', () => {
  it('só finaliza com o rascunho salvo e pelo menos duas pessoas', async () => {
    const pessoa = (n: number, nome: string) => ({
      id: id(n),
      usuarioId: id(n + 100),
      nome,
      email: `${n}@kondify.test`,
      papel: 'morador',
      subtipo: 'proprietario',
      unidadeId: id(50),
      unidadeRotulo: '101',
      ativo: true,
      totpAtivo: false,
      criadoEm: EM,
    });
    const { corpos, raiz } = abrir(
      `/${A}`,
      { status: 'ata_em_redacao', convocadaEm: EM },
      {
        [`GET /api/assembleias/${A}/ata`]: { corpo: ata },
        [`POST /api/assembleias/${A}/ata/finalizar`]: { corpo: ata },
        'GET /api/membros': {
          corpo: { itens: [pessoa(20, 'Ana'), pessoa(21, 'Beto')], proximoCursor: null },
        },
      },
    );
    fireEvent.click(await screen.findByLabelText('Ana'));
    expect(screen.getByText('Escolha pelo menos o presidente e o secretário.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Beto'));
    await clicar('Gerar PDF e pedir 2 assinaturas');
    confirmar();
    await waitFor(() =>
      expect(corpos(`POST ${raiz}/ata/finalizar`)).toEqual([
        { signatarioUsuarioIds: [id(120), id(121)] },
      ]),
    );

    preencher('Texto da ata', 'mudou');
    expect(screen.getByText(/Salve o rascunho para escolher/)).toBeInTheDocument();
    expect(screen.queryByText('Quem assina')).not.toBeInTheDocument();
  });

  it('assina com o código, o aceite e o hash mostrado na tela', async () => {
    const { corpos } = abrir(
      `/${A}`,
      { status: 'ata_em_assinatura', convocadaEm: EM, ataDocumentoId: DOC },
      {
        [`GET /api/assembleias/${A}/ata`]: {
          corpo: {
            ...ata,
            documentoId: DOC,
            hashSha256: HASH,
            signatariosPendentes: ['Ana Souza', 'Beto'],
          },
        },
        [`POST /api/documentos/${DOC}/assinar/codigo`]: {
          corpo: { enviadoPara: 'an***@kondify.test', expiraEm: EM },
        },
        [`POST /api/documentos/${DOC}/assinar`]: {
          corpo: {
            id: id(7),
            documentoId: DOC,
            codigoVerificacao: 'AAAA-BBBB-CCCC-DDDD',
            assinadoEm: EM,
          },
        },
      },
    );
    await clicar('Receber o código para assinar');
    expect(
      await screen.findByText(/Enviamos um código de 6 dígitos para seu e-mail/),
    ).toBeInTheDocument();
    preencher('Código', '123456');
    await clicar('Assinar');
    expect(screen.getByText('Confirme que leu e concorda com o documento.')).toBeInTheDocument();
    expect(corpos(`POST /api/documentos/${DOC}/assinar`)).toEqual([]);
    fireEvent.click(screen.getByLabelText(/Li e concordo com o documento de hash/));
    await clicar('Assinar');
    await waitFor(() =>
      expect(corpos(`POST /api/documentos/${DOC}/assinar`)).toEqual([
        { codigo: '123456', hashSha256: HASH, aceite: true },
      ]),
    );
  });

  it('quem não é signatário não vê a assinatura', async () => {
    abrir(
      `/${A}`,
      { status: 'ata_em_assinatura', convocadaEm: EM, ataDocumentoId: DOC },
      {
        [`GET /api/assembleias/${A}/ata`]: {
          corpo: {
            ...ata,
            documentoId: DOC,
            hashSha256: HASH,
            signatariosPendentes: ['Beto'],
          },
        },
      },
    );
    expect(await screen.findByText('Beto')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Assinar' })).not.toBeInTheDocument();
  });
});

describe('verificação pública', () => {
  const CODIGO = 'AAAA-BBBB-CCCC-DDDD';
  const verificacao = (extra = {}) => ({
    valido: true,
    titulo: 'Ata da AGE',
    hashSha256: createHash('sha256').update('%PDF-original').digest('hex'),
    condominio: 'Jardim',
    signatarios: [
      {
        nome: 'Júlia',
        cpfMascarado: '***.982.247-**',
        assinadoEm: EM,
        metodo: 'codigo_email',
      },
    ],
    ...extra,
  });
  const ver = (corpo: unknown, status = 200) =>
    fetchFalso({ [`GET /api/verificar/${CODIGO}`]: { corpo, status } });

  it('documento válido, sem login, e compara o PDF sem enviá-lo', async () => {
    const fetch = ver(verificacao());
    renderizar(`/verificar/${CODIGO.toLowerCase()}`);
    expect(await screen.findByText('Documento válido')).toBeInTheDocument();
    expect(screen.getByText('***.982.247-**')).toBeInTheDocument();
    const escolher = (texto: string) => {
      const arquivo = new File([texto], 'a.pdf');
      // O jsdom não tem File.arrayBuffer.
      arquivo.arrayBuffer = async () => new TextEncoder().encode(texto).buffer as ArrayBuffer;
      fireEvent.change(screen.getByLabelText('PDF para comparar'), {
        target: { files: [arquivo] },
      });
    };
    escolher('%PDF-original');
    expect(await screen.findByText(/é igual ao documento assinado/)).toBeInTheDocument();
    escolher('%PDF-alterado');
    expect(await screen.findByText(/é diferente do documento assinado/)).toBeInTheDocument();
    expect(fetch.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('alterado ou incompleto nunca aparece como válido', async () => {
    ver(verificacao({ valido: false }));
    renderizar(`/verificar/${CODIGO}`);
    expect(await screen.findByText('Documento não validado')).toBeInTheDocument();
    expect(screen.queryByText('Documento válido')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('PDF para comparar')).not.toBeInTheDocument();
  });

  it('código desconhecido mostra a mensagem da API', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ver({ erro: 'Nenhum documento foi encontrado.', codigo: 'nao_encontrado' }, 404);
    renderizar(`/verificar/${CODIGO}`);
    expect(await screen.findByText('Nenhum documento foi encontrado.')).toBeInTheDocument();
  });
});
