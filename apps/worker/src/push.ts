/** Web Push com VAPID próprio (PRD §12). */
import webpush from 'web-push';
import { endpointPushValido } from '@kondify/shared/api';
import { erroHttp, erroRede } from './envio.js';
import type { Log } from './log.js';

export interface InscricaoPush {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface EnviadorPush {
  /** `remover`: a inscrição expirou ou não é de um serviço conhecido. Falhas: `ErroEnvio`. */
  enviar: (i: InscricaoPush, payload: string, topico: string) => Promise<'enviado' | 'remover'>;
}

export function criarEnviadorPush(
  vapid: { subject: string; publicKey: string; privateKey: string },
  enviar: typeof webpush.sendNotification = webpush.sendNotification.bind(webpush),
): EnviadorPush {
  return {
    async enviar(i, payload, topico) {
      // SSRF (R1-06): confere de novo antes de cada chamada, mesmo vindo do banco. O web-push
      // não segue redirecionamento.
      if (!endpointPushValido(i.endpoint)) return 'remover';
      try {
        await enviar({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, payload, {
          vapidDetails: vapid,
          timeout: 10_000,
          TTL: 12 * 60 * 60,
          topic: topico,
        });
        return 'enviado';
      } catch (e) {
        const status = (e as { statusCode?: unknown }).statusCode;
        if (typeof status !== 'number') throw erroRede('push', e);
        if (status === 404 || status === 410) return 'remover';
        throw erroHttp('push', status);
      }
    },
  };
}

export function criarEnviadorPushDoAmbiente(env: NodeJS.ProcessEnv, log: Log): EnviadorPush | null {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    log.warn({}, 'VAPID não configurado: push desligado');
    return null;
  }
  const vapid = {
    subject: VAPID_SUBJECT || 'mailto:contato@kondify.com.br',
    publicKey: VAPID_PUBLIC_KEY,
    privateKey: VAPID_PRIVATE_KEY,
  };
  try {
    webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  } catch {
    log.error({}, 'chaves VAPID inválidas: push desligado');
    return null;
  }
  return criarEnviadorPush(vapid);
}
