/**
 * Canais de envio a partir do ambiente. Canal sem configuração fica de fora e o worker sobe
 * normalmente; os avisos no log nunca mostram valores.
 */
import { and, inArray, sql } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados } from '@kondify/db';
import { criarEnviadorEmail, handlerEmail, type EnviadorEmail } from './email.js';
import type { HandlersFila } from './fila.js';
import type { Log } from './log.js';
import { criarHandlersNotificacoes } from './notificacoes.js';
import { criarEnviadorPushDoAmbiente, type EnviadorPush } from './push.js';
import { criarEnviadorWhatsapp, type EnviadorWhatsapp } from './whatsapp.js';

export interface Canais {
  email: EnviadorEmail | null;
  push: EnviadorPush | null;
  whatsapp: EnviadorWhatsapp | null;
  appUrl: string;
}

export function criarCanais(env: NodeJS.ProcessEnv, log: Log): Canais {
  const email = criarEnviadorEmail(env);
  if (!email)
    log.warn({}, 'nenhum provedor de e-mail configurado: os e-mails ficam pendentes na fila');
  return {
    email,
    push: criarEnviadorPushDoAmbiente(env, log),
    whatsapp: criarEnviadorWhatsapp(env, log),
    appUrl: (env.APP_URL || 'https://www.kondify.com.br').replace(/\/+$/, ''),
  };
}

export function criarHandlers(db: BancoDados, canais: Canais): HandlersFila {
  // Ponto de ligação: os módulos (ex.: bancos, A7) acrescentam aqui os tipos de job deles.
  return {
    ...(canais.email && { 'email.enviar': handlerEmail(canais.email) }),
    ...criarHandlersNotificacoes({ db, ...canais }),
  };
}

/** Sem provedor: avisa quantos e-mails esperam (só o total). */
export async function avisarEmailsPendentes(
  db: BancoDados,
  canais: Canais,
  log: Log,
): Promise<void> {
  if (canais.email) return;
  const { jobs } = schema;
  const [r] = await comPlataforma(db, (tx) =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(jobs)
      .where(
        and(
          inArray(jobs.tipo, ['email.enviar', 'notificacao.email']),
          inArray(jobs.status, ['pendente', 'falhou']),
        ),
      ),
  );
  if (r?.n) log.warn({ pendentes: r.n }, 'e-mails esperando um provedor configurado');
}
