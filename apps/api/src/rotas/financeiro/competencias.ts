/** Competências: situação, fechamento e reabertura do mês (PRD §2.4, §7.8). */
import { and, asc, count, desc, eq, isNull, lt, ne, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  competenciaDoDia,
  diaEmSaoPaulo,
  formatarCompetencia,
  type Competencia as Mes,
} from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { VIGENTE, travarFinanceiro, ultimoMesFechado } from '../../servicos/financeiroBase.js';
import { registrar } from './comum.js';
import { devolverPorReabertura } from './prestacoes.js';

const { competencias, conciliacaoPendencias, extratosImportados, lancamentos, usuarios } = schema;

type Competencia = SaidaHandler<'competenciaFechar'>;

/** Mês a que a pendência se refere: o do lançamento, o da transação do extrato ou o da criação. */
export const MES_DA_PENDENCIA = sql<string>`coalesce(
  (select to_char(l.data, 'YYYY-MM') from ${lancamentos} l where l.id = ${conciliacaoPendencias.lancamentoId}),
  (select left(t ->> 'data', 7)
     from ${extratosImportados} e, jsonb_array_elements(e.transacoes) t
    where e.id = ${conciliacaoPendencias.extratoId}
      and t ->> 'pendenciaId' = ${conciliacaoPendencias.id}::text
    limit 1),
  to_char(${conciliacaoPendencias.criadoEm} at time zone 'America/Sao_Paulo', 'YYYY-MM'))`;

/** Meses conhecidos, o atual e o `pedido`, do mais novo para o mais antigo. */
async function situacaoDosMeses(tx: Transacao, agora: Date, pedido?: Mes): Promise<Competencia[]> {
  const linhas = await tx
    .select({ c: competencias, fechadaPor: usuarios.nome })
    .from(competencias)
    .leftJoin(usuarios, eq(usuarios.id, competencias.fechadaPor))
    .orderBy(desc(competencias.mes));
  const semAnexo = await tx
    .select({ mes: sql<string>`to_char(${lancamentos.data}, 'YYYY-MM')`, n: count() })
    .from(lancamentos)
    .where(and(eq(lancamentos.tipo, 'despesa'), isNull(lancamentos.documentoId), VIGENTE))
    .groupBy(sql`1`);
  const criticas = await tx
    .select({ mes: MES_DA_PENDENCIA })
    .from(conciliacaoPendencias)
    .where(
      and(
        eq(conciliacaoPendencias.status, 'aberta'),
        eq(conciliacaoPendencias.criticidade, 'critica'),
      ),
    );

  const meses = linhas.map(({ c, fechadaPor }) => ({
    mes: c.mes,
    status: c.status as Competencia['status'],
    fechadaPor,
    fechadaEm: c.fechadaEm?.toISOString() ?? null,
  }));
  for (const mes of [competenciaDoDia(diaEmSaoPaulo(agora)), pedido])
    if (mes && !meses.some((m) => m.mes === mes))
      meses.push({ mes, status: 'aberta', fechadaPor: null, fechadaEm: null });
  return meses
    .sort((a, b) => (a.mes < b.mes ? 1 : -1))
    .map((m) => ({
      ...m,
      // Uma pendência de um mês anterior também impede fechar este.
      pendenciasCriticas: criticas.filter((p) => p.mes <= m.mes).length,
      despesasSemAnexo: semAnexo.find((s) => s.mes === m.mes)?.n ?? 0,
    }));
}

const situacaoDe = async (tx: Transacao, agora: Date, mes: Mes) =>
  (await situacaoDosMeses(tx, agora, mes)).find((m) => m.mes === mes)!;

export const handlersCompetencias: Handlers = {
  async competenciasListar(ctx) {
    return { itens: await situacaoDosMeses(ctx.tx, ctx.agora) };
  },

  async competenciaFechar(ctx) {
    const { mes } = ctx.params;
    const { justificativaPendencias, justificativaAnexos } = ctx.corpo;
    await travarFinanceiro(ctx.tx, ctx.condominio.id, 'exclusiva');
    if (mes >= competenciaDoDia(diaEmSaoPaulo(ctx.agora)))
      throw falha('conflito', 'Só dá para fechar um mês que já terminou.');
    // Fechar fora de ordem deixaria o anterior preso: `lancar` recusa tudo até o último fechado.
    const [anterior] = await ctx.tx
      .select({ mes: competencias.mes })
      .from(competencias)
      .where(
        and(
          eq(competencias.condominioId, ctx.condominio.id),
          lt(competencias.mes, mes),
          ne(competencias.status, 'fechada'),
        ),
      )
      .orderBy(asc(competencias.mes))
      .limit(1);
    if (anterior)
      throw falha('conflito', `Feche antes o mês ${formatarCompetencia(anterior.mes)}.`);
    const s = await situacaoDe(ctx.tx, ctx.agora, mes);
    if (s.status === 'fechada') throw falha('estado_invalido', 'Este mês já está fechado.');
    if (s.pendenciasCriticas && !justificativaPendencias)
      throw falha(
        'conflito',
        `Há ${s.pendenciasCriticas} pendência(s) crítica(s) na conciliação. Resolva ou justifique.`,
      );
    if (s.despesasSemAnexo && !justificativaAnexos)
      throw falha(
        'conflito',
        `Há ${s.despesasSemAnexo} despesa(s) sem anexo. Anexe o documento ou justifique.`,
      );
    const dados = {
      status: 'fechada',
      fechadaPor: ctx.usuario.id,
      fechadaEm: ctx.agora,
      justificativa:
        [
          s.pendenciasCriticas ? `Pendências: ${justificativaPendencias}` : '',
          s.despesasSemAnexo ? `Anexos: ${justificativaAnexos}` : '',
        ]
          .filter(Boolean)
          .join('\n') || null,
    };
    await ctx.tx
      .insert(competencias)
      .values({ ...dados, condominioId: ctx.condominio.id, mes })
      .onConflictDoUpdate({ target: [competencias.condominioId, competencias.mes], set: dados });
    await registrar(ctx, 'competencia.fechada', 'competencia', null, null, {
      mes,
      pendenciasCriticas: s.pendenciasCriticas,
      despesasSemAnexo: s.despesasSemAnexo,
      justificativa: dados.justificativa,
    });
    return situacaoDe(ctx.tx, ctx.agora, mes);
  },

  async competenciaReabrir(ctx) {
    const { mes } = ctx.params;
    const { justificativa } = ctx.corpo;
    await travarFinanceiro(ctx.tx, ctx.condominio.id, 'exclusiva');
    const ultimo = await ultimoMesFechado(ctx.tx, ctx.condominio.id);
    if ((await situacaoDe(ctx.tx, ctx.agora, mes)).status !== 'fechada')
      throw falha('estado_invalido', 'Este mês não está fechado.');
    // Mexer num mês antigo mudaria o saldo inicial dos meses seguintes, já fechados.
    if (ultimo !== mes)
      throw falha('conflito', `Reabra antes o mês ${formatarCompetencia(ultimo!)}.`);
    await ctx.tx
      .update(competencias)
      .set({ status: 'aberta', fechadaPor: null, fechadaEm: null, justificativa })
      .where(and(eq(competencias.condominioId, ctx.condominio.id), eq(competencias.mes, mes)));
    await devolverPorReabertura(ctx, mes, justificativa);
    await registrar(ctx, 'competencia.reaberta', 'competencia', null, null, { mes, justificativa });
    return situacaoDe(ctx.tx, ctx.agora, mes);
  },
};
