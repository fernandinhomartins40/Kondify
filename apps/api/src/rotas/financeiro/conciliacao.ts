/** Conciliação: extrato OFX e pendências (PRD §7.8, §8.5). */
import { readFile } from 'node:fs/promises';
import { and, desc, eq, sql } from 'drizzle-orm';
import { ErroBancario, LIMITE_OFX_BYTES, lerOfx, type ExtratoOfx } from '@kondify/bancos';
import { schema } from '@kondify/db';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { caminhoAbsoluto } from '../../servicos/arquivos.js';
import { exigirArquivo, exigirConta } from '../../servicos/financeiroBase.js';
import {
  importarExtrato,
  travarConta,
  vincularLancamento,
} from '../../servicos/financeiroConciliacao.js';
import { MES_DA_PENDENCIA } from './competencias.js';
import { registrar } from './comum.js';

const { conciliacaoPendencias, extratosImportados } = schema;

type Pendencia = SaidaHandler<'conciliacaoResolver'>;

const comoResposta = (p: typeof conciliacaoPendencias.$inferSelect) =>
  ({ ...p, criadoEm: p.criadoEm.toISOString() }) as Pendencia;

async function lerArquivoOfx(caminho: string): Promise<ExtratoOfx> {
  const conteudo = await readFile(caminho).catch(() => {
    throw falha('nao_encontrado', 'O arquivo do extrato não está mais disponível. Envie de novo.');
  });
  try {
    return lerOfx(conteudo);
  } catch (e) {
    if (e instanceof ErroBancario) throw falha('validacao', e.message);
    throw e;
  }
}

export const handlersConciliacao: Handlers = {
  async conciliacaoListar(ctx) {
    const { status, competencia } = ctx.query;
    const linhas = await ctx.tx
      .select()
      .from(conciliacaoPendencias)
      .where(
        and(
          status && eq(conciliacaoPendencias.status, status),
          competencia ? sql`${MES_DA_PENDENCIA} = ${competencia}` : undefined,
        ),
      )
      .orderBy(desc(conciliacaoPendencias.criadoEm), desc(conciliacaoPendencias.id))
      // shortcut: o contrato não tem paginação; acima disso, filtre por situação ou mês.
      .limit(2000);
    return { itens: linhas.map(comoResposta) };
  },

  async conciliacaoOfx(ctx) {
    const { contaFinanceiraId, arquivoId } = ctx.corpo;
    await exigirConta(ctx.tx, contaFinanceiraId);
    const arquivo = await exigirArquivo(ctx.tx, arquivoId, 'arquivoId');
    if (arquivo!.tamanho > LIMITE_OFX_BYTES) throw falha('arquivo_grande');
    const extrato = await lerArquivoOfx(
      caminhoAbsoluto(ctx.deps.config.arquivosDir, arquivo!.caminho),
    );
    const resumo = await importarExtrato(
      ctx.tx,
      ctx.condominio.id,
      { contaId: contaFinanceiraId, arquivoId, extrato, usuarioId: ctx.usuario.id },
      ctx.agora,
    );
    await registrar(ctx, 'extrato.importado', 'extrato', resumo.extratoId, null, {
      contaFinanceiraId,
      ...resumo,
    });
    return resumo;
  },

  async conciliacaoResolver(ctx) {
    const { acao, lancamentoId, justificativa } = ctx.corpo;
    const daPendencia = eq(conciliacaoPendencias.id, ctx.params.id);
    const [vista] = await ctx.tx
      .select({ conta: extratosImportados.contaFinanceiraId })
      .from(conciliacaoPendencias)
      .leftJoin(extratosImportados, eq(extratosImportados.id, conciliacaoPendencias.extratoId))
      .where(daPendencia);
    if (!vista) throw falha('nao_encontrado');
    if (vista.conta) await travarConta(ctx.tx, vista.conta);
    const [p] = await ctx.tx.select().from(conciliacaoPendencias).where(daPendencia).for('update');
    if (p!.status !== 'aberta') throw falha('estado_invalido', 'Esta pendência já foi resolvida.');

    if (acao === 'criar_lancamento')
      // O contrato não traz a conta do plano, e adivinhar classificaria o dinheiro errado.
      throw falha(
        'conflito',
        'Crie o lançamento em Receitas ou Despesas e depois use "Vincular" nesta pendência.',
      );
    if (acao === 'vincular_lancamento') {
      const [extrato] = p!.extratoId
        ? await ctx.tx
            .select()
            .from(extratosImportados)
            .where(eq(extratosImportados.id, p!.extratoId))
        : [];
      if (!extrato || p!.tipo !== 'extrato_sem_lancamento')
        throw falha('estado_invalido', 'Só uma transação do extrato pode ser vinculada.');
      if (!lancamentoId)
        throw falha('validacao', 'Escolha o lançamento.', { lancamentoId: 'Campo obrigatório.' });
      await vincularLancamento(ctx.tx, p!, extrato, lancamentoId, ctx.usuario.id, ctx.agora);
    } else if (!justificativa) {
      throw falha('validacao', 'Escreva a justificativa.', {
        justificativa: 'Campo obrigatório.',
      });
    }
    const [nova] = await ctx.tx
      .update(conciliacaoPendencias)
      .set({
        status: acao === 'justificar' ? 'justificada' : 'resolvida',
        lancamentoId: acao === 'justificar' ? p!.lancamentoId : lancamentoId,
        justificativa: justificativa || null,
        resolvidaPor: ctx.usuario.id,
        resolvidaEm: ctx.agora,
      })
      .where(daPendencia)
      .returning();
    await registrar(ctx, 'pendencia.resolvida', 'pendencia', p!.id, null, ctx.corpo);
    return comoResposta(nova!);
  },
};
