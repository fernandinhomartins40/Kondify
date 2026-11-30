/** Cotações (PRD §10.8): gestão e avaliações. A área do prestador fica em cotacoesPrestador.ts. */
import { and, desc, eq, inArray, lt, ne, sql } from 'drizzle-orm';
import { comPlataforma, schema, uuidv7, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import { ROTAS, Uuid } from '@kondify/shared/api';
import { comErroDoBanco, falha } from '../http/erros.js';
import type { Handlers } from '../http/registrar.js';
import { exigirMeusArquivos } from '../servicos/comunidadeArquivos.js';
import { criarCursor, lerCursor, registrar } from '../servicos/condominio.js';
import {
  aprovar,
  comoCotacoes,
  contratar,
  convidar,
  documentoPendente,
  exigirAberta,
  mostrarDocumento,
  propostaEscolhida,
  temAprovacoes,
  travarCotacao,
  type Cotacao,
  type Prestador,
} from '../servicos/cotacoes.js';
import { handlersPrestador } from './cotacoesPrestador.js';

const {
  avaliacoes,
  contratos,
  cotacaoConvites,
  cotacoes,
  itensManutencao,
  prestadores,
  propostas,
} = schema;

async function responder(tx: Transacao, id: string) {
  const linhas = await tx.select().from(cotacoes).where(eq(cotacoes.id, id));
  const [c] = await comoCotacoes(tx, linhas);
  if (!c) throw falha('nao_encontrado');
  return c;
}

const mudar = (tx: Transacao, c: Cotacao, mudancas: Partial<Cotacao>, agora: Date) =>
  tx
    .update(cotacoes)
    .set({ ...mudancas, atualizadoEm: agora })
    .where(eq(cotacoes.id, c.id));

/**
 * Prestador que este condomínio já convidou, por id ou e-mail. A tabela não tem RLS: sem o vínculo
 * com os convites, um condomínio descobriria os prestadores dos outros.
 */
async function buscarConvidado(
  tx: Transacao,
  condominioId: string,
  por: { id: string } | { email: string },
): Promise<Prestador | undefined> {
  const [r] = await tx
    .select({ p: prestadores })
    .from(prestadores)
    .innerJoin(cotacaoConvites, eq(cotacaoConvites.prestadorId, prestadores.id))
    .where(
      and(
        eq(cotacaoConvites.condominioId, condominioId),
        'id' in por ? eq(prestadores.id, por.id) : eq(prestadores.email, por.email),
      ),
    )
    // Quem já tem conta vem antes do convite que ficou sem cadastro.
    .orderBy(sql`${prestadores.usuarioId} is null`, prestadores.id)
    .limit(1);
  return r?.p;
}

export const handlersCotacoes: Handlers = {
  ...handlersPrestador,

  async cotacoesListar(ctx) {
    const { cursor, limite } = ctx.query;
    const linhas = await ctx.tx
      .select()
      .from(cotacoes)
      .where(cursor ? lt(cotacoes.id, lerCursor(Uuid, cursor)) : undefined)
      .orderBy(desc(cotacoes.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: await comoCotacoes(ctx.tx, pagina),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },

  cotacaoObter: (ctx) => responder(ctx.tx, ctx.params.id),

  async cotacaoCriar(ctx) {
    const { anexoIds, itemManutencaoId, ...dados } = ctx.corpo;
    if (dados.prazoResposta < diaEmSaoPaulo(ctx.agora)) {
      const erro = 'O prazo não pode estar no passado.';
      throw falha('validacao', erro, { prazoResposta: erro });
    }
    await exigirMeusArquivos(ctx, anexoIds, 'anexoIds');
    if (itemManutencaoId) {
      const [item] = await ctx.tx
        .select({ id: itensManutencao.id })
        .from(itensManutencao)
        .where(eq(itensManutencao.id, itemManutencaoId));
      if (!item) {
        const erro = 'Item de manutenção não encontrado.';
        throw falha('validacao', erro, { itemManutencaoId: erro });
      }
    }
    const [c] = await ctx.tx
      .insert(cotacoes)
      .values({
        ...dados,
        anexos: anexoIds,
        itemManutencaoId: itemManutencaoId ?? null,
        status: 'aberta',
        condominioId: ctx.condominio.id,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning({ id: cotacoes.id });
    await registrar(ctx, 'cotacao.criada', 'cotacao', c!.id, null, {
      titulo: dados.titulo,
      prazoResposta: dados.prazoResposta,
      itemManutencaoId,
    });
    return responder(ctx.tx, c!.id);
  },

  async cotacaoConvidar(ctx) {
    const { prestadorId, novo } = ctx.corpo;
    const { config, db } = ctx.deps;
    const condominioId = ctx.condominio.id;
    const c = await travarCotacao(ctx.tx, ctx.params.id);
    exigirAberta(c, ctx.agora);
    const convidado = await buscarConvidado(
      ctx.tx,
      condominioId,
      novo ? { email: novo.email } : { id: prestadorId! },
    );
    if (convidado) {
      await convidar(ctx.tx, config, c, convidado, ctx.agora);
      await registrar(ctx, 'cotacao.convite', 'cotacao', c.id, null, {
        prestadorId: convidado.id,
      });
      return responder(ctx.tx, c.id);
    }
    if (!novo) throw falha('validacao', 'Prestador não encontrado.', { prestadorId: 'Inválido.' });

    // Prestador é da plataforma, e o papel do condomínio não grava na tabela: a gravação usa o
    // papel da plataforma, depois desta transação, e confere tudo de novo com a cotação travada.
    ctx.req.depoisDoCommit = () =>
      comPlataforma(db, async (tx) => {
        const atual = await travarCotacao(tx, c.id);
        if (atual.condominioId !== condominioId) throw falha('nao_encontrado');
        exigirAberta(atual, ctx.agora);
        let p = await buscarConvidado(tx, condominioId, { email: novo.email });
        if (!p) {
          const id = uuidv7(ctx.agora.getTime());
          [p] = await tx
            .insert(prestadores)
            .values({
              id,
              nome: novo.nome,
              email: novo.email,
              telefone: novo.telefone ?? null,
              documento: documentoPendente(id),
              criadoEm: ctx.agora,
            })
            .returning();
        }
        await convidar(tx, config, atual, p!, ctx.agora);
        await registrar({ ...ctx, tx }, 'cotacao.convite', 'cotacao', c.id, null, {
          prestadorId: p!.id,
        });
        return ROTAS.cotacaoConvidar.resposta.parse(await responder(tx, c.id));
      });
    return responder(ctx.tx, c.id);
  },

  async cotacaoEscolher(ctx) {
    const c = await travarCotacao(ctx.tx, ctx.params.id);
    // Sem rota para reprovar, trocar a escolha só vale enquanto ninguém aprovou.
    if (
      c.status !== 'aberta' &&
      !(c.status === 'aguardando_aprovacao' && !(await temAprovacoes(ctx.tx, c.id)))
    )
      throw falha('estado_invalido', 'A escolha desta cotação não pode mais mudar.');
    const [p] = await ctx.tx
      .select()
      .from(propostas)
      .where(and(eq(propostas.id, ctx.corpo.propostaId), eq(propostas.cotacaoId, c.id)));
    if (!p) throw falha('nao_encontrado');
    if (p.validade < diaEmSaoPaulo(ctx.agora))
      throw falha('estado_invalido', 'A validade desta proposta já terminou.');
    await ctx.tx
      .update(propostas)
      .set({
        status: sql`case when ${propostas.id} = ${p.id} then 'escolhida' else 'enviada' end`,
        atualizadoEm: ctx.agora,
      })
      .where(eq(propostas.cotacaoId, c.id));
    const depois = { status: 'aguardando_aprovacao', propostaEscolhidaId: p.id };
    await mudar(ctx.tx, c, depois, ctx.agora);
    await registrar(
      ctx,
      'cotacao.escolhida',
      'cotacao',
      c.id,
      { status: c.status, propostaEscolhidaId: c.propostaEscolhidaId },
      { ...depois, valorCentavos: p.valorCentavos },
    );
    return responder(ctx.tx, c.id);
  },

  async cotacaoAprovar(ctx) {
    const c = await travarCotacao(ctx.tx, ctx.params.id);
    if (c.status !== 'aguardando_aprovacao')
      throw falha('estado_invalido', 'Esta cotação não está aguardando aprovação.');
    const { proposta, prestador } = await propostaEscolhida(ctx.tx, c);
    const { comentario } = ctx.corpo;
    const completa = await aprovar(
      ctx,
      c,
      { valorCentavos: proposta.valorCentavos, prestador },
      comentario,
    );
    if (completa) await mudar(ctx.tx, c, { status: 'aprovada' }, ctx.agora);
    await registrar(ctx, 'cotacao.aprovada', 'cotacao', c.id, null, {
      propostaId: proposta.id,
      valorCentavos: proposta.valorCentavos,
      completa,
      comentario,
    });
    return responder(ctx.tx, c.id);
  },

  async cotacaoContratar(ctx) {
    const c = await travarCotacao(ctx.tx, ctx.params.id);
    if (c.status !== 'aprovada')
      throw falha('estado_invalido', 'Só uma cotação aprovada e ainda não contratada pode seguir.');
    const { proposta, prestador } = await propostaEscolhida(ctx.tx, c);
    const criados = await contratar(ctx, c, proposta, prestador);
    await ctx.tx
      .update(propostas)
      .set({ status: 'recusada', atualizadoEm: ctx.agora })
      .where(and(eq(propostas.cotacaoId, c.id), ne(propostas.id, proposta.id)));
    await mudar(ctx.tx, c, { status: 'contratada' }, ctx.agora);
    await registrar(ctx, 'cotacao.contratada', 'cotacao', c.id, null, {
      ...criados,
      propostaId: proposta.id,
      valorCentavos: proposta.valorCentavos,
    });
    return responder(ctx.tx, c.id);
  },

  async cotacaoCancelar(ctx) {
    const c = await travarCotacao(ctx.tx, ctx.params.id);
    if (c.status === 'contratada' || c.status === 'cancelada')
      throw falha('estado_invalido', 'Esta cotação não pode mais ser cancelada.');
    await mudar(ctx.tx, c, { status: 'cancelada' }, ctx.agora);
    await registrar(
      ctx,
      'cotacao.cancelada',
      'cotacao',
      c.id,
      { status: c.status },
      { status: 'cancelada' },
    );
    return responder(ctx.tx, c.id);
  },

  async prestadoresListar(ctx) {
    const { cursor, limite } = ctx.query;
    const linhas = await ctx.tx
      .select()
      .from(prestadores)
      .where(
        and(
          inArray(
            prestadores.id,
            ctx.tx.select({ id: cotacaoConvites.prestadorId }).from(cotacaoConvites),
          ),
          cursor ? lt(prestadores.id, lerCursor(Uuid, cursor)) : undefined,
        ),
      )
      .orderBy(desc(prestadores.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    // Só as notas deste condomínio (RLS).
    const notas = new Map(
      (
        await ctx.tx
          .select({
            id: avaliacoes.prestadorId,
            media: sql<number>`round(avg(${avaliacoes.nota}), 1)`.mapWith(Number),
          })
          .from(avaliacoes)
          .groupBy(avaliacoes.prestadorId)
      ).map((n) => [n.id, n.media]),
    );
    return {
      itens: pagina.map((p) => ({
        id: p.id,
        nome: p.nome,
        documento: mostrarDocumento(p.documento),
        email: p.email,
        notaMedia: notas.get(p.id) ?? null,
      })),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },

  async avaliacoesListar(ctx) {
    const { prestadorId } = ctx.query;
    const linhas = await ctx.tx
      .select()
      .from(avaliacoes)
      .where(prestadorId ? eq(avaliacoes.prestadorId, prestadorId) : undefined)
      .orderBy(desc(avaliacoes.id));
    return { itens: linhas.map((a) => ({ ...a, criadoEm: a.criadoEm.toISOString() })) };
  },

  async avaliacaoCriar(ctx) {
    const { prestadorId, contratoId, nota, comentario } = ctx.corpo;
    const [contrato] = await ctx.tx
      .select({ id: contratos.id })
      .from(contratos)
      .where(
        and(
          eq(contratos.id, contratoId),
          eq(contratos.prestadorId, prestadorId),
          ne(contratos.status, 'cancelado'),
        ),
      );
    if (!contrato)
      throw falha('validacao', 'Só dá para avaliar um prestador contratado por aqui.', {
        contratoId: 'Contrato inválido.',
      });
    const [a] = await comErroDoBanco(
      ctx.tx
        .insert(avaliacoes)
        .values({
          prestadorId,
          contratoId,
          nota,
          comentario: comentario || null,
          condominioId: ctx.condominio.id,
          criadoPor: ctx.usuario.id,
          criadoEm: ctx.agora,
        })
        .returning(),
      { '23505': 'Este contrato já foi avaliado.' },
    );
    await registrar(ctx, 'prestador.avaliado', 'avaliacao', a!.id, null, {
      prestadorId,
      contratoId,
      nota,
    });
    return { ...a!, criadoEm: a!.criadoEm.toISOString() };
  },
};
