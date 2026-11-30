/** `GET /assembleias/:id/eventos` (SSE, D4). A regra fica em servicos/assembleiasEventos.ts. */
import type { OutgoingHttpHeaders } from 'node:http';
import { comCondominio } from '@kondify/db';
import type { Handlers } from '../../http/registrar.js';
import { centralDeEventos } from '../../servicos/assembleiasEventos.js';
import { exigirVisivel } from './edital.js';

export const handlersEventos: Handlers = {
  async assembleiaEventos(ctx) {
    const { deps, condominio, usuario, reply } = ctx;
    const a = await comCondominio(
      deps.db,
      { condominioId: condominio.id, usuarioId: usuario.id },
      (tx) => exigirVisivel({ tx, condominio }, ctx.params.id),
    );
    const central = centralDeEventos(deps);
    await central.iniciar();
    // O cliente pode ter desistido durante as esperas acima.
    if (reply.raw.destroyed) return;
    central.entrar(
      { condominioId: condominio.id, assembleiaId: a.id },
      { usuarioId: usuario.id, sessaoId: usuario.sessaoId },
      () => {
        reply.hijack();
        reply.raw.writeHead(200, {
          ...(reply.getHeaders() as OutgoingHttpHeaders),
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store, no-transform',
          'x-accel-buffering': 'no',
          // Sem keep-alive: a conexão não volta para o pool nem segura o desligamento da API.
          connection: 'close',
        });
        reply.raw.flushHeaders();
        return reply.raw;
      },
    );
  },
};
