/**
 * Recorrência e pagamentos do /super (A14). A API nunca chama o Asaas: grava a operação na fila
 * (chave única = chave de idempotência da tela) e devolve "em processamento". O worker confere o
 * estado no Asaas antes de agir e nunca repete às cegas uma resposta incerta.
 *
 * Endpoints conferidos em docs.asaas.com (30/11/2026 e 01/12/2026): PUT /v3/subscriptions/{id}
 * (billingType, nextDueDate, sem `value`), PUT /v3/payments/{id}, DELETE /v3/payments/{id},
 * POST /v3/payments/{id}/receiveInCash e POST /v3/payments/{id}/refund (só Pix e cartão).
 */
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  like,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import { Uuid } from '@kondify/shared/api';
import { emailsSindico } from '@kondify/shared/emails';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { criarCursor, lerCursor } from '../../servicos/condominio.js';
import { avisarSindicos, sindicosDe } from '../../servicos/plataforma.js';
import { cancelamentoEmAndamento, pedirContratacao } from '../../servicos/saas.js';
import { respostaFatura } from './clientes.js';
import { auditarSuper, montarCsv } from './comum.js';
import { valoresDesatualizados } from './planos.js';

const { assinaturasSaas, condominios, estadoPlataforma, faturasSaas, jobs, webhookAsaasEventos } =
  schema;
type Operacao = SaidaHandler<'superOperacao'>;
const ANDANDO = ['pendente', 'executando', 'falhou'];
const ABERTA = ['pendente', 'vencida'];

const COLUNAS_OP = {
  id: jobs.id,
  tipo: jobs.tipo,
  status: jobs.status,
  ultimoErro: jobs.ultimoErro,
};
const respostaOp = (j: { id: string; tipo: string; status: string; ultimoErro: string | null }) =>
  ({ ...j, status: j.status as Operacao['status'] }) as Operacao;

/** Ambiente do Asaas que o worker usa agora (ele grava ao subir e a cada contato). */
export async function ambienteAtual(tx: Transacao): Promise<string | null> {
  const [e] = await tx
    .select({ valor: estadoPlataforma.valor })
    .from(estadoPlataforma)
    .where(eq(estadoPlataforma.chave, 'asaas'));
  return (e?.valor as { ambiente?: string } | undefined)?.ambiente ?? null;
}

/**
 * Grava a operação uma vez por chave. A mesma chave devolve a mesma operação; usada para outro
 * pedido, é recusada.
 */
async function operacao(
  tx: Transacao,
  d: { tipo: string; chave: string; condominioId: string; payload: Record<string, unknown> },
  agora: Date,
): Promise<Operacao> {
  const chaveUnica = `op:${d.chave}`;
  await tx
    .insert(jobs)
    .values({
      tipo: d.tipo,
      condominioId: d.condominioId,
      chaveUnica,
      payload: d.payload,
      executarEm: agora,
    })
    .onConflictDoNothing({ target: jobs.chaveUnica });
  const [j] = await tx
    .select({ ...COLUNAS_OP, payload: jobs.payload, condominioId: jobs.condominioId })
    .from(jobs)
    .where(eq(jobs.chaveUnica, chaveUnica));
  const p = j!.payload as Record<string, unknown>;
  const mesma =
    j!.tipo === d.tipo &&
    j!.condominioId === d.condominioId &&
    (Object.keys(p).length === 0 || ['acao', 'faturaId'].every((k) => p[k] === d.payload[k]));
  if (!mesma)
    throw falha(
      'conflito',
      'Esta confirmação já foi usada para outro pedido. Abra a ação de novo.',
    );
  return respostaOp(j!);
}

/** Assinatura vinculada e no mesmo ambiente do worker, sem cancelamento andando. */
async function exigirVinculada(tx: Transacao, condominioId: string) {
  const [a] = await tx
    .select()
    .from(assinaturasSaas)
    .where(eq(assinaturasSaas.condominioId, condominioId))
    .for('no key update');
  if (!a?.asaasAssinaturaId)
    throw falha('estado_invalido', 'Este cliente não tem assinatura no Asaas.');
  if (await cancelamentoEmAndamento(tx, condominioId))
    throw falha('conflito', 'O cancelamento no Asaas ainda não terminou.');
  const atual = await ambienteAtual(tx);
  if (a.asaasAmbiente && atual && a.asaasAmbiente !== atual)
    throw falha(
      'estado_invalido',
      `Esta assinatura foi criada no ambiente ${a.asaasAmbiente} do Asaas, e o Kondify está usando ${atual}. As operações ficam bloqueadas até o ambiente voltar.`,
    );
  return a;
}

