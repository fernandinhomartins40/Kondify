/**
 * Usuários e conexão com o Asaas no /super (A14).
 *
 * Usuários: só dados mínimos (nunca CPF, hash, token ou segredo). O superadmin nunca define senha,
 * confirma e-mail ou desliga o 2FA de outra pessoa: reenviar a confirmação ou a recuperação usa o
 * mesmo link de "Esqueci minha senha", que vai só para o e-mail da conta.
 *
 * Asaas: a chave vem só do ambiente (D48) e nunca aparece aqui. Testar e verificar o webhook
 * são jobs do worker, só de leitura.
 */
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  max,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { Uuid } from '@kondify/shared/api';
import type { Config } from '../../config.js';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { VALIDADE_TOKEN_SENHA_MS } from '../../servicos/auth.js';
import { emailRecuperacao } from '@kondify/shared/emails';
import { enfileirarEmail } from '../../servicos/authEmail.js';
import { EMAIL_CONFIRMADO_ATE } from '../../servicos/cadastro.js';
import { criarCursor, lerCursor } from '../../servicos/condominio.js';
import { gerarToken, hashToken } from '../../servicos/cripto.js';
import { revogarSessoesDoUsuario } from '../../servicos/sessao.js';
import { ambienteAtual } from './assinaturas.js';
import { auditarSuper, isoSql } from './comum.js';

const { assinaturasSaas, estadoPlataforma, jobs, tokensSenha, usuarios, webhookAsaasEventos } =
  schema;
type Usuario = SaidaHandler<'superUsuarioAcao'>;
type Op = SaidaHandler<'superAsaasTestar'>;
const BLOQUEIO = new Date('9999-12-31T00:00:00Z');

const COLUNAS = {
  id: usuarios.id,
  nome: usuarios.nome,
  email: usuarios.email,
  totpAtivo: usuarios.totpAtivo,
  papel: usuarios.papelPlataforma,
  bloqueadoAte: usuarios.bloqueadoAte,
  emailConfirmado: sql<boolean>`(usuarios.email_confirmado_em is not null or exists (
    select 1 from tokens_senha t where t.usuario_id = usuarios.id and t.usado_em is not null
      and t.expira_em >= ${EMAIL_CONFIRMADO_ATE.toISOString()}::timestamptz))`,
  ultimoAcessoEm: isoSql(
    sql`(select max(s.ultimo_uso_em) from sessoes s where s.usuario_id = ${usuarios.id})`,
  ),
  vinculos: sql<{ condominioId: string; condominioNome: string; papel: string }[]>`coalesce((
    select json_agg(json_build_object('condominioId', c.id, 'condominioNome', c.nome_fantasia, 'papel', m.papel)
      order by c.nome_fantasia)
    from membros m join condominios c on c.id = m.condominio_id
    where m.usuario_id = usuarios.id and m.ativo), '[]'::json)`,
};

async function lerUsuarios(tx: Transacao, agora: Date, filtro: SQL | undefined, limite: number) {
  const linhas = await tx
    .select(COLUNAS)
    .from(usuarios)
    .where(and(isNull(usuarios.anonimizadoEm), filtro))
    .orderBy(desc(usuarios.id))
    .limit(limite);
  return linhas.map(
    ({ papel, bloqueadoAte, ...u }): Usuario => ({
      ...u,
      superadmin: papel === 'superadmin',
      bloqueado: !!bloqueadoAte && bloqueadoAte > agora,
    }),
  );
}

/** Pede um job do worker com chave fixa: se já houver um andando, é ele que vale. */
async function pedirJob(tx: Transacao, tipo: string, agora: Date): Promise<Op> {
  await tx
    .insert(jobs)
    .values({ tipo, payload: { pedido: true }, chaveUnica: tipo, executarEm: agora })
    .onConflictDoUpdate({
      target: jobs.chaveUnica,
      set: {
        status: 'pendente',
        payload: sql`excluded.payload`,
        executarEm: agora,
        tentativas: 0,
        bloqueadoAte: null,
        ultimoErro: null,
        atualizadoEm: agora,
      },
      setWhere: inArray(jobs.status, ['concluido', 'morto']),
    });
  const [j] = await tx
    .select({ id: jobs.id, tipo: jobs.tipo, status: jobs.status, ultimoErro: jobs.ultimoErro })
    .from(jobs)
    .where(eq(jobs.chaveUnica, tipo));
  return { ...j!, status: j!.status as Op['status'] };
}

