/** Modelo do e-mail de notificação. Todo texto variável é escapado. */

export function escHtml(t: string): string {
  return t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function emailNotificacao(d: {
  para: string;
  nome: string;
  titulo: string;
  corpo: string;
  appUrl: string;
}) {
  const paragrafos = d.corpo
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => `<p>${escHtml(l)}</p>`)
    .join('');
  return {
    para: d.para,
    assunto: d.titulo.replace(/\s+/g, ' ').trim(),
    html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escHtml(d.titulo)}</title></head>
<body style="font-family:system-ui,sans-serif;background:#f6f7f9;margin:0;padding:24px;color:#1f2933">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:8px;padding:24px">
<p style="font-weight:700;font-size:20px;margin:0 0 16px">Kondify</p>
<p>Olá, ${escHtml(d.nome)}.</p>${paragrafos}
<p><a href="${escHtml(d.appUrl)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:12px 18px;border-radius:6px;text-decoration:none">Abrir o Kondify</a></p>
<p style="font-size:12px;color:#616e7c;margin-top:24px">Você pode mudar os avisos que recebe na sua conta do Kondify.</p>
</div></body></html>`,
    texto: `Olá, ${d.nome}.\n\n${d.corpo}\n\nAbrir o Kondify: ${d.appUrl}\n\nVocê pode mudar os avisos que recebe na sua conta do Kondify.`,
  };
}
