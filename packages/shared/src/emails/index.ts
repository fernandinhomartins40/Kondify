/**
 * Modelo único dos e-mails do Kondify (D49), usado pela API e pelo worker. Cada e-mail é uma lista
 * de blocos: o HTML e o texto saem da mesma fonte, e todo valor variável é escapado aqui.
 *
 * HTML para programas de e-mail: tabelas, estilo inline e largura fixa, sem CSS externo, fonte
 * externa, script, formulário ou pixel de rastreio. A logo é um PNG público do próprio site.
 */

/** Trocar a arte exige um nome novo: programas de e-mail guardam a imagem em cache. */
export const CAMINHO_LOGO_EMAIL = '/emails/logo-v1.png';

const COR = {
  petroleo: '#173f46',
  petroleoEscuro: '#10343b',
  dourado: '#c39443',
  douradoTexto: '#7d5a1b',
  douradoSuave: '#f8f0e0',
  fundo: '#f4f7f6',
  branco: '#ffffff',
  texto: '#263b3b',
  textoSuave: '#516666',
  borda: '#dde6e5',
  superficie: '#eaf0ef',
} as const;

const TONS = {
  info: { fundo: '#e3eff1', borda: '#235a66' },
  sucesso: { fundo: '#e3f6ee', borda: '#0f7d56' },
  alerta: { fundo: '#fff4d6', borda: '#8a5a00' },
  erro: { fundo: '#fdecea', borda: '#b42318' },
} as const;

const FONTE = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export type BlocoEmail =
  /** Parágrafo. Cada quebra de linha vira um parágrafo. */
  | { tipo: 'texto'; texto: string }
  | { tipo: 'lista'; itens: readonly string[] }
  /** Rótulo e valor (ex.: vencimento, valor). */
  | { tipo: 'dados'; itens: readonly (readonly [rotulo: string, valor: string])[] }
  /** Código de uso único, em destaque. */
  | { tipo: 'codigo'; codigo: string }
  | { tipo: 'aviso'; tom: keyof typeof TONS; texto: string };

export interface ConteudoEmail {
  /** Endereço do site, de onde vem a logo. */
  appUrl: string;
  assunto: string;
  /** Resumo que aparece ao lado do assunto na caixa de entrada. Sem dado sensível. */
  resumo: string;
  titulo: string;
  /** Nome de quem recebe ("Olá, Ana."). Omita quando o e-mail puder chegar a outra pessoa. */
  nome?: string;
  blocos: readonly BlocoEmail[];
  botao?: { rotulo: string; url: string };
  /** Depois do botão (ex.: "Se não foi você, ignore este e-mail."). */
  nota?: string;
  /** Por que a pessoa recebeu este e-mail. */
  motivo?: string;
}

export interface EmailMontado {
  assunto: string;
  html: string;
  texto: string;
}

export function escHtml(t: string): string {
  return t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Uma linha só: quebra de linha no assunto permitiria injetar cabeçalhos. */
function umaLinha(t: string): string {
  return t
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** Só https (ou http em localhost, no desenvolvimento) e sem usuário ou senha na URL. */
function urlSegura(url: string): string {
  const u = URL.canParse(url) ? new URL(url) : null;
  const local = u?.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (!u || (u.protocol !== 'https:' && !local) || u.username || u.password)
    throw new Error('Link inválido no e-mail.');
  return u.href;
}

const linhas = (t: string) =>
  t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

const paragrafo = (texto: string, estilo = '') =>
  `<p style="margin:0 0 16px;font-family:${FONTE};font-size:16px;line-height:1.6;color:${COR.texto};${estilo}">${escHtml(texto)}</p>`;

const tabela = (conteudo: string, atributos = '') =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${atributos}>${conteudo}</table>`;

function blocoHtml(b: BlocoEmail): string {
  switch (b.tipo) {
    case 'texto':
      return linhas(b.texto)
        .map((l) => paragrafo(l))
        .join('');
    case 'lista':
      return tabela(
        b.itens
          .map(
            (i) =>
              `<tr><td width="24" valign="top" style="font-family:${FONTE};font-size:16px;line-height:1.6;color:${COR.dourado}">&#9679;</td><td style="padding-bottom:8px;font-family:${FONTE};font-size:16px;line-height:1.6;color:${COR.texto}">${escHtml(i)}</td></tr>`,
          )
          .join(''),
        ' style="margin:0 0 16px"',
      );
    case 'dados':
      return tabela(
        b.itens
          .map(([rotulo, valor], i) => {
            const borda = i ? `border-top:1px solid ${COR.borda};` : '';
            return `<tr><td width="42%" style="${borda}padding:12px 16px;font-family:${FONTE};font-size:14px;line-height:1.5;color:${COR.textoSuave}">${escHtml(rotulo)}</td><td width="58%" align="right" style="${borda}padding:12px 16px;font-family:${FONTE};font-size:15px;line-height:1.5;font-weight:700;color:${COR.texto};overflow-wrap:break-word">${escHtml(valor)}</td></tr>`;
          })
          .join(''),
        ` bgcolor="${COR.fundo}" style="table-layout:fixed;margin:0 0 20px;background-color:${COR.fundo};border:1px solid ${COR.borda};border-radius:12px;border-collapse:separate"`,
      );
    case 'codigo':
      return tabela(
        `<tr><td align="center" style="padding:20px 12px;font-family:Consolas,Menlo,'Courier New',monospace;font-size:32px;line-height:1.2;font-weight:700;letter-spacing:8px;color:${COR.petroleo}">${escHtml(b.codigo)}</td></tr>`,
        ` bgcolor="${COR.douradoSuave}" style="margin:0 0 20px;background-color:${COR.douradoSuave};border:1px solid ${COR.dourado};border-radius:12px;border-collapse:separate"`,
      );
    case 'aviso': {
      const tom = TONS[b.tom];
      return tabela(
        `<tr><td style="padding:14px 16px;border-left:4px solid ${tom.borda};font-family:${FONTE};font-size:15px;line-height:1.5;color:${COR.texto}">${linhas(b.texto).map(escHtml).join('<br>')}</td></tr>`,
        ` bgcolor="${tom.fundo}" style="margin:0 0 20px;background-color:${tom.fundo}"`,
      );
    }
  }
}

