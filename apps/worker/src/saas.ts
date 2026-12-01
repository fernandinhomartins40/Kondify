/**
 * Assinatura do SaaS (PRD §15): contratação, cancelamento, faturas e situação.
 *
 * - O evento do webhook só avisa que algo mudou. Faturas e situação saem sempre do que o Asaas
 *   responde agora, então ordem e repetição dos eventos não importam.
 * - Nenhuma chamada ao Asaas roda com transação aberta.
 * - A referência fixa por condomínio permite achar a assinatura criada numa resposta perdida.
 */
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados, type Transacao } from '@kondify/db';
import { auditar } from '@kondify/financeiro/auditoria';
import { diaEmSaoPaulo, diasEntre, somarDias, type Dia } from '@kondify/shared';
import { emailsSindico } from '@kondify/shared/emails';
import { ErroEnvio } from './envio.js';
import { alertarSuperadmins, avisarSindicos } from './plataformaEmail.js';
import {
  ErroJob,
  type ContextoJob,
  type HandlerJob,
  type HandlersFila,
  type JobFila,
} from './fila.js';
import type { Log } from './log.js';
import { criarHandlersPainel } from './saasPainel.js';
import {
  ErroAsaas,
  type AssinaturaAsaas,
  type ClienteAsaas,
  type CobrancaAsaas,
} from './saasAsaas.js';

const {
  assinaturasSaas,
  condominios,
  estadoPlataforma,
  faturasSaas,
  jobs,
  usuarios,
  webhookAsaasEventos,
} = schema;

/** Prazo para pagar a primeira fatura. */
const DIAS_PRIMEIRO_VENCIMENTO = 3;
const DIAS_INADIMPLENTE = 15;
const DIAS_SUSPENSA = 45;
const ESPERA_MS = 60_000;
const ABERTAS = ['pendente', 'vencida'];
const EM_ANDAMENTO = ['pendente', 'executando', 'falhou'];
/** Da melhor para a pior. */
const GRAVIDADE = ['ativa', 'inadimplente', 'suspensa', 'cancelada'];
const pior = (a: string, b: string) => (GRAVIDADE.indexOf(a) > GRAVIDADE.indexOf(b) ? a : b);

export const referenciaDe = (condominioId: string) => `kondify:${condominioId}`;

export interface DepsSaas {
  db: BancoDados;
  asaas: ClienteAsaas;
  /** Endereço do site, para os e-mails (A14). */
  appUrl?: string;
}
const SITE = 'https://www.kondify.com.br';

const LIMITA = ['inadimplente', 'suspensa', 'cancelada'];

/** E-mails da mudança de situação (A14), na mesma transação. */
async function avisarSituacao(
  tx: Transacao,
  appUrl: string,
  condominioId: string,
  de: string,
  para: string,
  agora: Date,
): Promise<void> {
  const montar =
    para === 'suspensa'
      ? emailsSindico.suspenso
      : para === 'inadimplente'
        ? emailsSindico.acessoLimitado
        : para === 'cancelada'
          ? emailsSindico.assinaturaCancelada
          : LIMITA.includes(de)
            ? emailsSindico.restabelecido
            : null;
  if (montar)
    await avisarSindicos(
      tx,
      appUrl,
      {
        condominioId,
        tipo: `situacao_${para}`,
        chave: `situacao:${condominioId}:${para}:${agora.getTime()}`,
        montar,
      },
      agora,
    );
  if (para === 'cancelada' || para === 'inadimplente') {
    const [c] = await tx
      .select({ nome: condominios.nomeFantasia })
      .from(condominios)
      .where(eq(condominios.id, condominioId));
    await alertarSuperadmins(
      tx,
      appUrl,
      {
        categoria: para === 'cancelada' ? 'cancelamento' : 'inadimplencia',
        chave: condominioId,
        titulo: para === 'cancelada' ? 'Assinatura cancelada' : 'Cliente inadimplente',
        texto: `${c?.nome ?? 'Um cliente'}: a assinatura passou para "${para}".`,
        caminho: `/super/clientes/${condominioId}`,
      },
      agora,
    );
  }
}

/** Situação pelo atraso: até 15 dias, `ativa`; até 45, `inadimplente`; depois, `suspensa`. */
export function situacaoPorAtraso(vencimento: Dia, hoje: Dia) {
  const atraso = diasEntre(vencimento, hoje);
  return atraso > DIAS_SUSPENSA
    ? 'suspensa'
    : atraso > DIAS_INADIMPLENTE
      ? 'inadimplente'
      : 'ativa';
}

