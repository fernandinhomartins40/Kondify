/**
 * E-mails e comunicação do /super (A14).
 * - Histórico: tipo, situação e data; destinatário mascarado; nunca conteúdo nem link.
 * - Prévia: dados FICTÍCIOS, numa rota só para superadmin com CSP própria e restrita
 *   (`sandbox`, sem script; estilos inline só neste documento; imagem só da mesma origem). A CSP
 *   geral do site continua igual. Ver o relatório da A14 sobre o nginx.
 * - Comunicado aos síndicos: texto puro escapado, prévia com a quantidade, envio idempotente
 *   pela fila (o worker grava os e-mails em lotes).
 */
import { and, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { schema, type Transacao } from '@kondify/db';
import { type PublicoComunicado, Uuid } from '@kondify/shared/api';
import {
  CATEGORIAS_ALERTA,
  EXEMPLOS_EMAIL,
  EXEMPLOS_EMAIL_PLATAFORMA,
  emailComunicadoPlataforma,
  type ModeloCatalogo,
} from '@kondify/shared/emails';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { criarCursor, lerCursor } from '../../servicos/condominio.js';
import { chavePreferenciaAlertas, enfileirarEmailPlataforma } from '../../servicos/plataforma.js';
import { auditarSuper } from './comum.js';

const {
  comunicadosPlataforma,
  condominios,
  emailsPlataforma,
  estadoPlataforma,
  jobs,
  membros,
  usuarios,
} = schema;
type Email = SaidaHandler<'superEmails'>['itens'][number];

/** Catálogo da prévia: modelos da plataforma e de contas e condomínios, todos com dados fictícios. */
export const CATALOGO_PREVIA: ModeloCatalogo[] = [
  ...EXEMPLOS_EMAIL_PLATAFORMA,
  ...Object.entries(EXEMPLOS_EMAIL).map(([id, e]) => ({
    id: `conta_${id.replace(/[A-Z]/g, (l) => `_${l.toLowerCase()}`)}`,
    nome: e.descricao,
    para: e.grupo,
    // shortcut: os exemplos usam sempre o endereço de produção; parametrizar se houver outro ambiente.
    exemplo: () => e.montar(),
  })),
];

function modelo(id: string) {
  const m = CATALOGO_PREVIA.find((x) => x.id === id);
  if (!m) throw falha('nao_encontrado');
  return m;
}

/** CSP só desta resposta: nada roda, nada sai; a logo vem do próprio site. */
const CSP_PREVIA =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox";

/** Síndicos ativos dos clientes escolhidos (um por pessoa). */
async function destinatarios(tx: Transacao, p: z.output<typeof PublicoComunicado>) {
  const filtro: SQL | undefined =
    p.tipo === 'situacao'
      ? inArray(condominios.statusAssinatura, p.status)
      : p.tipo === 'escolhidos'
        ? inArray(condominios.id, p.condominioIds)
        : undefined;
  return tx
    .selectDistinct({ id: usuarios.id })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .innerJoin(condominios, eq(condominios.id, membros.condominioId))
    .where(
      and(
        eq(membros.papel, 'sindico'),
        eq(membros.ativo, true),
        sql`${usuarios.anonimizadoEm} is null`,
        filtro,
      ),
    );
}

async function respostaComunicado(tx: Transacao, id?: string) {
  const linhas = await tx
    .select({
      c: comunicadosPlataforma,
      nome: usuarios.nome,
      enviados: sql<number>`(select count(*)::int from emails_plataforma e
        where e.chave_unica like 'comunicado:' || comunicados_plataforma.id::text || ':%' and e.status = 'enviado')`,
      falhas: sql<number>`(select count(*)::int from emails_plataforma e
        where e.chave_unica like 'comunicado:' || comunicados_plataforma.id::text || ':%' and e.status = 'falhou')`,
    })
    .from(comunicadosPlataforma)
    .leftJoin(usuarios, eq(usuarios.id, comunicadosPlataforma.criadoPor))
    .where(id ? eq(comunicadosPlataforma.id, id) : undefined)
    .orderBy(desc(comunicadosPlataforma.criadoEm))
    .limit(100);
  return linhas.map(({ c, nome, enviados, falhas }) => ({
    id: c.id,
    titulo: c.titulo,
    destinatarios: c.destinatarios,
    enviados,
    falhas,
    criadoPorNome: nome,
    criadoEm: c.criadoEm.toISOString(),
  }));
}

export const handlersSuperComunicacao: Handlers = {
  async superEmails(ctx) {
    const { tipo, status, cursor, limite } = ctx.query;
    const linhas = await ctx.tx
      .select({ e: emailsPlataforma, nome: condominios.nomeFantasia })
      .from(emailsPlataforma)
      .leftJoin(condominios, eq(condominios.id, emailsPlataforma.condominioId))
      .where(
        and(
          tipo ? eq(emailsPlataforma.tipo, tipo) : undefined,
          status ? eq(emailsPlataforma.status, status) : undefined,
          cursor ? lt(emailsPlataforma.id, lerCursor(Uuid, cursor)) : undefined,
        ),
      )
      .orderBy(desc(emailsPlataforma.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map(
        ({ e, nome }): Email => ({
          id: e.id,
          tipo: e.tipo,
          status: e.status as Email['status'],
          destinatario: e.destinatarioMascarado,
          condominioNome: nome,
          criadoEm: e.criadoEm.toISOString(),
          enviadoEm: e.enviadoEm?.toISOString() ?? null,
        }),
      ),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.e.id) : null,
    };
  },

  async superModelos() {
    return { itens: CATALOGO_PREVIA.map(({ id, nome, para }) => ({ id, nome, para })) };
  },

  async superModeloTexto(ctx) {
    const e = modelo(ctx.params.modelo).exemplo(ctx.deps.config.appUrl);
    return { assunto: e.assunto, texto: e.texto };
  },

  async superModeloPrevia(ctx) {
    const e = modelo(ctx.params.modelo).exemplo(ctx.deps.config.appUrl);
    await ctx.reply
      .header('Content-Security-Policy', CSP_PREVIA)
      .header('X-Frame-Options', 'SAMEORIGIN')
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .type('text/html; charset=utf-8')
      .send(e.html);
  },

  /** Só para o e-mail do próprio superadmin, com dados fictícios (limite na rota). */
  async superModeloTeste(ctx) {
    const m = modelo(ctx.params.modelo);
    const [eu] = await ctx.tx
      .select({ email: usuarios.email })
      .from(usuarios)
      .where(eq(usuarios.id, ctx.usuario.id));
    await enfileirarEmailPlataforma(
      ctx.tx,
      {
        tipo: `teste_${m.id}`,
        para: eu!.email,
        usuarioId: ctx.usuario.id,
        chave: `teste:${ctx.usuario.id}:${ctx.agora.getTime()}`,
        email: m.exemplo(ctx.deps.config.appUrl),
      },
      ctx.agora,
    );
    await auditarSuper(ctx, 'email_teste', 'email', m.id);
    return { ok: true as const };
  },

  async superComunicadoPrever(ctx) {
    const { titulo, texto, publico } = ctx.corpo;
    const lista = await destinatarios(ctx.tx, publico);
    const e = emailComunicadoPlataforma({
      appUrl: ctx.deps.config.appUrl,
      nome: 'Nome do síndico',
      titulo,
      texto,
    });
    return { destinatarios: lista.length, assunto: e.assunto, texto: e.texto };
  },

  async superComunicadoEnviar(ctx) {
    const { titulo, texto, publico, destinatariosConfirmados, chave } = ctx.corpo;
    const [ja] = await ctx.tx
      .select({ id: comunicadosPlataforma.id })
      .from(comunicadosPlataforma)
      .where(eq(comunicadosPlataforma.chaveIdempotencia, chave));
    if (ja) return (await respostaComunicado(ctx.tx, ja.id))[0]!;
    const lista = await destinatarios(ctx.tx, publico);
    if (!lista.length) throw falha('estado_invalido', 'Nenhum síndico recebe este comunicado.');
    if (lista.length !== destinatariosConfirmados)
      throw falha(
        'conflito',
        `A quantidade de destinatários mudou para ${lista.length}. Veja a prévia de novo antes de enviar.`,
      );
    const [c] = await ctx.tx
      .insert(comunicadosPlataforma)
      .values({
        titulo,
        texto,
        // Os destinatários vistos na prévia: o worker envia exatamente para eles.
        filtro: { publico, usuarioIds: lista.map((u) => u.id) },
        destinatarios: lista.length,
        chaveIdempotencia: chave,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .onConflictDoNothing({ target: comunicadosPlataforma.chaveIdempotencia })
      .returning();
    if (!c) {
      // Pedido simultâneo com a mesma chave: o outro já gravou (a inserção esperou o commit dele).
      const [outro] = await ctx.tx
        .select({ id: comunicadosPlataforma.id })
        .from(comunicadosPlataforma)
        .where(eq(comunicadosPlataforma.chaveIdempotencia, chave));
      if (!outro) throw falha('conflito', 'Este comunicado já foi enviado.');
      return (await respostaComunicado(ctx.tx, outro.id))[0]!;
    }
    await ctx.tx.insert(jobs).values({
      tipo: 'plataforma.comunicado',
      chaveUnica: `plataforma.comunicado:${c.id}`,
      payload: { comunicadoId: c.id },
      executarEm: ctx.agora,
    });
    await auditarSuper(ctx, 'comunicado_enviado', 'comunicado_plataforma', c.id, {
      depois: { titulo, publico: publico.tipo, destinatarios: lista.length },
    });
    return (await respostaComunicado(ctx.tx, c.id))[0]!;
  },

  async superComunicados(ctx) {
    return { itens: await respostaComunicado(ctx.tx) };
  },

  async superAlertas(ctx) {
    const [p] = await ctx.tx
      .select()
      .from(estadoPlataforma)
      .where(eq(estadoPlataforma.chave, chavePreferenciaAlertas(ctx.usuario.id)));
    const desligadas = (p?.valor as { desligadas?: string[] } | undefined)?.desligadas ?? [];
    return {
      categorias: CATEGORIAS_ALERTA.map((c) => ({
        ...c,
        ativa: c.critica || !desligadas.includes(c.id),
      })),
    };
  },

  async superAlertasSalvar(ctx) {
    const validas = CATEGORIAS_ALERTA.filter((c) => !c.critica).map((c) => c.id as string);
    const invalida = ctx.corpo.desligadas.find((c) => !validas.includes(c));
    if (invalida)
      throw falha('validacao', 'Só as categorias não críticas podem ser desligadas.', {
        desligadas: invalida,
      });
    const valor = { desligadas: [...new Set(ctx.corpo.desligadas)] };
    await ctx.tx
      .insert(estadoPlataforma)
      .values({ chave: chavePreferenciaAlertas(ctx.usuario.id), valor, atualizadoEm: ctx.agora })
      .onConflictDoUpdate({
        target: estadoPlataforma.chave,
        set: { valor, atualizadoEm: ctx.agora },
      });
    await auditarSuper(ctx, 'alertas_preferencias', 'usuario', ctx.usuario.id, { depois: valor });
    return handlersSuperComunicacao.superAlertas!(ctx as never) as never;
  },
};
