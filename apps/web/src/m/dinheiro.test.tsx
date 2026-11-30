/** Telas de dinheiro do morador: pagamento, segunda via, e nada sobre terceiros. */
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ACESSIVEL,
  MINHA,
  abrir,
  clicar,
  cobranca,
  conferirAcessibilidade,
  enviarDuasVezes,
  id,
  pagina,
  preencher,
} from './ajudaTeste';

const unidade = {
  unidadeId: MINHA,
  rotulo: 'A-101',
  moradores: [],
  veiculos: [],
  pets: [],
  acordoVigente: { id: id(50), parcelasRestantes: 3 },
};
const rota = `GET /api/m/cobrancas/${cobranca.id}`;
const segundaVia = `POST /api/m/cobrancas/${cobranca.id}/segunda-via`;

describe('/m/cobrancas', () => {
  it('separa o que está em aberto do histórico e mostra o acordo', async () => {
    const paga = { ...cobranca, id: id(2), competencia: '2026-11', status: 'paga' };
    abrir('/m/cobrancas', {
      'GET /api/m/cobrancas': pagina(cobranca, paga),
      'GET /api/m/unidade': { corpo: unidade },
    });
    expect(await screen.findByRole('region', { name: 'Em aberto' })).toHaveTextContent('12/2026');
    expect(screen.getByRole('region', { name: 'Histórico' })).toHaveTextContent('11/2026');
    expect(await screen.findByText(/Faltam 3 parcelas/)).toBeInTheDocument();
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it('gera o QR do Pix no aparelho, copia os códigos e baixa o PDF só pela rota', async () => {
    const copiar = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: copiar },
      configurable: true,
    });
    const { fetch } = abrir(`/m/cobrancas/${cobranca.id}`, {
      [rota]: { corpo: { ...cobranca, urlPdf: 'https://externo.test/boleto.pdf' } },
    });
    const qr = await screen.findByRole('img', { name: 'QR code do Pix desta cobrança' });
    expect(qr.tagName).toBe('svg');
    await clicar('Copiar Pix copia e cola');
    expect(copiar).toHaveBeenCalledWith(cobranca.pixCopiaECola);
    await clicar('Copiar linha digitável');
    expect(copiar).toHaveBeenLastCalledWith(cobranca.linhaDigitavel);
    await clicar('Baixar o PDF');
    const urls = () => fetch.mock.calls.map(([u]) => String(u));
    await waitFor(() => expect(urls()).toContain(`/api/m/cobrancas/${cobranca.id}/pdf`));
    expect(urls().some((u) => u.includes('externo'))).toBe(false);
    expect(document.body.innerHTML).not.toContain('externo.test');
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);
  });

  it('usa o QR do banco quando ele vem e avisa se não der para copiar', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    abrir(`/m/cobrancas/${cobranca.id}`, {
      [rota]: { corpo: { ...cobranca, pixQrBase64: 'QUJD' } },
    });
    const qr = await screen.findByRole('img', { name: 'QR code do Pix desta cobrança' });
    expect(qr).toHaveAttribute('src', 'data:image/png;base64,QUJD');
    await clicar('Copiar Pix copia e cola');
    expect(await screen.findByText(/Não foi possível copiar/)).toBeInTheDocument();
  });

  it('cobrança paga não mostra forma de pagamento', async () => {
    abrir(`/m/cobrancas/${cobranca.id}`, {
      [rota]: {
        corpo: {
          ...cobranca,
          status: 'paga',
          pagoEm: '2026-12-09',
          valorPagoCentavos: 55_000,
          linhaDigitavel: null,
          pixCopiaECola: null,
          urlPdf: null,
        },
      },
    });
    expect(await screen.findByText('Paga em 09/12/2026.')).toBeInTheDocument();
    expect(screen.queryByText('Como pagar')).not.toBeInTheDocument();
  });

  it('segunda via: mostra a recusa, não duplica e abre a nova cobrança', async () => {
    const nova = { ...cobranca, id: id(77), valorAtualizadoCentavos: 56_789 };
    let recusar = true;
    const { corpos } = abrir(`/m/cobrancas/${cobranca.id}`, {
      [rota]: { corpo: { ...cobranca, status: 'vencida' } },
      [`GET /api/m/cobrancas/${nova.id}`]: { corpo: nova },
      [segundaVia]: () =>
        recusar
          ? {
              status: 400,
              corpo: {
                erro: 'Escolha uma data em até 10 dias.',
                campos: { novoVencimento: 'Escolha uma data em até 10 dias.' },
              },
            }
          : { corpo: nova },
    });
    expect(await screen.findByText(/Esta cobrança venceu/)).toBeInTheDocument();
    await clicar('Segunda via');
    preencher('Pagar até', '2026-12-30');
    enviarDuasVezes();
    expect((await screen.findAllByText('Escolha uma data em até 10 dias.')).length).toBe(2);
    expect(corpos(segundaVia)).toEqual([{ novoVencimento: '2026-12-30' }]);
    recusar = false;
    preencher('Pagar até', '2026-12-12');
    enviarDuasVezes();
    expect(await screen.findByText('R$ 567,89')).toBeInTheDocument();
    expect(corpos(segundaVia)).toHaveLength(2);
    expect(screen.getByTestId('local')).toHaveTextContent(`/m/cobrancas/${nova.id}`);
  });

  it('cobrança de outra unidade (404) não mostra nada dela', async () => {
    abrir(`/m/cobrancas/${id(99)}`);
    expect(await screen.findByText('Não encontrado.')).toBeInTheDocument();
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });
});

describe('/m/transparencia', () => {
  it('mostra só o agregado, mesmo se a API mandar unidade, pessoa ou dívida a mais', async () => {
    const { fetch } = abrir('/m/transparencia', {
      'GET /api/m/transparencia': {
        corpo: {
          saldoAtualCentavos: 1_000_000,
          inadimplencia: [{ unidade: 'B-999', devedor: 'Fulano Devedor' }],
          entradas: [
            {
              dia: '2026-11-08',
              categoria: 'Taxa condominial',
              valorCentavos: 110_000,
              unidadeRotulo: 'B-999',
              morador: 'Fulano Devedor',
              historico: 'Pagamento de Fulano Devedor',
            },
          ],
          despesas: [
            {
              dia: '2026-11-05',
              categoria: 'Limpeza',
              fornecedor: 'Limpa Tudo',
              valorCentavos: 30_000,
              anexoPublicoId: id(5),
            },
            {
              dia: '2026-11-06',
              categoria: 'Água',
              fornecedor: null,
              valorCentavos: 40_000,
              anexoPublicoId: null,
            },
          ],
          prestacoesPublicadas: [{ id: id(6), competencia: '2026-10', documentoId: id(7) }],
          orcadoRealizado: [
            { grupo: 'Limpeza', orcadoCentavos: 35_000, realizadoCentavos: 30_000 },
          ],
        },
      },
    });
    expect(
      await screen.findByText('Cada centavo do condomínio, em tempo real.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('R$ 10.000,00')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Entradas' })).toHaveTextContent('R$ 1.100,00');
    expect(screen.getByText('Limpa Tudo')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Baixar a nota' })).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/Fulano|B-999/);
    expect(conferirAcessibilidade()).toEqual(ACESSIVEL);

    preencher('Mês', '2026-10');
    await waitFor(() =>
      expect(fetch.mock.calls.map(([u]) => String(u))).toContain(
        '/api/m/transparencia?competencia=2026-10',
      ),
    );
  });
});