export const STATUS_FATURA: Record<string, 'pendente' | 'vencida' | 'paga' | 'estornada'> = {
  PENDING: 'pendente',
  AWAITING_RISK_ANALYSIS: 'pendente',
  OVERDUE: 'vencida',
  DUNNING_REQUESTED: 'vencida',
  CONFIRMED: 'paga',
  RECEIVED: 'paga',
  RECEIVED_IN_CASH: 'paga',
  DUNNING_RECEIVED: 'paga',
  REFUND_REQUESTED: 'estornada',
  REFUND_IN_PROGRESS: 'estornada',
  REFUNDED: 'estornada',
  CHARGEBACK_REQUESTED: 'estornada',
  CHARGEBACK_DISPUTE: 'estornada',
  AWAITING_CHARGEBACK_REVERSAL: 'estornada',
};

async function mudarSituacao(
  tx: Transacao,
  condominioId: string,
  de: string,
  para: string,
  agora: Date,
  appUrl = SITE,
): Promise<boolean> {
  const [mudou] = await tx
    .update(condominios)
    .set({ statusAssinatura: para, atualizadoEm: agora })
    .where(and(eq(condominios.id, condominioId), eq(condominios.statusAssinatura, de)))
    .returning({ id: condominios.id });
  if (!mudou) return false;
  await tx
    .update(assinaturasSaas)
    .set({ status: para, atualizadoEm: agora })
    .where(eq(assinaturasSaas.condominioId, condominioId));
  await auditar(
    tx,
    {
      condominioId,
      usuarioId: null,
      acao: 'saas.situacao',
      entidade: 'assinatura_saas',
      entidadeId: condominioId,
      antes: { status: de },
      depois: { status: para },
    },
    agora,
  );
  await avisarSituacao(tx, appUrl, condominioId, de, para, agora);
  return true;
}

async function lerSituacao(tx: Transacao, condominioId: string): Promise<string> {
  const [c] = await tx
    .select({ status: condominios.statusAssinatura })
    .from(condominios)
    .where(eq(condominios.id, condominioId))
    .for('no key update');
  return c!.status;
}

type JobUnico = 'saas.contratar' | 'saas.cancelar';

async function lerJobUnico(tx: Transacao, tipo: JobUnico, condominioId: string) {
  const [j] = await tx
    .select({ id: jobs.id, status: jobs.status, payload: jobs.payload })
    .from(jobs)
    .where(eq(jobs.chaveUnica, `${tipo}:${condominioId}`));
  return j;
}

/** Inclui o que parou no dead-letter: ele vale até o superadmin reprocessar. */
async function cancelamentoPedido(tx: Transacao, condominioId: string): Promise<boolean> {
  const j = await lerJobUnico(tx, 'saas.cancelar', condominioId);
  return !!j && j.status !== 'concluido';
}

function condominioDo(job: JobFila): string {
  if (!job.condominioId) throw new ErroJob('job sem condomínio', { definitivo: true });
  return job.condominioId;
}

/* -------------------------------------------------------------- contratação */

