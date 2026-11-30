/**
 * Base do financeiro (PRD §2, §7): travas, lançamentos imutáveis, estorno e conferência de
 * referências. Não depende do Fastify: o worker também usa estas funções.
 *
 * Toda função roda numa transação de `comCondominio`. Ordem das travas, para não haver deadlock:
 * quem precisa da trava exclusiva do financeiro a pega PRIMEIRO; `lancar` pega a compartilhada por
 * último, depois das linhas de cobrança ou de conta a pagar.
 */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { ErroDinheiro, competenciaDoDia, diaEmSaoPaulo, type Dia } from '@kondify/shared';
import { ConfiguracoesCondominio } from '@kondify/shared/api';
import { comErroDoBanco, falha } from '../http/erros.js';

const {
  arquivos,
  competencias,
  condominios,
  contasFinanceiras,
  fornecedores,
  lancamentos,
  planoContas,
} = schema;

export type Lancamento = typeof lancamentos.$inferSelect;
export type NovoLancamento = Omit<
  typeof lancamentos.$inferInsert,
  'id' | 'condominioId' | 'criadoEm'
>;

/** Regra de dinheiro violada (packages/shared) vira 400 com a mensagem dela. */
export function comRegra<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ErroDinheiro) throw falha('validacao', e.message);
    throw e;
  }
}

/**
 * Trava por condomínio. `exclusiva`: gerar a competência e fechar ou reabrir o mês.
 * `compartilhada`: lançar (vários ao mesmo tempo, nunca durante um fechamento). Também confere
 * que a transação está no contexto (RLS) do condomínio pedido.
 */
export async function travarFinanceiro(
  tx: Transacao,
  condominioId: string,
  modo: 'exclusiva' | 'compartilhada',
): Promise<void> {
  const [c] = await tx
    .select({ id: condominios.id })
    .from(condominios)
    .where(
      and(eq(condominios.id, condominioId), sql`${condominios.id} = kondify_condominio_atual()`),
    )
    // "no key update" e não "update": as FKs de outras tabelas continuam podendo ler a linha.
    .for(modo === 'exclusiva' ? 'no key update' : 'share');
  if (!c) throw new Error('financeiro: a transação não está no contexto deste condomínio');
}

export async function lerConfiguracoes(
  tx: Transacao,
  condominioId: string,
): Promise<ConfiguracoesCondominio> {
  const [c] = await tx
    .select({ configuracoes: condominios.configuracoes })
    .from(condominios)
    .where(eq(condominios.id, condominioId));
  return ConfiguracoesCondominio.parse(c?.configuracoes ?? {});
}

/** Último mês fechado. Nada entra nele nem nos anteriores: mudaria o saldo inicial já publicado. */
export async function ultimoMesFechado(tx: Transacao, condominioId: string) {
  const [c] = await tx
    .select({ mes: competencias.mes })
    .from(competencias)
    .where(and(eq(competencias.condominioId, condominioId), eq(competencias.status, 'fechada')))
    .orderBy(desc(competencias.mes))
    .limit(1);
  return c?.mes ?? null;
}

/** Único lugar que grava lançamentos: recusa data futura e mês fechado, sem corrida. */
export async function lancar(
  tx: Transacao,
  condominioId: string,
  linhas: NovoLancamento[],
  agora: Date,
): Promise<Lancamento[]> {
  exigirDataPassada(
    linhas.map((l) => l.data),
    agora,
  );
  await travarFinanceiro(tx, condominioId, 'compartilhada');
  const fechado = await ultimoMesFechado(tx, condominioId);
  const meses = [...new Set(linhas.map((l) => competenciaDoDia(l.data)))];
  if (fechado && meses.some((m) => m <= fechado)) throw falha('mes_fechado');
  await tx
    .insert(competencias)
    .values(meses.map((mes) => ({ condominioId, mes })))
    .onConflictDoNothing();
  return tx
    .insert(lancamentos)
    .values(linhas.map((l) => ({ ...l, condominioId, criadoEm: agora })))
    .returning();
}

