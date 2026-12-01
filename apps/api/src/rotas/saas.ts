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
} from '../servicos/saas.js';

const { condominios, faturasSaas, jobs, webhookAsaasEventos } = schema;

type Fatura = SaidaHandler<'assinaturaFaturas'>['itens'][number];

/** Id do Asaas (pay_..., sub_...); qualquer outra coisa não é guardada. */
const idAsaas = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,100}$/.test(v) ? v : null);

export const handlersSaas: Handlers = {
  async assinaturaPlano(ctx) {
    return (await montarPlano(ctx.tx, ctx.deps.config, ctx.condominio.id, ctx.agora)).plano;
  },

  async assinaturaContratar(ctx) {
    const { config } = ctx.deps;
    const condominioId = ctx.condominio.id;
    // Um pedido por vez neste condomínio: o segundo lê a fila depois do primeiro.
    await ctx.tx
      .select({ id: condominios.id })
      .from(condominios)
      .where(eq(condominios.id, condominioId))
      .for('no key update');
    const {
      plano,
      vinculada,
      pedido: aberto,
    } = await montarPlano(ctx.tx, config, condominioId, ctx.agora);
    if (!config.asaasConfigurado)
      throw falha(
        'estado_invalido',
        'O pagamento da assinatura ainda não foi configurado. Fale com o suporte do Kondify.',
      );
    if (await cancelamentoEmAndamento(ctx.tx, condominioId))
      throw falha('conflito', 'Há um cancelamento em andamento. Tente de novo mais tarde.');
    if (vinculada)
      throw falha('conflito', 'A assinatura já foi contratada. Para regularizar, pague a fatura.');
    // O Asaas pode ter criado a assinatura: pedir outra poderia cobrar em dobro.
    if (aberto?.parado)
      throw falha(
        'conflito',
        'O Asaas não confirmou o pedido anterior. Fale com o suporte do Kondify antes de tentar de novo.',
      );
    if (aberto) return plano;
    if (!plano.unidadesAtivas)
      throw falha('estado_invalido', 'Cadastre as unidades antes de contratar a assinatura.');
    if (plano.valorMensalCentavos <= 0)
      throw falha('estado_invalido', 'O preço da assinatura está zerado. Fale com o suporte.');
    const pedido = {
      forma: ctx.corpo.formaPagamento,
      valorCentavos: plano.valorMensalCentavos,
      usuarioId: ctx.usuario.id,
    };
    await enfileirarSaas(ctx.tx, 'saas.contratar', condominioId, pedido, ctx.agora);
    await registrar(ctx, 'saas.contratacao_pedida', 'assinatura_saas', condominioId, null, {
      ...pedido,
      unidades: plano.unidadesAtivas,
    });
    return { ...plano, formaPagamento: pedido.forma };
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