async function contratar(d: DepsSaas, job: JobFila, ctx: ContextoJob): Promise<void> {
  const condominioId = condominioDo(job);
  const { forma, valorCentavos, usuarioId } = job.payload;
  if (
    (forma !== 'pix' && forma !== 'boleto') ||
    typeof valorCentavos !== 'number' ||
    !Number.isSafeInteger(valorCentavos) ||
    valorCentavos <= 0 ||
    typeof usuarioId !== 'string'
  )
    throw new ErroJob('pedido de contratação inválido', { definitivo: true });

  const lido = await comPlataforma(d.db, async (tx) => {
    await tx.insert(assinaturasSaas).values({ condominioId }).onConflictDoNothing();
    const [r] = await tx
      .select({ c: condominios, a: assinaturasSaas })
      .from(condominios)
      .innerJoin(assinaturasSaas, eq(assinaturasSaas.condominioId, condominios.id))
      .where(eq(condominios.id, condominioId));
    const [u] = await tx
      .select({ email: usuarios.email })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId));
    return { ...r!, email: u?.email, cancelar: await cancelamentoPedido(tx, condominioId) };
  });
  if (lido.a.asaasAssinaturaId) return;
  // Depois de iniciada a criação, ela é achada e vinculada, e o cancelamento a remove.
  if (lido.cancelar && !job.payload.criacaoIniciada) return;
  const referencia = referenciaDe(condominioId);
  const hoje = diaEmSaoPaulo(ctx.agora);

  const existentes = await d.asaas.buscarAssinaturas(referencia);
  if (existentes.length > 1)
    throw new ErroJob('há mais de uma assinatura no Asaas: resolva no painel', {
      definitivo: true,
    });
  let remota = existentes[0];
  let vencimento = remota?.proximoVencimento ?? null;
  if (!remota) {
    // A criação anterior ficou sem resposta. Criar de novo poderia cobrar em dobro.
    if (job.payload.criacaoIniciada)
      throw new ErroJob('criação sem resposta: a assinatura ainda não aparece no Asaas');
    if (!lido.email) throw new ErroJob('quem contratou não tem conta', { definitivo: true });
    const clienteId =
      lido.a.asaasClienteId ??
      (await d.asaas.buscarCliente(referencia)) ??
      (await d.asaas.criarCliente({
        nome: lido.c.razaoSocial,
        cnpj: lido.c.cnpj,
        email: lido.email,
        referencia,
      }));
    await comPlataforma(d.db, (tx) =>
      tx
        .update(assinaturasSaas)
        .set({ asaasClienteId: clienteId, atualizadoEm: ctx.agora })
        .where(eq(assinaturasSaas.id, lido.a.id)),
    );
    const { statusAssinatura: status, pilotoAte } = lido.c;
    vencimento = somarDias(hoje, DIAS_PRIMEIRO_VENCIMENTO);
    // A cobrança começa depois do piloto.
    if (status === 'piloto' && pilotoAte && pilotoAte >= vencimento)
      vencimento = somarDias(pilotoAte, 1);
    await ctx.gravarPayload({ ...job.payload, criacaoIniciada: true });
    try {
      remota = await d.asaas.criarAssinatura({
        clienteId,
        forma,
        valorCentavos,
        vencimento,
        referencia,
      });
    } catch (e) {
      // Recusa certa: nada foi criado, e a próxima tentativa pode criar.
      if (e instanceof ErroEnvio && !e.incerto) await ctx.gravarPayload(job.payload);
      throw e;
    }
  }
  if (
    remota.referencia !== referencia ||
    remota.valorCentavos !== valorCentavos ||
    !remota.forma ||
    !remota.mensal ||
    !remota.ativa ||
    remota.removida ||
    !vencimento
  )
    throw new ErroJob('a assinatura no Asaas não confere com o pedido: resolva no painel', {
      definitivo: true,
    });

  const { id, forma: formaPagamento } = remota;
  await comPlataforma(d.db, async (tx) => {
    const status = await lerSituacao(tx, condominioId);
    await tx
      .update(assinaturasSaas)
      .set({
        asaasAssinaturaId: id,
        asaasAmbiente: d.asaas.ambiente,
        formaPagamento,
        valorCentavos,
        proximoVencimento: vencimento,
        atualizadoEm: ctx.agora,
      })
      .where(eq(assinaturasSaas.id, lido.a.id));
    // Quem já estava bloqueado só volta depois que o Asaas confirmar um pagamento.
    if (status === 'piloto')
      await mudarSituacao(tx, condominioId, status, 'ativa', ctx.agora, d.appUrl);
    await avisarSindicos(
      tx,
      d.appUrl ?? SITE,
      {
        condominioId,
        tipo: 'assinatura_criada',
        chave: `assinatura_criada:${id}`,
        montar: (b) =>
          emailsSindico.assinaturaCriada({
            ...b,
            valorCentavos,
            forma: formaPagamento!,
            vencimento: vencimento!,
          }),
      },
      ctx.agora,
    );
    await auditar(
      tx,
      {
        condominioId,
        usuarioId,
        acao: 'saas.contratada',
        entidade: 'assinatura_saas',
        entidadeId: lido.a.id,
        depois: { forma: formaPagamento, valorCentavos, vencimento },
      },
      ctx.agora,
    );
    // Sem chave única: uma sincronização em andamento ainda não conhece esta assinatura.
    await tx.insert(jobs).values({
      tipo: 'saas.sincronizar',
      condominioId,
      payload: { condominioId },
      executarEm: ctx.agora,
    });
  });
}

/* ------------------------------------------------------------ sincronização */

/** Pedido da agenda: se já houver um em andamento, o da próxima hora resolve. */
async function enfileirarSincronizacao(tx: Transacao, ids: string[], agora: Date) {
  if (!ids.length) return;
  await tx
    .insert(jobs)
    .values(
      ids.map((condominioId) => ({
        tipo: 'saas.sincronizar',
        condominioId,
        // Preenchido para o /super poder reprocessar: payload vazio é recusado lá.
        payload: { condominioId },
        chaveUnica: `saas.sincronizar:${condominioId}`,
        executarEm: agora,
      })),
    )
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
}

