/**
 * Painel da plataforma (PRD §5.6). Só resumos e contagens: os dados de um condomínio só abrem
 * pelas rotas dele, com acesso de suporte vigente (http/guardas.ts). Payload de job nunca sai.
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  like,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { competenciaDoDia, diaEmSaoPaulo, somarDias } from '@kondify/shared';
import { Dia, Uuid } from '@kondify/shared/api';
import { falha } from '../http/erros.js';
import type { Contexto, Handlers, SaidaHandler } from '../http/registrar.js';
import { auditar } from '../servicos/auditoria.js';
import { criarCursor, lerCursor } from '../servicos/condominio.js';
import { cancelamentoEmAndamento, enfileirarSaas, temContratacao } from '../servicos/saas.js';
import { acessoDe, lerTolerancia } from '../servicos/plataforma.js';
import { errosPorRota, situacaoBackup } from '../servicos/super.js';
import { handlersSuperAdmins } from './super/admins.js';
import { isoSql } from './super/comum.js';

const {
  acessosSuporte,
  assinaturasSaas,
  auditoria,
  cobrancas,
  condominios,
  conexoesBancarias,
  jobs,
  membros,
  sessoes,
  unidades,
  usuarios,
} = schema;

type Condominio = SaidaHandler<'superCondominio'>;
type Job = SaidaHandler<'superJobReprocessar'>;

/** Início do dia em São Paulo. */
function inicioDoDia(texto: string, campo: string, somar = 0): SQL {
  const r = Dia.safeParse(texto);
  if (!r.success) throw falha('validacao', 'Data inválida.', { [campo]: 'Use AAAA-MM-DD.' });
  return sql`(${somarDias(r.data, somar)}::date::timestamp at time zone 'America/Sao_Paulo')`;
}

export const COLUNAS = {
  id: condominios.id,
  nomeFantasia: condominios.nomeFantasia,
  cnpj: condominios.cnpj,
  statusAssinatura: condominios.statusAssinatura,
  pilotoAte: condominios.pilotoAte,
  criadoEm: condominios.criadoEm,
  // Nomes explícitos: sem join, o Drizzle tira o prefixo da tabela dentro da subconsulta.
  unidades: sql<number>`(select count(*)::int from unidades u
    where u.condominio_id = condominios.id)`,
  membrosAtivos: sql<number>`(select count(distinct m.usuario_id)::int from membros m
    where m.condominio_id = condominios.id and m.ativo)`,
  acessoManual: condominios.acessoManual,
  acessoManualAte: condominios.acessoManualAte,
  proximoVencimento: sql<string | null>`(select a.proximo_vencimento::text from assinaturas_saas a
    where a.condominio_id = condominios.id)`,
};
const _selecionarClientes = (tx: Transacao) => tx.select(COLUNAS).from(condominios);
type LinhaCliente = Awaited<ReturnType<typeof _selecionarClientes>>[number];

export async function obterCondominio(tx: Transacao, id: string, agora: Date): Promise<Condominio> {
  const [c] = await tx.select(COLUNAS).from(condominios).where(eq(condominios.id, id));
  if (!c) throw falha('nao_encontrado');
  return resposta(c, agora, await lerTolerancia(tx, agora));
}

/** Resposta do cliente com o resultado da regra única de acesso. */
export function resposta(c: LinhaCliente, agora: Date, tolerancia: number): Condominio {
  const { proximoVencimento, ...resto } = c;
  const acesso = acessoDe(
    {
      status: c.statusAssinatura,
      pilotoAte: c.pilotoAte,
      proximoVencimento,
      acessoManual: c.acessoManual,
      acessoManualAte: c.acessoManualAte,
    },
    agora,
    tolerancia,
  );
  return {
    ...resto,
    statusAssinatura: c.statusAssinatura as Condominio['statusAssinatura'],
    acessoManual: c.acessoManual as Condominio['acessoManual'],
    escrita: acesso.escrita,
    motivoAcesso: acesso.motivo,
    criadoEm: c.criadoEm.toISOString(),
  };
}

/** Só o que ajuda a operar a fila: nunca payload, chave única ou condomínio. */
const COLUNAS_JOB = {
  id: jobs.id,
  tipo: jobs.tipo,
  status: jobs.status,
  tentativas: jobs.tentativas,
  ultimoErro: jobs.ultimoErro,
  executarEm: jobs.executarEm,
};
const respostaJob = (
  j: Omit<Job, 'executarEm' | 'status'> & { executarEm: Date; status: string },
): Job => ({
  ...j,
  status: j.status as Job['status'],
  executarEm: j.executarEm.toISOString(),
});

