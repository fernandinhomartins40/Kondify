/** Portaria: toque duplo, falta de conexão, QR e nada financeiro. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RespostaDe } from '../api/tipos';
import {
  ACESSIVEL,
  EM,
  SEM_REDE,
  abrir as abrirRota,
  clicar,
  clicarDuasVezes,
  conferirAcessibilidade,
  enviarDuasVezes,
  id,
  noDialogo,
  pagina,
  preencher,
} from '../m/ajudaTeste';

const UNIDADE = id(2);
const unidade = {
  id: UNIDADE,
  blocoId: null,
  blocoNome: null,
  numero: '101',
  rotulo: 'Bloco A · 101',
  tipo: 'apartamento',
  fracaoIdeal: '0.125000',
  areaM2: null,
  responsavelFinanceiroId: null,
  cedidaGarantidora: true,
  moradores: [],
};
const encomenda: RespostaDe<'encomendaCriar'> = {
  id: id(3),
  unidadeId: UNIDADE,
  unidadeRotulo: 'Bloco A · 101',
  transportadora: 'Correios',
  descricao: 'Caixa',
  status: 'aguardando',
  recebidaEm: EM,
  retiradaEm: null,
  retiradaPor: null,
};
const visitante: RespostaDe<'visitanteValidar'> = {
  id: id(4),
  unidadeId: UNIDADE,
  unidadeRotulo: 'Bloco A · 101',
  nome: 'Rui',
  tipo: 'visitante',
  status: 'pre_autorizado',
  validoDe: EM,
  validoAte: EM,
  entradaEm: null,
  saidaEm: null,
};
const CODIGO = 'codigo-do-convite-123';

const abrir = (caminho: string, rotas: Parameters<typeof abrirRota>[1] = {}) =>
  abrirRota(
    `/portaria${caminho}`,
    {
      'GET /api/unidades': pagina(unidade),
      [`GET /api/unidades/${UNIDADE}`]: { corpo: unidade },
      'GET /api/encomendas': pagina(encomenda),
      'GET /api/visitantes': (_init, url) =>
        url.includes('status=dentro')
          ? pagina({ ...visitante, id: id(5), nome: 'Bia', status: 'dentro', entradaEm: EM })
          : pagina(visitante),
      'GET /api/portaria/livro': pagina({
        id: id(6),
        autorNome: 'Antônio',
        texto: 'Ronda feita.',
        em: EM,
      }),
      ...rotas,
    },
    'porteiro',
  );

const POST_ENCOMENDA = 'POST /api/encomendas';
const VALIDAR = 'POST /api/visitantes/validar';

describe('encomendas', () => {
  it('registra uma vez só, com foto, e limpa o formulário', async () => {
    const enviadas: FormData[] = [];
    const { corpos } = abrir('', {
      'POST /api/arquivos': (init) => {
        enviadas.push(init.body as FormData);
        return {
          corpo: { id: id(9), nome: 'f.jpg', tipo: 'image/jpeg', tamanho: 3, criadoEm: EM },
        };
      },
      [POST_ENCOMENDA]: { corpo: encomenda },
    });
    await clicar('Registrar encomenda');
    expect(await screen.findByText('Escolha a unidade.')).toBeInTheDocument();
    expect(corpos(POST_ENCOMENDA)).toEqual([]);

    await screen.findByRole('option', { name: 'Bloco A · 101' });
    preencher('Unidade', UNIDADE);
    preencher(/Transportadora/, 'Correios');
    const foto = new File(['abc'], 'f.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText(/Foto/), { target: { files: [foto] } });
    await clicarDuasVezes('Registrar encomenda');
    expect(await screen.findByText(/Encomenda registrada/)).toBeInTheDocument();
    expect(corpos(POST_ENCOMENDA)).toEqual([
      { unidadeId: UNIDADE, transportadora: 'Correios', fotoArquivoId: id(9) },
    ]);
    expect(enviadas).toHaveLength(1);
    expect(screen.getByLabelText(/Transportadora/)).toHaveValue('');
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it('sem resposta do servidor, não mostra sucesso e manda conferir a lista', async () => {
    abrir('', { [POST_ENCOMENDA]: SEM_REDE });
    await screen.findByRole('option', { name: 'Bloco A · 101' });
    preencher('Unidade', UNIDADE);
    preencher(/Transportadora/, 'Correios');
    await clicar('Registrar encomenda');
    expect(await screen.findByText(/confira a lista antes de repetir/)).toBeInTheDocument();
    expect(screen.queryByText(/Encomenda registrada/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Transportadora/)).toHaveValue('Correios');
  });

  it('retirada: exige o nome, envia uma vez e mostra a recusa', async () => {
    const rota = `POST /api/encomendas/${encomenda.id}/retirada`;
    const { corpos } = abrir('', {
      [rota]: { status: 409, corpo: { erro: 'Esta encomenda já foi retirada.' } },
    });
    await clicar('Registrar retirada');
    fireEvent.click(noDialogo().getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Campo obrigatório.')).toBeInTheDocument();
    preencher('Nome de quem retirou', 'Ana');
    enviarDuasVezes();
    expect(await screen.findByText('Esta encomenda já foi retirada.')).toBeInTheDocument();
    expect(corpos(rota)).toEqual([{ retiradaPor: 'Ana' }]);
    expect(screen.queryByText('Retirada registrada.')).not.toBeInTheDocument();
  });
});

describe('visitantes', () => {
  afterEach(() => {
    delete window.BarcodeDetector;
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  const entradas = (fetch: ReturnType<typeof abrir>['fetch']) =>
    fetch.mock.calls.map(([u]) => String(u)).filter((u) => u.endsWith('/entrada'));

  it('valida o código uma vez só e não chama a entrada depois', async () => {
    const { corpos, fetch } = abrir('/visitantes', {
      [VALIDAR]: { corpo: { ...visitante, status: 'dentro', entradaEm: EM } },
    });
    expect(await screen.findByText(/não lê QR pelo Kondify/)).toBeInTheDocument();
    preencher('Código do convite', ` ${CODIGO} `);
    await clicarDuasVezes('Validar e registrar entrada');
    expect(await screen.findByText('Entrada registrada')).toBeInTheDocument();
    expect(screen.getByText('Rui (Visitante) para Bloco A · 101.')).toBeInTheDocument();
    expect(corpos(VALIDAR)).toEqual([{ codigo: CODIGO }]);
    expect(entradas(fetch)).toEqual([]);
    expect(screen.getByLabelText('Código do convite')).toHaveValue('');
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it('a recusa e a falta de rede apagam o sucesso anterior', async () => {
    let resposta: () => { status?: number; corpo?: unknown } = () => ({
      corpo: { ...visitante, status: 'dentro' },
    });
    abrir('/visitantes', { [VALIDAR]: () => resposta() });
    const validar = async () => {
      preencher('Código do convite', CODIGO);
      await clicar('Validar e registrar entrada');
    };
    await screen.findByLabelText('Código do convite');
    await validar();
    expect(await screen.findByText('Entrada registrada')).toBeInTheDocument();
    resposta = () => ({ status: 409, corpo: { erro: 'Esta autorização venceu.' } });
    await validar();
    expect(await screen.findByText('Esta autorização venceu.')).toBeInTheDocument();
    expect(screen.queryByText('Entrada registrada')).not.toBeInTheDocument();
    resposta = SEM_REDE;
    await validar();
    expect(await screen.findByText(/confira a lista antes de repetir/)).toBeInTheDocument();
    expect(screen.queryByText('Entrada registrada')).not.toBeInTheDocument();
  });

  it('lê o QR com a câmera, desliga a câmera e valida uma vez', async () => {
    const parar = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: parar }] }) },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    window.BarcodeDetector = class {
      detect = async () => [{ rawValue: CODIGO }];
    };
    const { corpos, fetch } = abrir('/visitantes', {
      [VALIDAR]: { corpo: { ...visitante, status: 'dentro' } },
    });
    await clicar('Ler QR com a câmera');
    expect(await screen.findByText('Entrada registrada')).toBeInTheDocument();
    expect(corpos(VALIDAR)).toEqual([{ codigo: CODIGO }]);
    expect(parar).toHaveBeenCalled();
    expect(entradas(fetch)).toEqual([]);
  });

  it('sem permissão da câmera, o código digitado continua disponível', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new Error('negada')) },
    });
    window.BarcodeDetector = class {
      detect = async () => [];
    };
    abrir('/visitantes');
    await clicar('Ler QR com a câmera');
    expect(await screen.findByText(/Não foi possível usar a câmera/)).toBeInTheDocument();
    expect(screen.getByLabelText('Código do convite')).toBeInTheDocument();
  });

  it('entrada sem QR e saída: uma chamada cada, mesmo com toque duplo', async () => {
    const entrada = `POST /api/visitantes/${visitante.id}/entrada`;
    const saida = `POST /api/visitantes/${id(5)}/saida`;
    const { corpos } = abrir('/visitantes', {
      [entrada]: { corpo: { ...visitante, status: 'dentro' } },
      [saida]: { corpo: { ...visitante, status: 'saiu' } },
    });
    await clicar('Entrada sem QR');
    enviarDuasVezes();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(corpos(entrada)).toHaveLength(1);
    await clicar('Registrar saída');
    enviarDuasVezes();
    expect(await screen.findByText('Saída registrada.')).toBeInTheDocument();
    expect(corpos(saida)).toHaveLength(1);
  });
});

describe('livro', () => {
  it('registra uma vez e mostra os anteriores', async () => {
    const rota = 'POST /api/portaria/livro';
    const { corpos } = abrir('/livro', {
      [rota]: { corpo: { id: id(7), autorNome: 'Antônio', texto: 'Portão', em: EM } },
    });
    expect(await screen.findByText('Ronda feita.')).toBeInTheDocument();
    preencher('O que aconteceu', 'Portão aberto.');
    await clicarDuasVezes('Registrar');
    expect(await screen.findByText('Registrado no livro.')).toBeInTheDocument();
    expect(corpos(rota)).toEqual([{ texto: 'Portão aberto.' }]);
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });
});

describe('nada financeiro', () => {
  it.each(['', '/visitantes', '/livro'])('em /portaria%s', async (caminho) => {
    const { fetch } = abrir(caminho);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(screen.queryByText('Carregando…')).not.toBeInTheDocument());
    const main = within(screen.getByRole('main'));
    expect(main.queryByText(/R\$|cobran|inadimpl|taxa|dívida|garantidora|0\.125/i)).toBeNull();
    const permitidas = /^\/api\/(me|unidades|encomendas|visitantes|portaria\/livro)(\/|\?|$)/;
    const outras = fetch.mock.calls.map(([u]) => String(u)).filter((u) => !permitidas.test(u));
    expect(outras).toEqual([]);
  });
});
