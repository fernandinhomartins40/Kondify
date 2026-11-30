/**
 * Manutenção preventiva e contratos (PRD §5.2, §10.7). Os alertas de 30, 15 e 7 dias são do worker,
 * que lê `ativo`, `proximo_vencimento` e `fim`. O laudo e o arquivo do contrato viram documentos
 * das pastas deles, visíveis ao conselho.
 */
import { and, asc, desc, eq, inArray, max, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  competenciaDoDia,
  diaEmSaoPaulo,
  formatarDia,
  somarMeses,
  vencimentoNaCompetencia,
  type Dia,
} from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { publicarDocumento } from '../../servicos/comunidadeDocumentos.js';
import { exigirFornecedor } from '../../servicos/financeiroBase.js';
import { registrar } from '../financeiro/comum.js';

const { contratos, documentos, execucoesManutencao, itensManutencao } = schema;

type Item = SaidaHandler<'manutencaoCriar'>;
type Contrato = SaidaHandler<'contratoCriar'>;

/* ------------------------------------------------------------- manutenção */

const MESES: Record<Exclude<Item['recorrencia'], 'unica'>, number> = {
  mensal: 1,
  trimestral: 3,
  semestral: 6,
  anual: 12,
  bienal: 24,
  quinquenal: 60,
};

/** Mesmo dia N meses depois; se o mês for mais curto, o último dia dele (31/01 → 28/02). */
const somarMesesAoDia = (dia: Dia, meses: number): Dia =>
  vencimentoNaCompetencia(somarMeses(competenciaDoDia(dia), meses), Number(dia.slice(8)));

async function buscarItens(tx: Transacao, filtro?: SQL): Promise<Item[]> {
  const linhas = await tx.select().from(itensManutencao).where(filtro).orderBy(
    // Os itens únicos já executados (inativos) ficam no fim.
    desc(itensManutencao.ativo),
    asc(itensManutencao.proximoVencimento),
    asc(itensManutencao.id),
  );
  if (!linhas.length) return [];
  const ultimas = await tx
    .select({ itemId: execucoesManutencao.itemId, dia: max(execucoesManutencao.executadoEm) })
    .from(execucoesManutencao)
    .where(
      inArray(
        execucoesManutencao.itemId,
        linhas.map((i) => i.id),
      ),
    )
    .groupBy(execucoesManutencao.itemId);
  return linhas.map((i) => ({
    ...i,
    categoria: i.categoria as Item['categoria'],
    recorrencia: i.recorrencia as Item['recorrencia'],
    ultimaExecucao: ultimas.find((u) => u.itemId === i.id)?.dia ?? null,
  }));
}

async function travarItem(tx: Transacao, id: string): Promise<Item> {
  await tx
    .select({ id: itensManutencao.id })
    .from(itensManutencao)
    .where(eq(itensManutencao.id, id))
    .for('update');
  const [item] = await buscarItens(tx, eq(itensManutencao.id, id));
  if (!item) throw falha('nao_encontrado');
  return item;
}

/* --------------------------------------------------------------- contratos */

/** O contrato vencido aparece como encerrado sem depender do worker. */
const comoContrato = (c: typeof contratos.$inferSelect, hoje: Dia): Contrato => ({
  ...c,
  status:
    c.status === 'vigente' && c.fim && c.fim < hoje
      ? 'encerrado'
      : (c.status as Contrato['status']),
});

function conferirPeriodo(inicio: Dia, fim: Dia | null | undefined) {
  if (!fim || fim >= inicio) return;
  const erro = 'O fim não pode ser antes do início.';
  throw falha('validacao', erro, { fim: erro });
}