/** Trava o condomínio: contratação e mudanças de situação andam uma por vez. */
async function travar(tx: Transacao, id: string) {
  const [c] = await tx
    .select({ status: condominios.statusAssinatura, pilotoAte: condominios.pilotoAte })
    .from(condominios)
    .where(eq(condominios.id, id))
    .for('no key update');
  if (!c) throw falha('nao_encontrado');
  if (await cancelamentoEmAndamento(tx, id))
    throw falha(
      'conflito',
      'O cancelamento no Asaas ainda não terminou. Se ele falhou, reprocesse o job em Saúde do sistema.',
    );
  return c;
}

async function mudar(
  ctx: Contexto<'superStatus'> | Contexto<'superPiloto'>,
  acao: string,
  antes: { status: string; pilotoAte: string | null },
  depois: { status: string; pilotoAte: string | null },
  motivo?: string,
): Promise<Condominio> {
  const { id } = ctx.params;
  await ctx.tx
    .update(condominios)
    .set({
      statusAssinatura: depois.status,
      pilotoAte: depois.pilotoAte,
      atualizadoEm: ctx.agora,
    })
    .where(eq(condominios.id, id));
  await ctx.tx
    .update(assinaturasSaas)
    .set({ status: depois.status, atualizadoEm: ctx.agora })
    .where(eq(assinaturasSaas.condominioId, id));
  await auditar(
    ctx.tx,
    {
      condominioId: id,
      usuarioId: ctx.usuario.id,
      acao,
      entidade: 'assinatura_saas',
      entidadeId: id,
      antes,
      depois: { ...depois, ...(motivo && { motivo }) },
      origem: ctx.origem,
    },
    ctx.agora,
  );
  return obterCondominio(ctx.tx, id, ctx.agora);
}

/**
 * Filtros da lista de clientes (tela e CSV). `limitado` repete em SQL a regra `decidirAcesso`:
 * bloqueio manual, ou sem liberação vigente e com situação que limita ou prazo vencido.
 */
export function filtrosClientes(
  q: { busca?: string | undefined; status?: string | undefined; acesso?: string | undefined },
  agora: Date,
  tolerancia: number,
): (SQL | undefined)[] {
  const filtros: (SQL | undefined)[] = [];
  const texto = q.busca?.trim();
  if (texto) {
    const digitos = texto.replace(/\D/g, '');
    filtros.push(
      or(
        // Sem LIKE: % e _ digitados valem como texto.
        sql`position(lower(${texto}) in lower(${condominios.nomeFantasia})) > 0`,
        digitos.length === 14 ? eq(condominios.cnpj, digitos) : undefined,
      ),
    );
  }
  if (q.status) filtros.push(eq(condominios.statusAssinatura, q.status));
  const hoje = diaEmSaoPaulo(agora);
  const liberado = sql`(${condominios.acessoManual} = 'liberado' and (${condominios.acessoManualAte} is null or ${condominios.acessoManualAte} >= ${hoje}::date))`;
  if (q.acesso === 'liberado') filtros.push(liberado);
  if (q.acesso === 'bloqueado') filtros.push(eq(condominios.acessoManual, 'bloqueado'));
  if (q.acesso === 'limitado')
    filtros.push(sql`(${condominios.acessoManual} = 'bloqueado' or (not ${liberado} and (
      ${condominios.statusAssinatura} in ('inadimplente', 'suspensa', 'cancelada')
      or (case when ${condominios.statusAssinatura} = 'piloto' then ${condominios.pilotoAte}
          else (select a.proximo_vencimento from assinaturas_saas a where a.condominio_id = ${condominios.id}) end)
        < ${hoje}::date - ${tolerancia}::int)))`);
  return filtros;
}

const COBRADA = 'A assinatura já está no Asaas, e a cobrança continuaria. Cancele-a antes.';

