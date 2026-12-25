/**
 * Conector Fuse Admin v1 em /api/fuse-admin/v1, para o super painel da empresa (D64).
 * Cada chamada vem assinada: X-Fuse-Timestamp (ms) e X-Fuse-Signature =
 * hex(HMAC-SHA256(FUSE_ADMIN_KEY, ts + "\n" + MÉTODO + "\n" + caminho com query + "\n" + corpo cru)),
 * com o caminho a partir de /fuse-admin/v1. Sem FUSE_ADMIN_KEY as rotas nem existem (404).
 * "Usuário" aqui é só quem administra condomínio (síndico, subsíndico e administrativo): moradores,
 * porteiros, superadmins e contas da demonstração nunca aparecem nem podem ser alvo de ação.
 *
 * /internal traz o painel /super inteiro (as mesmas rotas e handlers) para a empresa operar de um
 * lugar só. O segundo fator e a reautenticação são os do super painel, que pede o código antes das
 * ações críticas; aqui quem age é o superadmin ativo mais antigo.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { comPlataforma, dataSql, schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import { HEADER_CONDOMINIO, PREFIXO_API, type NomeRota } from '@kondify/shared/api';
import type { Deps } from '../contexto.js';
import { liberadoHoje } from '../rotas/super/visao.js';
import { bloquearConta, desbloquearConta, enviarLinkSenha } from '../rotas/super/usuarios.js';
import { auditar, origemDe } from '../servicos/auditoria.js';
import { consultar } from '../servicos/ratelimit.js';
import { ErroHttp } from './erros.js';
import { registrarRotas, type Handlers } from './registrar.js';

export const PREFIXO_FUSE_ADMIN = `${PREFIXO_API}/fuse-admin/v1`;
const JANELA_MS = 5 * 60_000;
const DIA_MS = 24 * 60 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ErroConector extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export function assinar(
  chave: string,
  ts: string,
  metodo: string,
  caminho: string,
  corpo: string,
): string {
  return createHmac('sha256', chave).update(`${ts}\n${metodo}\n${caminho}\n${corpo}`).digest('hex');
}

/** Quem administra ao menos um condomínio. */
const ADMINISTRA = sql`u.papel_plataforma <> 'superadmin' and u.anonimizado_em is null
  and u.email not like 'demo.%@kondify.test'
  and exists (select 1 from membros m where m.usuario_id = u.id and m.ativo
    and m.papel in ('sindico', 'subsindico', 'administrativo'))`;

interface Linha extends Record<string, unknown> {
  id: string;
  nome: string;
  email: string;
  telefone: string | null;
  bloqueado: boolean;
  planos: string | null;
  criado_em: string | Date;
}

/** Filtros por `u`; a situação do plano é a dos condomínios que a pessoa administra. */
const lerUsuarios = (tx: Transacao, agora: Date, filtro: SQL, limite = 1, pular = 0) =>
  consultar<Linha>(
    tx,
    sql`select u.id, u.nome, u.email, u.telefone, u.criado_em,
        coalesce(u.bloqueado_ate > ${dataSql(agora)}::timestamptz, false) as bloqueado,
        (select string_agg(distinct c.status_assinatura, ', ') from membros m
          join condominios c on c.id = m.condominio_id
          where m.usuario_id = u.id and m.ativo
            and m.papel in ('sindico', 'subsindico', 'administrativo')) as planos
      from usuarios u where ${ADMINISTRA} and ${filtro}
      order by u.criado_em desc, u.id desc limit ${limite} offset ${pular}`,
  );

const mapUsuario = (u: Linha) => ({
  id: u.id,
  name: u.nome,
  email: u.email,
  phone: u.telefone,
  plan: u.planos,
  status: u.bloqueado ? ('blocked' as const) : ('active' as const),
  created_at: new Date(u.criado_em).toISOString(),
});

async function usuarioPorId(tx: Transacao, agora: Date, id: string) {
  const [u] = UUID.test(id) ? await lerUsuarios(tx, agora, sql`u.id = ${id}::uuid`) : [];
  if (!u) throw new ErroConector(404, 'Usuário não encontrado.');
  return u;
}

