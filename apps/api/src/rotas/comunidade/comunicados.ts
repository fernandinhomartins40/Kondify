/**
 * Comunicados (PRD §10.1). `publicado_em` é sempre preenchido: no agendado, é a hora marcada. Quem
 * não opera o condomínio só vê a partir dela, e os avisos ficam na fila até lá.
 */
import { and, count, desc, eq, inArray, like, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Transacao } from '@kondify/db';
import { OPERACAO } from '@kondify/shared';
import { DataHora, Uuid } from '@kondify/shared/api';
import { apagar } from '../../http/banco.js';
import { falha } from '../../http/erros.js';
import type { Contexto, Handlers, SaidaHandler } from '../../http/registrar.js';
import { exigirMeusArquivos, refsDeArquivos } from '../../servicos/comunidadeArquivos.js';
import { membrosAtivos } from '../../servicos/comunidadeAvisos.js';
import { comunicadosVisiveis, jaPublicado } from '../../servicos/comunidadeLeitura.js';
import { criarCursor, lerCursor } from '../../servicos/condominio.js';
import { enfileirarNotificacao } from '../../servicos/notificar.js';
import { registrar, tem, type Quem } from '../financeiro/comum.js';

const { blocos, comunicadoLeituras, comunicados, jobs, membros, unidades } = schema;

type Comunicado = typeof comunicados.$inferSelect;
type Resposta = SaidaHandler<'comunicadoObter'>;
type Entrada = Partial<Contexto<'comunicadoCriar'>['corpo']>;

/** Último item da página: [fixado, publicação, id]. */
const Cursor = z.tuple([z.boolean(), DataHora, Uuid]);

const visiveis = (ctx: Quem) => comunicadosVisiveis(ctx.tx, ctx.condominio, ctx.agora);

export async function comoRespostas(ctx: Quem, linhas: Comunicado[]): Promise<Resposta[]> {
  if (!linhas.length) return [];
  const ids = linhas.map((c) => c.id);
  const refs = await refsDeArquivos(
    ctx.tx,
    linhas.flatMap((c) => c.anexos as string[]),
  );
  const leituras = await ctx.tx
    .select({
      id: comunicadoLeituras.comunicadoId,
      total: count(),
      minha: sql<boolean>`bool_or(${comunicadoLeituras.usuarioId} = ${ctx.usuario.id})`,
    })
    .from(comunicadoLeituras)
    .where(inArray(comunicadoLeituras.comunicadoId, ids))
    .groupBy(comunicadoLeituras.comunicadoId);
  const opera = tem(ctx, OPERACAO);
  return linhas.map((c) => {
    const l = leituras.find((x) => x.id === c.id);
    const publicado = c.publicadoEm && c.publicadoEm <= ctx.agora;
    return {
      id: c.id,
      titulo: c.titulo,
      corpo: c.corpo,
      publico: c.publico as Resposta['publico'],
      fixado: c.fixado,
      agendadoPara: c.agendadoPara?.toISOString() ?? null,
      publicadoEm: publicado ? c.publicadoEm!.toISOString() : null,
      exigeConfirmacao: c.exigeConfirmacao,
      anexos: refs(c.anexos),
      lido: l?.minha ?? false,
      ...(opera ? { totalLeituras: l?.total ?? 0 } : {}),
    };
  });
}

async function obter(ctx: Quem, id: string, extra?: SQL): Promise<Comunicado> {
  const [c] = await ctx.tx
    .select()
    .from(comunicados)
    .where(and(eq(comunicados.id, id), await visiveis(ctx), extra));
  if (!c) throw falha('nao_encontrado');
  return c;
}