/** Muda a cada gravação da linha: mostra se outra sincronização gravou durante a consulta. */
const versao = sql<string>`${assinaturasSaas}.xmin::text`;

/** Lê tudo no Asaas e só depois grava, numa transação só. */
async function sincronizar(d: DepsSaas, condominioId: string, agora: Date): Promise<void> {
  const inicio = await comPlataforma(d.db, async (tx) => {
    const [linha] = await tx
      .select({ a: assinaturasSaas, versao })
      .from(assinaturasSaas)
      .where(eq(assinaturasSaas.condominioId, condominioId));
    const a = linha?.a;
    if (!a?.asaasAssinaturaId) return null;
    const faturas = await tx.select().from(faturasSaas).where(eq(faturasSaas.assinaturaId, a.id));
    return { a, versao: linha!.versao, assinaturaId: a.asaasAssinaturaId, faturas };
  });
  if (!inicio) return;
  const { a, assinaturaId, faturas } = inicio;
  // Vínculo de outro ambiente: os ids não existem neste. Nada é consultado nem mudado.
  if (a.asaasAmbiente && a.asaasAmbiente !== d.asaas.ambiente)
    throw new ErroJob(
      `assinatura criada no ambiente ${a.asaasAmbiente}, mas o Asaas configurado é ${d.asaas.ambiente}`,
      { definitivo: true },
    );

  const remota = await d.asaas.obterAssinatura(assinaturaId);
  if (remota.id !== assinaturaId || remota.referencia !== referenciaDe(condominioId))
    throw new ErroJob('a assinatura no Asaas é de outra referência', { definitivo: true });
  const cobrancas = new Map<string, CobrancaAsaas | null>();
  for (const c of await d.asaas.listarCobrancas(assinaturaId)) cobrancas.set(c.id, c);
  // Cobrança removida pode sumir da lista: confere uma a uma as que continuam abertas aqui.
  for (const f of faturas)
    if (ABERTAS.includes(f.status) && !cobrancas.has(f.asaasCobrancaId))
      cobrancas.set(f.asaasCobrancaId, await d.asaas.obterCobranca(f.asaasCobrancaId));

  const pix = new Map<string, string>();
  for (const c of cobrancas.values()) {
    if (!c || c.removida || remota.forma !== 'pix') continue;
    if (!ABERTAS.includes(STATUS_FATURA[c.status] ?? '')) continue;
    if (faturas.some((f) => f.asaasCobrancaId === c.id && f.pixCopiaCola)) continue;
    // Sem o código agora, a próxima rodada tenta de novo: a situação não pode esperar por ele.
    const codigo = await d.asaas.pixCopiaECola(c.id).catch(() => null);
    if (codigo) pix.set(c.id, codigo);
  }

  const divergentes = await comPlataforma(d.db, (tx) =>
    gravarFaturas(
      tx,
      { ...a, asaasAssinaturaId: assinaturaId, versao: inicio.versao },
      remota,
      cobrancas,
      pix,
      agora,
      { appUrl: d.appUrl ?? SITE, ambiente: d.asaas.ambiente },
    ),
  );
  // Vai para o dead-letter, visível no /super. A fatura divergente não libera o acesso.
  if (divergentes)
    throw new ErroJob(`${divergentes} cobrança(s) do Asaas com valor divergente`, {
      definitivo: true,
    });
}

