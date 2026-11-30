import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { condominioAtivo, definirCondominioAtivo, reiniciarEstado } from '../api/estado';
import { COND_A, COND_B, cabecalhos, criarMe, fetchFalso, renderizar } from '../test/utilitarios';

const CONDOMINIO = {
  id: COND_A,
  nomeFantasia: 'Residencial Jardim',
  cnpj: '11222333000181',
  statusAssinatura: 'ativa',
  unidades: 8,
  membrosAtivos: 5,
  pilotoAte: null,
  criadoEm: '2026-11-01T12:00:00.000Z',
};
const admin = { corpo: criarMe({ papelPlataforma: 'superadmin', membros: [] }) };
const recusado = {
  status: 403,
  corpo: {
    erro: 'Selecione um condomínio do qual você participa.',
    codigo: 'condominio_invalido',
  },
};

afterEach(() => {
  definirCondominioAtivo(null);
  reiniciarEstado();
});

describe('/super', () => {
  it('quem não é superadmin não vê nem consulta', async () => {
    const f = fetchFalso({ 'GET /api/me': { corpo: criarMe() } });
    renderizar('/super');
    await waitFor(() => expect(screen.getByTestId('local')).not.toHaveTextContent('/super'));
    expect(f.mock.calls.some(([u]) => String(u).includes('/api/super'))).toBe(false);
  });

  it('muda a situação com motivo e avisa que cancelar remove no Asaas', async () => {
    const f = fetchFalso({
      'GET /api/me': admin,
      [`GET /api/super/condominios/${COND_A}`]: { corpo: CONDOMINIO },
      [`PATCH /api/super/condominios/${COND_A}/status`]: { corpo: CONDOMINIO },
    });
    renderizar(`/super/condominios/${COND_A}`);
    fireEvent.change(await screen.findByLabelText('Nova situação'), {
      target: { value: 'cancelada' },
    });
    expect(screen.getByText(/remove a assinatura/)).toBeInTheDocument();
    const patch = () => f.mock.calls.find(([, i]) => i?.method === 'PATCH');
    fireEvent.click(screen.getByRole('button', { name: 'Mudar situação' }));
    expect(patch()).toBeUndefined();
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Pedido do síndico' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mudar situação' }));
    await waitFor(() => expect(patch()).toBeDefined());
    expect(JSON.parse(String(patch()![1]!.body))).toEqual({
      status: 'cancelada',
      motivo: 'Pedido do síndico',
    });
  });

  it('a visita de suporte usa o condomínio certo, mostra a recusa e não deixa rastro', async () => {
    definirCondominioAtivo(COND_B);
    const f = fetchFalso({
      'GET /api/me': admin,
      'GET /api/gestao/painel': recusado,
      [`GET /api/super/condominios/${COND_A}`]: { corpo: CONDOMINIO },
    });
    renderizar(`/super/condominios/${COND_A}/suporte`);
    expect(await screen.findByText(recusado.corpo.erro)).toBeInTheDocument();
    const painel = f.mock.calls.filter(([u]) => String(u).includes('/gestao/painel'));
    expect(painel.length).toBeGreaterThan(0);
    for (const [, init] of painel) expect(cabecalhos(init)['x-condominio']).toBe(COND_A);
    fireEvent.click(screen.getByRole('link', { name: 'Encerrar a visita' }));
    expect(await screen.findByText('Residencial Jardim')).toBeInTheDocument();
    expect(condominioAtivo()).toBeNull();
  });

  it('reprocessa um job depois da confirmação', async () => {
    const f = fetchFalso({
      'GET /api/me': admin,
      'GET /api/super/saude': {
        corpo: {
          versao: 'teste',
          ultimoBackup: null,
          backupAtrasado: true,
          fila: { morto: 1 },
          errosPorRota: [],
          conexoesComErro: 0,
        },
      },
      'GET /api/super/jobs': {
        corpo: {
          itens: [
            {
              id: COND_B,
              tipo: 'saas.contratar',
              status: 'morto',
              tentativas: 8,
              ultimoErro: 'criação sem resposta',
              executarEm: CONDOMINIO.criadoEm,
            },
          ],
          proximoCursor: null,
        },
      },
    });
    renderizar('/super/saude');
    expect(await screen.findByText(/Não há registro de backup/)).toBeInTheDocument();
    expect(await screen.findByText('criação sem resposta')).toBeInTheDocument();
    const posts = () => f.mock.calls.filter(([, i]) => i?.method === 'POST');
    fireEvent.click(screen.getByRole('button', { name: 'Reprocessar' }));
    expect(posts()).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(String(posts()[0]![0])).toContain(`/super/jobs/${COND_B}/reprocessar`);
  });
});
