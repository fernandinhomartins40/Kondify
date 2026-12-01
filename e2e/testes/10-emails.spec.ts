/**
 * Fluxos de e-mail no navegador (A13): o link sai do e-mail que a API gravou, lido pela caixa de
 * saída que só existe no servidor de teste (e2e/servidor.ts).
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const API = 'http://127.0.0.1:3100';
const SENHA = 'uma frase longa de teste 2026';

interface Email {
  assunto: string;
  html: string;
  texto: string;
}

/** O último e-mail para o endereço; o link do botão precisa ser o mesmo no HTML e no texto. */
async function linkDoEmail(request: APIRequestContext, para: string, caminho: string) {
  let emails: Email[] = [];
  await expect
    .poll(async () => {
      emails = await (
        await request.get(`${API}/e2e/emails?para=${encodeURIComponent(para)}`)
      ).json();
      return emails.length;
    })
    .toBeGreaterThan(0);
  const e = emails[0]!;
  const re = new RegExp(`https?://[^\\s"]*${caminho}[^\\s"&]*`);
  const noTexto = re.exec(e.texto)?.[0];
  const noHtml = re.exec(e.html.replaceAll('&amp;', '&'))?.[0];
  expect(noTexto).toBeTruthy();
  expect(noHtml).toBe(noTexto);
  return { email: e, caminho: new URL(noTexto!).pathname };
}

async function entrar(page: Page, email: string, senha: string) {
  await page.goto('/entrar');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

test('cadastro → e-mail → criar senha → entrar', async ({ page, request }) => {
  const email = `cadastro.${Date.now()}@kondify.test`;
  await page.goto('/cadastro');
  await page.getByLabel('Seu nome').fill('Síndica Nova');
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByText('Enviamos um e-mail com o próximo passo')).toBeVisible();

  const { email: e, caminho } = await linkDoEmail(request, email, '/cadastro/');
  expect(e.assunto).toBe('Confirme seu e-mail no Kondify');
  await page.goto(caminho);
  await page.getByLabel('Senha', { exact: true }).fill(SENHA);
  await page.getByLabel('Confirme a senha').fill(SENHA);
  await page.getByRole('button', { name: 'Confirmar e-mail e criar senha' }).click();
  await expect(page.getByRole('heading', { name: 'E-mail confirmado' })).toBeVisible();

  await page.getByRole('link', { name: 'Entrar e continuar' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(SENHA);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).not.toHaveURL(/\/entrar/);
});

test('esqueci a senha → e-mail → senha fraca recusada → nova senha → entrar; link usado não vale', async ({
  page,
  request,
}) => {
  const email = 'julia@kondify.test';
  await page.goto('/entrar');
  await page.getByRole('link', { name: 'Esqueci minha senha' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Enviar link' }).click();
  await expect(page.getByText('Se houver uma conta com este e-mail')).toBeVisible();

  const { email: e, caminho } = await linkDoEmail(request, email, '/recuperar/');
  expect(e.assunto).toBe('Crie uma nova senha no Kondify');
  await page.goto(caminho);
  const salvar = async (senha: string) => {
    await page.getByLabel('Nova senha', { exact: true }).fill(senha);
    await page.getByLabel('Confirme a nova senha').fill(senha);
    await page.getByRole('button', { name: 'Salvar nova senha' }).click();
  };
  await salvar('1234567890');
  await expect(page.getByRole('heading', { name: 'Criar nova senha' })).toBeVisible();
  await expect(page.getByText('Essa senha é muito comum').first()).toBeVisible();
  await expect(page.getByText('Senha alterada. Entre com a nova senha.')).toHaveCount(0);

  await salvar(SENHA);
  await expect(page.getByText('Senha alterada. Entre com a nova senha.')).toBeVisible();
  await entrar(page, email, SENHA);
  await expect(page).toHaveURL(/\/m(\/|$)/);

  // O mesmo link, de novo: já foi usado.
  await page.goto(caminho);
  await salvar(`${SENHA} outra`);
  await expect(page.getByRole('link', { name: 'Pedir um novo link' })).toBeVisible();
});