/** Link de senha para o e-mail da conta. */
export async function enviarLinkSenha(
  tx: Transacao,
  config: Config,
  u: { id: string; nome: string; email: string },
  agora: Date,
) {
  // O mesmo fluxo de "Esqueci minha senha": o link vai só para o e-mail da conta.
  const token = gerarToken(32);
  await tx
    .update(tokensSenha)
    .set({ usadoEm: agora })
    .where(and(eq(tokensSenha.usuarioId, u.id), isNull(tokensSenha.usadoEm)));
  await tx.insert(tokensSenha).values({
    usuarioId: u.id,
    tokenHash: hashToken(config, token),
    expiraEm: new Date(agora.getTime() + VALIDADE_TOKEN_SENHA_MS),
    criadoEm: agora,
  });
  await enfileirarEmail(
    tx,
    u.email,
    emailRecuperacao({
      appUrl: config.appUrl,
      nome: u.nome,
      link: `${config.appUrl}/recuperar/${token}`,
    }),
    agora,
  );
}

export async function bloquearConta(tx: Transacao, id: string, agora: Date) {
  await tx
    .update(usuarios)
    .set({ bloqueadoAte: BLOQUEIO, atualizadoEm: agora })
    .where(eq(usuarios.id, id));
  // A guarda já recusa na próxima requisição; as sessões também saem.
  await revogarSessoesDoUsuario(tx, id, agora);
}

export async function desbloquearConta(tx: Transacao, id: string, agora: Date) {
  await tx
    .update(usuarios)
    .set({ bloqueadoAte: null, atualizadoEm: agora })
    .where(eq(usuarios.id, id));
}

