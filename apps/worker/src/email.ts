/**
 * E-mail transacional (PRD §12): Velomail ou, sem a chave dele, SMTP. Um provedor só, escolhido
 * pela configuração: a falha de um nunca faz a mensagem sair também pelo outro.
 *
 * A API do Velomail segue o que o Fuse Aprova já usa em produção (D37 de lá). Ela não mostra
 * chave de idempotência, então um reenvio depois de resultado incerto pode duplicar o e-mail.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { enviarMarcado, ErroEnvio, erroHttp, erroRede } from './envio.js';
import { IDS_CONDOMINIOS_DEMO } from '@kondify/db/seed';
import { ErroJob, type HandlerJob, type JobFila, type Payload } from './fila.js';

/** Endereço fixo no código (HTTPS): a chave nunca vai para outro host. */
export const URL_VELOMAIL = 'https://www.velomail.com.br/api/emails/send';
const PRAZO_VELOMAIL_MS = 15_000;

export interface MensagemEmail {
  para: string;
  assunto: string;
  html: string;
  texto: string;
}

export interface EnviadorEmail {
  nome: 'velomail' | 'smtp';
  /** Lança `ErroEnvio`. */
  enviar: (m: MensagemEmail) => Promise<void>;
}

/** "Kondify <n@k.br>" em e-mail e nome: o Velomail recusa o formato com nome em `from`. */
export function separarRemetente(remetente: string): { email: string; nome: string | null } {
  const r = remetente.trim();
  const inicio = r.lastIndexOf('<');
  if (inicio < 0 || !r.endsWith('>')) return { email: r, nome: null };
  const nome = r.slice(0, inicio).trim().replace(/^"|"$/g, '').trim();
  return { email: r.slice(inicio + 1, -1).trim(), nome: nome || null };
}

export function criarEnviadorVelomail(c: {
  apiKey: string;
  remetente: string;
  fetch?: typeof fetch;
  prazoMs?: number;
}): EnviadorEmail {
  const f = c.fetch ?? fetch;
  const de = separarRemetente(c.remetente);
  return {
    nome: 'velomail',
    async enviar(m) {
      let r: Response;
      try {
        r = await f(URL_VELOMAIL, {
          method: 'POST',
          headers: { 'x-api-key': c.apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: de.email,
            ...(de.nome ? { from_name: de.nome } : {}),
            to: m.para,
            subject: m.assunto,
            html: m.html,
            text: m.texto,
            // Sem pixel nem troca de links: o link de recuperação vai intacto.
            tracking_enabled: false,
          }),
          // Seguir o redirecionamento levaria a chave para outro host.
          redirect: 'manual',
          signal: AbortSignal.timeout(c.prazoMs ?? PRAZO_VELOMAIL_MS),
        });
      } catch (e) {
        throw erroRede('Velomail', e);
      }
      if (r.ok) {
        await r.body?.cancel().catch(() => {});
        return;
      }
      const corpo = (await r.json().catch(() => null)) as { code?: unknown } | null;
      throw erroHttp('Velomail', r.status, corpo?.code);
    },
  };
}

/** Falha do SMTP. Só é certa quando o servidor respondeu ou a mensagem nem começou a ser enviada. */
export function erroSmtp(e: unknown): ErroEnvio {
  const o = e as { code?: unknown; responseCode?: unknown; syscall?: unknown };
  const codigo = typeof o.code === 'string' && /^[A-Z]{2,20}$/.test(o.code) ? ` ${o.code}` : '';
  if (typeof o.responseCode === 'number')
    // Senha recusada (EAUTH, 535) é da configuração, não da mensagem.
    return new ErroEnvio(
      `SMTP ${o.responseCode}${codigo}`,
      o.code === 'EAUTH' || o.responseCode < 500,
      false,
    );
  const antesDoEnvio =
    o.syscall === 'connect' ||
    ['EAUTH', 'ENOAUTH', 'EDNS', 'ETLS', 'EENVELOPE'].includes(String(o.code));
  return new ErroEnvio(`SMTP falhou${codigo}`, o.code !== 'EENVELOPE', !antesDoEnvio);
}

