/**
 * Web Push (PRD §12): chave VAPID pública e inscrição do navegador. O endpoint só pode ser de
 * um serviço de push conhecido (`endpointPushValido`, lição R1-06): nunca uma URL arbitrária.
 */
import { and, eq } from 'drizzle-orm';
import { schema } from '@kondify/db';
import type { Handlers } from '../http/registrar.js';
import { apagar } from '../http/banco.js';

const { inscricoesPush } = schema;

export const handlersPush: Handlers = {
  async pushVapid(ctx) {
    return { chavePublica: ctx.deps.config.vapidPublica };
  },

  async pushInscrever(ctx) {
    const u = ctx.usuario;
    const { endpoint, chaves } = ctx.corpo;
    await ctx.plataforma((tx) =>
      tx
        .insert(inscricoesPush)
        .values({ usuarioId: u.id, endpoint, p256dh: chaves.p256dh, auth: chaves.auth })
        // O mesmo navegador pode trocar de conta: a inscrição passa a ser do usuário atual.
        .onConflictDoUpdate({
          target: inscricoesPush.endpoint,
          set: { usuarioId: u.id, p256dh: chaves.p256dh, auth: chaves.auth },
        }),
    );
    return { ok: true as const };
  },

  async pushRemover(ctx) {
    const u = ctx.usuario;
    await ctx.plataforma((tx) =>
      apagar(tx, inscricoesPush).where(
        and(eq(inscricoesPush.usuarioId, u.id), eq(inscricoesPush.endpoint, ctx.corpo.endpoint)),
      ),
    );
    return { ok: true as const };
  },
};