function filtrosFaturas(q: {
  status?: string | undefined;
  condominioId?: string | undefined;
  de?: string | undefined;
  ate?: string | undefined;
}) {
  const f: (SQL | undefined)[] = [];
  if (q.status) f.push(eq(faturasSaas.status, q.status));
  if (q.condominioId) f.push(eq(faturasSaas.condominioId, q.condominioId));
  if (q.de) f.push(gte(faturasSaas.vencimento, q.de));
  if (q.ate) f.push(lte(faturasSaas.vencimento, q.ate));
  return f;
}

async function lerFatura(tx: Transacao, id: string) {
  const [r] = await tx
    .select({
      f: faturasSaas,
      nome: condominios.nomeFantasia,
      forma: assinaturasSaas.formaPagamento,
    })
    .from(faturasSaas)
    .innerJoin(condominios, eq(condominios.id, faturasSaas.condominioId))
    .innerJoin(assinaturasSaas, eq(assinaturasSaas.id, faturasSaas.assinaturaId))
    .where(eq(faturasSaas.id, id));
  if (!r) throw falha('nao_encontrado');
  return r;
}

/** Última operação desta fatura (andando ou parada). */
async function operacaoDaFatura(tx: Transacao, faturaId: string) {
  const [j] = await tx
    .select(COLUNAS_OP)
    .from(jobs)
    .where(and(eq(jobs.tipo, 'saas.fatura'), sql`${jobs.payload} ->> 'faturaId' = ${faturaId}`))
    .orderBy(desc(jobs.criadoEm))
    .limit(1);
  return j ?? null;
}