export interface ConfigSmtp {
  host: string;
  porta: number;
  usuario: string;
  senha: string;
  remetente: string;
}

export function criarEnviadorSmtp(
  c: ConfigSmtp,
  transporte: Pick<Transporter, 'sendMail'> = nodemailer.createTransport({
    // Sem `pool`: o pool do nodemailer reenvia sozinho quando a conexão cai no meio do envio.
    host: c.host,
    port: c.porta,
    secure: c.porta === 465,
    requireTLS: true,
    auth: c.usuario ? { user: c.usuario, pass: c.senha } : undefined,
    dnsTimeout: 10_000,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  }),
): EnviadorEmail {
  return {
    nome: 'smtp',
    async enviar(m) {
      try {
        await transporte.sendMail({
          from: c.remetente,
          to: m.para,
          subject: m.assunto,
          html: m.html,
          text: m.texto,
        });
      } catch (e) {
        throw erroSmtp(e);
      }
    },
  };
}

/**
 * Endereços `.test` (RFC 2606, nunca entregáveis) são das contas de demonstração (docs/TESTES.md):
 * o envio é descartado sem chamar o provedor, para não gerar devoluções na reputação do domínio.
 */
export function ignorarDominioTeste(e: EnviadorEmail): EnviadorEmail {
  return {
    nome: e.nome,
    enviar: (m) => (/\.test$/i.test(m.para) ? Promise.resolve() : e.enviar(m)),
  };
}

/**
 * D58: na demonstração (senha pública), e-mail só para `.test`. Um convite ou aviso para endereço
 * real, criado por quem entrou com a senha pública, é descartado sem chamar o provedor.
 */
export function bloqueadoNaDemo(job: JobFila, para: string): boolean {
  return (
    !!job.condominioId && IDS_CONDOMINIOS_DEMO.includes(job.condominioId) && !/\.test$/i.test(para)
  );
}

/** Velomail, senão SMTP, senão nada (os e-mails ficam pendentes na fila). */
export function criarEnviadorEmail(env: NodeJS.ProcessEnv): EnviadorEmail | null {
  const e = criarEnviadorProvedor(env);
  return e && ignorarDominioTeste(e);
}

function criarEnviadorProvedor(env: NodeJS.ProcessEnv): EnviadorEmail | null {
  const remetente = env.SMTP_FROM || 'Kondify <nao-responda@kondify.com.br>';
  if (env.VELOMAIL_API_KEY)
    return criarEnviadorVelomail({ apiKey: env.VELOMAIL_API_KEY, remetente });
  if (env.SMTP_HOST)
    return criarEnviadorSmtp({
      host: env.SMTP_HOST,
      porta: Number(env.SMTP_PORT) || 587,
      usuario: env.SMTP_USER ?? '',
      senha: env.SMTP_PASS ?? '',
      remetente,
    });
  return null;
}

function lerMensagem(p: Payload): MensagemEmail {
  const { para, assunto, html, texto } = p;
  if (
    typeof para !== 'string' ||
    // Um endereço só: vírgula ou quebra de linha acrescentaria destinatários.
    !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(para) ||
    typeof assunto !== 'string' ||
    typeof html !== 'string' ||
    typeof texto !== 'string'
  )
    throw new ErroJob('mensagem de e-mail inválida', { definitivo: true, limparPayload: true });
  return { para, assunto, html, texto };
}

/** Handler de `email.enviar` (enfileirado pela API). */
export function handlerEmail(enviador: EnviadorEmail): HandlerJob {
  return async (job, ctx) => {
    const m = lerMensagem(job.payload);
    if (bloqueadoNaDemo(job, m.para)) return;
    await enviarMarcado(job, ctx, enviador.nome, true, () => enviador.enviar(m));
  };
}