const handlersBase: Handlers = {
  async superCondominios(ctx) {
    const { cursor, limite } = ctx.query;
    const tolerancia = await lerTolerancia(ctx.tx, ctx.agora);
    const filtros = filtrosClientes(ctx.query, ctx.agora, tolerancia);
    if (cursor) filtros.push(lt(condominios.id, lerCursor(Uuid, cursor)));
    const linhas = await ctx.tx
      .select(COLUNAS)
      .from(condominios)
      .where(and(...filtros))
      .orderBy(desc(condominios.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map((c) => resposta(c, ctx.agora, tolerancia)),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },

  superCondominio: (ctx) => obterCondominio(ctx.tx, ctx.params.id, ctx.agora),

  /** Dar ou prorrogar o piloto (null = sem prazo) também libera quem estava bloqueado. */
  async superPiloto(ctx) {
    const antes = await travar(ctx.tx, ctx.params.id);
    if (await temContratacao(ctx.tx, ctx.params.id)) throw falha('conflito', COBRADA);
    const { pilotoAte } = ctx.corpo;
    const vale = !pilotoAte || pilotoAte >= diaEmSaoPaulo(ctx.agora);
    const status = vale ? 'piloto' : antes.status;
    return mudar(ctx, 'super.piloto', antes, { status, pilotoAte }, ctx.corpo.motivo);
  },

  async superStatus(ctx) {
    const { id } = ctx.params;
    const { status, motivo } = ctx.corpo;
    const antes = await travar(ctx.tx, id);
    if (status === 'piloto' && (await temContratacao(ctx.tx, id))) throw falha('conflito', COBRADA);
    // O worker remove a assinatura no Asaas, inclusive a criada numa resposta perdida.
    if (status === 'cancelada')
      await enfileirarSaas(ctx.tx, 'saas.cancelar', id, { condominioId: id }, ctx.agora);
    return mudar(ctx, 'super.situacao', antes, { status, pilotoAte: antes.pilotoAte }, motivo);
  },

  async superSaude(ctx) {
    const { config } = ctx.deps;
    const fila = await ctx.tx
      .select({ status: jobs.status, n: count() })
      .from(jobs)
      .groupBy(jobs.status);
    const [conexoes] = await ctx.tx
      .select({ n: count() })
      .from(conexoesBancarias)
      .where(eq(conexoesBancarias.status, 'erro'));
    return {
      versao: config.versao,
      ...(await situacaoBackup(config.backupDir, ctx.agora)),
      fila: Object.fromEntries(fila.map((f) => [f.status, f.n])),
      errosPorRota: errosPorRota(ctx.deps),
      conexoesComErro: conexoes!.n,
      itens: [],
    };
  },

  async superJobs(ctx) {
    const { cursor, limite } = ctx.query;
    const linhas = await ctx.tx
      .select(COLUNAS_JOB)
      .from(jobs)
      .where(
        and(eq(jobs.status, 'morto'), cursor ? lt(jobs.id, lerCursor(Uuid, cursor)) : undefined),
      )
      .orderBy(desc(jobs.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map(respostaJob),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.id) : null,
    };
  },

  async superJobReprocessar(ctx) {
    const doJob = eq(jobs.id, ctx.params.id);
    // O payload continua igual: a marca `envioIniciado` impede um envio em dobro.
    const [j] = await ctx.tx
      .update(jobs)
      .set({
        status: 'pendente',
        tentativas: 0,
        executarEm: ctx.agora,
        bloqueadoAte: null,
        ultimoErro: null,
        atualizadoEm: ctx.agora,
      })
      .where(and(doJob, eq(jobs.status, 'morto'), sql`${jobs.payload} <> '{}'::jsonb`))
      .returning(COLUNAS_JOB);
    if (!j) {
      const [existe] = await ctx.tx.select({ status: jobs.status }).from(jobs).where(doJob);
      if (!existe) throw falha('nao_encontrado');
      throw existe.status === 'morto'
        ? falha('estado_invalido', 'Os dados deste job já foram apagados: ele não pode repetir.')
        : falha('estado_invalido', 'Só dá para reprocessar um job que falhou de vez.');
    }
    await auditar(
      ctx.tx,
      {
        usuarioId: ctx.usuario.id,
        acao: 'super.job_reprocessado',
        entidade: 'job',
        entidadeId: j.id,
        depois: { tipo: j.tipo },
        origem: ctx.origem,
      },
      ctx.agora,
    );
    return respostaJob(j);
  },

  async superMetricas(ctx) {
    const hoje = diaEmSaoPaulo(ctx.agora);
    const mes = competenciaDoDia(hoje);
    const semana = new Date(ctx.agora.getTime() - 7 * 24 * 60 * 60_000);
    const ativo = inArray(condominios.statusAssinatura, ['piloto', 'ativa']);
    const [c] = await ctx.tx
      .select({
        condominios: sql<number>`count(distinct ${condominios.id})::int`,
        unidades: sql<number>`count(${unidades.id})::int`,
      })
      .from(condominios)
      .leftJoin(unidades, eq(unidades.condominioId, condominios.id))
      .where(ativo);
    const [m] = await ctx.tx
      .select({ n: sql<number>`count(distinct ${membros.usuarioId})::int` })
      .from(membros)
      .innerJoin(sessoes, eq(sessoes.usuarioId, membros.usuarioId))
      .where(
        and(eq(membros.papel, 'morador'), eq(membros.ativo, true), gt(sessoes.ultimoUsoEm, semana)),
      );
    const [b] = await ctx.tx
      .select({
        emitidas: sql<number>`count(*) filter (where
          to_char(${cobrancas.emitidaEm} at time zone 'America/Sao_Paulo', 'YYYY-MM') = ${mes})::int`,
        pagas: sql<number>`count(*) filter (where
          to_char(${cobrancas.pagoEm}, 'YYYY-MM') = ${mes})::int`,
      })
      .from(cobrancas);
    return {
      condominiosAtivos: c!.condominios,
      unidadesAtivas: c!.unidades,
      moradoresAtivosSemana: m!.n,
      cobrancasEmitidasMes: b!.emitidas,
      cobrancasPagasMes: b!.pagas,
    };
  },

  /** Só o que é da plataforma: a auditoria de cada condomínio exige o acesso de suporte. */
  async superAuditoria(ctx) {
    const { entidade, usuarioId, de, ate, cursor, limite } = ctx.query;
    const filtros: (SQL | undefined)[] = [
      or(
        isNull(auditoria.condominioId),
        like(auditoria.acao, 'saas.%'),
        like(auditoria.acao, 'super.%'),
        like(auditoria.acao, 'suporte.%'),
      ),
    ];
    if (entidade) filtros.push(eq(auditoria.entidade, entidade));
    if (usuarioId) filtros.push(eq(auditoria.usuarioId, usuarioId));
    if (de) filtros.push(sql`${auditoria.em} >= ${inicioDoDia(de, 'de')}`);
    if (ate) filtros.push(sql`${auditoria.em} < ${inicioDoDia(ate, 'ate', 1)}`);
    if (cursor)
      filtros.push(
        sql`(${auditoria.em}, ${auditoria.id}) < (
          select a.em, a.id from auditoria a where a.id = ${lerCursor(Uuid, cursor)}::uuid)`,
      );
    const linhas = await ctx.tx
      .select({ a: auditoria, usuarioNome: usuarios.nome })
      .from(auditoria)
      .leftJoin(usuarios, eq(usuarios.id, auditoria.usuarioId))
      .where(and(...filtros))
      .orderBy(desc(auditoria.em), desc(auditoria.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map(({ a, usuarioNome }) => {
        // Registros da conta de uma pessoa podem trazer dados pessoais: só os da plataforma abrem.
        const detalhe = /^(saas|super|suporte)\./.test(a.acao);
        return {
          ...a,
          usuarioNome,
          antes: detalhe ? (a.antes as Record<string, unknown> | null) : null,
          depois: detalhe ? (a.depois as Record<string, unknown> | null) : null,
          em: a.em.toISOString(),
        };
      }),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.a.id) : null,
    };
  },

  /** Vigentes por padrão; `todos=1` traz também os encerrados (os 200 mais recentes). */
  async superAcessosSuporte(ctx) {
    const todos = ctx.query.todos === '1';
    const linhas = await ctx.tx
      .select({
        a: acessosSuporte,
        condominioNome: condominios.nomeFantasia,
        concedidoPorNome: usuarios.nome,
        usos: sql<number>`(select count(*)::int from auditoria x
          where x.acao = 'suporte.leitura' and x.entidade_id = ${acessosSuporte.id}::text)`,
        ultimoUsoEm: isoSql(sql`(select max(x.em) from auditoria x
          where x.acao = 'suporte.leitura' and x.entidade_id = ${acessosSuporte.id}::text)`),
      })
      .from(acessosSuporte)
      .innerJoin(condominios, eq(condominios.id, acessosSuporte.condominioId))
      .leftJoin(usuarios, eq(usuarios.id, acessosSuporte.concedidoPor))
      .where(
        todos
          ? undefined
          : and(isNull(acessosSuporte.revogadoEm), gt(acessosSuporte.expiraEm, ctx.agora)),
      )
      .orderBy(todos ? desc(acessosSuporte.criadoEm) : asc(acessosSuporte.expiraEm))
      .limit(200);
    return {
      itens: linhas.map(({ a, ...l }) => ({
        id: a.id,
        condominioId: a.condominioId,
        condominioNome: l.condominioNome,
        concedidoPorNome: l.concedidoPorNome,
        motivo: a.motivo,
        criadoEm: a.criadoEm.toISOString(),
        expiraEm: a.expiraEm.toISOString(),
        revogadoEm: a.revogadoEm?.toISOString() ?? null,
        usos: l.usos,
        ultimoUsoEm: l.ultimoUsoEm,
      })),
    };
  },
};

/** Painel /super completo (A14): cada parte num arquivo de rotas/super/. */
export const handlersSuper: Handlers = {
  ...handlersBase,
  ...handlersSuperAdmins,
};
