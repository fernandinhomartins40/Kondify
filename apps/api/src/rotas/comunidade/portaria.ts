/**
 * Portaria (PRD §5.4, §10.5): encomendas, visitantes e livro. O morador só vê as próprias unidades.
 *
 * Cada autorização vale para uma entrada. O convite (QR) guarda só o hash do código e é usado junto
 * com a entrada: de duas leituras ao mesmo tempo, só uma é aceita.
 */
import { and, desc, eq, gte, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { PORTARIA, somarDias } from '@kondify/shared';
import { dataHoraEmail } from '@kondify/shared/emails';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { exigirMinhasFotos } from '../../servicos/comunidadeArquivos.js';
import { avisar, moradoresDe } from '../../servicos/comunidadeAvisos.js';
import { inicioDoDia } from '../../servicos/comunidadeDatas.js';
import { gerarToken, hashToken } from '../../servicos/cripto.js';
import { exigirUnidade, rotuloUnidade } from '../../servicos/unidades.js';
import { depoisDe, paginar, registrar, tem, type Quem } from '../financeiro/comum.js';

const {
  blocos,
  convitesVisitante,
  encomendas,
  livroPortaria,
  membros,
  unidades,
  usuarios,
  visitantes,
} = schema;

type Encomenda = SaidaHandler<'encomendaCriar'>;
type Visitante = SaidaHandler<'visitanteEntrada'>;

/** Só as unidades da pessoa; para a portaria e a gestão, todas (undefined). */
const daPessoa = (
  ctx: Quem,
  coluna: typeof encomendas.unidadeId | typeof visitantes.unidadeId,
): SQL | undefined => (tem(ctx, PORTARIA) ? undefined : inArray(coluna, ctx.condominio.unidadeIds));

/* ------------------------------------------------------------- encomendas */

async function buscarEncomendas(
  tx: Transacao,
  filtro: SQL | undefined,
  limite: number,
): Promise<Encomenda[]> {
  const linhas = await tx
    .select({ e: encomendas, numero: unidades.numero, bloco: blocos.nome })
    .from(encomendas)
    .innerJoin(unidades, eq(unidades.id, encomendas.unidadeId))
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(filtro)
    .orderBy(desc(encomendas.id))
    .limit(limite);
  return linhas.map(({ e, numero, bloco }) => ({
    ...e,
    unidadeRotulo: rotuloUnidade(bloco, numero),
    status: e.status as Encomenda['status'],
    recebidaEm: e.recebidaEm.toISOString(),
    retiradaEm: e.retiradaEm?.toISOString() ?? null,
  }));
}

/* ------------------------------------------------------------- visitantes */

/** Pré-autorização vencida aparece como expirada sem depender do worker. */
const vencida = (agora: Date) =>
  and(eq(visitantes.status, 'pre_autorizado'), lte(visitantes.validoAte, agora))!;

function filtroStatus(status: string, agora: Date): SQL | undefined {
  if (status === 'expirado') return sql`(${visitantes.status} = 'expirado' or ${vencida(agora)})`;
  return and(eq(visitantes.status, status), sql`not ${vencida(agora)}`);
}

async function buscarVisitantes(
  ctx: Quem,
  filtro: SQL | undefined,
  limite: number,
): Promise<Visitante[]> {
  const linhas = await ctx.tx
    .select({ v: visitantes, numero: unidades.numero, bloco: blocos.nome })
    .from(visitantes)
    .innerJoin(unidades, eq(unidades.id, visitantes.unidadeId))
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(and(daPessoa(ctx, visitantes.unidadeId), filtro))
    .orderBy(desc(visitantes.id))
    .limit(limite);
  return linhas.map(({ v, numero, bloco }) => ({
    id: v.id,
    unidadeId: v.unidadeId,
    unidadeRotulo: rotuloUnidade(bloco, numero),
    nome: v.nome,
    tipo: v.tipo as Visitante['tipo'],
    status:
      v.status === 'pre_autorizado' && v.validoAte <= ctx.agora
        ? 'expirado'
        : (v.status as Visitante['status']),
    validoDe: v.validoDe.toISOString(),
    validoAte: v.validoAte.toISOString(),
    entradaEm: v.entradaEm?.toISOString() ?? null,
    saidaEm: v.saidaEm?.toISOString() ?? null,
  }));
}

async function obterVisitante(ctx: Quem, id: string): Promise<Visitante> {
  const [v] = await buscarVisitantes(ctx, eq(visitantes.id, id), 1);
  if (!v) throw falha('nao_encontrado');
  return v;
}

/** Trava e devolve o visitante, se a pessoa pode vê-lo. */
async function travarVisitante(ctx: Quem, id: string) {
  const [v] = await ctx.tx
    .select()
    .from(visitantes)
    .where(and(eq(visitantes.id, id), daPessoa(ctx, visitantes.unidadeId)))
    .for('update');
  if (!v) throw falha('nao_encontrado');
  return v;
}

const MOTIVO_RECUSA: Record<string, string> = {
  dentro: 'Esta autorização já foi usada: o visitante já entrou.',
  saiu: 'Esta autorização já foi usada.',
  cancelado: 'Esta autorização foi cancelada.',
  expirado: 'Esta autorização venceu.',
};

/** Única porta de entrada, com ou sem QR: a trava deixa passar uma só. */
async function registrarEntrada(ctx: Quem, id: string, comConvite: boolean): Promise<Visitante> {
  const v = await travarVisitante(ctx, id);
  if (v.status !== 'pre_autorizado')
    throw falha('estado_invalido', MOTIVO_RECUSA[v.status] ?? 'Entrada não autorizada.');
  if (v.validoAte <= ctx.agora) throw falha('estado_invalido', MOTIVO_RECUSA.expirado);
  if (v.validoDe > ctx.agora)
    throw falha('estado_invalido', 'Esta autorização ainda não começou a valer.');
  await ctx.tx
    .update(visitantes)
    .set({ status: 'dentro', entradaEm: ctx.agora })
    .where(eq(visitantes.id, id));
  await ctx.tx
    .update(convitesVisitante)
    .set({ usadoEm: ctx.agora })
    .where(eq(convitesVisitante.visitanteId, id));
  await registrar(ctx, 'visitante.entrada', 'visitante', id, null, { comConvite });
  // Só quem autorizou fica sabendo; o nome do visitante vai só no e-mail dessa pessoa.
  await avisar(ctx, `visitante-entrada:${id}`, eq(membros.usuarioId, v.autorizadoPor), {
    categoria: 'visitante',
    titulo: 'Seu visitante chegou',
    corpo: 'A portaria registrou a entrada de um visitante seu.',
    corpoEmail: `A portaria registrou a entrada de ${v.nome} em ${dataHoraEmail(ctx.agora)}.`,
    caminho: '/m/visitantes',
  });
  return obterVisitante(ctx, id);
}

/* ------------------------------------------------------------------- livro */

function buscarLivro(tx: Transacao, filtro: SQL | undefined, limite: number) {
  return tx
    .select({
      id: livroPortaria.id,
      autorNome: usuarios.nome,
      texto: livroPortaria.texto,
      em: livroPortaria.criadoEm,
    })
    .from(livroPortaria)
    .innerJoin(usuarios, eq(usuarios.id, livroPortaria.autorUsuarioId))
    .where(filtro)
    .orderBy(desc(livroPortaria.id))
    .limit(limite);
}

export const handlersPortaria: Handlers = {
  async encomendasListar(ctx) {
    const { status, unidadeId, cursor, limite } = ctx.query;
    const itens = await buscarEncomendas(
      ctx.tx,
      and(
        daPessoa(ctx, encomendas.unidadeId),
        status && eq(encomendas.status, status),
        unidadeId ? eq(encomendas.unidadeId, unidadeId) : undefined,
        await depoisDe(ctx.tx, encomendas, encomendas.id, cursor),
      ),
      limite + 1,
    );
    return paginar(itens, limite);
  },

  async encomendaCriar(ctx) {
    const { unidadeId, fotoArquivoId } = ctx.corpo;
    await exigirUnidade(ctx.tx, unidadeId);
    if (fotoArquivoId) await exigirMinhasFotos(ctx, [fotoArquivoId], 'fotoArquivoId');
    const [e] = await ctx.tx
      .insert(encomendas)
      .values({
        ...ctx.corpo,
        condominioId: ctx.condominio.id,
        registradaPor: ctx.usuario.id,
        recebidaEm: ctx.agora,
      })
      .returning({ id: encomendas.id });
    await avisar(ctx, `encomenda:${e!.id}`, moradoresDe(unidadeId), {
      categoria: 'encomenda',
      titulo: 'Chegou uma encomenda',
      corpo: 'Há uma encomenda da sua unidade na portaria.',
      corpoEmail: 'Há uma encomenda da sua unidade na portaria. Retire com um documento.',
      caminho: '/m/encomendas',
    });
    await registrar(ctx, 'encomenda.registrada', 'encomenda', e!.id, null, { unidadeId });
    return (await buscarEncomendas(ctx.tx, eq(encomendas.id, e!.id), 1))[0]!;
  },

  async encomendaRetirar(ctx) {
    const { id } = ctx.params;
    const [mudou] = await ctx.tx
      .update(encomendas)
      .set({
        status: 'retirada',
        retiradaEm: ctx.agora,
        retiradaPor: ctx.corpo.retiradaPor,
      })
      .where(and(eq(encomendas.id, id), eq(encomendas.status, 'aguardando')))
      .returning({ id: encomendas.id });
    const [e] = await buscarEncomendas(ctx.tx, eq(encomendas.id, id), 1);
    if (!e) throw falha('nao_encontrado');
    if (!mudou) throw falha('estado_invalido', 'Esta encomenda já foi retirada.');
    // O nome de quem retirou fica só na encomenda.
    await registrar(
      ctx,
      'encomenda.retirada',
      'encomenda',
      id,
      { status: 'aguardando' },
      { status: 'retirada' },
    );
    return e;
  },

  async visitantesListar(ctx) {
    const { status, dia, cursor, limite } = ctx.query;
    const itens = await buscarVisitantes(
      ctx,
      and(
        status && filtroStatus(status, ctx.agora),
        // Janela de horário que passa pelo dia (em São Paulo).
        dia
          ? and(
              lt(visitantes.validoDe, inicioDoDia(somarDias(dia, 1))),
              gte(visitantes.validoAte, inicioDoDia(dia)),
            )
          : undefined,
        await depoisDe(ctx.tx, visitantes, visitantes.id, cursor),
      ),
      limite + 1,
    );
    return paginar(itens, limite);
  },

  async visitanteCriar(ctx) {
    const { gerarConvite, ...dados } = ctx.corpo;
    const { unidadeId } = dados;
    if (!tem(ctx, PORTARIA) && !ctx.condominio.unidadeIds.includes(unidadeId))
      throw falha('proibido');
    await exigirUnidade(ctx.tx, unidadeId);
    const validoDe = new Date(dados.validoDe);
    const validoAte = new Date(dados.validoAte);
    if (validoAte <= validoDe || validoAte <= ctx.agora) {
      const erro = 'O fim precisa ser depois do início e no futuro.';
      throw falha('validacao', erro, { validoAte: erro });
    }
    const [v] = await ctx.tx
      .insert(visitantes)
      .values({
        ...dados,
        validoDe,
        validoAte,
        condominioId: ctx.condominio.id,
        autorizadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning({ id: visitantes.id });
    const id = v!.id;
    const codigo = gerarConvite ? gerarToken(32) : null;
    if (codigo)
      await ctx.tx.insert(convitesVisitante).values({
        condominioId: ctx.condominio.id,
        visitanteId: id,
        codigoHash: hashToken(ctx.deps.config, codigo),
        expiraEm: validoAte,
      });
    // Sem nome, documento nem código.
    await registrar(ctx, 'visitante.autorizado', 'visitante', id, null, {
      unidadeId,
      tipo: dados.tipo,
      validoDe: validoDe.toISOString(),
      validoAte: validoAte.toISOString(),
      comConvite: gerarConvite,
    });
    return { ...(await obterVisitante(ctx, id)), ...(codigo ? { codigoConvite: codigo } : {}) };
  },

  async visitanteValidar(ctx) {
    const [convite] = await ctx.tx
      .select()
      .from(convitesVisitante)
      .where(eq(convitesVisitante.codigoHash, hashToken(ctx.deps.config, ctx.corpo.codigo)));
    if (!convite) throw falha('codigo_invalido', 'Convite não encontrado neste condomínio.');
    return registrarEntrada(ctx, convite.visitanteId, true);
  },

  async visitanteEntrada(ctx) {
    return registrarEntrada(ctx, ctx.params.id, false);
  },

  async visitanteSaida(ctx) {
    const v = await travarVisitante(ctx, ctx.params.id);
    if (v.status !== 'dentro')
      throw falha('estado_invalido', 'Só quem está dentro pode ter a saída registrada.');
    await ctx.tx
      .update(visitantes)
      .set({ status: 'saiu', saidaEm: ctx.agora })
      .where(eq(visitantes.id, v.id));
    await registrar(
      ctx,
      'visitante.saida',
      'visitante',
      v.id,
      { status: v.status },
      { status: 'saiu' },
    );
    return obterVisitante(ctx, v.id);
  },

  async visitanteCancelar(ctx) {
    const v = await travarVisitante(ctx, ctx.params.id);
    if (v.status !== 'pre_autorizado' || v.validoAte <= ctx.agora)
      throw falha('estado_invalido', 'Só uma autorização ainda não usada pode ser cancelada.');
    await ctx.tx.update(visitantes).set({ status: 'cancelado' }).where(eq(visitantes.id, v.id));
    await registrar(
      ctx,
      'visitante.cancelado',
      'visitante',
      v.id,
      { status: v.status },
      { status: 'cancelado' },
    );
    return obterVisitante(ctx, v.id);
  },

  async livroPortariaListar(ctx) {
    const { cursor, limite } = ctx.query;
    const depois = await depoisDe(ctx.tx, livroPortaria, livroPortaria.id, cursor);
    const linhas = await buscarLivro(ctx.tx, depois, limite + 1);
    return paginar(
      linhas.map((l) => ({ ...l, em: l.em.toISOString() })),
      limite,
    );
  },

  async livroPortariaCriar(ctx) {
    const [l] = await ctx.tx
      .insert(livroPortaria)
      .values({
        condominioId: ctx.condominio.id,
        autorUsuarioId: ctx.usuario.id,
        texto: ctx.corpo.texto,
        criadoEm: ctx.agora,
      })
      .returning();
    await registrar(ctx, 'livro_portaria.registrado', 'livro_portaria', l!.id, null, null);
    return {
      id: l!.id,
      autorNome: ctx.usuario.nome,
      texto: l!.texto,
      em: l!.criadoEm.toISOString(),
    };
  },
};
