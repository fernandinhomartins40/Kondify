import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { definirCondominioAtivo, reiniciarEstado } from '../api/estado';
import {
  COND_A,
  COND_B,
  cabecalhos,
  criarMe,
  fetchFalso,
  membro,
  renderizar,
} from '../test/utilitarios';

const PLANO = {
  status: 'piloto',
  precoBaseCentavos: 4990,
  precoPorUnidadeCentavos: 150,
  unidadesAtivas: 8,
  valorMensalCentavos: 6190,
  pilotoAte: '2026-12-31',
  proximoVencimento: null,
  formaPagamento: null,
};
const semFaturas = { corpo: { itens: [], proximoCursor: null } };
const eu = (...membros: ReturnType<typeof membro>[]) => ({ corpo: criarMe({ membros }) });

afterEach(() => {
  definirCondominioAtivo(null);
  reiniciarEstado();
});

describe('/assinatura', () => {
  it('mostra o preço da API e contrata no condomínio em que a pessoa é da gestão', async () => {
    let contratada = false;
    const f = fetchFalso({
      'GET /api/me': eu(membro(COND_A, 'Jardim', 'morador'), membro(COND_B, 'Aurora', 'sindico')),
      'GET /api/assinatura': () => ({
        corpo: contratada ? { ...PLANO, formaPagamento: 'boleto' } : PLANO,
      }),
      'POST /api/assinatura': () => {
        contratada = true;
        return { corpo: { ...PLANO, formaPagamento: 'boleto' } };
      },
      'GET /api/assinatura/faturas': semFaturas,
    });
    renderizar('/assinatura');
    expect(await screen.findByText(/61,90/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Forma de pagamento'), { target: { value: 'boleto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Contratar assinatura' }));
    expect(await screen.findByText(/Estamos criando sua assinatura/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Contratar assinatura' })).toBeNull();
    const post = f.mock.calls.find(([, i]) => i?.method === 'POST')!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ formaPagamento: 'boleto' });
    for (const [url, init] of f.mock.calls)
      if (String(url).includes('/assinatura'))
        expect(cabecalhos(init)['x-condominio']).toBe(COND_B);
  });

  it('oferece Pix ou boleto só nas faturas que a API manda', async () => {
    const fatura = {
      id: COND_A,
      competencia: '2026-12',
      valorCentavos: 6190,
      vencimento: '2026-12-10',
      status: 'vencida',
      pixCopiaECola: 'codigo-pix',
      urlBoleto: null,
      pagoEm: null,
    };
    fetchFalso({
      'GET /api/me': eu(membro(COND_A, 'Jardim', 'sindico')),
      'GET /api/assinatura': {
        corpo: {
          ...PLANO,
          status: 'inadimplente',
          formaPagamento: 'pix',
          proximoVencimento: '2026-12-10',
        },
      },
      'GET /api/assinatura/faturas': {
        corpo: {
          itens: [fatura, { ...fatura, id: COND_B, status: 'paga', pixCopiaECola: null }],
          proximoCursor: null,
        },
      },
    });
    renderizar('/assinatura');
    expect(await screen.findByText('Em atraso')).toBeInTheDocument();
    expect(await screen.findAllByRole('button', { name: 'Copiar Pix' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Contratar assinatura' })).toBeNull();
  });

  it('quem não é da gestão não consulta nada', async () => {
    const f = fetchFalso({ 'GET /api/me': eu(membro(COND_A, 'Jardim', 'conselheiro')) });
    renderizar('/assinatura');
    expect(await screen.findByText(/Só o síndico e o subsíndico/)).toBeInTheDocument();
    expect(f.mock.calls.some(([u]) => String(u).includes('/api/assinatura'))).toBe(false);
  });
});