function blocoTexto(b: BlocoEmail): string {
  switch (b.tipo) {
    case 'texto':
    case 'aviso':
      return linhas(b.texto).join('\n\n');
    case 'lista':
      return b.itens.map((i) => `- ${umaLinha(i)}`).join('\n');
    case 'dados':
      return b.itens.map(([r, v]) => `${umaLinha(r)}: ${umaLinha(v)}`).join('\n');
    case 'codigo':
      return umaLinha(b.codigo);
  }
}

function botaoHtml(rotulo: string, url: string): string {
  const href = escHtml(url);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px"><tr><td align="center" bgcolor="${COR.petroleo}" style="background-color:${COR.petroleo};border-radius:10px;border-bottom:3px solid ${COR.dourado}"><a href="${href}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:15px 30px;font-family:${FONTE};font-size:16px;line-height:1.2;font-weight:700;color:${COR.branco};text-decoration:none">${escHtml(rotulo)}</a></td></tr></table>
<p style="margin:0 0 20px;font-family:${FONTE};font-size:13px;line-height:1.5;color:${COR.textoSuave}">Se o botão não abrir, copie este endereço no navegador:<br><a href="${href}" target="_blank" rel="noopener noreferrer" style="color:${COR.petroleo};word-break:break-all">${href}</a></p>`;
}

const MOTIVO_PADRAO = 'Você recebeu este e-mail porque ele é necessário para usar o Kondify.';

const formatoMomento = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "01/12/2026 às 14:30", no horário de Brasília. */
export function dataHoraEmail(d: Date): string {
  return formatoMomento.format(d).replace(', ', ' às ');
}

export function montarEmail(c: ConteudoEmail): EmailMontado {
  const site = new URL(urlSegura(c.appUrl)).origin;
  const assunto = umaLinha(c.assunto);
  const titulo = umaLinha(c.titulo);
  const nome = c.nome && umaLinha(c.nome);
  const botao = c.botao && { rotulo: umaLinha(c.botao.rotulo), url: urlSegura(c.botao.url) };
  const motivo = c.motivo ?? MOTIVO_PADRAO;

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${escHtml(assunto)}</title>
</head>
<body style="margin:0;padding:0;background-color:${COR.fundo};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${COR.fundo}">${escHtml(umaLinha(c.resumo))}${'&#8203;&nbsp;'.repeat(40)}</div>
${tabela(
  `<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto">
<tr><td align="center" bgcolor="${COR.petroleo}" style="padding:26px 24px;background-color:${COR.petroleo};border-radius:16px 16px 0 0"><a href="${site}/" target="_blank" rel="noopener noreferrer" style="font-family:${FONTE};font-size:26px;font-weight:700;color:${COR.branco};text-decoration:none"><img src="${site}${CAMINHO_LOGO_EMAIL}" width="180" height="46" alt="Kondify" style="display:block;width:180px;height:46px;border:0;color:${COR.branco};font-family:${FONTE};font-size:26px;font-weight:700"></a></td></tr>
<tr><td height="4" bgcolor="${COR.dourado}" style="height:4px;font-size:0;line-height:0;background-color:${COR.dourado}">&nbsp;</td></tr>
<tr><td bgcolor="${COR.branco}" style="padding:36px 28px 20px;background-color:${COR.branco};border-radius:0 0 16px 16px">
<h1 style="margin:0 0 20px;font-family:${FONTE};font-size:26px;line-height:1.25;font-weight:700;color:${COR.petroleo}">${escHtml(titulo)}</h1>
${nome ? paragrafo(`Olá, ${nome}.`) : ''}
${c.blocos.map(blocoHtml).join('\n')}
${botao ? botaoHtml(botao.rotulo, botao.url) : ''}
${c.nota ? paragrafo(c.nota, `font-size:14px;color:${COR.textoSuave};`) : ''}
</td></tr>
<tr><td align="center" style="padding:22px 20px;font-family:${FONTE};font-size:12px;line-height:1.6;color:${COR.textoSuave}">${escHtml(motivo)}<br><strong style="color:${COR.petroleo}">Kondify</strong> &middot; Autogestão condominial<br><a href="${site}/" target="_blank" rel="noopener noreferrer" style="color:${COR.douradoTexto}">${escHtml(new URL(site).host)}</a> &middot; <a href="${site}/privacidade" target="_blank" rel="noopener noreferrer" style="color:${COR.douradoTexto}">Privacidade</a></td></tr>
</table>
</td></tr>`,
  ` bgcolor="${COR.fundo}" style="background-color:${COR.fundo}"`,
)}
</body>
</html>`;

  const texto = [
    titulo,
    nome && `Olá, ${nome}.`,
    ...c.blocos.map(blocoTexto),
    botao && `${botao.rotulo}:\n${botao.url}`,
    c.nota,
    `--\n${motivo}\nKondify · Autogestão condominial\n${site}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  // "R$" nunca fica numa linha e o valor na outra.
  return { assunto, html: html.replace(/R\$ (?=\d)/g, () => 'R$&nbsp;'), texto };
}

export * from './contas.js';
export * from './condominio.js';
export * from './assembleia.js';
export * from './exemplos.js';
/* E-mails da plataforma (A14). */
export * from './plataforma.js';
