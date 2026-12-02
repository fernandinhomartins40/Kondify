/**
 * Balancete em regime de caixa (PRD §7.1, §7.8). O grupo vem da NATUREZA da conta do plano, não do
 * tipo do lançamento: o estorno de uma receita reduz a receita, em vez de virar despesa. Assim
 * saldo inicial + receitas - despesas = soma dos saldos finais.
 */
import { and, asc, between, eq, inArray, lte, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  primeiroDiaDaCompetencia,
  somarCentavos,
  somarDias,
  ultimoDiaDaCompetencia,
  type Centavos,
  type Competencia,
  type Dia,
} from '@kondify/shared';
import type { SaidaHandler } from '../http/registrar.js';
import { limiteEmAtraso, detalhar, baseDaDivida, STATUS_ABERTOS } from './financeiroCobrancas.js';

const {
  acordos,
  cobrancas,
  contasFinanceiras,
  lancamentos,
  orcamentoItens,
  orcamentos,
  planoContas,
} = schema;

export type Balancete = SaidaHandler<'prestacaoObter'>['balancete'];

/** Receita soma e despesa subtrai. */
export const VALOR_COM_SINAL = sql`case when ${lancamentos.tipo} = 'receita' then ${lancamentos.valorCentavos} else -${lancamentos.valorCentavos} end`;

/** Saldo de cada conta no fim do dia. */
export async function saldosEm(tx: Transacao, condominioId: string, dia: Dia) {
  const linhas = await tx
    .select({
      conta: contasFinanceiras.nome,
      saldo: sql<string>`coalesce(sum(${VALOR_COM_SINAL}), 0)`,
    })
    .from(contasFinanceiras)
    .leftJoin(
      lancamentos,
      and(eq(lancamentos.contaFinanceiraId, contasFinanceiras.id), lte(lancamentos.data, dia)),
    )
    .where(eq(contasFinanceiras.condominioId, condominioId))
    .groupBy(contasFinanceiras.id)
    .orderBy(asc(contasFinanceiras.nome), asc(contasFinanceiras.id));
  return linhas.map((l) => ({ conta: l.conta, saldoCentavos: Number(l.saldo) }));
}

export interface Grupo {
  id: string;
  nome: string;
  natureza: string;
}

/** Grupo de cada conta do plano: a de segundo nível acima dela (ou ela mesma, se estiver acima). */
export async function gruposDoPlano(
  tx: Transacao,
  condominioId: string,
): Promise<Map<string, Grupo>> {
  const contas = await tx
    .select()
    .from(planoContas)
    .where(eq(planoContas.condominioId, condominioId))
    .orderBy(sql`string_to_array(${planoContas.codigo}, '.')::numeric[]`);
  const porId = new Map(contas.map((c) => [c.id, c]));
  return new Map(
    contas.map((c) => {
      let g = c;
      for (let pai = porId.get(g.paiId ?? ''); pai?.paiId; pai = porId.get(g.paiId ?? '')) g = pai;
      return [c.id, g];
    }),
  );
}

/** Soma por grupo na ordem do plano. Na despesa, valor positivo é gasto. */
async function movimentoPorGrupo(
  tx: Transacao,
  condominioId: string,
  mes: Competencia,
  grupos: Map<string, Grupo>,
): Promise<Map<string, Centavos>> {
  const linhas = await tx
    .select({ plano: lancamentos.planoContaId, total: sql<string>`sum(${VALOR_COM_SINAL})` })
    .from(lancamentos)
    .where(
      and(
        eq(lancamentos.condominioId, condominioId),
        between(lancamentos.data, primeiroDiaDaCompetencia(mes), ultimoDiaDaCompetencia(mes)),
      ),
    )
    .groupBy(lancamentos.planoContaId);
  const totais = new Map<string, Centavos>();
  for (const l of linhas) {
    const g = grupos.get(l.plano)!;
    const valor = g.natureza === 'receita' ? Number(l.total) : -Number(l.total);
    totais.set(g.id, (totais.get(g.id) ?? 0) + valor);
  }
  return totais;
}