/** O alvo do público escolhido, só com ids deste condomínio. */
async function montarAlvo(tx: Transacao, publico: string, e: Entrada) {
  const exigir = (campo: string, valores: string[] | undefined) => {
    if (valores?.length) return [...new Set(valores)];
    throw falha('validacao', 'Escolha quem vai receber o comunicado.', {
      [campo]: 'Escolha pelo menos um.',
    });
  };
  const conferir = async (
    campo: string,
    tabela: typeof blocos | typeof unidades,
    valores?: string[],
  ) => {
    const ids = exigir(campo, valores);
    if ((await tx.$count(tabela, inArray(tabela.id, ids))) !== ids.length)
      throw falha('validacao', 'Bloco ou unidade não encontrada.', { [campo]: 'Item inválido.' });
    return { [campo]: ids };
  };
  if (publico === 'bloco') return conferir('blocoIds', blocos, e.blocoIds);
  if (publico === 'unidades') return conferir('unidadeIds', unidades, e.unidadeIds);
  if (publico === 'papeis') return { papeis: exigir('papeis', e.papeis) };
  return {};
}

function publicacao(agendadoPara: string | null | undefined, agora: Date) {
  if (!agendadoPara) return { agendadoPara: null, publicadoEm: agora };
  const quando = new Date(agendadoPara);
  if (quando <= agora)
    throw falha('validacao', 'O agendamento precisa ser no futuro.', {
      agendadoPara: 'Escolha um horário futuro.',
    });
  return { agendadoPara: quando, publicadoEm: quando };
}

function destinatarios(c: Comunicado): SQL | undefined {
  const alvo = c.alvo as Record<string, string[]>;
  const morador = eq(membros.papel, 'morador');
  if (c.publico === 'bloco') return and(morador, inArray(unidades.blocoId, alvo.blocoIds!));
  if (c.publico === 'unidades') return and(morador, inArray(unidades.id, alvo.unidadeIds!));
  if (c.publico === 'papeis') return inArray(membros.papel, alvo.papeis!);
  return undefined;
}

/** Tira da fila os avisos ainda não enviados (ao editar ou remover um agendado). */
const cancelarAvisos = (tx: Transacao, id: string) =>
  apagar(tx, jobs).where(
    and(
      eq(jobs.tipo, 'notificacao.enviar'),
      eq(jobs.status, 'pendente'),
      like(jobs.chaveUnica, `comunicado:${id}:%`),
    ),
  );

/** O aviso não leva o título: até a hora do envio, a pessoa pode ter saído do público. */
async function avisarPublico(ctx: Quem, c: Comunicado) {
  const ids = await membrosAtivos(ctx.tx, destinatarios(c));
  // Só o morador tem a tela /m/comunicados; os outros papéis abrem o início.
  const moradores = new Set(
    await membrosAtivos(ctx.tx, and(destinatarios(c), eq(membros.papel, 'morador'))),
  );
  await enfileirarNotificacao(
    ctx.tx,
    ids
      .filter((id) => id !== c.criadoPor)
      .map((usuarioId) => ({
        condominioId: ctx.condominio.id,
        chave: `comunicado:${c.id}:${usuarioId}`,
        usuarioId,
        categoria: 'comunicado' as const,
        titulo: 'Novo comunicado do condomínio',
        corpo: 'Abra o Kondify para ler.',
        caminho: moradores.has(usuarioId) ? ('/m/comunicados' as const) : ('/inicio' as const),
      })),
    c.publicadoEm!,
  );
}

/** Para a auditoria: sem o texto nem os anexos. */
const resumo = (c: Comunicado) => ({
  titulo: c.titulo,
  publico: c.publico,
  fixado: c.fixado,
  publicadoEm: c.publicadoEm?.toISOString(),
});

