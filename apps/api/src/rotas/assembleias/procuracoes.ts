/**
 * Procurações (PRD §9.3).
 *
 * - Digital: o sistema gera o documento e ela só vale depois que o outorgante assina
 *   (servicos/assinatura.ts). Não há atalho sem assinatura.
 * - PDF: só vale depois que o síndico ou o subsíndico confere.
 */
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { schema, type Transacao } from '@kondify/db';
import { GESTAO } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import {
  EM_SESSAO,
  exigirLimiteProcuracoes,
  exigirStatus,
  proprietarios,
  travarAssembleia,
  type Assembleia,
} from '../../servicos/assembleias.js';
import { criarProcuracaoDigital } from '../../servicos/assembleiasDocumentos.js';
import { registrar, tem } from '../../servicos/condominio.js';
import { exigirArquivo } from '../../servicos/financeiroBase.js';
import { enfileirarNotificacao } from '../../servicos/notificar.js';
import { exigirUnidade } from '../../servicos/unidades.js';
import { exigirVisivel } from './edital.js';

const { arquivos, membros, procuracoes, usuarios } = schema;

const invalida = (campo: string, mensagem: string) =>
  falha('validacao', mensagem, { [campo]: mensagem });

const outorgante = alias(usuarios, 'outorgante');
const procurador = alias(usuarios, 'procurador');

async function buscar(
  tx: Transacao,
  filtro: ReturnType<typeof and>,
): Promise<SaidaHandler<'assembleiaProcuracaoCriar'>[]> {
  const linhas = await tx
    .select({
      id: procuracoes.id,
      unidadeId: procuracoes.unidadeId,
      outorganteNome: outorgante.nome,
      procuradorNome: procurador.nome,
      tipo: procuracoes.tipo,
      status: procuracoes.status,
    })
    .from(procuracoes)
    .innerJoin(outorgante, eq(outorgante.id, procuracoes.outorganteUsuarioId))
    .leftJoin(procurador, eq(procurador.id, procuracoes.procuradorUsuarioId))
    .where(filtro)
    .orderBy(asc(procuracoes.criadoEm), asc(procuracoes.id));
  return linhas as SaidaHandler<'assembleiaProcuracaoCriar'>[];
}

async function obter(tx: Transacao, id: string) {
  const [p] = await buscar(tx, eq(procuracoes.id, id));
  if (!p) throw falha('nao_encontrado');
  return p;
}

const exigirPrazo = (a: Assembleia) =>
  exigirStatus(
    a,
    ['convocada', ...EM_SESSAO],
    'As procurações só podem mudar entre a convocação e o fim da assembleia.',
  );

async function travarProcuracao(tx: Transacao, assembleiaId: string, id: string) {
  const [p] = await tx
    .select()
    .from(procuracoes)
    .where(and(eq(procuracoes.id, id), eq(procuracoes.assembleiaId, assembleiaId)))
    .for('update');
  if (!p) throw falha('nao_encontrado');
  return p;
}

