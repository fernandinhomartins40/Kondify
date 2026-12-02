import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { COND_A, COND_B, criarMe, fetchFalso, renderizar } from '../test/utilitarios';

const COTACAO = {
  id: COND_A,
  condominioNome: 'Residencial Jardim',
  titulo: 'Pintura da fachada',
  descricao: 'Pintar tudo',
  prazoResposta: '2099-12-31',
  anexos: [],
  minhaProposta: null as null | { id: string; valorCentavos: number; status: string },
};
const eu = { corpo: criarMe({ membros: [], ehPrestador: true }) };
const digitar = (rotulo: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value } });

describe('área do prestador', () => {
  it('faz o cadastro pelo convite e entra em /p', async () => {
    const f = fetchFalso({
      'POST /api/p/cadastro': {
        corpo: {
          etapa: 'ok',
          usuario: { id: COND_A, nome: 'Pinturas', papelPlataforma: 'usuario' },
        },
      },
      'GET /api/me': eu,
      'GET /api/p/cotacoes': { corpo: { itens: [COTACAO], proximoCursor: null } },
    });
    const token = 't'.repeat(43);
    renderizar(`/prestador/convite/${token}`);
    digitar('Nome ou razão social', 'Pinturas Ltda');
    digitar('CPF ou CNPJ', '111');
    digitar('E-mail que recebeu o convite', 'p@kondify.test');
    digitar('Telefone com DDD', '(11) 98765-4321');
    digitar('Senha', 'frase bem longa 2026');
    const continuar = () => fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    const post = () => f.mock.calls.find(([, i]) => i?.method === 'POST');
    continuar();
    expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0);
    expect(post()).toBeUndefined();
    digitar('CPF ou CNPJ', '11.222.333/0001-81');
    fireEvent.click(screen.getByRole('checkbox'));
    continuar();
    expect(await screen.findByText('Pintura da fachada')).toBeInTheDocument();
    expect(screen.getByTestId('local')).toHaveTextContent('/p');
    expect(JSON.parse(String(post()![1]!.body))).toMatchObject({
      token,
      documento: '11222333000181',
      aceiteTermos: true,
    });
  });

  it('envia a proposta em centavos', async () => {
    const f = fetchFalso({
      'GET /api/me': eu,
      [`GET /api/p/cotacoes/${COND_A}`]: { corpo: COTACAO },
      'POST /api/p/propostas': {
        corpo: {
          id: COND_B,
          cotacaoId: COND_A,
          valorCentavos: 123_456,
          status: 'enviada',
          enviadaEm: '2026-11-30T12:00:00.000Z',
        },
      },
    });
    renderizar(`/p/cotacoes/${COND_A}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar proposta' }));
    const dialogo = within(await screen.findByRole('dialog'));
    digitar('Valor total', '1.234,56');
    digitar('Prazo do serviço, em dias', '30');
    digitar('Proposta válida até', '2099-12-31');
    fireEvent.click(dialogo.getByRole('button', { name: 'Confirmar' }));
    const post = () => f.mock.calls.find(([, i]) => i?.method === 'POST');
    await waitFor(() => expect(post()).toBeDefined());
    expect(JSON.parse(String(post()![1]!.body))).toEqual({
      cotacaoId: COND_A,
      valorCentavos: 123_456,
      prazoDias: 30,
      validade: '2099-12-31',
    });
  });

  it('fora do prazo ou com resultado, não dá para mudar a proposta', async () => {
    const proposta = { id: COND_B, valorCentavos: 100, status: 'enviada' };
    for (const extra of [
      { prazoResposta: '2020-01-01' },
      { minhaProposta: { ...proposta, status: 'recusada' } },
    ]) {
      fetchFalso({
        'GET /api/me': eu,
        [`GET /api/p/cotacoes/${COND_A}`]: { corpo: { ...COTACAO, ...extra } },
      });
      const { unmount } = renderizar(`/p/cotacoes/${COND_A}`);
      expect(await screen.findByText('Pintar tudo')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /proposta/ })).toBeNull();
      unmount();
    }
  });

  it('avisa que o contrato ainda não pode ser assinado por aqui', async () => {
    fetchFalso({
      'GET /api/me': eu,
      'GET /api/p/contratos': {
        corpo: {
          itens: [
            {
              id: COND_A,
              titulo: 'Contrato: Pintura',
              fornecedorId: null,
              inicio: '2026-11-30',
              fim: null,
              valorMensalCentavos: null,
              status: 'aguardando_assinatura',
              documentoId: null,
            },
          ],
        },
      },
    });
    renderizar('/p/contratos');
    expect(await screen.findByText('Contrato: Pintura')).toBeInTheDocument();
    expect(screen.getByText(/nem assinar o contrato por aqui/)).toBeInTheDocument();
  });
});
