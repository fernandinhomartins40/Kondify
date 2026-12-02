/** Assembleia do morador: voto, presença, fala, procuração, ata e app nativo. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assembleia, Item } from '../gestao/assembleias/rotulos';
import { COND_A, cabecalhos, criarMe, membro } from '../test/utilitarios';
import {
  ACESSIVEL,
  EM,
  MINHA,
  SEM_REDE,
  abrir as abrirRota,
  clicar,
  clicarDuasVezes,
  conferirAcessibilidade,
  enviarDuasVezes,
  id,
  preencher,
} from './ajudaTeste';

const plataforma = vi.hoisted(() => ({ app: false }));
vi.mock('../nativo/plataforma', async (original) => ({
  ...(await original<object>()),
  get EH_APP() {
    return plataforma.app;
  },
}));

const A = id(1);
const ITEM = id(3);
const RAIZ = `/api/assembleias/${A}`;
const VOTAR = `POST ${RAIZ}/itens/${ITEM}/votar`;

const item: Item = {
  id: ITEM,
  ordem: 1,
  titulo: 'Aprovar a pintura',
  descricao: null,
  quorum: 'maioria_simples',
  secreto: false,
  opcoes: ['sim', 'nao', 'abstencao'],
  status: 'aberto',
  encerraEm: null,
  resultado: null,
  meuVoto: null,
};
const base: Assembleia = {
  id: A,
  tipo: 'AGE',
  titulo: 'Pintura da fachada',
  dataHora: EM,
  modalidade: 'virtual',
  status: 'em_votacao',
  instrucoes: 'Entre 10 minutos antes.',
  linkVideo: 'https://meet.jit.si/kondify',
  convocadaEm: EM,
  encerraEm: null,
  itens: [item],
  anexos: [],
  ataDocumentoId: null,
};
const voto = (opcao: string, unidadeId = MINHA) => ({
  corpo: { itemId: ITEM, unidadeId, opcao, comprovante: null, em: EM },
});

const abrir = (assembleia: Partial<Assembleia> = {}, rotas: Parameters<typeof abrirRota>[1] = {}) =>
  abrirRota(`/m/assembleias/${A}`, {
    [`GET ${RAIZ}`]: { corpo: { ...base, ...assembleia } },
    [`GET ${RAIZ}/presencas`]: { corpo: { itens: [] } },
    [`GET ${RAIZ}/fala`]: { corpo: { itens: [] } },
    [`GET ${RAIZ}/procuracoes`]: { corpo: { itens: [] } },
    [`GET ${RAIZ}/eventos`]: { status: 404 },
    ...rotas,
  });

const comoInquilino = {
  'GET /api/me': {
    corpo: criarMe({
      membros: [{ ...membro(COND_A, 'Jardim', 'morador'), subtipo: 'inquilino' as const }],
    }),
  },
};

beforeEach(() => {
  plataforma.app = false;
});
afterEach(() => {
  plataforma.app = false;
});

describe('edital', () => {
  it('mostra os anexos do edital para baixar', async () => {
    abrir({ anexos: [{ id: id(9), nome: 'orcamento.pdf', tipo: 'application/pdf', tamanho: 10 }] });
    expect(await screen.findByText('Anexos do edital')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'orcamento.pdf' })).toBeInTheDocument();
  });
});

describe('voto', () => {
  it('toque duplo vota uma vez, e só o que o servidor confirmou aparece', async () => {
    let meuVoto: string | null = null;
    const { corpos } = abrir(
      {},
      {
        [`GET ${RAIZ}`]: () => ({ corpo: { ...base, itens: [{ ...item, meuVoto }] } }),
        [VOTAR]: () => {
          meuVoto = 'sim';
          return voto('sim');
        },
      },
    );
    preencherVoto(await screen.findByLabelText('Voto de A-101'));
    expect(screen.queryByText(/Voto registrado/)).not.toBeInTheDocument();
    await clicarDuasVezes('Confirmar voto');
    expect(await screen.findByText('Voto registrado de A-101: Sim')).toBeInTheDocument();
    expect(corpos(VOTAR)).toEqual([{ unidadeId: MINHA, opcao: 'sim' }]);
    expect(screen.getByLabelText('Trocar o voto de A-101')).toBeInTheDocument();
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it('inadimplente vê o texto do PRD com o link das cobranças', async () => {
    abrir({}, { [VOTAR]: { status: 403, corpo: { erro: 'x', codigo: 'voto_bloqueado' } } });
    preencherVoto(await screen.findByLabelText('Voto de A-101'));
    await clicar('Confirmar voto');
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent(
      'Sua unidade tem cobranças em aberto. Pela convenção, o voto fica liberado depois da regularização. Ver cobranças.',
    );
    expect(within(alerta).getByRole('link', { name: 'Ver cobranças.' })).toHaveAttribute(
      'href',
      '/m/cobrancas',
    );
    expect(screen.queryByText(/Voto registrado/)).not.toBeInTheDocument();
  });

  it('sem conexão, não diz que votou', async () => {
    abrir({}, { [VOTAR]: SEM_REDE });
    preencherVoto(await screen.findByLabelText('Voto de A-101'));
    await clicar('Confirmar voto');
    expect(await screen.findByText(/Sem conexão/)).toBeInTheDocument();
    expect(screen.queryByText(/Voto registrado/)).not.toBeInTheDocument();
  });

  it('voto secreto: só o aviso, sem formulário nem voto simulado', async () => {
    const { corpos } = abrir({ itens: [{ ...item, secreto: true }] });
    expect(await screen.findByText(/O voto secreto está desativado/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirmar voto' })).not.toBeInTheDocument();
    expect(corpos(VOTAR)).toEqual([]);
  });

  it('com duas unidades, cada voto é da unidade escolhida e não passa para a outra', async () => {
    const outra = { ...membro(COND_A, 'Jardim', 'morador'), unidadeId: id(8), unidadeRotulo: 'B' };
    const { corpos } = abrir(
      { itens: [{ ...item, meuVoto: 'nao' }] },
      {
        'GET /api/me': {
          corpo: criarMe({ membros: [membro(COND_A, 'Jardim', 'morador'), outra] }),
        },
        [VOTAR]: voto('sim', id(8)),
      },
    );
    await screen.findByLabelText('Voto de A-101');
    // `meuVoto` não diz de qual unidade é.
    expect(screen.queryByText(/Voto registrado/)).not.toBeInTheDocument();
    preencher('Unidade', id(8));
    preencherVoto(await screen.findByLabelText('Voto de B'));
    await clicar('Confirmar voto');
    expect(await screen.findByText('Voto registrado de B: Sim')).toBeInTheDocument();
    expect(corpos(VOTAR)).toEqual([{ unidadeId: id(8), opcao: 'sim' }]);
    preencher('Unidade', MINHA);
    expect(await screen.findByLabelText('Voto de A-101')).toBeInTheDocument();
    expect(screen.queryByText(/Voto registrado de/)).not.toBeInTheDocument();
  });

  it('inquilino não vota nem registra presença sem procuração válida', async () => {
    abrir({}, comoInquilino);
    expect(await screen.findByText(/Só o proprietário, ou quem tem procuração/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirmar voto' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Registrar presença/ })).toBeNull();
  });
});

function preencherVoto(campo: HTMLElement) {
  fireEvent.change(campo, { target: { value: 'sim' } });
}

describe('sessão', () => {
  it('registra a presença e pede a fala uma vez', async () => {
    const presenca = { unidadeId: MINHA, unidadeRotulo: 'A-101', nome: 'Ana', peso: '1', em: EM };
    const fala = { id: id(20), nome: 'Ana Souza', status: 'aguardando', em: EM };
    let presente = false;
    let naFila = false;
    const { corpos, fetch } = abrir(
      {},
      {
        [`GET ${RAIZ}/presencas`]: () => ({ corpo: { itens: presente ? [presenca] : [] } }),
        [`POST ${RAIZ}/presenca`]: () => {
          presente = true;
          return { corpo: presenca };
        },
        [`GET ${RAIZ}/fala`]: () => ({ corpo: { itens: naFila ? [fala] : [] } }),
        [`POST ${RAIZ}/fala`]: () => {
          naFila = true;
          return { corpo: fala };
        },
      },
    );
    await clicarDuasVezes('Registrar presença de A-101');
    expect(await screen.findByText('Presença registrada: A-101.')).toBeInTheDocument();
    expect(corpos(`POST ${RAIZ}/presenca`)).toEqual([{ unidadeId: MINHA }]);
    await clicarDuasVezes('Pedir a palavra');
    expect(await screen.findByText('Você está na fila.')).toBeInTheDocument();
    expect(corpos(`POST ${RAIZ}/fala`)).toHaveLength(1);
    // Tempo real por fetch, com o cabeçalho do condomínio.
    const eventos = fetch.mock.calls.find(([u]) => String(u).endsWith('/eventos'));
    expect(cabecalhos(eventos?.[1])['x-condominio']).toBe(COND_A);
    expect(screen.getByRole('log', { name: 'Mensagens' })).toBeInTheDocument();
  });

  it('no app nativo, não abre a conexão contínua nem mostra o chat', async () => {
    plataforma.app = true;
    const { fetch } = abrir();
    expect(await screen.findByText('A tela se atualiza a cada 5 segundos.')).toBeInTheDocument();
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/eventos'))).toBe(false);
  });

  it('antes da sessão, mostra o edital sem formulário de voto', async () => {
    abrir({ status: 'convocada', itens: [{ ...item, status: 'pendente' }] });
    expect(await screen.findByText('Entre 10 minutos antes.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Abrir o vídeo/ })).toHaveAttribute(
      'href',
      'https://meet.jit.si/kondify',
    );
    expect(screen.queryByRole('button', { name: 'Confirmar voto' })).not.toBeInTheDocument();
  });

  it('não vira link o vídeo que não é https', async () => {
    abrir({ linkVideo: 'javascript:alert(1)' });
    expect(await screen.findByText('Entre 10 minutos antes.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Abrir o vídeo/ })).not.toBeInTheDocument();
  });
});

describe('procurações', () => {
  const procuracao = {
    id: id(30),
    unidadeId: MINHA,
    outorganteNome: 'Ana Souza',
    procuradorNome: 'Rui',
    tipo: 'pdf',
    status: 'valida',
  };

  it('o proprietário revoga a dele, e as de terceiros não aparecem', async () => {
    const rota = `DELETE ${RAIZ}/procuracoes/${procuracao.id}`;
    const { corpos } = abrir(
      { status: 'convocada' },
      {
        [`GET ${RAIZ}/procuracoes`]: {
          corpo: {
            itens: [
              procuracao,
              { ...procuracao, id: id(31), outorganteNome: 'Fulano', procuradorNome: 'Beltrano' },
            ],
          },
        },
        [rota]: { status: 204 },
      },
    );
    expect(await screen.findByText(/De Ana Souza para Rui/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Fulano|Beltrano/);
    await clicar('Revogar');
    enviarDuasVezes();
    expect(await screen.findByText('Procuração revogada.')).toBeInTheDocument();
    expect(corpos(rota)).toHaveLength(1);
  });

  it('o inquilino envia o PDF da própria unidade', async () => {
    const rota = `POST ${RAIZ}/procuracoes`;
    const { corpos } = abrir(
      { status: 'convocada' },
      {
        ...comoInquilino,
        'POST /api/arquivos': {
          corpo: { id: id(40), nome: 'p.pdf', tipo: 'application/pdf', tamanho: 3, criadoEm: EM },
        },
        [rota]: { corpo: { ...procuracao, status: 'pendente' } },
      },
    );
    await clicar('Enviar procuração de A-101');
    const campo = screen.getByLabelText('PDF da procuração');
    fireEvent.change(campo, {
      target: { files: [new File(['%PDF-'], 'p.pdf', { type: 'application/pdf' })] },
    });
    enviarDuasVezes();
    expect(await screen.findByText(/Procuração enviada/)).toBeInTheDocument();
    expect(corpos(rota)).toEqual([{ unidadeId: MINHA, tipo: 'pdf', arquivoId: id(40) }]);
  });

  it('o inquilino com procuração válida vota pela unidade', async () => {
    const { corpos } = abrir(
      {},
      {
        ...comoInquilino,
        [`GET ${RAIZ}/procuracoes`]: {
          corpo: {
            itens: [{ ...procuracao, outorganteNome: 'Dona', procuradorNome: 'Ana Souza' }],
          },
        },
        [VOTAR]: voto('sim'),
      },
    );
    preencherVoto(await screen.findByLabelText('Voto de A-101'));
    await clicar('Confirmar voto');
    await waitFor(() => expect(corpos(VOTAR)).toEqual([{ unidadeId: MINHA, opcao: 'sim' }]));
  });
});

describe('ata', () => {
  const ata = {
    conteudo: '# Ata\nTexto da ata',
    documentoId: id(50),
    hashSha256: 'a'.repeat(64),
    signatariosPendentes: ['Ana Souza'],
  };

  it('o signatário lê a ata e assina com o código', async () => {
    const codigo = `POST /api/documentos/${ata.documentoId}/assinar/codigo`;
    abrir(
      { status: 'ata_em_assinatura' },
      {
        [`GET ${RAIZ}/ata`]: { corpo: ata },
        [codigo]: { corpo: { enviadoPara: 'a***@kondify.test', expiraEm: EM } },
      },
    );
    expect(await screen.findByText('Texto da ata')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Voltar para a edição/ })).toBeNull();
    await clicar('Receber o código para assinar');
    expect(await screen.findByText(/Ele vale por 10 minutos/)).toBeInTheDocument();
  });

  it('assinada por todos, aponta para os documentos do morador', async () => {
    abrir(
      { status: 'concluida' },
      { [`GET ${RAIZ}/ata`]: { corpo: { ...ata, signatariosPendentes: [] } } },
    );
    const aviso = (await screen.findByText(/Assinada por todos/)).closest('p')!;
    expect(within(aviso).getByRole('link')).toHaveAttribute('href', '/m/documentos');
  });

  it('em redação, não pede o rascunho', async () => {
    const { fetch } = abrir({ status: 'ata_em_redacao' });
    expect(await screen.findByText('A gestão está escrevendo a ata.')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/ata'))).toBe(false);
  });
});
