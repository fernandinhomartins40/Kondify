/**
 * PRD §19 (PWA): critérios de instalação do Chrome (os mesmos que o Lighthouse conferia na categoria
 * PWA, removida do Lighthouse 12): manifesto ligado na página, nome, start_url, display standalone,
 * ícones 192 e 512 (e maskable) e service worker ativo controlando a página. Os cabeçalhos de cache
 * (sw.js e index.html sem cache, assets imutáveis) são do nginx: conferidos em produção (ACEITE.md).
 */
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

test('PWA instalável: manifesto completo e service worker ativo', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const r = await request.get(href!);
  expect(r.ok()).toBe(true);
  const m = (await r.json()) as {
    name: string;
    short_name: string;
    start_url: string;
    display: string;
    icons: { src: string; sizes: string; purpose?: string }[];
  };
  expect(m).toMatchObject({ name: 'Kondify', short_name: 'Kondify', display: 'standalone' });
  expect(m.start_url).toMatch(/^\//);
  for (const tamanho of ['192x192', '512x512']) {
    const icone = m.icons.find((i) => i.sizes === tamanho);
    expect(icone, tamanho).toBeTruthy();
    const png = await request.get(icone!.src);
    expect(png.headers()['content-type']).toBe('image/png');
  }
  expect(m.icons.some((i) => i.purpose?.includes('maskable'))).toBe(true);

  // O service worker registra, ativa e passa a controlar a página.
  const escopo = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(escopo).toBe('http://localhost:4173/');
  await page.reload();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});