async function gravarFaturas(
  tx: Transacao,
  a: typeof assinaturasSaas.$inferSelect & { asaasAssinaturaId: string; versao: string },
  remota: AssinaturaAsaas,
  cobrancas: Map<string, CobrancaAsaas | null>,
  pix: Map<string, string>,
  agora: Date,
  opcoes: { appUrl: string; ambiente: string } = { appUrl: SITE, ambiente: '' },
): Promise<number> {
  const { condominioId } = a;
  const { appUrl } = opcoes;
  const avisar = (
    tipo: string,
    f: { id: string; valorCentavos: number; vencimento: string },
    montar: typeof emailsSindico.faturaDisponivel,
  ) =>
    avisarSindicos(
      tx,
      appUrl,
      {
        condominioId,
        tipo,
        chave: `${tipo}:${f.id}`,
        montar: (b) => montar({ ...b, valorCentavos: f.valorCentavos, vencimento: f.vencimento }),
      },
      agora,
    );
  const status = await lerSituacao(tx, condominioId);
  const [atual] = await tx
    .select({ versao })
    .from(assinaturasSaas)
    .where(eq(assinaturasSaas.id, a.id))
    .for('update');
  // Gravar o que foi lido antes poderia apagar uma atualização mais nova: consulta de novo.
  if (atual?.versao !== a.versao)
    throw new ErroJob('a assinatura mudou durante a consulta: será consultada de novo');

  const locais = new Map(
    (await tx.select().from(faturasSaas).where(eq(faturasSaas.assinaturaId, a.id))).map((f) => [
      f.asaasCobrancaId,
      f,
    ]),
  );
  let divergentes = 0;
  let pagou = false;
  let estornou = false;
  // Pedido de cancelamento em andamento: o pagamento é registrado, mas não reativa.
  const cancelando = await cancelamentoPedido(tx, condominioId);
  for (const [cobrancaId, c] of cobrancas) {
    const local = locais.get(cobrancaId);
    if (!c || c.removida) {
      if (local && ABERTAS.includes(local.status))
        await tx
          .update(faturasSaas)
          .set({ status: 'cancelada' })
          .where(eq(faturasSaas.id, local.id));
      continue;
    }
    const novo = STATUS_FATURA[c.status];
    // Situação desconhecida não muda nada.
    if (!novo || !c.vencimento) continue;
    const esperado = local?.valorCentavos ?? a.valorCentavos;
    const confere =
      c.assinatura === a.asaasAssinaturaId && c.valorCentavos === esperado && !c.valorDiferente;
    // Estorno vale mesmo com valor diferente: ele só restringe.
    if (!confere && !(local && novo === 'estornada')) {
      divergentes++;
      continue;
    }
    if (novo !== local?.status) {
      if (novo === 'paga') pagou = true;
      if (novo === 'estornada') estornou = true;
      const f = { id: cobrancaId, valorCentavos: esperado, vencimento: c.vencimento };
      // Um e-mail por cobrança e situação (chave única): repetir a consulta não reenvia.
      if (novo === 'pendente' && !local)
        await avisar('fatura_disponivel', f, emailsSindico.faturaDisponivel);
      if (novo === 'vencida')
        await avisar('fatura_vencida', f, (b) =>
          emailsSindico.faturaVencida({ ...b, toleranciaDias: DIAS_INADIMPLENTE }),
        );
      if (novo === 'paga') {
        await avisar('pagamento_confirmado', f, emailsSindico.pagamentoConfirmado);
        await alertarSuperadmins(
          tx,
          appUrl,
          {
            categoria: 'pagamento_confirmado',
            chave: 'pagamentos',
            titulo: 'Pagamento confirmado',
            texto: 'Há pagamentos de assinatura confirmados hoje. Veja em Pagamentos.',
            caminho: '/super/pagamentos?status=paga',
          },
          agora,
        );
      }
      if (novo === 'estornada') await avisar('estorno', f, emailsSindico.estorno);
    }
    const dados = {
      vencimento: c.vencimento,
      status: novo,
      urlBoleto: c.urlBoleto,
      pagoEm:
        novo !== 'paga'
          ? (local?.pagoEm ?? null)
          : (local?.pagoEm ?? (c.pagaEm ? new Date(`${c.pagaEm}T12:00:00-03:00`) : agora)),
      ...(pix.has(cobrancaId) && { pixCopiaCola: pix.get(cobrancaId)! }),
    };
    if (local) await tx.update(faturasSaas).set(dados).where(eq(faturasSaas.id, local.id));
    else
      await tx.insert(faturasSaas).values({
        ...dados,
        condominioId,
        assinaturaId: a.id,
        asaasCobrancaId: cobrancaId,
        competencia: c.vencimento.slice(0, 7),
        valorCentavos: esperado,
        criadoEm: agora,
      });
  }

  if (remota.removida) {
    await desvincular(tx, a.id, agora);
    if (status !== 'cancelada')
      await mudarSituacao(tx, condominioId, status, 'cancelada', agora, appUrl);
    return divergentes;
  }

  const [aberta] = await tx
    .select({ vencimento: sql<Dia | null>`min(${faturasSaas.vencimento})::text` })
    .from(faturasSaas)
    .where(and(eq(faturasSaas.assinaturaId, a.id), inArray(faturasSaas.status, ABERTAS)));
  // Cobrança divergente não é fatura: sem outra aberta, o vencimento conhecido continua valendo.
  const proximo =
    aberta?.vencimento ?? (divergentes ? null : remota.proximoVencimento) ?? a.proximoVencimento;
  await tx
    .update(assinaturasSaas)
    .set({
      proximoVencimento: proximo,
      formaPagamento: remota.forma ?? a.formaPagamento,
      // Vínculo anterior à A14: registra o ambiente em que ele existe.
      ...(!a.asaasAmbiente && opcoes.ambiente && { asaasAmbiente: opcoes.ambiente }),
      atualizadoEm: agora,
    })
    .where(eq(assinaturasSaas.id, a.id));
  if (status === 'piloto' || cancelando || !proximo || !(pagou || estornou)) return divergentes;

  // Todas as faturas contam, não só as que mudaram agora: o estorno de uma antiga não afeta a
  // mais nova paga, e um pagamento não esconde outra vencida nem o estorno da mais nova.
  const porAtraso = situacaoPorAtraso(proximo, diaEmSaoPaulo(agora));
  const [ultima] = await tx
    .select({ status: faturasSaas.status })
    .from(faturasSaas)
    .where(
      and(eq(faturasSaas.assinaturaId, a.id), inArray(faturasSaas.status, ['paga', 'estornada'])),
    )
    // No mesmo vencimento, 'estornada' vem antes de 'paga'.
    .orderBy(desc(faturasSaas.vencimento), asc(faturasSaas.status))
    .limit(1);
  // Só um pagamento conferido tira do bloqueio; o resto só piora a situação.
  const para =
    ultima?.status === 'estornada'
      ? pior(pior(status, porAtraso), 'inadimplente')
      : pagou
        ? porAtraso
        : pior(status, porAtraso);
  if (para !== status) await mudarSituacao(tx, condominioId, status, para, agora, appUrl);
  return divergentes;
}

