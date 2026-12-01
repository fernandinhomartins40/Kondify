/**
 * Ocorrências (PRD §10.3): aberta → em_andamento → resolvida | arquivada. Nas públicas, os outros
 * moradores não veem quem abriu.
 */
import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { GESTAO, PORTARIA } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { exigirMinhasFotos, refsDeArquivos } from '../../servicos/comunidadeArquivos.js';
import { avisar, comPapel } from '../../servicos/comunidadeAvisos.js';
import { ocorrenciasVisiveis } from '../../servicos/comunidadeLeitura.js';
import { exigirUnidade } from '../../servicos/unidades.js';
import { depoisDe, paginar, registrar, tem, type Quem } from '../financeiro/comum.js';

const { membros, ocorrenciaMensagens, ocorrencias, usuarios } = schema;

type Resposta = SaidaHandler<'ocorrenciaObter'>;
type Status = Resposta['status'];

const PROXIMOS: Record<Status, Status[]> = {
  aberta: ['em_andamento'],
  em_andamento: ['resolvida', 'arquivada'],
  resolvida: [],
  arquivada: [],
};

const NOME_OCULTO = 'Outro condômino';

const visiveis = (ctx: Quem) =>
  ocorrenciasVisiveis({ usuarioId: ctx.usuario.id, papeis: ctx.condominio.papeis });

async function buscar(ctx: Quem, filtro: SQL | undefined, limite: number): Promise<Resposta[]> {
  const { tx } = ctx;
  const linhas = await tx
    .select({ o: ocorrencias, autorNome: usuarios.nome })
    .from(ocorrencias)
    .innerJoin(usuarios, eq(usuarios.id, ocorrencias.autorUsuarioId))
    .where(and(visiveis(ctx), filtro))
    .orderBy(desc(ocorrencias.id))
    .limit(limite);
  if (!linhas.length) return [];
  const mensagens = await tx
    .select({ m: ocorrenciaMensagens, autorNome: usuarios.nome })
    .from(ocorrenciaMensagens)
    .innerJoin(usuarios, eq(usuarios.id, ocorrenciaMensagens.autorUsuarioId))
    .where(
      inArray(
        ocorrenciaMensagens.ocorrenciaId,
        linhas.map((l) => l.o.id),
      ),
    )
    .orderBy(asc(ocorrenciaMensagens.criadoEm), asc(ocorrenciaMensagens.id));
  const refs = await refsDeArquivos(
    tx,
    linhas.flatMap((l) => l.o.fotos as string[]),
  );
  const gestao = tem(ctx, GESTAO);
  const gestores = gestao
    ? []
    : await tx
        .select({ id: membros.usuarioId })
        .from(membros)
        .where(and(comPapel(GESTAO), eq(membros.ativo, true)));
  const nome = (id: string, real: string) =>
    gestao || id === ctx.usuario.id || gestores.some((g) => g.id === id) ? real : NOME_OCULTO;

  return linhas.map(({ o, autorNome }) => ({
    id: o.id,
    categoria: o.categoria,
    descricao: o.descricao,
    privada: o.privada,
    status: o.status as Status,
    autorNome: nome(o.autorUsuarioId, autorNome),
    fotos: refs(o.fotos),
    mensagens: mensagens
      .filter(({ m }) => m.ocorrenciaId === o.id)
      .map(({ m, autorNome: quem }) => ({
        id: m.id,
        autorNome: nome(m.autorUsuarioId, quem),
        texto: m.texto,
        em: m.criadoEm.toISOString(),
      })),
    criadoEm: o.criadoEm.toISOString(),
  }));
}

async function obter(ctx: Quem, id: string): Promise<Resposta> {
  const [o] = await buscar(ctx, eq(ocorrencias.id, id), 1);
  if (!o) throw falha('nao_encontrado');
  return o;
}