function data(v: string | undefined, padrao: Date): Date {
  if (!v) return padrao;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new ErroConector(400, 'Data inválida.');
  return d;
}

function texto(v: unknown, campo: string, max: number): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) throw new ErroConector(400, `Campo obrigatório: ${campo}.`);
  return t.slice(0, max);
}

const ACOES: Record<string, string | undefined> = {
  block: 'bloquear',
  unblock: 'desbloquear',
  reset_access: 'enviar_recuperacao',
};

const SITUACAO_COBRANCA: Record<string, string> = {
  piloto: 'trialing',
  ativa: 'active',
  inadimplente: 'past_due',
  suspensa: 'past_due',
  cancelada: 'canceled',
};

/**
 * O que a visita de suporte lê. A guarda `membro` continua valendo: sem acesso vigente concedido
 * pelo síndico, 403; com ele, só leitura e cada consulta na auditoria do condomínio.
 */
const VISITA: ReadonlySet<NomeRota> = new Set<NomeRota>([
  'painelGestao',
  'contasFinanceirasListar',
  'cobrancasListar',
  'lancamentosListar',
  'contasPagarListar',
]);

export function registrarFuseAdmin(app: FastifyInstance, deps: Deps, handlers: Handlers): void {
  const chave = deps.config.fuseAdminKey;
  if (!chave) return;
  const corposCrus = new WeakMap<FastifyRequest, string>();

  void app.register(
    async (inst) => {
      // A assinatura cobre o corpo exatamente como chegou: guarda o texto antes do parse.
      inst.removeContentTypeParser('application/json');
      inst.addContentTypeParser('application/json', { parseAs: 'string' }, (req, corpo, feito) => {
        const cru = String(corpo ?? '');
        corposCrus.set(req, cru);
        if (!cru.trim()) return feito(null, undefined);
        try {
          feito(null, JSON.parse(cru));
        } catch {
          feito(new ErroConector(400, 'Corpo não é JSON válido.'), undefined);
        }
      });

      inst.setErrorHandler((erro, req, reply) => {
        if (erro instanceof ErroConector)
          return reply.status(erro.status).send({ error: erro.message });
        const { statusCode } = erro as { statusCode?: number };
        if (statusCode && statusCode >= 400 && statusCode < 500)
          return reply.status(statusCode).send({ error: 'Requisição inválida.' });
        req.log.error({ err: erro }, 'fuse-admin: erro interno');
        return reply.status(500).send({ error: 'Erro interno.' });
      });

      // A guarda de todas as rotas abaixo.
      inst.addHook('preHandler', async (req) => {
        const ts = String(req.headers['x-fuse-timestamp'] ?? '');
        const recebida = Buffer.from(String(req.headers['x-fuse-signature'] ?? ''));
        if (
          !/^\d{13}$/.test(ts) ||
          Math.abs(deps.relogio.agora().getTime() - Number(ts)) > JANELA_MS
        )
          throw new ErroConector(401, 'Assinatura expirada ou ausente.');
        const caminho = req.url.slice(PREFIXO_API.length);
        const esperada = Buffer.from(
          assinar(chave, ts, req.method, caminho, corposCrus.get(req) ?? ''),
        );
        if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada))
          throw new ErroConector(401, 'Assinatura inválida.');
      });

      const rota = (
        method: 'GET' | 'POST',
        url: string,
        fn: (tx: Transacao, req: FastifyRequest, agora: Date) => Promise<unknown>,
      ) =>
        // nosemgrep: kondify-rota-sem-guarda -- a guarda é a assinatura HMAC do preHandler (D64)
        inst.route({
          method,
          url,
          handler: (req) => comPlataforma(deps.db, (tx) => fn(tx, req, deps.relogio.agora())),
        });

      rota('GET', '/capabilities', async () => ({
        version: '1',
        app: 'kondify',
        features: ['health', 'metrics', 'users', 'actions', 'billing', 'super_admin'],
      }));

      // nosemgrep: kondify-rota-sem-guarda -- idem; fora de `rota` para responder com o banco fora do ar
      inst.get('/health', async () => {
        const ok = await comPlataforma(deps.db, (tx) => consultar(tx, sql`select 1`)).then(
          () => true,
          () => false,
        );
        return { ok, version: deps.config.versao, checks: { db: ok ? 'ok' : 'fail' } };
      });

      rota('GET', '/metrics/summary', async (tx, req, agora) => {
        const q = req.query as Record<string, string | undefined>;
        const ate = data(q.to, agora);
        const de = data(q.from, new Date(ate.getTime() - 30 * DIA_MS));
        const entre = (coluna: SQL) =>
          sql`${coluna} >= ${dataSql(de)}::timestamptz and ${coluna} < ${dataSql(ate)}::timestamptz`;
        const ativos = (dias: number) =>
          sql`(select count(*)::int from usuarios u where ${ADMINISTRA} and exists (select 1 from sessoes s
            where s.usuario_id = u.id and s.ultimo_uso_em >= ${dataSql(new Date(agora.getTime() - dias * DIA_MS))}::timestamptz))`;
        const [m] = await consultar<Record<string, number | string>>(
          tx,
          sql`select
            (select count(*)::int from usuarios u where ${ADMINISTRA} and ${entre(sql`u.criado_em`)}) as signups,
            ${ativos(1)} as diario,
            ${ativos(30)} as mensal,
            (select count(*)::int from assinaturas_saas a join condominios on condominios.id = a.condominio_id
              where a.asaas_assinatura_id is not null and condominios.status_assinatura = 'ativa'
                and not ${liberadoHoje(diaEmSaoPaulo(agora))}) as pagantes,
            (select coalesce(sum(valor_centavos), 0)::text from faturas_saas
              where status = 'paga' and ${entre(sql`pago_em`)}) as receita`,
        );
        return {
          signups: m!.signups,
          active_daily: m!.diario,
          active_monthly: m!.mensal,
          paying: m!.pagantes,
          revenue_cents: Number(m!.receita),
          currency: 'BRL',
        };
      });

      rota('GET', '/users', async (tx, req, agora) => {
        const q = req.query as Record<string, string | undefined>;
        const pagina = Math.min(100_000, Math.max(1, Math.floor(Number(q.page) || 1)));
        const porPagina = Math.min(200, Math.max(1, Math.floor(Number(q.per_page) || 50)));
        const termo = String(q.q ?? '')
          .trim()
          .toLowerCase();
        const bloqueado = sql`coalesce(u.bloqueado_ate > ${dataSql(agora)}::timestamptz, false)`;
        const situacao: Record<string, SQL> = {
          active: sql`not ${bloqueado}`,
          blocked: bloqueado,
          pending: sql`false`,
        };
        const filtro = sql`${situacao[q.status ?? ''] ?? sql`true`} and ${
          termo
            ? sql`(position(${termo} in lower(u.nome)) > 0 or position(${termo} in lower(u.email)) > 0)`
            : sql`true`
        }`;
        const [t] = await consultar<{ n: number }>(
          tx,
          sql`select count(*)::int as n from usuarios u where ${ADMINISTRA} and ${filtro}`,
        );
        const linhas = await lerUsuarios(tx, agora, filtro, porPagina, (pagina - 1) * porPagina);
        return { total: t!.n, page: pagina, users: linhas.map(mapUsuario) };
      });

      rota('GET', '/users/:id', async (tx, req, agora) => {
        const u = await usuarioPorId(tx, agora, (req.params as { id: string }).id);
        const condominios = await consultar<{ nome: string; papel: string; situacao: string }>(
          tx,
          sql`select c.nome_fantasia as nome, m.papel, c.status_assinatura as situacao
            from membros m join condominios c on c.id = m.condominio_id
            where m.usuario_id = ${u.id}::uuid and m.ativo
              and m.papel in ('sindico', 'subsindico', 'administrativo')
            order by c.nome_fantasia limit 200`,
        );
        return { user: mapUsuario(u), extra: { condominios } };
      });

      rota('POST', '/users/:id/actions', async (tx, req, agora) => {
        const corpo = (req.body ?? {}) as Record<string, unknown>;
        const acao = ACOES[String(corpo.action)];
        if (!acao) throw new ErroConector(400, 'Ação não suportada neste app.');
        const motivo = texto(corpo.reason, 'reason', 500);
        const ator = texto(corpo.actor, 'actor', 200);
        const u = await usuarioPorId(tx, agora, (req.params as { id: string }).id);
        if (acao === 'bloquear') await bloquearConta(tx, u.id, agora);
        else if (acao === 'desbloquear') await desbloquearConta(tx, u.id, agora);
        else await enviarLinkSenha(tx, deps.config, u, agora);
        await auditar(
          tx,
          {
            usuarioId: null,
            acao: `super.usuario_${acao}`,
            entidade: 'usuario',
            entidadeId: u.id,
            depois: { motivo, via: 'fuse-control', ator },
            origem: origemDe(req),
          },
          agora,
        );
        return { ok: true, user: mapUsuario(await usuarioPorId(tx, agora, u.id)) };
      });

      rota('GET', '/billing/subscriptions', async (tx, req) => {
        const { status } = req.query as { status?: string };
        // shortcut: até 1000 assinaturas numa resposta (o contrato não tem página); paginar se passar disso.
        const linhas = await consultar<{
          usuario_id: string;
          nome: string;
          status: string;
          valor: string;
          vencimento: string | null;
        }>(
          tx,
          sql`select s.usuario_id, c.nome_fantasia as nome, c.status_assinatura as status,
              a.valor_centavos::text as valor, a.proximo_vencimento::text as vencimento
            from assinaturas_saas a join condominios c on c.id = a.condominio_id
            join lateral (select m.usuario_id from membros m join usuarios u on u.id = m.usuario_id
              where m.condominio_id = c.id and m.ativo and m.papel = 'sindico' and ${ADMINISTRA}
              order by m.criado_em, m.id limit 1) s on true
            order by a.criado_em desc limit 1000`,
        );
        return {
          subscriptions: linhas
            .map((l) => ({
              user_id: l.usuario_id,
              plan: l.nome,
              status: SITUACAO_COBRANCA[l.status],
              amount_cents: Number(l.valor),
              currency: 'BRL',
              interval: 'month',
              current_period_end: l.vencimento,
            }))
            .filter((l) => !status || l.status === status),
        };
      });

      void inst.register(
        async (interno) => {
          interno.setErrorHandler((erro, _req, reply) => {
            if (!(erro instanceof ErroHttp)) throw erro; // os demais seguem para o tratador de cima
            const { erro: mensagem, campos } = erro.corpo();
            return reply
              .status(erro.status)
              .send({ error: [mensagem, ...Object.values(campos ?? {})].join(' ') });
          });

          interno.addHook('preHandler', async (req) => {
            const agora = deps.relogio.agora();
            const { usuarios } = schema;
            const [u] = await comPlataforma(deps.db, (tx) =>
              tx
                .select()
                .from(usuarios)
                .where(
                  and(
                    eq(usuarios.papelPlataforma, 'superadmin'),
                    isNull(usuarios.anonimizadoEm),
                    or(isNull(usuarios.bloqueadoAte), lte(usuarios.bloqueadoAte, agora)),
                  ),
                )
                .orderBy(asc(usuarios.criadoEm), asc(usuarios.id))
                .limit(1),
            );
            if (!u) throw new ErroConector(503, 'Nenhum superadmin ativo no Kondify.');
            req.usuario = {
              ...u,
              totpAtivo: true,
              sessaoId: '',
              sessaoDoisFatoresEm: agora,
              sessaoReautenticadoEm: agora,
            };
            if (req.method !== 'GET')
              req.log.info(
                { ator: req.headers['x-fuse-actor'], rota: req.routeOptions.url },
                'fuse-admin: ação do super painel',
              );
          });

          registrarRotas(interno, deps, {
            handlers,
            prefixo: '',
            filtro: (r) => r.guarda.tipo === 'superadmin',
          });

          void interno.register(
            async (visita) => {
              visita.addHook('preHandler', async (req) => {
                req.headers[HEADER_CONDOMINIO] = (
                  req.params as { condominioId: string }
                ).condominioId;
              });
              registrarRotas(visita, deps, {
                handlers,
                prefixo: '',
                filtro: (r) => VISITA.has(r.nome),
              });
            },
            { prefix: '/visita/:condominioId' },
          );
        },
        { prefix: '/internal' },
      );
    },
    { prefix: PREFIXO_FUSE_ADMIN },
  );
}
