/** Lançamentos imutáveis e estorno (PRD §2.4). */
import { and, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { schema, type Transacao } from '@kondify/db';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { exigirMeusArquivos } from '../../servicos/comunidadeArquivos.js';
import {
  VIGENTE,
  estornar,
  exigirConta,
  exigirFornecedor,
  exigirPlano,
  lancar,
  type Lancamento,
} from '../../servicos/financeiroBase.js';
import { desconciliar } from '../../servicos/financeiroConciliacao.js';
import { reabrirCobranca, travarCobrancas } from '../../servicos/financeiroCobrancas.js';
import { depoisDe, paginar, registrar, type Quem } from './comum.js';

const { arquivos, contasAPagar, lancamentos, planoContas } = schema;

type Resposta = SaidaHandler<'lancamentoObter'>;
const estorno = alias(lancamentos, 'estorno');

async function buscar(tx: Transacao, filtro: SQL | undefined, limite: number): Promise<Resposta[]> {
  const linhas = await tx
    .select({
      l: lancamentos,
      planoContaNome: planoContas.nome,
      estornadoPor: estorno.id,
      arquivo: arquivos,
    })
    .from(lancamentos)
    .innerJoin(planoContas, eq(planoContas.id, lancamentos.planoContaId))
    .leftJoin(estorno, eq(estorno.estornoDe, lancamentos.id))
    .leftJoin(arquivos, eq(arquivos.id, lancamentos.documentoId))
    .where(filtro)
    .orderBy(desc(lancamentos.data), desc(lancamentos.id))
    .limit(limite);
  return linhas.map(({ l, planoContaNome, estornadoPor, arquivo }) => ({
    ...l,
    tipo: l.tipo as Resposta['tipo'],
    planoContaNome,
    estornadoPor,
    documento: arquivo && {
      id: arquivo.id,
      nome: arquivo.nomeOriginal,
      tipo: arquivo.tipoMime,
      tamanho: arquivo.tamanho,
    },
    criadoEm: l.criadoEm.toISOString(),
  }));
}

export async function obterLancamento(tx: Transacao, id: string): Promise<Resposta> {
  const [l] = await buscar(tx, eq(lancamentos.id, id), 1);
  if (!l) throw falha('nao_encontrado');
  return l;
}

/**
 * Lançamentos que precisam ser estornados juntos. A baixa de uma cobrança pode ter vários (um por
 * conta do plano): estornar só um deixaria a cobrança paga sem o dinheiro correspondente.
 */
async function desfazerOrigem(ctx: Quem, l: Lancamento): Promise<Lancamento[]> {
  if (l.cobrancaId) {
    const [cobranca] = await travarCobrancas(ctx.tx, [l.cobrancaId]);
    const juntos = await ctx.tx
      .select()
      .from(lancamentos)
      .where(and(eq(lancamentos.cobrancaId, l.cobrancaId), VIGENTE));
    if (!juntos.some((j) => j.id === l.id))
      throw falha('conflito', 'Este lançamento já foi estornado.');
    await reabrirCobranca(ctx.tx, cobranca!);
    return juntos;
  }
  // Pagamento estornado: a conta a pagar volta a "aprovada" e pode ser paga de novo.
  await ctx.tx
    .update(contasAPagar)
    .set({ status: 'aprovada', pagoEm: null, contaFinanceiraId: null, lancamentoId: null })
    .where(and(eq(contasAPagar.lancamentoId, l.id), eq(contasAPagar.status, 'paga')));
  return [l];
}

export const handlersLancamentos: Handlers = {
  async lancamentosListar(ctx) {
    const { tipo, contaFinanceiraId, de, ate, cursor, limite } = ctx.query;
    const linhas = await buscar(
      ctx.tx,
      and(
        tipo && eq(lancamentos.tipo, tipo),
        contaFinanceiraId ? eq(lancamentos.contaFinanceiraId, contaFinanceiraId) : undefined,
        de ? gte(lancamentos.data, de) : undefined,
        ate ? lte(lancamentos.data, ate) : undefined,
        await depoisDe(ctx.tx, lancamentos, lancamentos.data, cursor),
      ),
      limite + 1,
    );
    return paginar(linhas, limite);
  },

  async lancamentoObter(ctx) {
    return obterLancamento(ctx.tx, ctx.params.id);
  },

  async lancamentoCriar(ctx) {
    const { documentoArquivoId, ...dados } = ctx.corpo;
    await exigirConta(ctx.tx, dados.contaFinanceiraId);
    await exigirPlano(ctx.tx, dados.planoContaId, dados.tipo);
    await exigirFornecedor(ctx.tx, dados.fornecedorId);
    // Só o que a própria pessoa enviou: com `anexoPublico`, o documento abre para os moradores.
    await exigirMeusArquivos(
      ctx,
      documentoArquivoId ? [documentoArquivoId] : [],
      'documentoArquivoId',
    );
    const [l] = await lancar(
      ctx.tx,
      ctx.condominio.id,
      [{ ...dados, documentoId: documentoArquivoId ?? null, criadoPor: ctx.usuario.id }],
      ctx.agora,
    );
    await registrar(ctx, 'lancamento.criado', 'lancamento', l!.id, null, ctx.corpo);
    return obterLancamento(ctx.tx, l!.id);
  },

  async lancamentoEstornar(ctx) {
    const [l] = await ctx.tx.select().from(lancamentos).where(eq(lancamentos.id, ctx.params.id));
    if (!l) throw falha('nao_encontrado');
    if (l.estornoDe)
      throw falha('estado_invalido', 'Um estorno não pode ser estornado. Faça outro lançamento.');
    const juntos = await desfazerOrigem(ctx, l);
    const feitos = await estornar(
      ctx.tx,
      ctx.condominio.id,
      juntos,
      ctx.corpo.justificativa,
      ctx.usuario.id,
      ctx.agora,
    );
    await desconciliar(ctx.tx, ctx.condominio.id, juntos, ctx.agora);
    for (const e of feitos)
      await registrar(ctx, 'lancamento.estornado', 'lancamento', e.estornoDe, null, {
        estornoId: e.id,
        valorCentavos: e.valorCentavos,
        cobrancaId: e.cobrancaId,
        justificativa: e.justificativa,
      });
    return obterLancamento(ctx.tx, feitos.find((e) => e.estornoDe === l.id)!.id);
  },
};