export const handlersOcorrencias: Handlers = {
  async ocorrenciasListar(ctx) {
    const { status, cursor, limite } = ctx.query;
    const itens = await buscar(
      ctx,
      and(
        status && eq(ocorrencias.status, status),
        await depoisDe(ctx.tx, ocorrencias, ocorrencias.id, cursor),
      ),
      limite + 1,
    );
    return paginar(itens, limite);
  },

  async ocorrenciaObter(ctx) {
    return obter(ctx, ctx.params.id);
  },

  async ocorrenciaCriar(ctx) {
    const { categoria, descricao, privada, unidadeId, fotoIds } = ctx.corpo;
    if (unidadeId) {
      if (!tem(ctx, PORTARIA) && !ctx.condominio.unidadeIds.includes(unidadeId))
        throw falha('proibido');
      await exigirUnidade(ctx.tx, unidadeId);
    }
    await exigirMinhasFotos(ctx, fotoIds, 'fotoIds');
    const [o] = await ctx.tx
      .insert(ocorrencias)
      .values({
        categoria,
        descricao,
        privada,
        unidadeId,
        fotos: [...new Set(fotoIds)],
        condominioId: ctx.condominio.id,
        autorUsuarioId: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning({ id: ocorrencias.id });
    const id = o!.id;
    await avisar(ctx, `ocorrencia:${id}`, comPapel(GESTAO), {
      categoria: 'ocorrencia',
      titulo: 'Nova ocorrência',
      corpo: 'Abra o Kondify para ver e responder.',
      caminho: '/gestao/ocorrencias',
    });
    await registrar(ctx, 'ocorrencia.criada', 'ocorrencia', id, null, { privada });
    return obter(ctx, id);
  },

  async ocorrenciaMensagem(ctx) {
    const { texto, novoStatus } = ctx.corpo;
    const [o] = await ctx.tx
      .select()
      .from(ocorrencias)
      .where(and(eq(ocorrencias.id, ctx.params.id), visiveis(ctx)))
      .for('update');
    if (!o) throw falha('nao_encontrado');
    const gestao = tem(ctx, GESTAO);
    const autor = o.autorUsuarioId === ctx.usuario.id;
    if (!gestao && (!autor || novoStatus))
      throw falha(
        'proibido',
        autor ? 'Só o síndico muda a situação.' : 'Só quem abriu e o síndico respondem.',
      );
    const proximos = PROXIMOS[o.status as Status];
    if (!proximos.length) throw falha('estado_invalido', 'Esta ocorrência já foi encerrada.');
    if (novoStatus && novoStatus !== o.status) {
      if (!proximos.includes(novoStatus))
        throw falha(
          'estado_invalido',
          'Coloque a ocorrência em andamento antes de resolver ou arquivar.',
        );
      await ctx.tx
        .update(ocorrencias)
        .set({ status: novoStatus, atualizadoEm: ctx.agora })
        .where(eq(ocorrencias.id, o.id));
      await registrar(
        ctx,
        'ocorrencia.situacao',
        'ocorrencia',
        o.id,
        { status: o.status },
        { status: novoStatus },
      );
    }
    const [m] = await ctx.tx
      .insert(ocorrenciaMensagens)
      .values({
        condominioId: ctx.condominio.id,
        ocorrenciaId: o.id,
        autorUsuarioId: ctx.usuario.id,
        texto,
        criadoEm: ctx.agora,
      })
      .returning({ id: ocorrenciaMensagens.id });
    await avisar(
      ctx,
      `ocorrencia-mensagem:${m!.id}`,
      autor ? comPapel(GESTAO) : eq(membros.usuarioId, o.autorUsuarioId),
      {
        categoria: 'ocorrencia',
        titulo: 'Nova resposta em uma ocorrência',
        corpo: 'Abra o Kondify para ler.',
        caminho: autor ? '/gestao/ocorrencias' : '/m/ocorrencias',
      },
    );
    return obter(ctx, o.id);
  },
};
