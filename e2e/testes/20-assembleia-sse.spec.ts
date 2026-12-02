/**
 * PRD §19: "SSE atualiza presença, fila de fala e resultados em menos de 2 s em teste E2E".
 * O morador fica com a assembleia aberta no navegador; a gestão e a conselheira agem pela API, e
 * cada mudança precisa aparecer na tela em até 2 s, sem recarregar (sem SSE, a tela só consulta a
 * cada 5 s).
 */
import { expect, test } from '@playwright/test';
import { entrar, entrarNaTela, relogio, unidadeJardim } from './apoio.js';

const A102 = unidadeJardim(0, '102');
const ATE_2S = { timeout: 2000 };

test('presença, fila de fala e resultado chegam à tela do morador em menos de 2 s', async ({
  page,
}) => {
  // Edital com 10 dias de antecedência e sessão aberta no horário.
  await relogio('2026-12-03T10:00:00-03:00');
  let carlos = await entrar('carlos@kondify.test', { gestao: true });
  const a = await carlos.ok<{ id: string; itens: { id: string }[] }>('POST', '/assembleias', {
    tipo: 'AGE',
    titulo: 'Pintura da fachada (E2E)',
    dataHora: '2026-12-15T19:00:00-03:00',
    modalidade: 'virtual',
    pauta: [{ titulo: 'Aprovar a pintura', quorum: 'maioria_simples' }],
    confirmouRequisitosLegais: true,
  });
  await carlos.ok('POST', `/assembleias/${a.id}/convocar`);
  await relogio('2026-12-15T19:00:05-03:00');
  carlos = await entrar('carlos@kondify.test', { gestao: true });
  await carlos.ok('POST', `/assembleias/${a.id}/abrir`);
  const marta = await entrar('marta@kondify.test', { gestao: true });

  // Pedro (inquilino) só acompanha.
  await entrarNaTela(page, 'pedro@kondify.test');
  await page.goto(`/m/assembleias/${a.id}`);
  await expect(page.getByText('Atualização em tempo real.')).toBeVisible();
  await expect(page.getByText('0 unidade(s) presente(s)')).toBeVisible();
  await expect(page.getByText('Ninguém pediu a palavra.')).toBeVisible();

  await marta.ok('POST', `/assembleias/${a.id}/presenca`, { unidadeId: A102 });
  await expect(page.getByText('1 unidade(s) presente(s)')).toBeVisible(ATE_2S);

  await marta.ok('POST', `/assembleias/${a.id}/fala`);
  const fala = page.getByRole('region', { name: 'Pedidos de fala' });
  await expect(fala.getByRole('listitem').filter({ hasText: 'Marta Conselheira' })).toBeVisible(
    ATE_2S,
  );

  const item = { id: a.id, itemId: a.itens[0]!.id };
  await carlos.ok('POST', `/assembleias/${item.id}/itens/${item.itemId}/abrir`);
  await expect(page.getByText(/Votação aberta\./)).toBeVisible(ATE_2S);
  await marta.ok('POST', `/assembleias/${item.id}/itens/${item.itemId}/votar`, {
    unidadeId: A102,
    opcao: 'sim',
  });
  await carlos.ok('POST', `/assembleias/${item.id}/itens/${item.itemId}/encerrar`);
  await expect(page.getByText('Resultado: Aprovado')).toBeVisible(ATE_2S);
  // Continua no SSE (não caiu para a consulta de 5 s).
  await expect(page.getByText('Atualização em tempo real.')).toBeVisible();
});
