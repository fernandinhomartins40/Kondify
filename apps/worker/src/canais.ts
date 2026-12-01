/**
 * Canais de envio a partir do ambiente. Canal sem configuração fica de fora e o worker sobe
 * normalmente; os avisos no log nunca mostram valores.
 */
import { and, inArray, sql } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados } from '@kondify/db';
import { criarHandlersBancos, lerConfigBancos, type ConfigBancos } from './bancos.js';
import { criarEnviadorEmail, handlerEmail, type EnviadorEmail } from './email.js';
import type { HandlersFila } from './fila.js';
import type { Log } from './log.js';
import { criarHandlersNotificacoes } from './notificacoes.js';
import { handlerComunicado } from './plataforma.js';
import { handlerEmailPlataforma } from './plataformaEmail.js';
import { criarEnviadorPushDoAmbiente, type EnviadorPush } from './push.js';
import { criarHandlersSaas } from './saas.js';
import { criarClienteAsaasDoAmbiente, type ClienteAsaas } from './saasAsaas.js';
import { criarEnviadorWhatsapp, type EnviadorWhatsapp } from './whatsapp.js';

export interface Canais {
  email: EnviadorEmail | null;
  push: EnviadorPush | null;
  whatsapp: EnviadorWhatsapp | null;
  appUrl: string;
  /** Ausente: os jobs dos bancos ficam pendentes. */
  bancos?: ConfigBancos | undefined;
  /** Ausente: os jobs da assinatura do SaaS ficam pendentes. */
  asaas?: ClienteAsaas | undefined;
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
    bancos: lerConfigBancos(env, log),
    asaas: criarClienteAsaasDoAmbiente(env, log),
  };
}

export function criarHandlers(db: BancoDados, canais: Canais): HandlersFila {
  // Ponto de ligação: os módulos acrescentam aqui os tipos de job deles.
  return {
    ...(canais.email && { 'email.enviar': handlerEmail(canais.email) }),
    ...criarHandlersNotificacoes({ db, ...canais }),
    ...(canais.bancos && criarHandlersBancos({ db, ...canais.bancos })),
    ...(canais.asaas && criarHandlersSaas({ db, asaas: canais.asaas, appUrl: canais.appUrl })),
    ...(canais.email && { 'plataforma.email': handlerEmailPlataforma(db, canais.email) }),
    'plataforma.comunicado': handlerComunicado(db, canais.appUrl),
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
          inArray(jobs.tipo, ['email.enviar', 'notificacao.email', 'plataforma.email']),
          inArray(jobs.status, ['pendente', 'falhou']),
        ),
      ),
  );
  if (r?.n) log.warn({ pendentes: r.n }, 'e-mails esperando um provedor configurado');
}
