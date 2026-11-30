/** Competências: situação de cada mês (PRD §7.8). */
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { competenciaDoDia, diaEmSaoPaulo } from '@kondify/shared';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { VIGENTE } from '../../servicos/financeiroBase.js';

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

/** Meses conhecidos e o atual, do mais novo para o mais antigo. */
export async function situacaoDosMeses(tx: Transacao, agora: Date): Promise<Competencia[]> {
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
  const atual = competenciaDoDia(diaEmSaoPaulo(agora));
  if (!meses.some((m) => m.mes === atual))
    meses.unshift({ mes: atual, status: 'aberta', fechadaPor: null, fechadaEm: null });
  return meses.map((m) => ({
    ...m,
    // Uma pendência de um mês anterior também impede fechar este.
    pendenciasCriticas: criticas.filter((p) => p.mes <= m.mes).length,
    despesasSemAnexo: semAnexo.find((s) => s.mes === m.mes)?.n ?? 0,
  }));
}

export const handlersCompetencias: Handlers = {
  async competenciasListar(ctx) {
    return { itens: await situacaoDosMeses(ctx.tx, ctx.agora) };
  },
};