export const handlersSuperAssinaturas: Handlers = {
  async superAssinaturaCriar(ctx) {
    const { id } = ctx.params;
    // O cliente do Asaas recebe o e-mail do síndico, como na contratação pelo próprio síndico.
    const [sindico] = await sindicosDe(ctx.tx, id);
    if (!sindico) throw falha('estado_invalido', 'O condomínio ainda não tem síndico com conta.');
    const marca = `op:${ctx.corpo.chave}`;
    const [ja] = await ctx.tx.select(COLUNAS_OP).from(jobs).where(eq(jobs.chaveUnica, marca));
    if (ja) return respostaOp(ja);
    const { pedido } = await pedirContratacao(
      ctx.tx,
      ctx.deps.config,
      id,
      ctx.corpo.formaPagamento,
      sindico.id,
      ctx.agora,
    );
    if (pedido)
      await auditarSuper(ctx, 'assinatura_pedida', 'assinatura_saas', id, {
        condominioId: id,
        depois: { ...pedido, motivo: ctx.corpo.motivo },
      });
    const [j] = await ctx.tx
      .select(COLUNAS_OP)
      .from(jobs)
      .where(eq(jobs.chaveUnica, `saas.contratar:${id}`));
    // Marca a chave para a tela repetir sem pedir outra (o job real tem a chave do condomínio).
    await ctx.tx
      .insert(estadoPlataforma)
      .values({ chave: marca, valor: { jobId: j!.id } })
      .onConflictDoNothing();
    return respostaOp(j!);
  },

  async superAssinaturaAlterar(ctx) {
    const { id } = ctx.params;
    const { formaPagamento, proximoVencimento, motivo, chave } = ctx.corpo;
    await exigirVinculada(ctx.tx, id);
    if (proximoVencimento && proximoVencimento <= diaEmSaoPaulo(ctx.agora))
      throw falha('validacao', 'O próximo vencimento precisa ser depois de hoje.', {
        proximoVencimento: 'Use uma data futura.',
      });
    const op = await operacao(
      ctx.tx,
      {
        tipo: 'saas.alterar',
        chave,
        condominioId: id,
        payload: {
          acao: 'alterar',
          faturaId: null,
          formaPagamento: formaPagamento ?? null,
          proximoVencimento: proximoVencimento ?? null,
          usuarioId: ctx.usuario.id,
        },
      },
      ctx.agora,
    );
    await auditarSuper(ctx, 'assinatura_alteracao_pedida', 'assinatura_saas', id, {
      condominioId: id,
      depois: { formaPagamento, proximoVencimento, motivo },
    });
    return op;
  },

  async superAssinaturaSincronizar(ctx) {
    const { id } = ctx.params;
    const [a] = await ctx.tx
      .select({ v: assinaturasSaas.asaasAssinaturaId })
      .from(assinaturasSaas)
      .where(eq(assinaturasSaas.condominioId, id));
    if (!a?.v) throw falha('estado_invalido', 'Este cliente não tem assinatura no Asaas.');
    // Mesma chave da agenda: se já houver uma consulta andando, é ela que vale.
    await ctx.tx
      .insert(jobs)
      .values({
        tipo: 'saas.sincronizar',
        condominioId: id,
        payload: { condominioId: id },
        chaveUnica: `saas.sincronizar:${id}`,
        executarEm: ctx.agora,
      })
      .onConflictDoUpdate({
        target: jobs.chaveUnica,
        set: {
          status: 'pendente',
          payload: sql`excluded.payload`,
          executarEm: ctx.agora,
          tentativas: 0,
          bloqueadoAte: null,
          ultimoErro: null,
          atualizadoEm: ctx.agora,
        },
        setWhere: inArray(jobs.status, ['concluido', 'morto']),
      });
    const [j] = await ctx.tx
      .select(COLUNAS_OP)
      .from(jobs)
      .where(eq(jobs.chaveUnica, `saas.sincronizar:${id}`));
    return respostaOp(j!);
  },

  async superPendencias(ctx) {
    const itens: SaidaHandler<'superPendencias'>['itens'] = [];
    const mortos = await ctx.tx
      .select({ j: jobs, nome: condominios.nomeFantasia })
      .from(jobs)
      .leftJoin(condominios, eq(condominios.id, jobs.condominioId))
      .where(and(eq(jobs.status, 'morto'), like(jobs.tipo, 'saas.%')))
      .orderBy(desc(jobs.atualizadoEm))
      .limit(100);
    for (const { j, nome } of mortos) {
      const iniciada = !!(j.payload as { criacaoIniciada?: boolean }).criacaoIniciada;
      const tipo =
        j.tipo === 'saas.contratar' && iniciada
          ? 'criacao_sem_resposta'
          : j.tipo === 'saas.evento'
            ? 'evento_morto'
            : 'falha_asaas';
      itens.push({
        tipo,
        condominioId: j.condominioId,
        condominioNome: nome,
        texto:
          tipo === 'criacao_sem_resposta'
            ? 'A criação da assinatura ficou sem resposta. Reprocessar consulta o Asaas e vincula a que existir, sem criar outra.'
            : tipo === 'evento_morto'
              ? `Evento do Asaas não processado: ${j.ultimoErro ?? 'sem detalhe'}. Reprocessar consulta o Asaas de novo.`
              : `${j.tipo}: ${j.ultimoErro ?? 'falha'}. Reprocessar confere o Asaas antes de repetir.`,
        jobId: j.id,
        desde: j.atualizadoEm.toISOString(),
      });
    }
    const atual = await ambienteAtual(ctx.tx);
    if (atual) {
      const outro = await ctx.tx
        .select({
          id: assinaturasSaas.condominioId,
          nome: condominios.nomeFantasia,
          amb: assinaturasSaas.asaasAmbiente,
          em: assinaturasSaas.atualizadoEm,
        })
        .from(assinaturasSaas)
        .innerJoin(condominios, eq(condominios.id, assinaturasSaas.condominioId))
        .where(
          and(
            isNotNull(assinaturasSaas.asaasAssinaturaId),
            isNotNull(assinaturasSaas.asaasAmbiente),
            ne(assinaturasSaas.asaasAmbiente, atual),
          ),
        );
      for (const o of outro)
        itens.push({
          tipo: 'ambiente_divergente',
          condominioId: o.id,
          condominioNome: o.nome,
          texto: `Assinatura criada no ambiente ${o.amb} do Asaas, mas o Kondify usa ${atual}. As operações dela estão bloqueadas.`,
          jobId: null,
          desde: o.em.toISOString(),
        });
    }
    for (const v of await valoresDesatualizados(ctx.tx, ctx.deps.config, ctx.agora))
      itens.push({
        tipo: 'valor_desatualizado',
        condominioId: v.condominioId,
        condominioNome: v.nome,
        texto: `O Asaas cobra ${v.valor} centavos e o preço atual daria ${v.calculado}. A troca do valor pela API não está confirmada na documentação do Asaas: ajuste no painel do Asaas ou cancele e contrate de novo.`,
        jobId: null,
        desde: v.desde.toISOString(),
      });
    return { itens };
  },

  async superFaturas(ctx) {
    const { cursor, limite } = ctx.query;
    const filtros = filtrosFaturas(ctx.query);
    const [tot] = await ctx.tx
      .select({
        n: sql<number>`count(*)::int`,
        v: sql<string>`coalesce(sum(${faturasSaas.valorCentavos}), 0)::text`,
      })
      .from(faturasSaas)
      .where(and(...filtros));
    if (cursor) filtros.push(lt(faturasSaas.id, lerCursor(Uuid, cursor)));
    const linhas = await ctx.tx
      .select({ f: faturasSaas, nome: condominios.nomeFantasia })
      .from(faturasSaas)
      .innerJoin(condominios, eq(condominios.id, faturasSaas.condominioId))
      .where(and(...filtros))
      .orderBy(desc(faturasSaas.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    return {
      itens: pagina.map(({ f, nome }) => respostaFatura(f, nome)),
      proximoCursor: linhas.length > limite ? criarCursor(pagina.at(-1)!.f.id) : null,
      totais: { quantidade: tot!.n, valorCentavos: Number(tot!.v) },
    };
  },

  async superFaturasCsv(ctx) {
    const linhas = await ctx.tx
      .select({ f: faturasSaas, nome: condominios.nomeFantasia })
      .from(faturasSaas)
      .innerJoin(condominios, eq(condominios.id, faturasSaas.condominioId))
      .where(and(...filtrosFaturas(ctx.query)))
      .orderBy(desc(faturasSaas.vencimento))
      .limit(5000);
    await auditarSuper(ctx, 'faturas_exportadas', 'fatura_saas', 'csv', {
      depois: { linhas: linhas.length },
    });
    return {
      nome: `faturas-${diaEmSaoPaulo(ctx.agora)}.csv`,
      conteudo: montarCsv(
        ['Cliente', 'Competência', 'Vencimento', 'Valor (R$)', 'Situação', 'Pago em'],
        linhas.map(({ f, nome }) => [
          nome,
          f.competencia,
          f.vencimento,
          `${Math.trunc(f.valorCentavos / 100)},${String(f.valorCentavos % 100).padStart(2, '0')}`,
          f.status,
          f.pagoEm ? diaEmSaoPaulo(f.pagoEm) : '',
        ]),
      ),
    };
  },

  async superFatura(ctx) {
    const { f, nome, forma } = await lerFatura(ctx.tx, ctx.params.id);
    const aberta = ABERTA.includes(f.status);
    const op = await operacaoDaFatura(ctx.tx, f.id);
    return {
      ...respostaFatura(f, nome),
      formaPagamento: forma as SaidaHandler<'superFatura'>['formaPagamento'],
      pixCopiaECola: aberta ? f.pixCopiaCola : null,
      urlBoleto: aberta ? f.urlBoleto : null,
      operacao: op ? respostaOp(op) : null,
    };
  },

  async superFaturaAcao(ctx) {
    const e = ctx.corpo;
    const { f, nome, forma } = await lerFatura(ctx.tx, ctx.params.id);
    await ctx.tx
      .select({ id: faturasSaas.id })
      .from(faturasSaas)
      .where(eq(faturasSaas.id, f.id))
      .for('no key update');
    const aberta = ABERTA.includes(f.status);
    if (e.acao === 'reenviar_email') {
      if (!aberta) throw falha('estado_invalido', 'Só uma fatura em aberto pode ser reenviada.');
      if (!(await sindicosDe(ctx.tx, f.condominioId)).length)
        throw falha(
          'estado_invalido',
          'O condomínio não tem síndico com conta para receber a fatura.',
        );
      await avisarSindicos(
        ctx.tx,
        ctx.deps.config,
        {
          condominioId: f.condominioId,
          condominio: nome,
          tipo: 'fatura_reenviada',
          chave: `reenvio:${e.chave}`,
          montar: (b) =>
            emailsSindico.faturaDisponivel({
              ...b,
              valorCentavos: f.valorCentavos,
              vencimento: f.vencimento,
            }),
        },
        ctx.agora,
      );
      await auditarSuper(ctx, 'fatura_reenviada', 'fatura_saas', f.id, {
        condominioId: f.condominioId,
        depois: { motivo: e.motivo },
      });
      const [j] = await ctx.tx
        .select(COLUNAS_OP)
        .from(jobs)
        .where(and(eq(jobs.tipo, 'plataforma.email'), eq(jobs.condominioId, f.condominioId)))
        .orderBy(desc(jobs.criadoEm))
        .limit(1);
      if (!j)
        throw falha(
          'estado_invalido',
          'O condomínio não tem síndico com conta para receber a fatura.',
        );
      return respostaOp(j);
    }
    const [repetida] = await ctx.tx
      .select(COLUNAS_OP)
      .from(jobs)
      .where(eq(jobs.chaveUnica, `op:${e.chave}`));
    if (repetida)
      return operacao(
        ctx.tx,
        {
          tipo: 'saas.fatura',
          chave: e.chave,
          condominioId: f.condominioId,
          payload: { acao: e.acao, faturaId: f.id },
        },
        ctx.agora,
      );
    await exigirVinculada(ctx.tx, f.condominioId);
    const anterior = await operacaoDaFatura(ctx.tx, f.id);
    // Uma operação andando, ou parada sem decisão, trava outra: nunca repetir às cegas.
    if (anterior && (ANDANDO.includes(anterior.status) || anterior.status === 'morto'))
      throw falha(
        'conflito',
        anterior.status === 'morto'
          ? 'A última operação desta fatura parou sem resposta certa. Resolva em Pendências antes de pedir outra.'
          : 'Já há uma operação desta fatura em processamento.',
      );
    if (e.acao === 'estornar') {
      if (f.status !== 'paga')
        throw falha('estado_invalido', 'Só uma fatura paga pode ser estornada.');
      if (forma !== 'pix')
        throw falha(
          'estado_invalido',
          'O Asaas só estorna pela API cobranças pagas com Pix ou cartão. Para boleto, devolva pelo painel do Asaas.',
        );
    } else if (!aberta) throw falha('estado_invalido', 'Esta ação vale só para fatura em aberto.');
    if (e.acao === 'prorrogar' && e.vencimento <= diaEmSaoPaulo(ctx.agora))
      throw falha('validacao', 'O novo vencimento precisa ser depois de hoje.', {
        vencimento: 'Use uma data futura.',
      });
    if (e.acao === 'receber_dinheiro' && e.pagoEm > diaEmSaoPaulo(ctx.agora))
      throw falha('validacao', 'A data do pagamento não pode ser futura.', {
        pagoEm: 'Use hoje ou antes.',
      });
    const op = await operacao(
      ctx.tx,
      {
        tipo: 'saas.fatura',
        chave: e.chave,
        condominioId: f.condominioId,
        payload: {
          acao: e.acao,
          faturaId: f.id,
          ...(e.acao === 'prorrogar' && { vencimento: e.vencimento }),
          ...(e.acao === 'receber_dinheiro' && { pagoEm: e.pagoEm }),
          usuarioId: ctx.usuario.id,
        },
      },
      ctx.agora,
    );
    await auditarSuper(ctx, `fatura_${e.acao}_pedida`, 'fatura_saas', f.id, {
      condominioId: f.condominioId,
      depois: { ...e, chave: undefined },
    });
    return op;
  },

  async superOperacao(ctx) {
    const [j] = await ctx.tx
      .select(COLUNAS_OP)
      .from(jobs)
      .where(
        and(
          eq(jobs.id, ctx.params.id),
          or(like(jobs.tipo, 'saas.%'), eq(jobs.tipo, 'plataforma.email')),
        ),
      );
    if (!j) throw falha('nao_encontrado');
    return respostaOp(j);
  },
};

// Eventos não processados contam nas pendências da tela do Asaas.
export const eventosPendentes = (tx: Transacao) =>
  tx.$count(webhookAsaasEventos, sql`${webhookAsaasEventos.processadoEm} is null`);