export const handlersSuperUsuarios: Handlers = {
  async superUsuarios(ctx) {
    const { busca, cursor, limite } = ctx.query;
    const texto = busca?.trim().toLowerCase();
    const filtros: (SQL | undefined)[] = [];
    if (texto)
      filtros.push(
        or(
          sql`position(${texto} in lower(${usuarios.nome})) > 0`,
          sql`position(${texto} in lower(${usuarios.email})) > 0`,
        ),
      );
    if (cursor) filtros.push(lt(usuarios.id, lerCursor(Uuid, cursor)));
    const linhas = await lerUsuarios(ctx.tx, ctx.agora, and(...filtros), limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina,
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },

  async superUsuarioAcao(ctx) {
    const { id } = ctx.params;
    const { acao, motivo } = ctx.corpo;
    const [u] = await ctx.tx
      .select()
      .from(usuarios)
      .where(and(eq(usuarios.id, id), isNull(usuarios.anonimizadoEm)))
      .for('update');
    if (!u) throw falha('nao_encontrado');
    const [antes] = await lerUsuarios(ctx.tx, ctx.agora, eq(usuarios.id, id), 1);

    if (acao === 'reenviar_confirmacao' || acao === 'enviar_recuperacao') {
      if (acao === 'reenviar_confirmacao' && antes!.emailConfirmado)
        throw falha('estado_invalido', 'O e-mail desta conta já está confirmado.');
      await enviarLinkSenha(ctx.tx, ctx.deps.config, u, ctx.agora);
    } else if (acao === 'encerrar_sessoes') {
      await revogarSessoesDoUsuario(ctx.tx, id, ctx.agora);
    } else if (acao === 'bloquear') {
      if (id === ctx.usuario.id)
        throw falha('estado_invalido', 'Você não pode bloquear a própria conta.');
      if (u.papelPlataforma === 'superadmin') {
        const ativos = await ctx.tx
          .select({ id: usuarios.id })
          .from(usuarios)
          .where(
            and(
              eq(usuarios.papelPlataforma, 'superadmin'),
              isNull(usuarios.anonimizadoEm),
              or(isNull(usuarios.bloqueadoAte), lt(usuarios.bloqueadoAte, ctx.agora)),
            ),
          )
          .for('update');
        if (ativos.length <= 1)
          throw falha('estado_invalido', 'O último superadmin não pode ser bloqueado.');
      }
      await bloquearConta(ctx.tx, id, ctx.agora);
    } else {
      await desbloquearConta(ctx.tx, id, ctx.agora);
    }
    await auditarSuper(ctx, `usuario_${acao}`, 'usuario', id, { depois: { motivo } });
    return (await lerUsuarios(ctx.tx, ctx.agora, eq(usuarios.id, id), 1))[0]!;
  },

  async superAsaas(ctx) {
    const { tx } = ctx;
    const [e] = await tx.select().from(estadoPlataforma).where(eq(estadoPlataforma.chave, 'asaas'));
    const v = (e?.valor ?? {}) as {
      ambiente?: 'producao' | 'sandbox';
      ultimoContatoEm?: string;
      teste?: { em: string; ok: boolean; mensagem: string };
      webhook?: { em: string; ok: boolean; mensagem: string; eventosFaltando: string[] };
    };
    const [ev] = await tx
      .select({
        ultimo: max(webhookAsaasEventos.criadoEm),
        pendentes: sql<number>`count(*) filter (where ${webhookAsaasEventos.processadoEm} is null)::int`,
      })
      .from(webhookAsaasEventos);
    const [falhas] = await tx
      .select({ n: count() })
      .from(jobs)
      .where(and(eq(jobs.status, 'morto'), like(jobs.tipo, 'saas.%')));
    const atual = await ambienteAtual(tx);
    const [outro] = atual
      ? await tx
          .select({ n: count() })
          .from(assinaturasSaas)
          .where(
            and(
              isNotNull(assinaturasSaas.asaasAssinaturaId),
              isNotNull(assinaturasSaas.asaasAmbiente),
              ne(assinaturasSaas.asaasAmbiente, atual),
            ),
          )
      : [{ n: 0 }];
    const [op] = await tx
      .select({ id: jobs.id, tipo: jobs.tipo, status: jobs.status, ultimoErro: jobs.ultimoErro })
      .from(jobs)
      .where(inArray(jobs.tipo, ['saas.testar', 'saas.verificar_webhook']))
      .orderBy(desc(jobs.atualizadoEm))
      .limit(1);
    return {
      configurado: ctx.deps.config.asaasConfigurado,
      ambiente: v.ambiente ?? null,
      webhookConfigurado: !!ctx.deps.config.asaasWebhookToken,
      ultimoContatoEm: v.ultimoContatoEm ?? null,
      ultimoEventoEm: ev?.ultimo?.toISOString() ?? null,
      eventosPendentes: ev?.pendentes ?? 0,
      falhas: falhas!.n,
      vinculosOutroAmbiente: outro!.n,
      teste: v.teste ?? null,
      webhook: v.webhook ?? null,
      operacao: op ? { ...op, status: op.status as Op['status'] } : null,
    };
  },

  async superAsaasTestar(ctx) {
    if (!ctx.deps.config.asaasConfigurado)
      throw falha(
        'estado_invalido',
        'O Asaas não está configurado: falta a secret ASAAS_API_KEY no GitHub (D48).',
      );
    return pedirJob(ctx.tx, 'saas.testar', ctx.agora);
  },

  async superAsaasWebhook(ctx) {
    if (!ctx.deps.config.asaasConfigurado)
      throw falha(
        'estado_invalido',
        'O Asaas não está configurado: falta a secret ASAAS_API_KEY no GitHub (D48).',
      );
    return pedirJob(ctx.tx, 'saas.verificar_webhook', ctx.agora);
  },
};