/* ------------------------------------------------------------- cancelamento */

const desvincular = (tx: Transacao, id: string, agora: Date) =>
  tx
    .update(assinaturasSaas)
    .set({ asaasAssinaturaId: null, proximoVencimento: null, atualizadoEm: agora })
    .where(eq(assinaturasSaas.id, id));

async function cancelar(
  d: DepsSaas,
  job: JobFila,
  ctx: ContextoJob,
): Promise<{ adiarPara: Date } | void> {
  const condominioId = condominioDo(job);
  const { a, esperar } = await comPlataforma(d.db, async (tx) => {
    // Contratação que ainda não chegou ao Asaas é desfeita; a iniciada precisa terminar antes.
    await tx
      .update(jobs)
      .set({ status: 'concluido', payload: {}, atualizadoEm: ctx.agora })
      .where(
        and(
          eq(jobs.chaveUnica, `saas.contratar:${condominioId}`),
          inArray(jobs.status, ['pendente', 'falhou']),
          sql`not (${jobs.payload} ? 'criacaoIniciada')`,
        ),
      );
    const contratacao = await lerJobUnico(tx, 'saas.contratar', condominioId);
    const [r] = await tx
      .select({ a: assinaturasSaas })
      .from(assinaturasSaas)
      .innerJoin(condominios, eq(condominios.id, assinaturasSaas.condominioId))
      .where(
        and(
          eq(assinaturasSaas.condominioId, condominioId),
          eq(condominios.statusAssinatura, 'cancelada'),
        ),
      );
    return { a: r?.a, esperar: EM_ANDAMENTO.includes(contratacao?.status ?? '') };
  });
  if (esperar) return { adiarPara: new Date(ctx.agora.getTime() + ESPERA_MS) };
  if (!a) return;
  const referencia = referenciaDe(condominioId);
  // Com a chave de outra conta, tudo daria 404 e a assinatura real continuaria cobrando.
  if (a.asaasClienteId && !(await d.asaas.buscarCliente(referencia)))
    throw new ErroJob('cliente não encontrado no Asaas: confira a conta configurada', {
      definitivo: true,
    });
  const ids = new Set((await d.asaas.buscarAssinaturas(referencia)).map((x) => x.id));
  if (a.asaasAssinaturaId) ids.add(a.asaasAssinaturaId);
  for (const id of ids) await d.asaas.removerAssinatura(id);
  if ((await d.asaas.buscarAssinaturas(referencia)).length)
    throw new ErroJob('a assinatura continua ativa no Asaas');

  const abertas = await comPlataforma(d.db, (tx) =>
    tx
      .select()
      .from(faturasSaas)
      .where(and(eq(faturasSaas.assinaturaId, a.id), inArray(faturasSaas.status, ABERTAS))),
  );
  const finais: { id: string; status: string; pagoEm: Date | null }[] = [];
  for (const f of abertas) {
    const c = await d.asaas.obterCobranca(f.asaasCobrancaId);
    const status = !c || c.removida ? 'cancelada' : STATUS_FATURA[c.status];
    // Nenhuma fatura pode ficar aberta aqui: ela travaria uma contratação futura.
    if (!status || ABERTAS.includes(status))
      throw new ErroJob('ainda há cobrança em aberto da assinatura cancelada');
    // Pode ter sido paga pouco antes da remoção.
    if (status === 'paga' && (c?.valorCentavos !== f.valorCentavos || c.valorDiferente))
      throw new ErroJob('cobrança da assinatura cancelada com valor divergente', {
        definitivo: true,
      });
    finais.push({ id: f.id, status, pagoEm: status === 'paga' ? ctx.agora : f.pagoEm });
  }
  await comPlataforma(d.db, async (tx) => {
    if ((await lerSituacao(tx, condominioId)) !== 'cancelada') return;
    for (const { id, ...mudancas } of finais)
      await tx.update(faturasSaas).set(mudancas).where(eq(faturasSaas.id, id));
    await desvincular(tx, a.id, ctx.agora);
    // O Asaas confirmou que não há assinatura: a criação sem resposta deixa de travar.
    await tx
      .update(jobs)
      .set({ status: 'concluido', payload: {}, ultimoErro: null, atualizadoEm: ctx.agora })
      .where(and(eq(jobs.chaveUnica, `saas.contratar:${condominioId}`), eq(jobs.status, 'morto')));
    await auditar(
      tx,
      {
        condominioId,
        usuarioId: null,
        acao: 'saas.cancelada_no_asaas',
        entidade: 'assinatura_saas',
        entidadeId: a.id,
      },
      ctx.agora,
    );
  });
}