export const handlersManutencao: Handlers = {
  async manutencaoListar(ctx) {
    return { itens: await buscarItens(ctx.tx) };
  },

  async manutencaoCriar(ctx) {
    await exigirFornecedor(ctx.tx, ctx.corpo.fornecedorId);
    const [i] = await ctx.tx
      .insert(itensManutencao)
      .values({ ...ctx.corpo, condominioId: ctx.condominio.id, criadoEm: ctx.agora })
      .returning({ id: itensManutencao.id });
    await registrar(ctx, 'manutencao.criada', 'item_manutencao', i!.id, null, ctx.corpo);
    return (await buscarItens(ctx.tx, eq(itensManutencao.id, i!.id)))[0]!;
  },

  async manutencaoAtualizar(ctx) {
    const antes = await travarItem(ctx.tx, ctx.params.id);
    if (!Object.keys(ctx.corpo).length) return antes;
    await exigirFornecedor(ctx.tx, ctx.corpo.fornecedorId);
    await ctx.tx
      .update(itensManutencao)
      .set({
        ...ctx.corpo,
        // Um novo vencimento reabre o item único já executado.
        ...(ctx.corpo.proximoVencimento ? { ativo: true } : {}),
        atualizadoEm: ctx.agora,
      })
      .where(eq(itensManutencao.id, antes.id));
    const [depois] = await buscarItens(ctx.tx, eq(itensManutencao.id, antes.id));
    await registrar(
      ctx,
      'manutencao.atualizada',
      'item_manutencao',
      antes.id,
      { ...antes },
      { ...depois },
    );
    return depois!;
  },

  async manutencaoExecucao(ctx) {
    const { laudoArquivoId, ...dados } = ctx.corpo;
    const { executadoEm } = dados;
    const item = await travarItem(ctx.tx, ctx.params.id);
    if (executadoEm > diaEmSaoPaulo(ctx.agora)) {
      const erro = 'A execução não pode ter data futura.';
      throw falha('validacao', erro, { executadoEm: erro });
    }
    const repetida = await ctx.tx.$count(
      execucoesManutencao,
      and(
        eq(execucoesManutencao.itemId, item.id),
        eq(execucoesManutencao.executadoEm, executadoEm),
      ),
    );
    if (repetida) throw falha('conflito', 'Já existe uma execução deste item nessa data.');
    const documentoId = laudoArquivoId
      ? await publicarDocumento(ctx, {
          titulo: `Laudo de ${formatarDia(executadoEm)}: ${item.titulo}`.slice(0, 200),
          pasta: 'laudos',
          visibilidade: 'conselho',
          arquivoId: laudoArquivoId,
        })
      : null;
    const [e] = await ctx.tx
      .insert(execucoesManutencao)
      .values({
        ...dados,
        laudoArquivoId,
        condominioId: ctx.condominio.id,
        itemId: item.id,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning({ id: execucoesManutencao.id });
    // Registrar depois uma execução antiga não mexe no vencimento, que já conta da mais recente.
    if (!item.ultimaExecucao || executadoEm > item.ultimaExecucao)
      await ctx.tx
        .update(itensManutencao)
        .set({
          ...(item.recorrencia === 'unica'
            ? { ativo: false }
            : { proximoVencimento: somarMesesAoDia(executadoEm, MESES[item.recorrencia]) }),
          atualizadoEm: ctx.agora,
        })
        .where(eq(itensManutencao.id, item.id));
    const [depois] = await buscarItens(ctx.tx, eq(itensManutencao.id, item.id));
    await registrar(
      ctx,
      'manutencao.executada',
      'item_manutencao',
      item.id,
      { proximoVencimento: item.proximoVencimento },
      {
        execucaoId: e!.id,
        executadoEm,
        custoCentavos: dados.custoCentavos,
        documentoId,
        proximoVencimento: depois!.proximoVencimento,
      },
    );
    return depois!;
  },

  async contratosListar(ctx) {
    const hoje = diaEmSaoPaulo(ctx.agora);
    const linhas = await ctx.tx
      .select()
      .from(contratos)
      .orderBy(sql`${contratos.fim} asc nulls last`, asc(contratos.id));
    return { itens: linhas.map((c) => comoContrato(c, hoje)) };
  },

  async contratoCriar(ctx) {
    const { arquivoId, ...dados } = ctx.corpo;
    conferirPeriodo(dados.inicio, dados.fim);
    await exigirFornecedor(ctx.tx, dados.fornecedorId);
    const documentoId = arquivoId
      ? await publicarDocumento(ctx, {
          titulo: dados.titulo,
          pasta: 'contratos',
          visibilidade: 'conselho',
          arquivoId,
        })
      : null;
    const [c] = await ctx.tx
      .insert(contratos)
      .values({ ...dados, documentoId, condominioId: ctx.condominio.id, criadoEm: ctx.agora })
      .returning();
    await registrar(ctx, 'contrato.criado', 'contrato', c!.id, null, { ...dados, documentoId });
    return comoContrato(c!, diaEmSaoPaulo(ctx.agora));
  },

  async contratoAtualizar(ctx) {
    const { arquivoId, ...dados } = ctx.corpo;
    const hoje = diaEmSaoPaulo(ctx.agora);
    const [antes] = await ctx.tx
      .select()
      .from(contratos)
      .where(eq(contratos.id, ctx.params.id))
      .for('update');
    if (!antes) throw falha('nao_encontrado');
    if (!Object.keys(ctx.corpo).length) return comoContrato(antes, hoje);
    conferirPeriodo(dados.inicio ?? antes.inicio, dados.fim === undefined ? antes.fim : dados.fim);
    await exigirFornecedor(ctx.tx, dados.fornecedorId);
    const mudancas: Partial<typeof contratos.$inferInsert> = { ...dados };
    if (arquivoId) {
      const [atual] = antes.documentoId
        ? await ctx.tx
            .select({ assinado: documentos.assinado })
            .from(documentos)
            .where(eq(documentos.id, antes.documentoId))
        : [];
      if (atual?.assinado)
        throw falha(
          'estado_invalido',
          'Este contrato já tem assinatura: o arquivo não pode ser trocado. Cadastre outro contrato.',
        );
      mudancas.documentoId = await publicarDocumento(ctx, {
        titulo: dados.titulo ?? antes.titulo,
        pasta: 'contratos',
        visibilidade: 'conselho',
        arquivoId,
        versaoDe: antes.documentoId ?? undefined,
      });
    }
    const [c] = await ctx.tx
      .update(contratos)
      .set(mudancas)
      .where(eq(contratos.id, antes.id))
      .returning();
    const depois = comoContrato(c!, hoje);
    await registrar(
      ctx,
      'contrato.atualizado',
      'contrato',
      antes.id,
      { ...comoContrato(antes, hoje) },
      { ...depois },
    );
    return depois;
  },
};
