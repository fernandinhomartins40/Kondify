/**
 * Prestação de contas (PRD §7.8): rascunho → enviada → aprovada → publicada. Devolvida pelo
 * conselho ou pela reabertura do mês, precisa ser gerada de novo com os números atuais.
 */
import { isDeepStrictEqual } from 'node:util';
import { and, desc, eq, ne, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { formatarCompetencia, formatarReais } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { montarBalancete, type Balancete } from '../../servicos/financeiroBalancete.js';
import { travarFinanceiro } from '../../servicos/financeiroBase.js';
import { avisarPrestacao } from '../../servicos/avisosFinanceiro.js';
import { criarDocumentoPdf, gerarPdf, type LinhaPdf } from '../../servicos/financeiroPdf.js';
import { depoisDe, paginar, registrar, type Quem } from './comum.js';

const { competencias, condominios, documentos, prestacoesContas } = schema;

type Resposta = SaidaHandler<'prestacaoObter'>;
type Prestacao = typeof prestacoesContas.$inferSelect;

const comoResposta = (p: Prestacao): Resposta => ({
  ...p,
  status: p.status as Resposta['status'],
  balancete: p.balancete as Balancete,
  comentarios: p.comentarios as Resposta['comentarios'],
  publicadaEm: p.publicadaEm?.toISOString() ?? null,
});

const comentar = (p: Prestacao, ctx: Quem, texto: string) => [
  ...(p.comentarios as Resposta['comentarios']),
  { autor: ctx.usuario.nome, texto, em: ctx.agora.toISOString() },
];

async function travar(tx: Transacao, filtro: SQL | undefined): Promise<Prestacao | undefined> {
  const [p] = await tx.select().from(prestacoesContas).where(filtro).for('update');
  return p;
}

/** Muda a situação só se a atual for a esperada (a linha fica travada). */
async function mudar(
  ctx: Quem,
  id: string,
  de: string,
  para: string,
  extra: (p: Prestacao) => Partial<typeof prestacoesContas.$inferInsert> = () => ({}),
): Promise<Resposta> {
  const p = await travar(ctx.tx, eq(prestacoesContas.id, id));
  if (!p) throw falha('nao_encontrado');
  if (p.status !== de) throw falha('estado_invalido');
  const [nova] = await ctx.tx
    .update(prestacoesContas)
    .set({ status: para, ...extra(p) })
    .where(eq(prestacoesContas.id, id))
    .returning();
  await registrar(
    ctx,
    `prestacao.${para}`,
    'prestacao_contas',
    id,
    { status: de },
    { status: para, competencia: p.competencia },
  );
  return comoResposta(nova!);
}

/** Mês reaberto: os números publicados deixam de valer e saem da transparência. */
export async function devolverPorReabertura(
  ctx: Quem,
  competencia: string,
  justificativa: string,
): Promise<void> {
  const p = await travar(
    ctx.tx,
    and(
      eq(prestacoesContas.condominioId, ctx.condominio.id),
      eq(prestacoesContas.competencia, competencia),
    ),
  );
  if (!p) return;
  await ctx.tx
    .update(prestacoesContas)
    .set({
      status: 'devolvida',
      aprovadaEm: null,
      publicadaEm: null,
      comentarios: comentar(p, ctx, `Mês reaberto: ${justificativa}`),
    })
    .where(eq(prestacoesContas.id, p.id));
  if (p.documentoId) await mudarVisibilidade(ctx.tx, p.documentoId, 'conselho');
}

const mudarVisibilidade = (tx: Transacao, id: string, visibilidade: 'publica' | 'conselho') =>
  tx
    .update(documentos)
    .set({ visibilidade })
    .where(and(eq(documentos.id, id), ne(documentos.visibilidade, visibilidade)));

function linhasDoPdf(b: Balancete): LinhaPdf[] {
  const soma = (itens: { valorCentavos: number }[]) =>
    itens.reduce((s, i) => s + i.valorCentavos, 0);
  const grupo = (titulo: string, itens: Balancete['receitas']): LinhaPdf[] => [
    { texto: '' },
    { texto: titulo, valor: formatarReais(soma(itens)), destaque: true },
    ...itens.map((i) => ({ texto: i.grupo, valor: formatarReais(i.valorCentavos) })),
  ];
  return [
    { texto: 'Saldo inicial', valor: formatarReais(b.saldoInicialCentavos), destaque: true },
    ...grupo('Receitas', b.receitas),
    ...grupo('Despesas', b.despesas),
    ...grupo(
      'Saldo final por conta',
      b.saldoFinalPorConta.map((s) => ({ grupo: s.conta, valorCentavos: s.saldoCentavos })),
    ),
    { texto: '' },
    { texto: 'Orçado x realizado', destaque: true },
    ...b.orcadoRealizado.map((o) => ({
      texto: o.grupo,
      valor: `${formatarReais(o.orcadoCentavos)} x ${formatarReais(o.realizadoCentavos)}`,
    })),
    { texto: '' },
    {
      texto: 'Inadimplência no fim do mês (principal, sem encargos)',
      valor: formatarReais(b.inadimplenciaCentavos),
      destaque: true,
    },
    { texto: '' },
    { texto: 'Regime de caixa. Assinatura do síndico: ______________________________' },
  ];
}

export const handlersPrestacoes: Handlers = {
  async prestacoesListar(ctx) {
    const { cursor, limite } = ctx.query;
    const linhas = await ctx.tx
      .select()
      .from(prestacoesContas)
      .where(await depoisDe(ctx.tx, prestacoesContas, prestacoesContas.competencia, cursor))
      .orderBy(desc(prestacoesContas.competencia), desc(prestacoesContas.id))
      .limit(limite + 1);
    return paginar(linhas.map(comoResposta), limite);
  },

  async prestacaoObter(ctx) {
    const [p] = await ctx.tx
      .select()
      .from(prestacoesContas)
      .where(eq(prestacoesContas.id, ctx.params.id));
    if (!p) throw falha('nao_encontrado');
    return comoResposta(p);
  },

  async prestacaoCriar(ctx) {
    const { tx } = ctx;
    const condominioId = ctx.condominio.id;
    const { competencia } = ctx.corpo;
    // Impede lançar ou reabrir o mês enquanto o balancete é montado.
    await travarFinanceiro(tx, condominioId, 'exclusiva');
    const [mes] = await tx
      .select({ status: competencias.status })
      .from(competencias)
      .where(and(eq(competencias.condominioId, condominioId), eq(competencias.mes, competencia)));
    if (mes?.status !== 'fechada')
      throw falha('conflito', 'Feche o mês antes de gerar a prestação de contas.');
    const anterior = await travar(
      tx,
      and(
        eq(prestacoesContas.condominioId, condominioId),
        eq(prestacoesContas.competencia, competencia),
      ),
    );
    if (anterior && anterior.status !== 'rascunho' && anterior.status !== 'devolvida')
      throw falha('estado_invalido', 'A prestação de contas deste mês já foi enviada.');
    const balancete = await montarBalancete(tx, condominioId, competencia);
    if (anterior?.status === 'rascunho' && isDeepStrictEqual(anterior.balancete, balancete))
      return comoResposta(anterior);

    const [c] = await tx
      .select({ nome: condominios.razaoSocial, cnpj: condominios.cnpj })
      .from(condominios)
      .where(eq(condominios.id, condominioId));
    const titulo = `Prestação de contas ${formatarCompetencia(competencia)}`;
    const pdf = await gerarPdf(titulo, [
      { texto: `${c!.nome}, CNPJ ${c!.cnpj}` },
      { texto: '' },
      ...linhasDoPdf(balancete),
    ]);
    const [docAnterior] = anterior?.documentoId
      ? await tx
          .select({ id: documentos.id, versao: documentos.versao })
          .from(documentos)
          .where(eq(documentos.id, anterior.documentoId))
      : [];
    const documentoId = await criarDocumentoPdf(
      tx,
      ctx.deps.config.arquivosDir,
      condominioId,
      {
        titulo,
        pasta: 'prestacoes_contas',
        visibilidade: 'conselho',
        versao: (docAnterior?.versao ?? 0) + 1,
        versaoDe: docAnterior?.id ?? null,
        criadoPor: ctx.usuario.id,
      },
      pdf,
      ctx.agora,
    );
    const dados = { status: 'rascunho', balancete, documentoId };
    const [p] = await tx
      .insert(prestacoesContas)
      .values({ ...dados, condominioId, competencia, criadoEm: ctx.agora })
      .onConflictDoUpdate({
        target: [prestacoesContas.condominioId, prestacoesContas.competencia],
        set: dados,
      })
      .returning();
    await registrar(ctx, 'prestacao.gerada', 'prestacao_contas', p!.id, null, {
      competencia,
      documentoId,
    });
    return comoResposta(p!);
  },

  async prestacaoEnviar(ctx) {
    const p = await mudar(ctx, ctx.params.id, 'rascunho', 'enviada');
    await avisarPrestacao(ctx, p, 'enviada');
    return p;
  },

  async prestacaoAprovar(ctx) {
    return mudar(ctx, ctx.params.id, 'enviada', 'aprovada', () => ({ aprovadaEm: ctx.agora }));
  },

  async prestacaoDevolver(ctx) {
    return mudar(ctx, ctx.params.id, 'enviada', 'devolvida', (p) => ({
      comentarios: comentar(p, ctx, ctx.corpo.comentario),
    }));
  },

  async prestacaoPublicar(ctx) {
    const p = await mudar(ctx, ctx.params.id, 'aprovada', 'publicada', () => ({
      publicadaEm: ctx.agora,
    }));
    if (p.documentoId) await mudarVisibilidade(ctx.tx, p.documentoId, 'publica');
    await avisarPrestacao(ctx, p, 'publicada');
    return p;
  },
};
