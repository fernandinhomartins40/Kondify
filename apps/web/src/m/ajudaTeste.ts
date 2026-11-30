/** Atalhos dos testes de /m e /portaria. Só os testes importam este arquivo. */
import { fireEvent, screen, within } from '@testing-library/react';
import type { PapelCondominio } from '@kondify/shared';
import type { RespostaDe } from '../api/tipos';
import { COND_A, criarMe, fetchFalso, membro, renderizar } from '../test/utilitarios';

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const EM = '2026-11-20T15:00:00.000Z';
/** Unidade que `membro()` dá ao morador. */
export const MINHA = '44444444-4444-4444-8444-444444444444';
export const pagina = (...itens: unknown[]) => ({ corpo: { itens, proximoCursor: null } });
export const SEM_REDE = () => {
  throw new TypeError('Failed to fetch');
};

export const cobranca: RespostaDe<'mCobranca'> = {
  id: id(1),
  unidadeId: MINHA,
  unidadeRotulo: 'A-101',
  competencia: '2026-12',
  vencimento: '2026-12-10',
  valorCentavos: 55_000,
  status: 'registrada',
  provedor: 'simulado',
  nossoNumero: 'SIM1',
  linhaDigitavel: '00190.00009 01234.567890',
  pixCopiaECola: '00020126BR.GOV.BCB.PIX-TESTE',
  pagoEm: null,
  valorPagoCentavos: null,
  acordoId: null,
  cedida: false,
  itens: [{ tipo: 'ordinaria', descricao: 'Taxa ordinária', valorCentavos: 55_000 }],
  valorAtualizadoCentavos: 55_000,
  pixQrBase64: null,
  urlPdf: '/api/m/cobrancas/x/pdf',
};
export const comunicado: RespostaDe<'comunicadoObter'> = {
  id: id(2),
  titulo: 'Obra na garagem',
  corpo: 'Das 8h às 17h.',
  publico: 'todos',
  fixado: false,
  agendadoPara: null,
  publicadoEm: EM,
  exigeConfirmacao: true,
  anexos: [],
  lido: false,
};

type Rotas = Parameters<typeof fetchFalso>[0];

/** Abre a rota com o papel pedido e devolve os corpos enviados a cada "MÉTODO /api/caminho". */
export function abrir(caminho: string, rotas: Rotas = {}, papel: PapelCondominio = 'morador') {
  const fetch = fetchFalso({
    'GET /api/me': {
      corpo: criarMe({ totpAtivo: false, membros: [membro(COND_A, 'Jardim', papel)] }),
    },
    ...rotas,
  });
  const tela = renderizar(caminho);
  const corpos = (chave: string) =>
    fetch.mock.calls
      .filter(([url, init]) => `${init?.method ?? 'GET'} ${String(url).split('?')[0]}` === chave)
      .map(
        ([, init]) => (typeof init?.body === 'string' ? JSON.parse(init.body) : null) as unknown,
      );
  return { ...tela, fetch, corpos };
}

export const clicar = async (nome: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name: nome }));

/** Dois toques antes de a resposta chegar. */
export async function clicarDuasVezes(nome: string | RegExp) {
  const b = await screen.findByRole('button', { name: nome });
  fireEvent.click(b);
  fireEvent.click(b);
}

export const preencher = (rotulo: string | RegExp, valor: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });

/** Envia o formulário do diálogo duas vezes seguidas (toque duplo em "Confirmar"). */
export function enviarDuasVezes() {
  const form = screen.getByRole('dialog').querySelector('form')!;
  fireEvent.submit(form);
  fireEvent.submit(form);
}

export const noDialogo = () => within(screen.getByRole('dialog'));

/** Todo campo tem rótulo, todo botão e link tem nome, e há um único h1. */
export function conferirAcessibilidade() {
  const semNome = [...document.querySelectorAll('input, select, textarea')].filter(
    (c) => !(c as HTMLInputElement).labels?.length && !c.getAttribute('aria-label'),
  );
  const mudos = [...document.querySelectorAll('button, a[href]')].filter(
    (b) => !b.textContent?.trim() && !b.getAttribute('aria-label'),
  );
  const comEstilo = document.querySelectorAll('#conteudo [style]');
  return {
    semNome: semNome.length,
    mudos: mudos.length,
    titulos: document.querySelectorAll('h1').length,
    estiloInline: comEstilo.length,
  };
}
export const ACESSIVEL = { semNome: 0, mudos: 0, titulos: 1, estiloInline: 0 };
