/** Telas do financeiro: dinheiro em centavos, um envio por clique e ações conforme o papel. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PapelCondominio } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import {
  COND_A,
  cabecalhos,
  criarMe,
  fetchFalso,
  membro,
  renderizar,
} from '../../test/utilitarios';
import { lerCsvLeituras, lerMedidor } from './Consumo';
import { SECOES } from './Inicio';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CONTA = id(1);
const UNIDADE = id(2);
const COBRANCA = id(3);
const EM = '2026-11-20T15:00:00.000Z';

const cobranca: RespostaDe<'cobrancaObter'> = {
  id: COBRANCA,
  unidadeId: UNIDADE,
  unidadeRotulo: 'Bloco A · 101',
  competencia: '2026-11',
  vencimento: '2026-11-10',
  valorCentavos: 110_000,
  status: 'vencida',
  provedor: 'simulado',
  nossoNumero: '1',
  linhaDigitavel: '99990',
  pixCopiaECola: null,
  pagoEm: null,
  valorPagoCentavos: null,
  acordoId: null,
  cedida: false,
  erroRegistro: null,
  itens: [{ tipo: 'ordinaria', descricao: 'Taxa ordinária', valorCentavos: 110_000 }],
};
const conta: RespostaDe<'contasFinanceirasListar'>['itens'][number] = {
  id: CONTA,
  nome: 'Conta corrente',
  tipo: 'bancaria',
  banco: null,
  agencia: null,
  conta: null,
  saldoCentavos: 123_456,
  ativa: true,
};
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
const pagina = (...itens: unknown[]) => ({ corpo: { itens, proximoCursor: null } });

type Rotas = Parameters<typeof fetchFalso>[0];

function abrir(caminho: string, rotas: Rotas = {}, papel: PapelCondominio = 'sindico') {
  const fetch = fetchFalso({
    'GET /api/me': { corpo: criarMe({ membros: [membro(COND_A, 'Jardim', papel)] }) },
    'GET /api/contas-financeiras': pagina(conta),
    'GET /api/plano-contas': pagina(),
    'GET /api/fornecedores': pagina(),
    'GET /api/unidades': pagina(unidade),
    'GET /api/cobrancas': pagina(cobranca),
    'POST /api/arquivos': {
      corpo: { id: id(9), nome: 'a.pdf', tipo: 'application/pdf', tamanho: 3, criadoEm: EM },
    },
    ...rotas,
  });
  renderizar(`/gestao/financeiro${caminho}`);
  const corpos = (chave: string) =>
    fetch.mock.calls
      .filter(([url, init]) => `${init?.method ?? 'GET'} ${String(url).split('?')[0]}` === chave)
      .map(
        ([, init]) => (typeof init?.body === 'string' ? JSON.parse(init.body) : null) as unknown,
      );
  return { fetch, corpos };
}

const clicar = async (nome: string) =>
  fireEvent.click(await screen.findByRole('button', { name: nome }));
const digitar = (rotulo: RegExp | string, valor: string) =>
  fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(rotulo), {
    target: { value: valor },
  });
const escolher = (rotulo: string, arquivo: File) =>
  fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(rotulo), {
    target: { files: [arquivo] },
  });

describe('início', () => {
  it('leva a todas as seções e mostra os saldos; o contador não edita contas', async () => {
    abrir('', {}, 'contador');
    expect(await screen.findByText('R$ 1.234,56')).toBeInTheDocument();
    const menu = screen.getByRole('navigation', { name: 'Seções do financeiro' });
    expect(within(menu).getAllByRole('link')).toHaveLength(SECOES.length);
    expect(screen.queryByRole('button', { name: 'Nova conta' })).not.toBeInTheDocument();
  });

  it.each(SECOES)('%s abre a própria tela', async (caminho, titulo) => {
    abrir(`/${caminho}`);
    expect(await screen.findByRole('heading', { level: 1, name: titulo })).toBeInTheDocument();
    expect(screen.queryByText(/em construção/)).not.toBeInTheDocument();
  });
});

describe('cobranças', () => {
  const rota = `POST /api/cobrancas/${COBRANCA}/baixa-manual`;

  async function darBaixa(valor: string) {
    await clicar('Dar baixa');
    await screen.findByRole('option', { name: 'Conta corrente' });
    digitar('Pago em', '2026-11-20');
    digitar('Valor pago', valor);
    digitar('Conta', CONTA);
    escolher('Comprovante', new File(['pdf'], 'comprovante.pdf'));
    const confirmar = screen.getByRole('button', { name: 'Confirmar' });
    fireEvent.click(confirmar);
    fireEvent.click(confirmar);
  }

  it('a baixa com valor diferente avisa que não foi feita e envia uma vez só, em centavos', async () => {
    const { fetch, corpos } = abrir('/cobrancas', { [rota]: { corpo: cobranca } });
    await darBaixa('1.125,67');
    expect(await screen.findByText(/A baixa não foi feita/)).toBeInTheDocument();
    expect(corpos(rota)).toEqual([
      {
        pagoEm: '2026-11-20',
        valorPagoCentavos: 112_567,
        contaFinanceiraId: CONTA,
        comprovanteArquivoId: id(9),
      },
    ]);
    const envio = fetch.mock.calls.find(([url]) => String(url).endsWith('/api/arquivos'))!;
    expect(cabecalhos(envio[1])).toMatchObject({
      'x-condominio': COND_A,
      'x-requested-with': 'kondify',
    });
  });

  it('valor inválido não chega à API; erro da API fica no diálogo e não reenvia o arquivo', async () => {
    const { corpos } = abrir('/cobrancas', {
      [rota]: { status: 409, corpo: { erro: 'Esta baixa já foi registrada.' } },
    });
    await darBaixa('10.5');
    expect(await screen.findByText(/Valor inválido/)).toBeInTheDocument();
    expect(corpos(rota)).toHaveLength(0);
    digitar('Valor pago', '10,50');
    for (const vezes of [1, 2]) {
      fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
      await waitFor(() => expect(corpos(rota)).toHaveLength(vezes));
      expect(await screen.findByText('Esta baixa já foi registrada.')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Confirmar' })).not.toBeDisabled(),
      );
    }
    expect(corpos('POST /api/arquivos')).toHaveLength(1);
  });

  it('o conselheiro só consulta', async () => {
    abrir('/cobrancas', {}, 'conselheiro');
    expect(await screen.findByRole('button', { name: 'Detalhes' })).toBeInTheDocument();
    for (const nome of ['Dar baixa', 'Cancelar', 'Aprovar rascunhos', 'Gerar cobranças do mês'])
      expect(screen.queryByRole('button', { name: nome })).not.toBeInTheDocument();
  });
});

describe('contas a pagar', () => {
  const pagar = (extra: object): RespostaDe<'contaPagarObter'> => ({
    id: id(5),
    fornecedorId: id(6),
    fornecedorNome: 'Limpeza Fictícia',
    descricao: 'Serviço',
    valorCentavos: 200_000,
    vencimento: '2026-11-25',
    planoContaId: id(7),
    status: 'aguardando_aprovacao',
    aprovacoesNecessarias: 2,
    aprovacoes: [],
    anexo: null,
    pagoEm: null,
    lancamentoId: null,
    ...extra,
  });

  it.each([
    ['sindico', 2, false],
    ['conselheiro', 2, true],
    ['sindico', 0, true],
    ['conselheiro', 0, false],
  ] as const)(
    '%s com %i aprovações necessárias: pode decidir = %s',
    async (papel, aprovacoesNecessarias, pode) => {
      abrir(
        '/contas-a-pagar',
        {
          'GET /api/contas-a-pagar': pagina(pagar({ aprovacoesNecessarias })),
        },
        papel,
      );
      expect(await screen.findByText(/^Aguardando o /)).toBeInTheDocument();
      expect(!!screen.queryByRole('button', { name: 'Aprovar' })).toBe(pode);
    },
  );
});

describe('acordo', () => {
  it('cria exatamente o que foi simulado', async () => {
    const acordo: RespostaDe<'acordoObter'> = {
      id: id(8),
      unidadeId: UNIDADE,
      status: 'vigente',
      totalCentavos: 112_567,
      cobrancasOriginais: [COBRANCA],
      cobrancasAcordo: [],
      criadoEm: EM,
    };
    const { corpos } = abrir('/inadimplencia', {
      'GET /api/inadimplencia': {
        corpo: {
          totalCentavos: 112_567,
          percentual: 12.5,
          aging: { ate30: 112_567, de31a60: 0, de61a90: 0, acima90: 0 },
          unidades: [
            {
              unidadeId: UNIDADE,
              rotulo: 'Bloco A · 101',
              cobrancasVencidas: 1,
              totalAtualizadoCentavos: 112_567,
              emAcordo: false,
            },
          ],
        },
      },
      'GET /api/acordos': pagina(),
      'POST /api/acordos/simular': {
        corpo: {
          totalAtualizadoCentavos: 112_567,
          entradaCentavos: 10_000,
          parcelas: [{ numero: 1, vencimento: '2026-12-10', valorCentavos: 102_567 }],
        },
      },
      'POST /api/acordos': { corpo: acordo },
    });
    expect(await screen.findByText('12,5%')).toBeInTheDocument();
    await clicar('Fazer acordo');
    fireEvent.click(await screen.findByRole('checkbox'));
    digitar('Entrada', '100,00');
    digitar('Número de parcelas', '1');
    digitar('Primeiro vencimento', '2026-11-30');
    await clicar('Simular');
    expect(await screen.findByText('R$ 1.025,67')).toBeInTheDocument();
    expect(corpos('POST /api/acordos')).toHaveLength(0);
    await clicar('Criar acordo');
    await waitFor(() => expect(corpos('POST /api/acordos')).toHaveLength(1));
    expect(corpos('POST /api/acordos')).toEqual(corpos('POST /api/acordos/simular'));
    expect(corpos('POST /api/acordos')[0]).toEqual({
      unidadeId: UNIDADE,
      cobrancaIds: [COBRANCA],
      entradaCentavos: 10_000,
      parcelas: 1,
      primeiroVencimento: '2026-11-30',
    });
  });
});

describe('fechamento', () => {
  it('pede só as justificativas necessárias', async () => {
    const mes = {
      mes: '2020-01',
      status: 'aberta',
      fechadaPor: null,
      fechadaEm: null,
      pendenciasCriticas: 0,
      despesasSemAnexo: 2,
    };
    const rota = 'POST /api/competencias/2020-01/fechar';
    const { corpos } = abrir('/fechamento', {
      'GET /api/competencias': { corpo: { itens: [mes] } },
      [rota]: { corpo: { ...mes, status: 'fechada' } },
    });
    await clicar('Fechar mês');
    expect(screen.queryByLabelText(/pendências críticas/)).not.toBeInTheDocument();
    digitar(/despesas sem anexo/, 'Nota a caminho');
    await clicar('Confirmar');
    await waitFor(() => expect(corpos(rota)).toEqual([{ justificativaAnexos: 'Nota a caminho' }]));
  });
});

describe('leituras de consumo', () => {
  it('só aceita número sem ambiguidade', () => {
    expect(['1234', '1.234', '1.234,5', '0,001'].map(lerMedidor)).toEqual([
      '1234',
      '1234',
      '1234.5',
      '0.001',
    ]);
    expect(['10.5', '1,2345', '-1', '', '1e3'].map(lerMedidor)).toEqual(Array(5).fill(null));
  });

  it('lê o CSV inteiro ou recusa', () => {
    const unidades = [{ id: 'a', rotulo: 'Bloco A · 101' }];
    const linha = 'Bloco A · 101;10,5;12';
    expect(lerCsvLeituras(`\uFEFFunidade;anterior;atual\r\n${linha}\r\n`, unidades)).toEqual({
      a: { anterior: '10,5', atual: '12' },
    });
    expect(() => lerCsvLeituras(`${linha}\nBloco Z;1;2`, unidades)).toThrow('Linha 2');
    expect(() => lerCsvLeituras(`${linha}\n${linha}`, unidades)).toThrow('repetida');
  });
});
