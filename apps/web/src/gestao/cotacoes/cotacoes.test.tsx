import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { definirCondominioAtivo, reiniciarEstado } from '../../api/estado';
import { COND_A, COND_B, criarMe, fetchFalso, membro, renderizar } from '../../test/utilitarios';
import { lerItens } from './Cotacoes';

const MANUTENCAO = '55555555-5555-4555-8555-555555555555';
const PROPOSTA = '66666666-6666-4666-8666-666666666666';
const COTACAO = {
  id: COND_B,
  titulo: 'Pintura',
  descricao: 'Pintar <b>tudo</b>',
  prazoResposta: '2099-12-31',
  status: 'aberta',
  anexos: [],
  convites: [{ id: MANUTENCAO, prestadorNome: 'Pinturas Ltda', status: 'respondido' }],
  propostas: [
    {
      id: PROPOSTA,
      prestadorNome: 'Pinturas Ltda',
      valorCentavos: 123_456,
      prazoDias: 30,
      validade: '2099-12-31',
      condicoes: null,
      status: 'enviada',
    },
  ],
};
const vazio = { corpo: { itens: [], proximoCursor: null } };
const eu = (papel: 'sindico' | 'conselheiro') => ({
  corpo: criarMe({ membros: [membro(COND_A, 'Jardim', papel)] }),
});
const botao = (name: string) => screen.queryByRole('button', { name });

afterEach(() => {
  definirCondominioAtivo(null);
  reiniciarEstado();
});

describe('/gestao/cotacoes', () => {
  it('lê os itens digitados', () => {
    expect(lerItens('3 x Latas de tinta\n\n Rolo \n2x4 de madeira')).toEqual([
      { quantidade: 3, descricao: 'Latas de tinta' },
      { quantidade: 1, descricao: 'Rolo' },
      { quantidade: 1, descricao: '2x4 de madeira' },
    ]);
  });

  it('?manutencao= abre o pedido e vira itemManutencaoId, uma vez só', async () => {
    const f = fetchFalso({
      'GET /api/me': eu('sindico'),
      'GET /api/cotacoes': vazio,
      'POST /api/cotacoes': { corpo: COTACAO },
    });
    renderizar(`/gestao/cotacoes?manutencao=${MANUTENCAO}`);
    const digitar = (rotulo: string | RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });
    await screen.findByRole('dialog');
    digitar('Título', 'Pintura');
    digitar('Descrição', 'Pintar');
    digitar('Prazo para resposta', '2099-12-31');
    fireEvent.click(botao('Confirmar')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = f.mock.calls.find(([, i]) => i?.method === 'POST')!;
    expect(JSON.parse(String(post[1]!.body))).toMatchObject({ itemManutencaoId: MANUTENCAO });
    expect(screen.getByTestId('local')).toHaveTextContent(/^\/gestao\/cotacoes$/);
  });

  it('um id de manutenção inválido é ignorado', async () => {
    fetchFalso({ 'GET /api/me': eu('sindico'), 'GET /api/cotacoes': vazio });
    renderizar('/gestao/cotacoes?manutencao=../x');
    expect(await screen.findByRole('button', { name: 'Novo pedido' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('compara, escolhe com confirmação e mostra o texto sem HTML', async () => {
    const f = fetchFalso({
      'GET /api/me': eu('sindico'),
      [`GET /api/cotacoes/${COND_B}`]: { corpo: COTACAO },
      'GET /api/prestadores': vazio,
      [`POST /api/cotacoes/${COND_B}/escolher`]: { corpo: COTACAO },
    });
    renderizar(`/gestao/cotacoes/${COND_B}`);
    expect(await screen.findByText('Pintar <b>tudo</b>')).toBeInTheDocument();
    expect(screen.getByText(/1\.234,56/)).toBeInTheDocument();
    fireEvent.click(botao('Escolher')!);
    const post = () => f.mock.calls.find(([, i]) => i?.method === 'POST');
    expect(post()).toBeUndefined();
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirmar' }),
    );
    await waitFor(() => expect(post()).toBeDefined());
    expect(JSON.parse(String(post()![1]!.body))).toEqual({ propostaId: PROPOSTA });
    expect(botao('Contratar')).toBeNull();
  });

  it('o conselheiro aprova, mas não convida, escolhe, contrata nem cancela', async () => {
    fetchFalso({
      'GET /api/me': eu('conselheiro'),
      [`GET /api/cotacoes/${COND_B}`]: {
        corpo: {
          ...COTACAO,
          status: 'aguardando_aprovacao',
          propostas: [{ ...COTACAO.propostas[0], status: 'escolhida' }],
        },
      },
    });
    renderizar(`/gestao/cotacoes/${COND_B}`);
    expect(await screen.findByRole('button', { name: 'Aprovar' })).toBeInTheDocument();
    for (const nome of ['Escolher', 'Contratar', 'Cancelar cotação', 'Convidar novo prestador'])
      expect(botao(nome), nome).toBeNull();
  });
});