export const handlersComunicados: Handlers = {
  async comunicadosListar(ctx) {
    const { cursor, limite } = ctx.query;
    const filtros = [await visiveis(ctx)];
    if (cursor) {
      const [fixado, publicadoEm, id] = lerCursor(Cursor, cursor);
      filtros.push(
        sql`(${comunicados.fixado}, ${comunicados.publicadoEm}, ${comunicados.id})
          < (${fixado}::boolean, ${publicadoEm}::timestamptz, ${id}::uuid)`,
      );
    }
    const linhas = await ctx.tx
      .select()
      .from(comunicados)
      .where(and(...filtros))
      .orderBy(desc(comunicados.fixado), desc(comunicados.publicadoEm), desc(comunicados.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    const ultimo = pagina.at(-1);
    return {
      itens: await comoRespostas(ctx, pagina),
      proximoCursor:
        ultimo && linhas.length > limite
          ? criarCursor([ultimo.fixado, ultimo.publicadoEm, ultimo.id])
          : null,
    };
  },

  async comunicadoObter(ctx) {
    return (await comoRespostas(ctx, [await obter(ctx, ctx.params.id)]))[0]!;
  },

  async comunicadoCriar(ctx) {
    const { titulo, corpo, publico, fixado, exigeConfirmacao } = ctx.corpo;
    const anexos = await exigirMeusArquivos(ctx, ctx.corpo.anexoIds, 'anexoIds');
    const [c] = await ctx.tx
      .insert(comunicados)
      .values({
        titulo,
        corpo,
        publico,
        fixado,
        exigeConfirmacao,
        alvo: await montarAlvo(ctx.tx, publico, ctx.corpo),
        anexos: anexos.map((a) => a.id),
        ...publicacao(ctx.corpo.agendadoPara, ctx.agora),
        condominioId: ctx.condominio.id,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning();
    await avisarPublico(ctx, c!);
    await registrar(ctx, 'comunicado.criado', 'comunicado', c!.id, null, resumo(c!));
    return (await comoRespostas(ctx, [c!]))[0]!;
  },

  async comunicadoAtualizar(ctx) {
    const [antes] = await ctx.tx
      .select()
      .from(comunicados)
      .where(eq(comunicados.id, ctx.params.id))
      .for('update');
    if (!antes) throw falha('nao_encontrado');
    const { blocoIds, unidadeIds, papeis, anexoIds, agendadoPara, ...campos } = ctx.corpo;
    const mudancas: Partial<typeof comunicados.$inferInsert> = {
      ...campos,
      atualizadoEm: ctx.agora,
    };
    const agendado = !!antes.publicadoEm && antes.publicadoEm > ctx.agora;
    if (agendado) {
      if (anexoIds)
        mudancas.anexos = (
          await exigirMeusArquivos(ctx, anexoIds, 'anexoIds', antes.anexos as string[])
        ).map((a) => a.id);
      if (campos.publico || blocoIds || unidadeIds || papeis)
        mudancas.alvo = await montarAlvo(ctx.tx, campos.publico ?? antes.publico, {
          ...(antes.alvo as Entrada),
          ...ctx.corpo,
        });
      if (agendadoPara !== undefined) Object.assign(mudancas, publicacao(agendadoPara, ctx.agora));
    } else if (Object.keys(ctx.corpo).some((k) => k !== 'fixado')) {
      throw falha(
        'estado_invalido',
        'Este comunicado já foi publicado: só dá para fixar ou desafixar. Para corrigir, remova e publique outro.',
      );
    }
    const [c] = await ctx.tx
      .update(comunicados)
      .set(mudancas)
      .where(eq(comunicados.id, antes.id))
      .returning();
    if (agendado) {
      await cancelarAvisos(ctx.tx, c!.id);
      await avisarPublico(ctx, c!);
    }
    await registrar(ctx, 'comunicado.atualizado', 'comunicado', c!.id, resumo(antes), resumo(c!));
    return (await comoRespostas(ctx, [c!]))[0]!;
  },

  async comunicadoRemover(ctx) {
    const antes = await obter(ctx, ctx.params.id);
    await cancelarAvisos(ctx.tx, antes.id);
    await apagar(ctx.tx, comunicados).where(eq(comunicados.id, antes.id));
    await registrar(ctx, 'comunicado.removido', 'comunicado', antes.id, resumo(antes), null);
  },

  async comunicadoLeitura(ctx) {
    const c = await obter(ctx, ctx.params.id, jaPublicado(ctx.agora));
    await ctx.tx
      .insert(comunicadoLeituras)
      .values({
        condominioId: ctx.condominio.id,
        comunicadoId: c.id,
        usuarioId: ctx.usuario.id,
        lidoEm: ctx.agora,
      })
      .onConflictDoNothing();
    return { ok: true };
  },
};
