import { expect, test } from '@playwright/test';

test('API responde saúde pelo proxy da PWA', async ({ request }) => {
  const r = await request.get('/api/saude');
  expect(r.ok()).toBe(true);
  expect(await r.json()).toEqual({ ok: true, versao: 'e2e' });
});

test('landing em português com a proposta do produto', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Seu condomínio. Nas suas mãos.',
  );
  await expect(page).toHaveTitle('Kondify — Autogestão condominial');
  await page.getByRole('link', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/entrar$/);
});
