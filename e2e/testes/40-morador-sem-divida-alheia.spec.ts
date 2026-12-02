/**
 * PRD §19: "Morador nunca vê dívida de outra unidade em nenhuma tela ou endpoint".
 *
 * Pedro é inquilino da A202 no Jardim; as outras 7 unidades têm cobranças (do seed e do ciclo
 * financeiro, se ele rodou antes), várias vencidas. A gestão lista o que existe; o morador varre
 * TODAS as rotas GET sem parâmetro do contrato e as telas do morador, e não pode encontrar nenhuma
 * cobrança, unidade ou rótulo de outra unidade. As rotas pelo id respondem como se não existissem.
 */
import { expect, test } from '@playwright/test';
import { API, entrar, entrarNaTela, unidadeJardim } from './apoio.js';

interface Cobranca {
  id: string;
  unidadeId: string;
  status: string;
}

const A202 = unidadeJardim(0, '202');

test('o morador não encontra dívida de outra unidade em nenhuma rota nem tela', async ({
  page,
}) => {
  const carlos = await entrar('carlos@kondify.test', { gestao: true });
  const cobrancas: Cobranca[] = [];
  let cursor: string | null = null;
  do {
    const pagina: { itens: Cobranca[]; proximoCursor: string | null } = await carlos.ok(
      'GET',
      `/cobrancas?limite=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    cobrancas.push(...pagina.itens);
    cursor = pagina.proximoCursor;
  } while (cursor);
  const unidades = (
    await carlos.ok<{ itens: { id: string; rotulo: string }[] }>('GET', '/unidades?limite=100')
  ).itens;
  const outras = unidades.filter((u) => u.id !== A202);
  const alheias = cobrancas.filter((c) => c.unidadeId !== A202);
  expect(outras).toHaveLength(7);
  expect(alheias.filter((c) => c.status === 'vencida').length).toBeGreaterThan(0);
  const proibidos = [...alheias.map((c) => c.id), ...outras.map((u) => u.id)];

  const pedro = await entrarNaTela(page, 'pedro@kondify.test');
  const minha = await pedro.ok<{ unidadeId: string; rotulo: string }>('GET', '/m/unidade');
  expect(minha.unidadeId).toBe(A202);
  const minhas = await pedro.ok<{ itens: Cobranca[] }>('GET', '/m/cobrancas');
  expect(minhas.itens.length).toBeGreaterThan(0);
  expect(new Set(minhas.itens.map((c) => c.unidadeId))).toEqual(new Set([A202]));

  // Todas as rotas GET sem parâmetro: nenhuma resposta traz cobrança ou unidade de outra pessoa.
  const rotas = (await (await page.request.get(`${API}/e2e/rotas-get`)).json()) as {
    nome: string;
    caminho: string;
  }[];
  expect(rotas.length).toBeGreaterThan(50);
  const vazamentos: string[] = [];
  const respostas: Record<string, number> = {};
  for (const r of rotas) {
    const { status, texto } = await pedro.chamar('GET', r.caminho);
    respostas[r.nome] = status;
    for (const id of proibidos) if (texto.includes(id)) vazamentos.push(`${r.nome} → ${id}`);
  }
  expect(vazamentos).toEqual([]);
  // A varredura leu as telas dele de verdade; as visões da gestão estão fechadas.
  for (const nome of ['mInicio', 'mCobrancas', 'mUnidade', 'mTransparencia'])
    expect(respostas[nome], nome).toBe(200);
  for (const nome of ['cobrancasListar', 'inadimplencia', 'lancamentosListar'])
    expect(respostas[nome], nome).toBe(403);

  // Pelo id, a cobrança de outra unidade não existe para ele.
  for (const c of alheias.slice(0, 5)) {
    expect((await pedro.chamar('GET', `/m/cobrancas/${c.id}`)).status).toBe(404);
    expect((await pedro.chamar('GET', `/cobrancas/${c.id}`)).status).toBe(403);
  }

  // As telas do morador: nenhum rótulo de outra unidade.
  const telas: [string, string][] = [
    ['/m', 'Início'],
    ['/m/cobrancas', minha.rotulo],
    ['/m/unidade', minha.rotulo],
    ['/m/transparencia', 'Transparência'],
  ];
  for (const [caminho, esperado] of telas) {
    await page.goto(caminho);
    await expect(page.getByRole('main')).toContainText(esperado);
    const texto = await page.getByRole('main').innerText();
    for (const u of outras) expect(texto, `${caminho} mostra ${u.rotulo}`).not.toContain(u.rotulo);
  }
});