export function exigirDataPassada(datas: Dia[], agora: Date): void {
  const hoje = diaEmSaoPaulo(agora);
  if (datas.some((d) => d > hoje))
    throw falha('validacao', 'A data não pode ser futura: o regime é de caixa.');
}

/** Lançamentos opostos com a data de hoje. O índice único em `estorno_de` impede repetir. */
export function estornar(
  tx: Transacao,
  condominioId: string,
  originais: Lancamento[],
  justificativa: string,
  usuarioId: string | null,
  agora: Date,
): Promise<Lancamento[]> {
  const hoje = diaEmSaoPaulo(agora);
  return comErroDoBanco(
    lancar(
      tx,
      condominioId,
      originais.map((l) => ({
        contaFinanceiraId: l.contaFinanceiraId,
        planoContaId: l.planoContaId,
        tipo: l.tipo === 'receita' ? 'despesa' : 'receita',
        valorCentavos: l.valorCentavos,
        data: hoje,
        competencia: competenciaDoDia(hoje),
        historico: `Estorno: ${l.historico}`.slice(0, 300),
        fornecedorId: l.fornecedorId,
        estornoDe: l.id,
        justificativa,
        cobrancaId: l.cobrancaId,
        criadoPor: usuarioId,
      })),
      agora,
    ),
    { '23505': 'Este lançamento já foi estornado.' },
  );
}

/** Lançamento que ainda vale: não é estorno e não foi estornado. */
export const VIGENTE = and(
  isNull(lancamentos.estornoDe),
  sql`not exists (select 1 from lancamentos e where e.estorno_de = ${lancamentos.id})`,
)!;

/* ------------------------------------------ referências (a FK não passa pelo RLS) */

const invalida = (campo: string, mensagem: string) =>
  falha('validacao', mensagem, { [campo]: mensagem });

export async function exigirConta(tx: Transacao, id: string) {
  const [c] = await tx
    .select()
    .from(contasFinanceiras)
    .where(and(eq(contasFinanceiras.id, id), eq(contasFinanceiras.ativa, true)));
  if (!c) throw invalida('contaFinanceiraId', 'Conta financeira não encontrada ou inativa.');
  return c;
}

export async function exigirPlano(
  tx: Transacao,
  id: string,
  natureza: 'receita' | 'despesa',
): Promise<void> {
  const [p] = await tx
    .select({ natureza: planoContas.natureza })
    .from(planoContas)
    .where(and(eq(planoContas.id, id), eq(planoContas.ativo, true)));
  if (!p) throw invalida('planoContaId', 'Conta do plano não encontrada ou inativa.');
  if (p.natureza !== natureza)
    throw invalida('planoContaId', `Escolha uma conta do plano do tipo ${natureza}.`);
}

export async function exigirFornecedor(tx: Transacao, id: string | null | undefined) {
  if (!id) return;
  const [f] = await tx
    .select({ id: fornecedores.id })
    .from(fornecedores)
    .where(eq(fornecedores.id, id));
  if (!f) throw invalida('fornecedorId', 'Fornecedor não encontrado.');
}

export async function exigirArquivo(
  tx: Transacao,
  id: string | null | undefined,
  campo: string,
): Promise<typeof arquivos.$inferSelect | null> {
  if (!id) return null;
  const [a] = await tx.select().from(arquivos).where(eq(arquivos.id, id));
  if (!a) throw invalida(campo, 'Arquivo não encontrado.');
  return a;
}

/** Contas padrão do plano (PRD §7.1), por código. O código delas não pode ser alterado. */
export async function planosPadrao(
  tx: Transacao,
  condominioId: string,
  codigos: string[],
): Promise<Map<string, string>> {
  const linhas = await tx
    .select({ id: planoContas.id, codigo: planoContas.codigo })
    .from(planoContas)
    .where(
      and(
        eq(planoContas.condominioId, condominioId),
        eq(planoContas.natureza, 'receita'),
        inArray(planoContas.codigo, codigos),
      ),
    );
  const mapa = new Map(linhas.map((l) => [l.codigo, l.id]));
  const falta = codigos.find((c) => !mapa.has(c));
  if (falta) throw falha('conflito', `Falta a conta de receita ${falta} no plano de contas.`);
  return mapa;
}
