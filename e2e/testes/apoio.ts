/**
 * Apoio dos fluxos do PRD §19 no E2E: login real (senha e TOTP pela API, com o código calculado
 * aqui), relógio e worker do servidor de teste (e2e/servidor.ts) e chamadas à API pelo proxy da PWA.
 */
import { createHash, createHmac } from 'node:crypto';
import { expect, request, type APIRequestContext, type Page } from '@playwright/test';
import { SENHA_E2E } from '../constantes.js';

export const API = 'http://127.0.0.1:3100';
export const WEB = 'http://localhost:4173';
export const SENHA = SENHA_E2E;

/** Mesmo UUID determinístico do seed (packages/db/src/seed/index.ts, `idFixo`). */
export function idFixo(chave: string): string {
  const h = createHash('sha1').update(`kondify:seed:v1:${chave}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

export const JARDIM = idFixo('condominio:jardim');
export const CONTA_JARDIM = idFixo('conta:jardim:corrente');
export const unidadeJardim = (bloco: 0 | 1, numero: string) =>
  idFixo(`unidade:jardim:${bloco}:${numero}`);

/* ------------------------------------------------------- servidor de teste */

export async function relogio(para: string | null): Promise<void> {
  const ctx = await request.newContext();
  const r = await ctx.post(`${API}/e2e/relogio`, {
    data: { para },
    headers: { 'x-requested-with': 'kondify' },
  });
  expect(r.status()).toBe(200);
  await ctx.dispose();
}

async function agoraNoServidor(): Promise<number> {
  const ctx = await request.newContext();
  const { agora } = (await (await ctx.get(`${API}/e2e/relogio`)).json()) as { agora: string };
  await ctx.dispose();
  return new Date(agora).getTime();
}

/** Uma rodada da fila do worker (registro, webhooks, e-mails…), como o cron a cada 5 s. */
export async function processarFila(): Promise<void> {
  const ctx = await request.newContext();
  const r = await ctx.post(`${API}/e2e/worker/processar-fila`, {
    headers: { 'x-requested-with': 'kondify' },
  });
  expect(await r.json()).toEqual({ ok: true });
  await ctx.dispose();
}

/* -------------------------------------------------------------------- TOTP */

function deBase32(texto: string): Buffer {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...texto.replace(/=+$/, '').toUpperCase()]
    .map((c) => alfabeto.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

/** RFC 6238 (SHA-1, 6 dígitos, 30 s), igual aos apps autenticadores. */
function codigoDoPasso(segredo: string, passo: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const h = createHmac('sha1', deBase32(segredo)).update(contador).digest();
  const n = (h.readUInt32BE(h[h.length - 1]! & 0xf) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, '0');
}

/** Segredo e último passo usado por conta (a API recusa reusar um passo). */
const totp = new Map<string, { segredo: string; ultimo: number }>();

/** O próximo código ainda não usado, dentro da janela de ±1 passo do relógio da API. */
async function proximoCodigo(email: string): Promise<string> {
  const t = totp.get(email)!;
  for (;;) {
    const atual = Math.floor((await agoraNoServidor()) / 30_000);
    const passo = Math.max(t.ultimo + 1, atual);
    if (passo <= atual + 1) {
      t.ultimo = passo;
      return codigoDoPasso(t.segredo, passo);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/* --------------------------------------------------------------- sessões */

let ipSeq = 0;

export interface Pessoa {
  email: string;
  ctx: APIRequestContext;
  /** Chama a API pelo proxy da PWA e exige 200. */
  ok<T = unknown>(metodo: string, caminho: string, corpo?: unknown): Promise<T>;
  /** Chama a API e devolve status e texto. */
  chamar(
    metodo: string,
    caminho: string,
    corpo?: unknown,
  ): Promise<{ status: number; texto: string }>;
}

function pessoa(email: string, ctx: APIRequestContext, headers: Record<string, string>): Pessoa {
  const chamar = async (metodo: string, caminho: string, corpo?: unknown) => {
    const r = await ctx.fetch(`${WEB}/api${caminho}`, {
      method: metodo,
      headers,
      ...(corpo === undefined ? {} : { data: corpo }),
    });
    return { status: r.status(), texto: await r.text() };
  };
  return {
    email,
    ctx,
    chamar,
    async ok<T>(metodo: string, caminho: string, corpo?: unknown) {
      const r = await chamar(metodo, caminho, corpo);
      expect(r.status, `${metodo} ${caminho} (${email}): ${r.texto}`).toBe(200);
      return JSON.parse(r.texto) as T;
    },
  };
}

/**
 * Entra como a pessoa (senha; TOTP se ativo). `gestao`: ativa o 2FA na primeira vez (como na tela
 * de ativação) e reautentica (senha + TOTP), para as ações críticas. `ctx`: o do navegador
 * (`page.request`), para a tela usar a mesma sessão.
 */
export async function entrar(
  email: string,
  opcoes: { gestao?: boolean; ctx?: APIRequestContext } = {},
): Promise<Pessoa> {
  const ctx = opcoes.ctx ?? (await request.newContext());
  ipSeq += 1;
  // IP próprio por login: o limite de 10 logins por IP é persistente e o servidor é um só.
  const headers = {
    'x-requested-with': 'kondify',
    'x-forwarded-for': `10.77.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`,
    'x-condominio': JARDIM,
  };
  const p = pessoa(email, ctx, headers);
  const sessao = await p.ok<{ etapa: 'ok' | 'totp' }>('POST', '/auth/entrar', {
    email,
    senha: SENHA,
  });
  if (sessao.etapa === 'totp')
    await p.ok('POST', '/auth/2fa', { codigo: await proximoCodigo(email) });
  if (!opcoes.gestao) return p;
  if (!totp.has(email)) {
    // Ativar o 2FA pede a senha de novo (D60); sem 2FA ativo, a reautenticação é só a senha.
    await p.ok('POST', '/auth/reautenticar', { senha: SENHA });
    const { segredo } = await p.ok<{ segredo: string }>('POST', '/me/2fa/iniciar');
    totp.set(email, { segredo, ultimo: 0 });
    await p.ok('POST', '/me/2fa/confirmar', { codigo: await proximoCodigo(email) });
  }
  await p.ok('POST', '/auth/reautenticar', { senha: SENHA, codigo: await proximoCodigo(email) });
  return p;
}

/** Entra pelo navegador (mesma sessão da página) com o condomínio Jardim escolhido. */
export async function entrarNaTela(page: Page, email: string): Promise<Pessoa> {
  await page.addInitScript((id) => window.localStorage.setItem('kondify:condominio', id), JARDIM);
  return entrar(email, { ctx: page.request });
}
