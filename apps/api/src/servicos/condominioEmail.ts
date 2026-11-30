/** E-mail de convite (PRD §6.4). */
import type { MensagemEmail } from '../contexto.js';
import { escHtml } from './authEmail.js';

export function emailConvite(dados: {
  para: string;
  nome: string;
  condominio: string;
  link: string;
}): MensagemEmail {
  const assunto = 'Kondify: convite para o seu condomínio';
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${assunto}</title></head>
<body style="font-family:system-ui,sans-serif;background:#f4f7f6;margin:0;padding:24px;color:#263b3b">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:8px;padding:24px">
<p style="font-weight:700;font-size:20px;margin:0 0 16px">Kondify</p>
<p>Olá, ${escHtml(dados.nome)}.</p>
<p>O condomínio ${escHtml(dados.condominio)} convidou você para usar o Kondify. O link vale por 7 dias e só pode ser usado uma vez.</p>
<p><a href="${escHtml(dados.link)}" style="display:inline-block;background:#173f46;color:#fff;padding:12px 18px;border-radius:6px;text-decoration:none">Aceitar convite</a></p>
<p>Se você não conhece este condomínio, ignore este e-mail.</p>
</div></body></html>`;
  const texto = `Olá, ${dados.nome}.\n\nO condomínio ${dados.condominio} convidou você para usar o Kondify. Para aceitar, abra o link (vale 7 dias, uso único):\n${dados.link}\n\nSe você não conhece este condomínio, ignore este e-mail.`;
  return { para: dados.para, assunto, html, texto };
}
