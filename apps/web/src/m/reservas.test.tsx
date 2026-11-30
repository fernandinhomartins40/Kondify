/** Reservas, visitantes e unidade do morador. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RespostaDe } from '../api/tipos';
import { COND_A, COND_B, criarMe, membro } from '../test/utilitarios';
import {
  ACESSIVEL,
  EM,
  MINHA,
  SEM_REDE,
  abrir,
  clicar,
  conferirAcessibilidade,
  enviarDuasVezes,
  id,
  noDialogo,
  pagina,
  preencher,
} from './ajudaTeste';

const area: RespostaDe<'areaCriar'> = {
  id: id(1),
  nome: 'Salão',
  descricao: null,
  antecedenciaMinimaHoras: 24,
  antecedenciaMaximaDias: 60,
  duracaoMaximaHoras: 6,
  limitePorUnidadeMes: 2,
  taxaCentavos: 15_000,
  aprovacaoManual: true,
  bloquearInadimplente: false,
  prazoCancelamentoHoras: 48,
  termoUso: 'Deixe limpo.',
  ativa: true,
};
const reserva: RespostaDe<'reservaCriar'> = {
  id: id(2),
  areaId: area.id,
  areaNome: 'Salão',
  unidadeId: MINHA,
  unidadeRotulo: 'A-101',
  inicio: '2099-12-01T17:00:00.000Z',
  fim: '2099-12-01T20:00:00.000Z',
  status: 'pendente',
  taxaCentavos: 15_000,
  cobrancaId: null,
};
/** Como a API manda a reserva do vizinho. */
const ocupada = {
  ...reserva,
  id: id(3),
  unidadeId: '00000000-0000-0000-0000-000000000000',
  unidadeRotulo: 'Ocupado',
  taxaCentavos: 0,
  status: 'aprovada',
};
const visitante: RespostaDe<'visitanteCriar'> = {
  id: id(4),
  unidadeId: MINHA,
  unidadeRotulo: 'A-101',
  nome: 'Rui',
  tipo: 'visitante',
  status: 'pre_autorizado',
  validoDe: EM,
  validoAte: '2099-12-01T17:00:00.000Z',
  entradaEm: null,
  saidaEm: null,
};
const CODIGO = 'codigo-secreto-do-convite-do-rui';

