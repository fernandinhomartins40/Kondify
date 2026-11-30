/**
 * E-mails da autenticação (PRD §12): recuperação de senha. O envio é por uma interface
 * `Mailer` injetável: em teste, `criarMailerMemoria`; em produção, `criarMailerFila` enfileira
 * um job `email.enviar` na tabela `jobs` para o worker (D3: a API só enfileira; o envio por
 * Velomail/SMTP é da tarefa A11, que deve apagar o payload depois de enviar).
 */
import { comPlataforma, schema, type BancoDados } from '@kondify/db';
import type { Mailer, MensagemEmail } from '../contexto.js';

export interface MailerMemoria extends Mailer {
  enviados: MensagemEmail[];
}

export function criarMailerMemoria(): MailerMemoria {
  const enviados: MensagemEmail[] = [];
  return {
    enviados,
    async enviar(m) {
      enviados.push(m);
    },
  };
}

export function criarMailerFila(db: BancoDados): Mailer {
  return {
    async enviar(m) {
      await comPlataforma(db, (tx) =>
        tx.insert(schema.jobs).values({ tipo: 'email.enviar', payload: { ...m } }),
      );
    },
  };
}

export function escHtml(t: string): string {
  return t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function layoutEmail(titulo: string, corpoHtml: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escHtml(titulo)}</title></head>
<body style="font-family:system-ui,sans-serif;background:#f6f7f9;margin:0;padding:24px;color:#1f2933">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:8px;padding:24px">
<p style="font-weight:700;font-size:20px;margin:0 0 16px">Kondify</p>${corpoHtml}
<p style="font-size:12px;color:#616e7c;margin-top:24px">Você recebeu este e-mail porque há uma conta Kondify com este endereço. Se não foi você, ignore.</p>
</div></body></html>`;
}

export function emailRecuperacao(dados: {
  para: string;
  nome: string;
  link: string;
}): MensagemEmail {
  const assunto = 'Kondify: redefinir sua senha';
  const html = layoutEmail(
    assunto,
    `<p>Olá, ${escHtml(dados.nome)}.</p>
<p>Recebemos um pedido para redefinir a senha da sua conta. O link vale por 1 hora e só pode ser usado uma vez.</p>
<p><a href="${escHtml(dados.link)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:12px 18px;border-radius:6px;text-decoration:none">Redefinir senha</a></p>
<p>Se você não pediu, ignore este e-mail: sua senha continua a mesma.</p>`,
  );
  const texto = `Olá, ${dados.nome}.\n\nPara redefinir a senha da sua conta Kondify, abra o link (vale 1 hora, uso único):\n${dados.link}\n\nSe você não pediu, ignore este e-mail.`;
  return { para: dados.para, assunto, html, texto };
}

export function emailSenhaAlterada(dados: { para: string; nome: string }): MensagemEmail {
  const assunto = 'Kondify: sua senha foi alterada';
  const html = layoutEmail(
    assunto,
    `<p>Olá, ${escHtml(dados.nome)}.</p><p>A senha da sua conta foi alterada e as outras sessões foram encerradas. Se não foi você, use "Esqueci a senha" agora.</p>`,
  );
  const texto = `Olá, ${dados.nome}.\n\nA senha da sua conta Kondify foi alterada e as outras sessões foram encerradas. Se não foi você, use "Esqueci a senha" agora.`;
  return { para: dados.para, assunto, html, texto };
}