/* ------------------------------------------------------------------ webhook */

/**
 * Assinatura que ainda não está vinculada aqui: a referência, lida no Asaas, diz se é nossa. O
 * evento pode chegar antes de a contratação gravar o id.
 */
async function conferirDesconhecida(d: DepsSaas, id: string): Promise<'alheia' | 'esperar'> {
  let remota: AssinaturaAsaas;
  try {
    remota = await d.asaas.obterAssinatura(id);
  } catch (e) {
    if (e instanceof ErroAsaas && e.status === 404) return 'alheia';
    throw e;
  }
  const condominioId = /^kondify:([0-9a-f-]{36})$/.exec(remota.referencia ?? '')?.[1];
  if (!condominioId || remota.removida) return 'alheia';
  const { contratacao, vinculada } = await comPlataforma(d.db, async (tx) => {
    const [a] = await tx
      .select({ id: assinaturasSaas.id })
      .from(assinaturasSaas)
      .where(eq(assinaturasSaas.asaasAssinaturaId, id));
    return {
      contratacao: await lerJobUnico(tx, 'saas.contratar', condominioId),
      vinculada: !!a,
    };
  });
  if (vinculada || EM_ANDAMENTO.includes(contratacao?.status ?? '')) return 'esperar';
  // Fica no dead-letter, sem marcar o evento como processado: o superadmin precisa resolver.
  throw new ErroJob('há uma assinatura nossa no Asaas sem vínculo no Kondify', {
    definitivo: true,
  });
}

async function processarEvento(
  d: DepsSaas,
  job: JobFila,
  ctx: ContextoJob,
): Promise<{ adiarPara: Date } | void> {
  const id = String(job.payload.id ?? '');
  const alvo = await comPlataforma(d.db, async (tx) => {
    const [e] = await tx.select().from(webhookAsaasEventos).where(eq(webhookAsaasEventos.id, id));
    if (!e || e.processadoEm) return null;
    const { assinatura, cobranca } = e.payloadResumido as Record<string, string | null>;
    const [a] = assinatura
      ? await tx
          .select({ condominioId: assinaturasSaas.condominioId })
          .from(assinaturasSaas)
          .where(eq(assinaturasSaas.asaasAssinaturaId, assinatura))
      : await tx
          .select({ condominioId: faturasSaas.condominioId })
          .from(faturasSaas)
          .where(eq(faturasSaas.asaasCobrancaId, cobranca ?? ''));
    return { condominioId: a?.condominioId, assinatura };
  });
  if (!alvo) return;
  // Sem nada nosso, o evento é só marcado: a conta do Asaas pode atender outros projetos do dono.
  if (alvo.condominioId) await sincronizar(d, alvo.condominioId, ctx.agora);
  else if (alvo.assinatura && (await conferirDesconhecida(d, alvo.assinatura)) === 'esperar')
    return { adiarPara: new Date(ctx.agora.getTime() + ESPERA_MS) };
  await comPlataforma(d.db, (tx) =>
    tx
      .update(webhookAsaasEventos)
      .set({ processadoEm: ctx.agora })
      .where(eq(webhookAsaasEventos.id, id)),
  );
}

