/** Sessão da assembleia: presença, pedidos de fala e chat (PRD §9.2). */
import { and, eq, inArray } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { motivoBloqueioVoto } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers } from '../../http/registrar.js';
import {
  exigirSessao,
  filaDeFala,
  listarPresencas,
  procuracaoValida,
  publicar,
  subtipoNaUnidade,
  travarAssembleia,
} from '../../servicos/assembleias.js';
import { pesoGravado } from '../../servicos/assembleiasApuracao.js';
import { registrar } from '../../servicos/condominio.js';
import { lerConfiguracoes } from '../../servicos/financeiroBase.js';
import { exigirVisivel } from './edital.js';

const { mensagensAssembleia, pedidosFala, presencas, unidades } = schema;

/** De onde o pedido de fala pode ir. */
const TRANSICOES_FALA: Record<string, readonly string[]> = {
  aguardando: ['falando', 'cancelado'],
  falando: ['concluido'],
};

export const handlersSessao: Handlers = {
  async assembleiaPresenca(ctx) {
    const { tx } = ctx;
    const { unidadeId } = ctx.corpo;
    const a = await travarAssembleia(tx, ctx.params.id, 'compartilhada');
    exigirSessao(a);
    const [u] = await tx
      .select({ fracao: unidades.fracaoIdeal })
      .from(unidades)
      .where(eq(unidades.id, unidadeId));
    if (!u) throw falha('nao_encontrado');
    // Presença e voto têm a mesma regra de representação. A inadimplência só bloqueia o voto.
    const motivo = motivoBloqueioVoto({
      subtipo: await subtipoNaUnidade(tx, ctx.usuario.id, unidadeId),
      temProcuracao: !!(await procuracaoValida(tx, a.id, unidadeId, ctx.usuario.id)),
      inadimplente: false,
      bloquearInadimplente: false,
    });
    if (motivo)
      throw falha('proibido', 'Só o proprietário ou o procurador registra a presença da unidade.');
    const { peso } = (await lerConfiguracoes(tx, a.condominioId)).voto;
    const novas = await tx
      .insert(presencas)
      .values({
        condominioId: a.condominioId,
        assembleiaId: a.id,
        unidadeId,
        usuarioId: ctx.usuario.id,
        peso: pesoGravado(u.fracao, peso),
        em: ctx.deps.relogio.agora(),
      })
      .onConflictDoNothing({ target: [presencas.assembleiaId, presencas.unidadeId] })
      .returning({ id: presencas.id });
    if (novas.length) await publicar(tx, a, 'presenca');
    const [p] = await listarPresencas(tx, a.id, unidadeId);
    return p!;
  },

  async assembleiaPresencas(ctx) {
    const a = await exigirVisivel(ctx, ctx.params.id);
    return { itens: await listarPresencas(ctx.tx, a.id) };
  },

  async assembleiaFalaPedir(ctx) {
    const { tx } = ctx;
    // Trava exclusiva: dois toques no botão não criam dois pedidos.
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirSessao(a);
    const [aberto] = await tx
      .select({ id: pedidosFala.id })
      .from(pedidosFala)
      .where(
        and(
          eq(pedidosFala.assembleiaId, a.id),
          eq(pedidosFala.usuarioId, ctx.usuario.id),
          inArray(pedidosFala.status, ['aguardando', 'falando']),
        ),
      );
    let id = aberto?.id;
    if (!id) {
      const agora = ctx.deps.relogio.agora();
      const [novo] = await tx
        .insert(pedidosFala)
        .values({
          condominioId: a.condominioId,
          assembleiaId: a.id,
          usuarioId: ctx.usuario.id,
          criadoEm: agora,
          atualizadoEm: agora,
        })
        .returning({ id: pedidosFala.id });
      id = novo!.id;
      await publicar(tx, a, 'fala');
    }
    const [p] = await filaDeFala(tx, a.id, id);
    return p!;
  },

  async assembleiaFalaListar(ctx) {
    const a = await exigirVisivel(ctx, ctx.params.id);
    return { itens: await filaDeFala(ctx.tx, a.id) };
  },

  async assembleiaFalaAtualizar(ctx) {
    const { tx } = ctx;
    const { id, itemId } = ctx.params;
    const a = await travarAssembleia(tx, id, 'compartilhada');
    exigirSessao(a);
    const [p] = await tx
      .select()
      .from(pedidosFala)
      .where(and(eq(pedidosFala.id, itemId), eq(pedidosFala.assembleiaId, a.id)))
      .for('update');
    if (!p) throw falha('nao_encontrado');
    if (!TRANSICOES_FALA[p.status]?.includes(ctx.corpo.status)) throw falha('estado_invalido');
    await tx
      .update(pedidosFala)
      .set({ status: ctx.corpo.status, atualizadoEm: ctx.agora })
      .where(eq(pedidosFala.id, p.id));
    await publicar(tx, a, 'fala');
    await registrar(
      ctx,
      'assembleia.fala',
      'pedido_fala',
      p.id,
      { status: p.status },
      { status: ctx.corpo.status },
    );
    const [r] = await filaDeFala(tx, a.id, p.id);
    return r!;
  },

  async assembleiaChat(ctx) {
    const a = await travarAssembleia(ctx.tx, ctx.params.id, 'compartilhada');
    exigirSessao(a);
    const [m] = await ctx.tx
      .insert(mensagensAssembleia)
      .values({
        condominioId: a.condominioId,
        assembleiaId: a.id,
        usuarioId: ctx.usuario.id,
        texto: ctx.corpo.texto,
        criadoEm: ctx.deps.relogio.agora(),
      })
      .returning({ id: mensagensAssembleia.id });
    await publicar(ctx.tx, a, 'chat', m!.id);
    return { ok: true as const };
  },
};