async function resumoDoMes(tx: Transacao, condominioId: string, mes: Competencia) {
  const grupos = await gruposDoPlano(tx, condominioId);
  const realizado = await movimentoPorGrupo(tx, condominioId, mes, grupos);
  const itens = await tx
    .select({ plano: orcamentoItens.planoContaId, valor: orcamentoItens.valorMensalCentavos })
    .from(orcamentoItens)
    .innerJoin(orcamentos, eq(orcamentos.id, orcamentoItens.orcamentoId))
    .where(
      and(eq(orcamentos.condominioId, condominioId), eq(orcamentos.ano, Number(mes.slice(0, 4)))),
    );
  const orcado = new Map<string, Centavos>();
  for (const i of itens) {
    const g = grupos.get(i.plano)!;
    orcado.set(g.id, (orcado.get(g.id) ?? 0) + i.valor);
  }
  const unicos = [...new Map([...grupos.values()].map((g) => [g.id, g])).values()];
  const porNatureza = (natureza: string) =>
    unicos
      .filter((g) => g.natureza === natureza && realizado.get(g.id))
      .map((g) => ({ grupo: g.nome, valorCentavos: realizado.get(g.id)! }));
  return {
    receitas: porNatureza('receita'),
    despesas: porNatureza('despesa'),
    orcadoRealizado: unicos
      .filter((g) => orcado.get(g.id) || realizado.get(g.id))
      .map((g) => ({
        grupo: g.nome,
        orcadoCentavos: orcado.get(g.id) ?? 0,
        realizadoCentavos: realizado.get(g.id) ?? 0,
      })),
  };
}

export async function orcadoRealizado(tx: Transacao, condominioId: string, mes: Competencia) {
  return (await resumoDoMes(tx, condominioId, mes)).orcadoRealizado;
}

/**
 * Principal vencido e não pago no fim do dia, mesmo que tenha sido pago depois. A original que
 * entrou num acordo feito depois do dia ainda estava em aberto nele.
 */
async function inadimplenciaEm(tx: Transacao, condominioId: string, dia: Dia): Promise<Centavos> {
  const linhas = await tx
    .select()
    .from(cobrancas)
    .where(
      and(
        eq(cobrancas.condominioId, condominioId),
        inArray(cobrancas.status, [...STATUS_ABERTOS, 'paga', 'paga_em_atraso', 'em_acordo']),
        sql`(${cobrancas.pagoEm} is null or ${cobrancas.pagoEm} > ${dia})`,
        sql`(${cobrancas.status} <> 'em_acordo' or exists (
          select 1 from ${acordos} a
           where a.id = ${cobrancas.acordoId}
             and (a.criado_em at time zone 'America/Sao_Paulo')::date > ${dia}::date))`,
      ),
    );
  const limite = limiteEmAtraso(somarDias(dia, 1));
  const vencidas = (await detalhar(tx, linhas))
    .map(baseDaDivida)
    .filter((d) => d.vencimento <= limite);
  return somarCentavos(vencidas.map((d) => d.valorCentavos));
}

export async function montarBalancete(
  tx: Transacao,
  condominioId: string,
  mes: Competencia,
): Promise<Balancete> {
  const inicio = primeiroDiaDaCompetencia(mes);
  const fim = ultimoDiaDaCompetencia(mes);
  const antes = await saldosEm(tx, condominioId, somarDias(inicio, -1));
  return {
    saldoInicialCentavos: somarCentavos(antes.map((s) => s.saldoCentavos)),
    ...(await resumoDoMes(tx, condominioId, mes)),
    saldoFinalPorConta: await saldosEm(tx, condominioId, fim),
    inadimplenciaCentavos: await inadimplenciaEm(tx, condominioId, fim),
  };
}
