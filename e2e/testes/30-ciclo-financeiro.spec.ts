/**
 * PRD §19: ciclo completo com o adaptador `simulado`: gerar → aprovar → registrar → pagar → baixar
 * → fechar o mês → prestação de contas → aprovação do conselho → publicação em /m/transparencia.
 *
 * A gestão age pela API (pelo proxy da PWA, com login, 2FA e reautenticação de verdade); o banco
 * simulado é conectado pela rota da gestão e paga pelo webhook assinado, como um banco real; o
 * worker real registra e baixa (e2e/servidor.ts). O morador confere o resultado na tela.
 */
import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  CONTA_JARDIM,
  entrar,
  entrarNaTela,
  processarFila,
  relogio,
  WEB,
  type Pessoa,
} from './apoio.js';

const COMPETENCIA = '2027-01';
const SEGREDO = `segredo-webhook-e2e-${Date.now()}`;

interface Cobranca {
  id: string;
  status: string;
  valorCentavos: number;
  nossoNumero: string | null;
  linhaDigitavel: string | null;
}

test('ciclo financeiro completo com o banco simulado, até a transparência do morador', async ({
  page,
}) => {
  await relogio('2026-12-20T12:00:00-03:00');
  let carlos: Pessoa = await entrar('carlos@kondify.test', { gestao: true });

  // Conectar o banco simulado e testar (quem testa e ativa é o worker, como no botão da tela).
  const conexao = await carlos.ok<{ id: string; urlWebhook: string | null }>(
    'POST',
    '/conexoes-bancarias',
    {
      contaFinanceiraId: CONTA_JARDIM,
      provedor: 'simulado',
      credenciais: { segredoWebhook: SEGREDO },
    },
  );
  expect(JSON.stringify(conexao)).not.toContain(SEGREDO);
  await carlos.ok('POST', `/conexoes-bancarias/${conexao.id}/testar`);
  await processarFila();
  const conexoes = await carlos.ok<{ itens: { id: string; status: string }[] }>(
    'GET',
    '/conexoes-bancarias',
  );
  expect(conexoes.itens.find((c) => c.id === conexao.id)).toMatchObject({ status: 'ativa' });
  expect(JSON.stringify(conexoes)).not.toContain(SEGREDO);

  // Gerar e aprovar: com o simulado ativo, cada cobrança sai registrada, com boleto e Pix.
  const corpo = { competencia: COMPETENCIA };
  const lote = await carlos.ok<{ quantidade: number }>('POST', '/cobrancas/lote', corpo);
  expect(lote.quantidade).toBe(8);
  const aprovadas = await carlos.ok<{ quantidade: number; cobrancas: Cobranca[] }>(
    'POST',
    '/cobrancas/lote/aprovar',
    corpo,
  );
  expect(aprovadas.quantidade).toBe(8);
  await processarFila();
  const registradas = await Promise.all(
    aprovadas.cobrancas.map((c) => carlos.ok<Cobranca>('GET', `/cobrancas/${c.id}`)),
  );
  for (const c of registradas) {
    expect(c).toMatchObject({ status: 'registrada' });
    expect(c.nossoNumero && c.linhaDigitavel).toBeTruthy();
  }
  const total = registradas.reduce((s, c) => s + c.valorCentavos, 0);
  expect(total).toBe(880_000); // R$ 8.000,00 de taxa ordinária + 10% de fundo de reserva

  // Pagar no vencimento: o "banco" avisa pelo webhook assinado (um aviso repetido não baixa duas vezes).
  await relogio('2027-01-10T15:00:00-03:00');
  for (const c of registradas) {
    const aviso = JSON.stringify({
      idEvento: `pago-${c.nossoNumero}`,
      tipo: 'paga',
      nossoNumero: c.nossoNumero,
      valorPagoCentavos: c.valorCentavos,
      data: '2027-01-10',
    });
    for (let i = 0; i < 2; i++) {
      const r = await page.request.post(`${WEB}/api/webhooks/bancos/simulado/${conexao.id}`, {
        data: aviso,
        headers: {
          'content-type': 'application/json',
          'x-kondify-assinatura': `sha256=${createHmac('sha256', SEGREDO).update(aviso).digest('hex')}`,
        },
      });
      expect(r.status(), await r.text()).toBe(200);
    }
  }
  await processarFila();
  carlos = await entrar('carlos@kondify.test', { gestao: true });
  for (const c of registradas)
    expect(await carlos.ok<Cobranca>('GET', `/cobrancas/${c.id}`)).toMatchObject({
      status: 'paga',
    });

  // Mês terminado: fechar, gerar a prestação e mandar ao conselho.
  await relogio('2027-02-05T10:00:00-03:00');
  carlos = await entrar('carlos@kondify.test', { gestao: true });
  const justificativas = {
    justificativaAnexos: 'Recebimentos pelo banco, sem nota',
    justificativaPendencias: 'Sem extrato importado no teste',
  };
  // Os meses fecham em ordem (D63): primeiro os anteriores que ficaram abertos (o do seed).
  const { itens: meses } = await carlos.ok<{ itens: { mes: string; status: string }[] }>(
    'GET',
    '/competencias',
  );
  for (const m of meses
    .filter((x) => x.mes < COMPETENCIA && x.status === 'aberta')
    .sort((a, b) => a.mes.localeCompare(b.mes)))
    await carlos.ok('POST', `/competencias/${m.mes}/fechar`, justificativas);
  const fechado = await carlos.ok<{ status: string }>(
    'POST',
    `/competencias/${COMPETENCIA}/fechar`,
    {
      justificativaAnexos: 'Recebimentos pelo banco, sem nota',
      justificativaPendencias: 'Sem extrato importado no teste',
    },
  );
  expect(fechado.status).toBe('fechada');
  const prestacao = await carlos.ok<{
    id: string;
    status: string;
    balancete: { receitas: { grupo: string; valorCentavos: number }[] };
  }>('POST', '/prestacoes-contas', corpo);
  expect(prestacao.balancete.receitas).toEqual([
    { grupo: 'Taxa ordinária', valorCentavos: 800_000 },
    { grupo: 'Fundo de reserva', valorCentavos: 80_000 },
  ]);
  await carlos.ok('POST', `/prestacoes-contas/${prestacao.id}/enviar`);

  // O síndico não aprova a própria prestação; a conselheira aprova.
  const negado = await carlos.chamar('POST', `/prestacoes-contas/${prestacao.id}/aprovar`);
  expect(negado.status).toBe(403);
  const marta = await entrar('marta@kondify.test', { gestao: true });
  expect(
    await marta.ok<{ status: string }>('POST', `/prestacoes-contas/${prestacao.id}/aprovar`),
  ).toMatchObject({ status: 'aprovada' });
  expect(
    await carlos.ok<{ status: string }>('POST', `/prestacoes-contas/${prestacao.id}/publicar`),
  ).toMatchObject({ status: 'publicada' });

  // O morador vê na transparência: entradas somadas, sem unidade, e a prestação para baixar.
  await entrarNaTela(page, 'pedro@kondify.test');
  await page.goto('/m/transparencia');
  await page.getByLabel('Mês').fill(COMPETENCIA);
  const entradas = page.getByRole('region', { name: 'Entradas' });
  await expect(entradas).toContainText('Taxa ordinária');
  await expect(entradas).toContainText(/8\.000,00/);
  await expect(entradas).toContainText(/800,00/);
  const prestacoes = page.getByRole('region', { name: 'Prestações de contas' });
  await expect(prestacoes).toContainText('01/2027');
  const download = page.waitForEvent('download');
  await prestacoes.getByRole('button', { name: 'Baixar 01/2027' }).click();
  expect((await download).suggestedFilename()).toBe('prestacao-2027-01.pdf');
});