export const handlersProcuracoes: Handlers = {
  async assembleiaProcuracoes(ctx) {
    const a = await exigirVisivel(ctx, ctx.params.id);
    const eu = ctx.usuario.id;
    return {
      itens: await buscar(
        ctx.tx,
        and(
          eq(procuracoes.assembleiaId, a.id),
          tem(ctx, GESTAO)
            ? undefined
            : or(eq(procuracoes.outorganteUsuarioId, eu), eq(procuracoes.procuradorUsuarioId, eu)),
        ),
      ),
    };
  },

  async assembleiaProcuracaoCriar(ctx) {
    const { tx } = ctx;
    const { unidadeId, tipo, arquivoId } = ctx.corpo;
    const eu = ctx.usuario.id;
    const procuradorId = ctx.corpo.procuradorUsuarioId ?? eu;
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirPrazo(a);

    const donos = (await proprietarios(tx, unidadeId)).map((d) => d.id);
    let outorganteId = eu;
    if (!donos.includes(eu)) {
      // O PDF também pode vir do próprio procurador ou da gestão: o síndico confere depois.
      const podeEnviar = tipo === 'pdf' && (procuradorId === eu || tem(ctx, GESTAO));
      if (!podeEnviar)
        throw falha('proibido', 'Só o proprietário da unidade pode outorgar a procuração.');
      await exigirUnidade(tx, unidadeId);
      if (donos.length !== 1)
        throw invalida(
          'unidadeId',
          'Nesta unidade, a procuração precisa ser enviada por um dos proprietários cadastrados.',
        );
      outorganteId = donos[0]!;
    }
    if (procuradorId === outorganteId)
      throw invalida('procuradorUsuarioId', 'O proprietário não pode ser o próprio procurador.');
    const [membro] = await tx
      .select({ nome: usuarios.nome })
      .from(membros)
      .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
      .where(and(eq(membros.usuarioId, procuradorId), eq(membros.ativo, true)))
      .limit(1);
    if (!membro)
      throw invalida(
        'procuradorUsuarioId',
        'O procurador precisa ser membro ativo do condomínio no Kondify.',
      );
    const [atual] = await tx
      .select({ id: procuracoes.id })
      .from(procuracoes)
      .where(
        and(
          eq(procuracoes.assembleiaId, a.id),
          eq(procuracoes.unidadeId, unidadeId),
          inArray(procuracoes.status, ['pendente', 'valida']),
        ),
      );
    if (atual)
      throw falha('conflito', 'Esta unidade já tem uma procuração. Revogue a atual antes.');
    await exigirLimiteProcuracoes(tx, a, procuradorId);

    const dados = {
      condominioId: a.condominioId,
      assembleiaId: a.id,
      unidadeId,
      outorganteUsuarioId: outorganteId,
      procuradorUsuarioId: procuradorId,
      tipo,
      criadoEm: ctx.agora,
    };
    let arquivo = arquivoId;
    if (tipo === 'pdf') {
      const f = await exigirArquivo(tx, arquivoId, 'arquivoId');
      const [emUso] = await tx
        .select({ id: arquivos.id })
        .from(arquivos)
        .innerJoin(procuracoes, eq(procuracoes.arquivoId, arquivos.id))
        .where(eq(arquivos.id, f!.id));
      if (f!.tipoMime !== 'application/pdf' || f!.enviadoPor !== eu || emUso)
        throw invalida('arquivoId', 'Envie um PDF novo com a procuração assinada.');
    } else {
      arquivo = await criarProcuracaoDigital(tx, {
        arquivosDir: ctx.deps.config.arquivosDir,
        assembleia: a,
        unidadeId,
        outorgante: { id: eu, nome: ctx.usuario.nome },
        procuradorNome: membro.nome,
        agora: ctx.agora,
      });
    }
    const [p] = await tx
      .insert(procuracoes)
      .values({ ...dados, arquivoId: arquivo })
      .returning({ id: procuracoes.id });
    await registrar(ctx, 'procuracao.criada', 'procuracao', p!.id, null, {
      assembleiaId: a.id,
      unidadeId,
      outorganteId,
      procuradorId,
      tipo,
      arquivoId: arquivo,
    });
    return obter(tx, p!.id);
  },

  async assembleiaProcuracaoValidar(ctx) {
    const { tx } = ctx;
    const { valida, motivo } = ctx.corpo;
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirPrazo(a);
    const p = await travarProcuracao(tx, a.id, ctx.params.itemId);
    if (p.tipo !== 'pdf')
      throw falha(
        'estado_invalido',
        'A procuração digital é validada pela assinatura do proprietário.',
      );
    if (p.status !== 'pendente') throw falha('estado_invalido');
    if (p.procuradorUsuarioId === ctx.usuario.id)
      throw falha('proibido', 'Outra pessoa da gestão precisa conferir a procuração dada a você.');
    if (valida) await exigirLimiteProcuracoes(tx, a, p.procuradorUsuarioId!);
    else if (!motivo) throw invalida('motivo', 'Informe o motivo da recusa.');
    const status = valida ? 'valida' : 'rejeitada';
    await tx
      .update(procuracoes)
      .set({ status, validadaPor: ctx.usuario.id })
      .where(eq(procuracoes.id, p.id));
    await enfileirarNotificacao(
      tx,
      [p.outorganteUsuarioId, p.procuradorUsuarioId!].map((usuarioId) => ({
        condominioId: a.condominioId,
        chave: `procuracao:${p.id}:${status}:${usuarioId}`,
        usuarioId,
        categoria: 'assembleia',
        titulo: valida ? 'Procuração aceita' : 'Procuração recusada',
        corpo: valida
          ? 'Uma procuração sua para a assembleia foi aceita.'
          : 'Uma procuração sua para a assembleia foi recusada. Fale com a gestão do condomínio.',
        caminho: '/m/assembleias' as const,
      })),
      ctx.agora,
    );
    await registrar(
      ctx,
      'procuracao.validada',
      'procuracao',
      p.id,
      { status: p.status },
      { status, motivo: motivo ?? null },
    );
    return obter(tx, p.id);
  },

  async assembleiaProcuracaoRevogar(ctx) {
    const { tx } = ctx;
    // Exclusiva: espera os votos em curso. Depois dela, o procurador não vota mais.
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirPrazo(a);
    const p = await travarProcuracao(tx, a.id, ctx.params.itemId);
    // Só o outorgante revoga; para os outros, ela não existe.
    if (p.outorganteUsuarioId !== ctx.usuario.id) throw falha('nao_encontrado');
    if (p.status !== 'pendente' && p.status !== 'valida') throw falha('estado_invalido');
    await tx.update(procuracoes).set({ status: 'revogada' }).where(eq(procuracoes.id, p.id));
    await registrar(
      ctx,
      'procuracao.revogada',
      'procuracao',
      p.id,
      { status: p.status },
      { status: 'revogada' },
    );
  },
};
