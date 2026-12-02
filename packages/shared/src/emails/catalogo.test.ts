import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CAMINHO_LOGO_EMAIL,
  DESTINOS_AVISO,
  EXEMPLOS_EMAIL,
  emailAviso,
  emailConvite,
  ehCaminhoAviso,
} from './index.js';

const APP = 'https://www.kondify.com.br';
const desescapar = (t: string) =>
  t
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

describe('catálogo de e-mails', () => {
  for (const [nome, ex] of Object.entries(EXEMPLOS_EMAIL)) {
    it(`${nome}: logo, assunto, resumo, texto equivalente, links e tamanho`, () => {
      const m = ex.montar();
      expect(m.html).toContain(`src="${APP}${CAMINHO_LOGO_EMAIL}"`);
      expect(m.assunto.trim()).not.toBe('');
      expect(m.assunto).not.toMatch(/[\r\n]/);
      const resumo = /<div style="display:none[^>]*>([^&<]*)/.exec(m.html)?.[1] ?? '';
      expect(resumo.trim()).not.toBe('');
      for (const t of [m.assunto, m.html, m.texto]) expect(t).not.toMatch(/undefined|null|NaN/);
      expect(Buffer.byteLength(m.html)).toBeLessThan(90 * 1024);
      // Texto equivalente: título, cada parágrafo e cada link do HTML também estão no texto.
      const titulo = /<h1[^>]*>([^<]*)<\/h1>/.exec(m.html)![1]!;
      expect(m.texto).toContain(desescapar(titulo));
      for (const [, p] of m.html.matchAll(/<p style="margin:0 0 16px[^>]*>([^<]*)<\/p>/g))
        expect(m.texto).toContain(desescapar(p!));
      const links = [...m.html.matchAll(/href="([^"]*)"/g)].map((x) => desescapar(x[1]!));
      expect(links.length).toBeGreaterThan(0);
      for (const l of links) {
        expect(l.startsWith(`${APP}/`)).toBe(true);
        if (!['/', '/privacidade'].includes(new URL(l).pathname)) expect(m.texto).toContain(l);
      }
    });
  }

  it('o valor em reais não quebra a linha entre "R$" e o número', () => {
    const m = EXEMPLOS_EMAIL.cobranca.montar();
    expect(m.html).toContain('R$&nbsp;650,00');
    expect(m.texto).toContain('R$ 650,00');
  });

  it('escapa HTML malicioso em nome, título, texto e condomínio', () => {
    const mal = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    const m = emailAviso({
      appUrl: APP,
      nome: mal,
      condominio: mal,
      titulo: `${mal}\r\nBcc: x@y.z`,
      texto: `Motivo: ${mal}`,
      caminho: '/m/multas',
    });
    const c = emailConvite({
      appUrl: APP,
      nome: mal,
      condominio: mal,
      papel: 'morador',
      link: `${APP}/convite/x`,
    });
    for (const html of [m.html, c.html]) {
      expect(html).not.toContain('<script');
      expect(html).not.toContain('<img src=x');
      expect(html).toContain('&lt;script&gt;');
    }
    expect(m.assunto).not.toMatch(/[\r\n]/);
  });

  it('o botão do aviso só leva a destinos da lista; sem caminho, abre o início', () => {
    expect(ehCaminhoAviso('/m/cobrancas')).toBe(true);
    for (const v of [
      'https://mal.example/',
      '//mal.example',
      '/m/cobrancas?x=1',
      'toString',
      1,
      null,
    ])
      expect(ehCaminhoAviso(v)).toBe(false);
    const m = emailAviso({ appUrl: APP, nome: 'A', condominio: 'C', titulo: 'T', texto: 'X' });
    expect(m.html).toContain(`href="${APP}/inicio"`);
    expect(m.html).toContain(DESTINOS_AVISO['/inicio']);
  });

  it('não há HTML de e-mail fora de packages/shared/src/emails', () => {
    const raiz = join(__dirname, '../../../..');
    // Da tarefa A14 (assinatura do SaaS e avisos da plataforma).
    const daA14 = /(saas|super|alertaBackup|plataforma)[^/]*$/i;
    const achados: string[] = [];
    const varrer = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) {
          if (!['node_modules', 'dist', 'test'].includes(n)) varrer(p);
        } else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) && !daA14.test(n)) {
          if (
            /<!doctype html|<html[\s>]|function escHtml|layoutEmail\(/i.test(
              readFileSync(p, 'utf8'),
            )
          )
            achados.push(relative(raiz, p).replaceAll('\\', '/'));
        }
      }
    };
    for (const app of ['apps/api/src', 'apps/worker/src', 'packages']) varrer(join(raiz, app));
    expect(achados.filter((a) => !a.startsWith('packages/shared/src/emails/'))).toEqual([]);
  }, 30_000); // varre o repositório inteiro: lento com a cobertura ligada
});
