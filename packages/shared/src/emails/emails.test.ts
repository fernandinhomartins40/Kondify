import { describe, expect, it } from 'vitest';
import { CAMINHO_LOGO_EMAIL, montarEmail, type ConteudoEmail } from './index.js';

const APP = 'https://www.kondify.com.br';
const montar = (extra: Partial<ConteudoEmail> = {}) =>
  montarEmail({
    appUrl: APP,
    assunto: 'Assunto',
    resumo: 'Resumo',
    titulo: 'Título',
    blocos: [],
    ...extra,
  });

describe('montarEmail', () => {
  it('leva a logo real, o botão, o link de reserva e a versão em texto', () => {
    const url = `${APP}/recuperar/abc?x=1&y=2`;
    const m = montar({
      nome: 'Ana',
      blocos: [
        { tipo: 'texto', texto: 'Primeira linha.\n\nSegunda linha.' },
        { tipo: 'lista', itens: ['Um', 'Dois'] },
        { tipo: 'dados', itens: [['Valor', 'R$ 10,00']] },
        { tipo: 'codigo', codigo: '123456' },
        { tipo: 'aviso', tom: 'alerta', texto: 'Atenção.' },
      ],
      botao: { rotulo: 'Abrir', url },
      nota: 'Nota final.',
      motivo: 'Motivo do envio.',
    });
    expect(m.html).toContain(`src="${APP}${CAMINHO_LOGO_EMAIL}"`);
    expect(m.html).toContain('alt="Kondify"');
    expect(m.html.split(`href="${APP}/recuperar/abc?x=1&amp;y=2"`)).toHaveLength(3);
    expect(m.html).toContain('R$&nbsp;10,00');
    for (const t of ['Olá, Ana.', 'Segunda linha.', 'Dois', '10,00', '123456', 'Atenção.']) {
      expect(m.html).toContain(t);
      expect(m.texto).toContain(t);
    }
    expect(m.texto).toContain(url);
    expect(m.texto).toContain('- Um\n- Dois');
    expect(m.texto).toContain('Valor: R$ 10,00');
    expect(m.texto).toContain('Nota final.');
    expect(m.texto).toContain('Motivo do envio.');
  });

  it('escapa todo texto variável e não tem script, formulário nem recurso de outro site', () => {
    const x = `<img src=x onerror="alert('1')">`;
    const { html } = montar({
      assunto: x,
      resumo: x,
      titulo: x,
      nome: x,
      blocos: [
        { tipo: 'texto', texto: x },
        { tipo: 'lista', itens: [x] },
        { tipo: 'dados', itens: [[x, x]] },
        { tipo: 'codigo', codigo: x },
        { tipo: 'aviso', tom: 'erro', texto: x },
      ],
      botao: { rotulo: x, url: `${APP}/?q="><script>` },
      nota: x,
      motivo: x,
    });
    expect(html).not.toContain('<img src=x');
    expect(html).not.toMatch(/<script|<form|<iframe|<link|@import/i);
    expect(html.match(/<img /g)).toHaveLength(1);
    for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g))
      expect(url!.startsWith(APP)).toBe(true);
  });

  it('o assunto fica em uma linha só (sem injeção de cabeçalho)', () => {
    const { assunto } = montar({
      assunto: 'Olá\r\nBcc: outro@exemplo.test' + String.fromCharCode(0x2028) + 'fim',
    });
    expect(assunto).toBe('Olá Bcc: outro@exemplo.test fim');
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,x',
    'http://www.kondify.com.br/x',
    'https://usuario:senha@exemplo.test/',
    '/relativo',
    '',
  ])('recusa o link %j', (url) => {
    expect(() => montar({ botao: { rotulo: 'Abrir', url } })).toThrow('Link inválido');
  });

  it('aceita localhost em http e omite saudação, botão e nota quando não informados', () => {
    const m = montar({ appUrl: 'http://localhost:5173' });
    expect(m.html).toContain(`src="http://localhost:5173${CAMINHO_LOGO_EMAIL}"`);
    expect(m.html).not.toContain('Olá,');
    expect(m.html).not.toContain('Se o botão não abrir');
    expect(m.texto).toContain('necessário para usar o Kondify');
  });
});
