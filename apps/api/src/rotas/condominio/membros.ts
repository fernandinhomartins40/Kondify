/**
 * Membros, convites, troca de síndico e acesso de suporte (PRD §3, §6.4, §8.6). O papel de
 * síndico só muda por `trocarSindico`; toda mudança de membro passa por `travarMembros`.
 */
import { and, asc, desc, eq, inArray, isNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import type { PapelCondominio, SubtipoMorador } from '@kondify/shared';
import { Uuid } from '@kondify/shared/api';
import { emailConvite } from '@kondify/shared/emails';
import type { Deps } from '../../contexto.js';
import { comErroDoBanco, falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { gerarToken, hashToken } from '../../servicos/cripto.js';
import {
  criarCursor,
  lerCursor,
  registrar,
  travarMembros,
  type Quem,
} from '../../servicos/condominio.js';
import { enfileirarEmail } from '../../servicos/authEmail.js';
import { exigirUnidade } from '../../servicos/unidades.js';

const {
  acessosSuporte,
  assinaturas,
  condominios,
  convites,
  documentos,
  documentoSignatarios,
  membros,
  unidades,
  usuarios,
} = schema;

const HORA_MS = 60 * 60 * 1000;
export const VALIDADE_CONVITE_MS = 7 * 24 * HORA_MS;

const SO_NA_TROCA = 'O papel de síndico só muda pela troca de síndico, com a ata assinada.';

/* ---------------------------------------------------------------- membros */

async function buscarMembros(tx: Transacao, filtro: SQL | undefined, limite: number) {
  const linhas = await tx
    .select({
      id: membros.id,
      usuarioId: membros.usuarioId,
      nome: usuarios.nome,
      email: usuarios.email,
      papel: membros.papel,
      subtipo: membros.subtipo,
      unidadeId: membros.unidadeId,
      ativo: membros.ativo,
      totpAtivo: usuarios.totpAtivo,
      criadoEm: membros.criadoEm,
    })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .where(filtro)
    .orderBy(sql`lower(${usuarios.nome})`, asc(membros.id))
    .limit(limite);
  return linhas.map((m) => ({
    ...m,
    papel: m.papel as PapelCondominio,
    subtipo: m.subtipo as SubtipoMorador | null,
    criadoEm: m.criadoEm.toISOString(),
  }));
}

type Membro = Awaited<ReturnType<typeof buscarMembros>>[number];

async function obterMembro(tx: Transacao, id: string): Promise<Membro> {
  const [m] = await buscarMembros(tx, eq(membros.id, id), 1);
  if (!m) throw falha('nao_encontrado');
  return m;
}

/** Para a auditoria: só o vínculo, sem nome nem e-mail. */
const vinculo = ({ usuarioId, papel, subtipo, unidadeId, ativo }: Membro) => ({
  usuarioId,
  papel,
  subtipo,
  unidadeId,
  ativo,
});

/** Só o síndico mexe nos próprios vínculos: o subsíndico não altera nenhum papel dele. */
async function protegerSindico(ctx: Quem, papeis: PapelCondominio[], usuarioId: string) {
  if (papeis.includes('sindico')) return;
  const [s] = await ctx.tx
    .select({ id: membros.id })
    .from(membros)
    .where(
      and(eq(membros.usuarioId, usuarioId), eq(membros.papel, 'sindico'), eq(membros.ativo, true)),
    )
    .limit(1);
  if (s) throw falha('proibido', 'O subsíndico não pode alterar o síndico.');
}

/** Quem saiu do condomínio deixa de ser o responsável financeiro das unidades. */
async function limparResponsavel(tx: Transacao, usuarioId: string, agora: Date) {
  const [ativo] = await tx
    .select({ id: membros.id })
    .from(membros)
    .where(and(eq(membros.usuarioId, usuarioId), eq(membros.ativo, true)))
    .limit(1);
  if (ativo) return;
  await tx
    .update(unidades)
    .set({ responsavelFinanceiroId: null, atualizadoEm: agora })
    .where(eq(unidades.responsavelFinanceiroId, usuarioId));
}

async function exigirContaAtiva(tx: Transacao, usuarioId: string) {
  const [u] = await tx
    .select({ id: usuarios.id })
    .from(usuarios)
    .where(and(eq(usuarios.id, usuarioId), isNull(usuarios.anonimizadoEm)));
  if (!u) throw falha('estado_invalido', 'Esta pessoa excluiu a conta do Kondify.');
}

/** A ata precisa estar assinada por TODOS os signatários (`assinado` vale já na primeira). */
async function exigirAtaAssinada(tx: Transacao, documentoId: string) {
  const [d] = await tx.select().from(documentos).where(eq(documentos.id, documentoId));
  const invalida = (erro: string) => falha('validacao', erro, { ataDocumentoId: erro });
  if (!d) throw invalida('Ata não encontrada.');
  if (d.pasta !== 'atas') throw invalida('O documento escolhido não é uma ata.');
  const assinou = await tx
    .select({ usuarioId: assinaturas.usuarioId })
    .from(assinaturas)
    .where(eq(assinaturas.documentoId, d.id));
  const signatarios = await tx
    .select({ usuarioId: documentoSignatarios.usuarioId })
    .from(documentoSignatarios)
    .where(eq(documentoSignatarios.documentoId, d.id));
  const quem = new Set(assinou.map((a) => a.usuarioId));
  if (!d.assinado || !quem.size || signatarios.some((s) => !quem.has(s.usuarioId)))
    throw invalida('A ata ainda não foi assinada por todos os signatários.');
}

/* --------------------------------------------------------------- convites */

type Convite = typeof convites.$inferSelect;

function respostaConvite(c: Convite, agora: Date): SaidaHandler<'conviteCriar'> {
  const vencido = c.status === 'pendente' && c.expiraEm <= agora;
  return {
    id: c.id,
    nome: c.nome,
    email: c.email,
    papel: c.papel as PapelCondominio,
    unidadeId: c.unidadeId,
    status: vencido ? 'expirado' : (c.status as SaidaHandler<'conviteCriar'>['status']),
    expiraEm: c.expiraEm.toISOString(),
  };
}

/** Para a auditoria: sem nome, e-mail, token nem link. */
const resumoConvite = ({ papel, subtipo, unidadeId }: Convite) => ({ papel, subtipo, unidadeId });

function novoToken(ctx: { deps: Deps; agora: Date }) {
  const token = gerarToken(32);
  return {
    link: `${ctx.deps.config.appUrl}/convite/${token}`,
    tokenHash: hashToken(ctx.deps.config, token),
    expiraEm: new Date(ctx.agora.getTime() + VALIDADE_CONVITE_MS),
  };
}

async function enviarConvite(ctx: Quem & { deps: Deps }, c: Convite, link: string) {
  const [cond] = await ctx.tx
    .select({ nome: condominios.nomeFantasia })
    .from(condominios)
    .where(eq(condominios.id, ctx.condominio.id));
  const { appUrl } = ctx.deps.config;
  await enfileirarEmail(
    ctx.tx,
    c.email!,
    emailConvite({
      appUrl,
      nome: c.nome,
      condominio: cond!.nome,
      papel: c.papel as PapelCondominio,
      link,
    }),
    ctx.agora,
    { condominioId: ctx.condominio.id },
  );
}

/* ------------------------------------------------------ acesso de suporte */

function buscarAcessos(tx: Transacao, filtro?: SQL) {
  return tx
    .select({
      id: acessosSuporte.id,
      motivo: acessosSuporte.motivo,
      concedidoPor: usuarios.nome,
      expiraEm: acessosSuporte.expiraEm,
      revogadoEm: acessosSuporte.revogadoEm,
    })
    .from(acessosSuporte)
    .innerJoin(usuarios, eq(usuarios.id, acessosSuporte.concedidoPor))
    .where(filtro)
    .orderBy(desc(acessosSuporte.criadoEm), desc(acessosSuporte.id))
    .limit(100);
}

const respostaAcesso = (a: Awaited<ReturnType<typeof buscarAcessos>>[number]) => ({
  ...a,
  expiraEm: a.expiraEm.toISOString(),
  revogadoEm: a.revogadoEm?.toISOString() ?? null,
});

export const handlersMembros: Handlers = {
  async membrosListar(ctx) {
    const { cursor, limite } = ctx.query;
    // O cursor leva só o id: o nome viria grande demais para os 200 caracteres.
    const filtro = cursor
      ? sql`(lower(${usuarios.nome}), ${membros.id}) > (
          select lower(u.nome), m.id from membros m join usuarios u on u.id = m.usuario_id
           where m.id = ${lerCursor(Uuid, cursor)}::uuid)`
      : undefined;
    const linhas = await buscarMembros(ctx.tx, filtro, limite + 1);
    const itens = linhas.slice(0, limite);
    return {
      itens,
      proximoCursor: linhas.length > limite ? criarCursor(itens.at(-1)!.id) : null,
    };
  },

  async membroAtualizar(ctx) {
    const papeis = await travarMembros(ctx);
    const antes = await obterMembro(ctx.tx, ctx.params.id);
    const novo = { ...vinculo(antes), ...ctx.corpo };
    if (antes.papel === 'sindico' || novo.papel === 'sindico') throw falha('proibido', SO_NA_TROCA);
    await protegerSindico(ctx, papeis, antes.usuarioId);
    if (novo.papel === 'morador') {
      if (!novo.unidadeId || !novo.subtipo)
        throw falha('validacao', 'Morador precisa de unidade e de tipo (proprietário/inquilino).', {
          ...(novo.unidadeId ? {} : { unidadeId: 'Escolha a unidade.' }),
          ...(novo.subtipo ? {} : { subtipo: 'Escolha o tipo.' }),
        });
      await exigirUnidade(ctx.tx, novo.unidadeId);
    } else {
      novo.unidadeId = null;
      novo.subtipo = null;
    }
    if (novo.ativo) await exigirContaAtiva(ctx.tx, antes.usuarioId);
    await comErroDoBanco(
      ctx.tx
        .update(membros)
        .set({
          papel: novo.papel,
          unidadeId: novo.unidadeId,
          subtipo: novo.subtipo,
          ativo: novo.ativo,
          atualizadoEm: ctx.agora,
        })
        .where(eq(membros.id, antes.id)),
      { '23505': 'Esta pessoa já tem esse papel. Reative o cadastro que já existe.' },
    );
    if (!novo.ativo) await limparResponsavel(ctx.tx, antes.usuarioId, ctx.agora);
    const depois = await obterMembro(ctx.tx, antes.id);
    await registrar(ctx, 'membro.atualizado', 'membro', antes.id, vinculo(antes), vinculo(depois));
    return depois;
  },

  /** Revoga a pessoa, não só o papel: todos os vínculos dela com este condomínio. */
  async membroRevogar(ctx) {
    const papeis = await travarMembros(ctx);
    const alvo = await obterMembro(ctx.tx, ctx.params.id);
    await protegerSindico(ctx, papeis, alvo.usuarioId);
    // Antes dos vínculos: um aceite em andamento termina e cai na desativação abaixo.
    await ctx.tx
      .update(convites)
      .set({ status: 'revogado' })
      .where(and(eq(convites.email, alvo.email.toLowerCase()), eq(convites.status, 'pendente')));
    const revogados = await ctx.tx
      .update(membros)
      .set({ ativo: false, atualizadoEm: ctx.agora })
      .where(and(eq(membros.usuarioId, alvo.usuarioId), eq(membros.ativo, true)))
      .returning({ papel: membros.papel, unidadeId: membros.unidadeId });
    if (revogados.some((r) => r.papel === 'sindico')) throw falha('proibido', SO_NA_TROCA);
    if (!revogados.length) return;
    await limparResponsavel(ctx.tx, alvo.usuarioId, ctx.agora);
    await registrar(
      ctx,
      'membro.revogado',
      'membro',
      alvo.id,
      { usuarioId: alvo.usuarioId, vinculos: revogados },
      null,
    );
  },

  async trocarSindico(ctx) {
    const papeis = await travarMembros(ctx);
    if (!papeis.includes('sindico')) throw falha('proibido');
    const novo = await obterMembro(ctx.tx, ctx.corpo.novoSindicoMembroId);
    if (!novo.ativo || novo.papel === 'sindico' || novo.usuarioId === ctx.usuario.id) {
      const erro = 'Escolha outro membro ativo do condomínio.';
      throw falha('validacao', erro, { novoSindicoMembroId: erro });
    }
    await exigirContaAtiva(ctx.tx, novo.usuarioId);
    await exigirAtaAssinada(ctx.tx, ctx.corpo.ataDocumentoId);
    const inativo = { ativo: false, atualizadoEm: ctx.agora };
    const anteriores = await ctx.tx
      .update(membros)
      .set(inativo)
      .where(and(eq(membros.papel, 'sindico'), eq(membros.ativo, true)))
      .returning({ usuarioId: membros.usuarioId });
    // O novo síndico só mantém os vínculos de morador: ninguém aprova a própria despesa no conselho.
    await ctx.tx
      .update(membros)
      .set(inativo)
      .where(
        and(
          eq(membros.usuarioId, novo.usuarioId),
          ne(membros.papel, 'morador'),
          eq(membros.ativo, true),
        ),
      );
    await ctx.tx
      .insert(membros)
      .values({ condominioId: ctx.condominio.id, usuarioId: novo.usuarioId, papel: 'sindico' })
      .onConflictDoUpdate({
        target: [membros.condominioId, membros.usuarioId, membros.papel, membros.unidadeId],
        set: { ativo: true, atualizadoEm: ctx.agora },
      });
    await registrar(
      ctx,
      'sindico.trocado',
      'condominio',
      ctx.condominio.id,
      { sindicos: anteriores.map((a) => a.usuarioId) },
      { sindicos: [novo.usuarioId], ataDocumentoId: ctx.corpo.ataDocumentoId },
    );
    return { ok: true as const };
  },

  async convitesListar(ctx) {
    const { cursor, limite } = ctx.query;
    // O id é UUID v7: a ordem por id é a de criação.
    const linhas = await ctx.tx
      .select()
      .from(convites)
      .where(cursor ? lt(convites.id, lerCursor(Uuid, cursor)) : undefined)
      .orderBy(desc(convites.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map((c) => respostaConvite(c, ctx.agora)),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },

  async conviteCriar(ctx) {
    const { gerarLink, email, ...dados } = ctx.corpo;
    if (dados.papel === 'sindico') throw falha('proibido', SO_NA_TROCA);
    if (!email) {
      // O aceite cria a conta pelo e-mail do convite: sem ele, o link nasceria inútil.
      const erro = 'Informe o e-mail da pessoa. Você ainda pode enviar o link por outro canal.';
      throw falha('validacao', erro, { email: erro });
    }
    const morador = dados.papel === 'morador';
    if (morador && !dados.subtipo) {
      const erro = 'Informe se é proprietário ou inquilino.';
      throw falha('validacao', erro, { subtipo: erro });
    }
    await travarMembros(ctx);
    const unidadeId = morador ? dados.unidadeId! : null;
    if (unidadeId) await exigirUnidade(ctx.tx, unidadeId);
    const [repetido] = await ctx.tx
      .select({ id: convites.id })
      .from(convites)
      .where(
        and(
          eq(convites.email, email),
          eq(convites.papel, dados.papel),
          unidadeId ? eq(convites.unidadeId, unidadeId) : isNull(convites.unidadeId),
          eq(convites.status, 'pendente'),
        ),
      )
      .limit(1);
    if (repetido)
      throw falha('conflito', 'Já existe um convite igual. Reenvie ou revogue o anterior.');
    const { link, ...token } = novoToken(ctx);
    const [c] = await ctx.tx
      .insert(convites)
      .values({
        ...dados,
        ...token,
        email,
        envio: gerarLink ? 'manual' : 'email',
        unidadeId,
        subtipo: morador ? dados.subtipo : null,
        condominioId: ctx.condominio.id,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning();
    await registrar(ctx, 'convite.criado', 'convite', c!.id, null, {
      ...resumoConvite(c!),
      envio: gerarLink ? 'manual' : 'email',
    });
    if (gerarLink) return { ...respostaConvite(c!, ctx.agora), link };
    await enviarConvite(ctx, c!, link);
    return respostaConvite(c!, ctx.agora);
  },

  async conviteReenviar(ctx) {
    await travarMembros(ctx);
    const { link, ...token } = novoToken(ctx);
    const [c] = await ctx.tx
      .update(convites)
      // O novo token vai pelo e-mail: o aceite volta a provar o endereço.
      .set({ ...token, status: 'pendente', envio: 'email' })
      .where(
        and(
          eq(convites.id, ctx.params.id),
          ne(convites.papel, 'sindico'),
          inArray(convites.status, ['pendente', 'expirado']),
        ),
      )
      .returning();
    if (!c) {
      const [existe] = await ctx.tx
        .select({ id: convites.id })
        .from(convites)
        .where(eq(convites.id, ctx.params.id));
      if (!existe) throw falha('nao_encontrado');
      throw falha('estado_invalido', 'Só dá para reenviar um convite pendente ou expirado.');
    }
    if (!c.email)
      throw falha('estado_invalido', 'Este convite não tem e-mail. Revogue e crie outro.');
    await registrar(ctx, 'convite.reenviado', 'convite', c.id, null, resumoConvite(c));
    await enviarConvite(ctx, c, link);
    return respostaConvite(c, ctx.agora);
  },

  async conviteRevogar(ctx) {
    await travarMembros(ctx);
    const [existe] = await ctx.tx
      .select({ id: convites.id })
      .from(convites)
      .where(eq(convites.id, ctx.params.id));
    if (!existe) throw falha('nao_encontrado');
    const [c] = await ctx.tx
      .update(convites)
      .set({ status: 'revogado' })
      .where(and(eq(convites.id, existe.id), inArray(convites.status, ['pendente', 'expirado'])))
      .returning();
    if (!c) throw falha('estado_invalido', 'Este convite já foi aceito ou revogado.');
    await registrar(ctx, 'convite.revogado', 'convite', c.id, resumoConvite(c), null);
  },

  async acessosSuporteListar(ctx) {
    return { itens: (await buscarAcessos(ctx.tx)).map(respostaAcesso) };
  },

  async acessoSuporteConceder(ctx) {
    const { motivo, horas } = ctx.corpo;
    const papeis = await travarMembros(ctx);
    if (!papeis.includes('sindico')) throw falha('proibido');
    const [a] = await ctx.tx
      .insert(acessosSuporte)
      .values({
        condominioId: ctx.condominio.id,
        concedidoPor: ctx.usuario.id,
        motivo,
        expiraEm: new Date(ctx.agora.getTime() + horas * HORA_MS),
        criadoEm: ctx.agora,
      })
      .returning();
    await registrar(ctx, 'suporte.concedido', 'acesso_suporte', a!.id, null, { motivo, horas });
    const [criado] = await buscarAcessos(ctx.tx, eq(acessosSuporte.id, a!.id));
    return respostaAcesso(criado!);
  },

  async acessoSuporteRevogar(ctx) {
    const [a] = await buscarAcessos(ctx.tx, eq(acessosSuporte.id, ctx.params.id));
    if (!a) throw falha('nao_encontrado');
    const [revogado] = await ctx.tx
      .update(acessosSuporte)
      .set({ revogadoEm: ctx.agora })
      .where(and(eq(acessosSuporte.id, a.id), isNull(acessosSuporte.revogadoEm)))
      .returning({ id: acessosSuporte.id });
    if (revogado)
      await registrar(ctx, 'suporte.revogado', 'acesso_suporte', a.id, { motivo: a.motivo }, null);
  },
};
