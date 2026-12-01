/**
 * Assinatura do SaaS (PRD §15): plano, contratação, faturas e webhook do Asaas. Só o site usa.
 * O webhook apenas avisa: o worker consulta o Asaas antes de mudar qualquer situação.
 */
import { and, desc, eq, lt } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { Uuid } from '@kondify/shared/api';
import { falha } from '../http/erros.js';
import type { Handlers, SaidaHandler } from '../http/registrar.js';
import { criarCursor, lerCursor, registrar } from '../servicos/condominio.js';
import {
  EVENTOS_ASAAS,
  cancelamentoEmAndamento,
  enfileirarSaas,
  montarPlano,
  pedirContratacao,
  temContratacao,
} from '../servicos/saas.js';
import { avisarMudancaSituacao, comoPlataforma } from '../servicos/plataforma.js';

const { assinaturasSaas, condominios, faturasSaas, jobs, webhookAsaasEventos } = schema;

type Fatura = SaidaHandler<'assinaturaFaturas'>['itens'][number];

/** Id do Asaas (pay_..., sub_...); qualquer outra coisa não é guardada. */
const idAsaas = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,100}$/.test(v) ? v : null);

export const handlersSaas: Handlers = {
  async assinaturaPlano(ctx) {
    return (await montarPlano(ctx.tx, ctx.deps.config, ctx.condominio.id, ctx.agora)).plano;
  },

  async assinaturaContratar(ctx) {
    const { plano, pedido } = await pedirContratacao(
      ctx.tx,
      ctx.deps.config,
      ctx.condominio.id,
      ctx.corpo.formaPagamento,
      ctx.usuario.id,
      ctx.agora,
    );
    if (!pedido) return plano;
    await registrar(ctx, 'saas.contratacao_pedida', 'assinatura_saas', ctx.condominio.id, null, {
      ...pedido,
      unidades: plano.unidadesAtivas,
    });
    return { ...plano, formaPagamento: pedido.forma };
  },

  /** Cancelamento pelo síndico (só web): os dados ficam e podem ser exportados (PRD §15). */
  async assinaturaCancelar(ctx) {
    const id = ctx.condominio.id;
    const [c] = await ctx.tx
      .select({ status: condominios.statusAssinatura, nome: condominios.nomeFantasia })
      .from(condominios)
      .where(eq(condominios.id, id))
      .for('no key update');
    if (c!.status === 'cancelada' || (await cancelamentoEmAndamento(ctx.tx, id)))
      throw falha('conflito', 'A assinatura já foi cancelada.');
    if (!(await temContratacao(ctx.tx, id)))
      throw falha('estado_invalido', 'Não há assinatura contratada para cancelar.');
    // O worker remove a assinatura no Asaas, inclusive a criada numa resposta perdida.
    await enfileirarSaas(ctx.tx, 'saas.cancelar', id, { condominioId: id }, ctx.agora);
    await ctx.tx
      .update(condominios)
      .set({ statusAssinatura: 'cancelada', atualizadoEm: ctx.agora })
      .where(eq(condominios.id, id));
    await registrar(
      ctx,
      'saas.cancelada_pelo_sindico',
      'assinatura_saas',
      id,
      { status: c!.status },
      {
        status: 'cancelada',
        motivo: ctx.corpo.motivo,
      },
    );
    // A aplicação só lê `assinaturas_saas` e não vê o histórico de e-mails da plataforma.
    await comoPlataforma(ctx.tx, async () => {
      await ctx.tx
        .update(assinaturasSaas)
        .set({ status: 'cancelada', atualizadoEm: ctx.agora })
        .where(eq(assinaturasSaas.condominioId, id));
      await avisarMudancaSituacao(
        ctx.tx,
        ctx.deps.config,
        { id, nome: c!.nome },
        c!.status,
        'cancelada',
        ctx.agora,
      );
    });
    return (await montarPlano(ctx.tx, ctx.deps.config, id, ctx.agora)).plano;
  },

  async assinaturaFaturas(ctx) {
    const { cursor, limite } = ctx.query;
    const linhas = await ctx.tx
      .select()
      .from(faturasSaas)
      .where(
        and(
          eq(faturasSaas.condominioId, ctx.condominio.id),
          cursor ? lt(faturasSaas.id, lerCursor(Uuid, cursor)) : undefined,
        ),
      )
      .orderBy(desc(faturasSaas.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map((f) => {
        const aberta = f.status === 'pendente' || f.status === 'vencida';
        return {
          id: f.id,
          competencia: f.competencia,
          valorCentavos: f.valorCentavos,
          vencimento: f.vencimento,
          status: f.status as Fatura['status'],
          // Fatura encerrada não oferece mais o pagamento.
          pixCopiaECola: aberta ? f.pixCopiaCola : null,
          urlBoleto: aberta ? f.urlBoleto : null,
          pagoEm: f.pagoEm?.toISOString() ?? null,
        };
      }),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },

  async webhookAsaas(ctx) {
    const { id, event, payment } = ctx.corpo;
    const assinatura = ctx.corpo.subscription as { id?: unknown } | null | undefined;
    const payloadResumido = {
      cobranca: idAsaas(payment?.id),
      assinatura: idAsaas(payment?.subscription ?? assinatura?.id),
    };
    const util = payloadResumido.cobranca ?? payloadResumido.assinatura;
    if (!util || !EVENTOS_ASAAS.includes(event)) return { recebido: true as const };
    await ctx.plataforma(async (tx) => {
      const [novo] = await tx
        .insert(webhookAsaasEventos)
        .values({ idEvento: id, evento: event, payloadResumido, criadoEm: ctx.agora })
        .onConflictDoNothing({ target: webhookAsaasEventos.idEvento })
        .returning({ id: webhookAsaasEventos.id });
      if (novo)
        await tx
          .insert(jobs)
          .values({ tipo: 'saas.evento', payload: { id: novo.id }, executarEm: ctx.agora });
    });
    return { recebido: true as const };
  },
};
