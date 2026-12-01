import { describe, expect, it } from 'vitest';
import {
  CATALOGO_EMAIL_PLATAFORMA,
  emailComunicadoPlataforma,
  emailsSindico,
  reaisEmail,
} from './index.js';

describe('e-mails da plataforma', () => {
  it('todos os modelos montam, com id único, e só com links do site', () => {
    const ids = new Set<string>();
    for (const m of CATALOGO_EMAIL_PLATAFORMA) {
      expect(ids.has(m.id), m.id).toBe(false);
      ids.add(m.id);
      const e = m.exemplo();
      expect(e.assunto.startsWith('Kondify: '), m.id).toBe(true);
      expect(e.html).not.toMatch(/<script|javascript:/i);
      for (const [, url] of e.html.matchAll(/href="([^"]+)"/g))
        expect(url!.startsWith('https://www.kondify.com.br/'), `${m.id} ${url}`).toBe(true);
    }
    expect(ids.size).toBeGreaterThanOrEqual(29);
  });

  it('escapa o texto do comunicado e o nome do condomínio', () => {
    const e = emailComunicadoPlataforma({
      appUrl: 'https://www.kondify.com.br',
      nome: 'Ana',
      titulo: 'Oi <b>',
      texto: '<a href="https://mal.example">clique</a>',
    });
    expect(e.html).not.toContain('<a href="https://mal.example"');
    expect(e.html).toContain('&lt;a href=&quot;https://mal.example&quot;&gt;');
    const f = emailsSindico.restabelecido({
      appUrl: 'https://www.kondify.com.br',
      nome: 'Ana',
      condominio: '<img src=x onerror=1>',
    });
    expect(f.html).not.toContain('<img src=x');
  });

  it('valores em reais a partir de centavos', () => {
    expect(reaisEmail(34_900)).toBe('R$ 349,00');
    expect(reaisEmail(123_456_789)).toBe('R$ 1.234.567,89');
    expect(reaisEmail(5)).toBe('R$ 0,05');
  });
});