describe('reservas', () => {
  const POST = 'POST /api/reservas';
  const rotas = {
    'GET /api/areas': { corpo: { itens: [area] } },
    'GET /api/reservas': pagina(reserva, ocupada),
  };
  async function preencherReserva() {
    await clicar('Nova reserva');
    preencher('Área', area.id);
    preencher('Início', '2099-12-05T14:00');
    preencher('Fim', '2099-12-05T18:00');
  }

  it('separa as minhas da ocupação dos vizinhos, sem unidade nem taxa deles', async () => {
    abrir('/m/reservas', {
      ...rotas,
      // Quem também é da gestão recebe o rótulo e a taxa do vizinho: a tela não mostra.
      'GET /api/reservas': pagina(reserva, {
        ...ocupada,
        unidadeId: id(77),
        unidadeRotulo: 'B-999',
        taxaCentavos: 98_700,
      }),
    });
    const ocupados = await screen.findByRole('list', { name: 'Horários ocupados' });
    expect(ocupados).toHaveTextContent(/Salão: .*14:00.*17:00\. Ocupado/);
    expect(screen.getByRole('list', { name: 'Minhas reservas' })).toHaveTextContent('R$ 150,00');
    expect(document.body.textContent).not.toMatch(/B-999|987,00/);
    expect(screen.getAllByRole('button', { name: 'Cancelar reserva' })).toHaveLength(1);
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it('exige o aceite e reserva uma vez só, no horário de São Paulo', async () => {
    const { corpos } = abrir('/m/reservas', { ...rotas, [POST]: { corpo: reserva } });
    await preencherReserva();
    expect(noDialogo().getByText(/Taxa de R\$ 150,00/)).toBeInTheDocument();
    enviarDuasVezes();
    expect((await noDialogo().findAllByText(/Aceite o termo de uso/)).length).toBe(2);
    expect(corpos(POST)).toEqual([]);
    fireEvent.click(noDialogo().getByRole('checkbox'));
    enviarDuasVezes();
    expect(await screen.findByText(/Reserva registrada/)).toBeInTheDocument();
    expect(corpos(POST)).toEqual([
      {
        areaId: area.id,
        unidadeId: MINHA,
        inicio: '2099-12-05T14:00:00-03:00',
        fim: '2099-12-05T18:00:00-03:00',
        aceiteTermo: true,
      },
    ]);
  });

  it('mostra a recusa da API e, sem resposta, não diz que reservou', async () => {
    let resposta: () => { status?: number; corpo?: unknown } = () => ({
      status: 409,
      corpo: { erro: 'Este horário já está reservado.' },
    });
    abrir('/m/reservas', { ...rotas, [POST]: () => resposta() });
    await preencherReserva();
    fireEvent.click(noDialogo().getByRole('checkbox'));
    enviarDuasVezes();
    expect(await screen.findByText('Este horário já está reservado.')).toBeInTheDocument();
    resposta = SEM_REDE;
    enviarDuasVezes();
    expect(await screen.findByText(/confira a lista antes de repetir/)).toBeInTheDocument();
    expect(screen.queryByText(/Reserva registrada/)).not.toBeInTheDocument();
  });
});

describe('visitantes', () => {
  const POST = 'POST /api/visitantes';
  async function autorizar() {
    await clicar('Autorizar visitante');
    preencher('Nome do visitante', 'Rui');
    preencher('Pode entrar a partir de', '2099-12-01T10:00');
    preencher('Até', '2099-12-01T14:00');
    enviarDuasVezes();
  }

  it('cria uma vez, mostra o QR só na hora e não guarda o código', async () => {
    const { corpos, cliente } = abrir('/m/visitantes', {
      'GET /api/visitantes': pagina(visitante, {
        ...visitante,
        id: id(6),
        nome: 'Visita alheia',
        unidadeId: id(77),
      }),
      [POST]: { corpo: { ...visitante, codigoConvite: CODIGO } },
    });
    await autorizar();
    expect(
      await screen.findByRole('img', { name: 'QR code do convite de Rui' }),
    ).toBeInTheDocument();
    expect(screen.getByText(CODIGO)).toBeInTheDocument();
    expect(corpos(POST)).toEqual([
      {
        unidadeId: MINHA,
        nome: 'Rui',
        tipo: 'visitante',
        validoDe: '2099-12-01T10:00:00-03:00',
        validoAte: '2099-12-01T14:00:00-03:00',
        gerarConvite: true,
      },
    ]);
    expect(screen.queryByText('Visita alheia')).not.toBeInTheDocument();
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
    const cache = cliente.getQueryCache().getAll();
    expect(JSON.stringify(cache.map((q) => q.state.data))).not.toContain(CODIGO);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(CODIGO);
    // O jsdom não desenha imagens: aqui, só o caminho de erro.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await clicar('Enviar o QR');
    expect(await screen.findByText(/Copie o código/)).toBeInTheDocument();
    await clicar('Já enviei');
    expect(screen.queryByText(CODIGO)).not.toBeInTheDocument();
  });

  it('trocar de condomínio some com o convite e com o formulário', async () => {
    abrir('/m/visitantes', {
      'GET /api/me': {
        corpo: criarMe({
          membros: [membro(COND_A, 'Jardim', 'morador'), membro(COND_B, 'Aurora', 'morador')],
        }),
      },
      'GET /api/visitantes': pagina(),
      'GET /api/m': { status: 404, corpo: { erro: 'Não.' } },
      [POST]: { corpo: { ...visitante, codigoConvite: CODIGO } },
    });
    await autorizar();
    expect(await screen.findByText(CODIGO)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Condomínio'), { target: { value: COND_B } });
    await waitFor(() => expect(screen.queryByText(CODIGO)).not.toBeInTheDocument());
  });

  it('cancela a autorização', async () => {
    const rota = `POST /api/visitantes/${visitante.id}/cancelar`;
    const { corpos } = abrir('/m/visitantes', {
      'GET /api/visitantes': pagina(visitante),
      [rota]: { corpo: { ...visitante, status: 'cancelado' } },
    });
    await clicar('Cancelar autorização');
    enviarDuasVezes();
    expect(await screen.findByText('Autorização cancelada.')).toBeInTheDocument();
    expect(corpos(rota)).toHaveLength(1);
  });
});

describe('unidade', () => {
  const unidade = {
    unidadeId: MINHA,
    rotulo: 'A-101',
    moradores: [{ nome: 'Ana Souza', subtipo: 'proprietario' }],
    veiculos: [],
    pets: [],
    acordoVigente: null,
  };
  it('mostra os moradores e cadastra o veículo na unidade escolhida', async () => {
    const POST = 'POST /api/veiculos';
    const outra = { ...membro(COND_A, 'Jardim', 'morador'), unidadeId: id(8), unidadeRotulo: 'B' };
    const { corpos, fetch } = abrir('/m/unidade', {
      'GET /api/me': {
        corpo: criarMe({ membros: [membro(COND_A, 'Jardim', 'morador'), outra] }),
      },
      'GET /api/m/unidade': { corpo: unidade },
      'GET /api/veiculos': { corpo: { itens: [] } },
      'GET /api/pets': { corpo: { itens: [] } },
      [POST]: {
        corpo: { id: id(9), unidadeId: id(8), placa: 'ABC1D23', modelo: 'Gol', cor: null },
      },
    });
    expect(await screen.findByText('Ana Souza (Proprietário)')).toBeInTheDocument();
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
    preencher('Unidade', id(8));
    expect(await screen.findByText(/só na unidade A-101/)).toBeInTheDocument();
    expect(screen.queryByText('Ana Souza (Proprietário)')).not.toBeInTheDocument();
    preencher('Placa', 'abc1d23');
    preencher('Modelo', 'Gol');
    await clicar('Adicionar veículo');
    expect(await screen.findByText('Veículo cadastrado.')).toBeInTheDocument();
    expect(corpos(POST)).toEqual([{ unidadeId: id(8), placa: 'ABC1D23', modelo: 'Gol' }]);
    expect(fetch.mock.calls.map(([u]) => String(u))).toContain(`/api/pets?unidadeId=${id(8)}`);
  });
});