/** Último contato com sucesso e ambiente em uso: o painel mostra e o /super compara (A14). */
export async function registrarContato(
  d: DepsSaas,
  agora: Date,
  extra: Record<string, unknown> = {},
) {
  const valor = { ambiente: d.asaas.ambiente, ultimoContatoEm: agora.toISOString(), ...extra };
  await comPlataforma(d.db, (tx) =>
    tx
      .insert(estadoPlataforma)
      .values({ chave: 'asaas', valor, atualizadoEm: agora })
      .onConflictDoUpdate({
        target: estadoPlataforma.chave,
        set: {
          valor: sql`${estadoPlataforma.valor} || ${JSON.stringify(valor)}::jsonb`,
          atualizadoEm: agora,
        },
      }),
  );
}

/** Falha do Asaas vira erro do job: a definitiva não se repete. */
function comErroDoAsaas(d: DepsSaas, fn: HandlerJob): HandlerJob {
  return async (job, ctx) => {
    try {
      const r = await fn(job, ctx);
      await registrarContato(d, ctx.agora);
      return r;
    } catch (e) {
      if (!(e instanceof ErroEnvio)) throw e;
      throw new ErroJob(e.message, { definitivo: !e.temporaria });
    }
  };
}

export function criarHandlersSaas(d: DepsSaas): HandlersFila {
  return {
    'saas.contratar': comErroDoAsaas(d, (job, ctx) => contratar(d, job, ctx)),
    'saas.cancelar': comErroDoAsaas(d, (job, ctx) => cancelar(d, job, ctx)),
    'saas.sincronizar': comErroDoAsaas(d, (job, ctx) =>
      sincronizar(d, condominioDo(job), ctx.agora),
    ),
    'saas.evento': comErroDoAsaas(d, (job, ctx) => processarEvento(d, job, ctx)),
    ...criarHandlersPainel(d, comErroDoAsaas),
  };
}

/* ------------------------------------------------------------------- agenda */

/**
 * A cada hora: aplica os prazos de 15 e 45 dias e pede a consulta de todas as assinaturas, o que
 * cobre webhook perdido. Sem a chave do Asaas, os prazos continuam valendo.
 */
export async function atualizarAssinaturas(
  db: BancoDados,
  log: Log,
  agora: Date,
  temAsaas: boolean,
  appUrl = SITE,
): Promise<boolean> {
  const hoje = diaEmSaoPaulo(agora);
  const linhas = await comPlataforma(db, (tx) =>
    tx
      .select({
        id: condominios.id,
        status: condominios.statusAssinatura,
        pilotoAte: condominios.pilotoAte,
        proximoVencimento: assinaturasSaas.proximoVencimento,
      })
      .from(condominios)
      .leftJoin(assinaturasSaas, eq(assinaturasSaas.condominioId, condominios.id))
      .where(inArray(condominios.statusAssinatura, ['piloto', 'ativa', 'inadimplente'])),
  );
  let mudancas = 0;
  for (const l of linhas) {
    const limite =
      l.status === 'piloto'
        ? l.pilotoAte
        : (l.proximoVencimento ?? (l.status === 'inadimplente' ? l.pilotoAte : null));
    if (!limite) continue;
    const para = situacaoPorAtraso(limite, hoje);
    // Só piora: quem melhora a situação é um pagamento conferido.
    if (para === 'ativa' || para === l.status) continue;
    // Só a situação da assinatura: a decisão manual (acesso_manual) nunca é tocada aqui.
    if (await comPlataforma(db, (tx) => mudarSituacao(tx, l.id, l.status, para, agora, appUrl)))
      mudancas++;
  }
  if (temAsaas)
    await comPlataforma(db, async (tx) => {
      const vinculadas = await tx
        .select({ id: assinaturasSaas.condominioId })
        .from(assinaturasSaas)
        .where(isNotNull(assinaturasSaas.asaasAssinaturaId));
      await enfileirarSincronizacao(
        tx,
        vinculadas.map((v) => v.id),
        agora,
      );
    });
  log.info({ mudancas }, 'assinaturas do SaaS atualizadas');
  return true;
}
