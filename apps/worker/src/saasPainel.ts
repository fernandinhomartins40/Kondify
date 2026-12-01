/**
 * Operações do /super no Asaas (A14). Só o worker fala com o Asaas. Antes de agir, cada operação
 * lê o estado atual da cobrança ou da assinatura: o que já está como pedido conta como feito.
 * Chamada que move dinheiro e ficou sem resposta certa NUNCA é repetida às cegas: a próxima
 * tentativa consulta de novo e, se o Asaas ainda não mostrar o resultado, para no dead-letter
 * como pendência para o superadmin decidir.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { comPlataforma, schema, type Transacao } from '@kondify/db';
import { auditar } from '@kondify/financeiro/auditoria';
import { EVENTOS_ASAAS } from '@kondify/shared/api';
import {
  ErroJob,
  type ContextoJob,
  type HandlerJob,
  type HandlersFila,
  type JobFila,
} from './fila.js';
import { registrarContato, STATUS_FATURA, type DepsSaas } from './saas.js';

const { assinaturasSaas, faturasSaas, jobs } = schema;
type Envolver = (d: DepsSaas, fn: HandlerJob) => HandlerJob;

/** Pede a consulta da assinatura (mesma chave da agenda). */
async function pedirSincronizacao(tx: Transacao, condominioId: string, agora: Date) {
  await tx
    .insert(jobs)
    .values({
      tipo: 'saas.sincronizar',
      condominioId,
      payload: { condominioId },
      chaveUnica: `saas.sincronizar:${condominioId}`,
      executarEm: agora,
    })
    .onConflictDoUpdate({
      target: jobs.chaveUnica,
      set: {
        status: 'pendente',
        executarEm: agora,
        tentativas: 0,
        bloqueadoAte: null,
        ultimoErro: null,
        payload: sql`excluded.payload`,
        atualizadoEm: agora,
      },
      setWhere: inArray(jobs.status, ['concluido', 'morto']),
    });
}

async function concluir(d: DepsSaas, job: JobFila, acao: string, entidadeId: string, agora: Date) {
  const condominioId = job.condominioId!;
  await comPlataforma(d.db, async (tx) => {
    await auditar(
      tx,
      {
        condominioId,
        usuarioId: typeof job.payload.usuarioId === 'string' ? job.payload.usuarioId : null,
        acao: `saas.${acao}`,
        entidade: 'assinatura_saas',
        entidadeId,
      },
      agora,
    );
    await pedirSincronizacao(tx, condominioId, agora);
  });
}

function conferirAmbiente(d: DepsSaas, ambiente: string | null) {
  if (ambiente && ambiente !== d.asaas.ambiente)
    throw new ErroJob(
      `vínculo criado no ambiente ${ambiente}; o Asaas configurado é ${d.asaas.ambiente}`,
      {
        definitivo: true,
      },
    );
}

async function alterar(d: DepsSaas, job: JobFila, ctx: ContextoJob) {
  const { formaPagamento, proximoVencimento } = job.payload;
  const forma = formaPagamento === 'pix' || formaPagamento === 'boleto' ? formaPagamento : null;
  const venc = typeof proximoVencimento === 'string' ? proximoVencimento : null;
  if (!job.condominioId || (!forma && !venc))
    throw new ErroJob('pedido inválido', { definitivo: true });
  const [a] = await comPlataforma(d.db, (tx) =>
    tx.select().from(assinaturasSaas).where(eq(assinaturasSaas.condominioId, job.condominioId!)),
  );
  if (!a?.asaasAssinaturaId)
    throw new ErroJob('a assinatura não está mais vinculada', { definitivo: true });
  conferirAmbiente(d, a.asaasAmbiente);
  // PUT com os mesmos dados dá o mesmo resultado: repetir depois de resposta incerta é seguro.
  const r = await d.asaas.atualizarAssinatura(a.asaasAssinaturaId, {
    forma,
    proximoVencimento: venc,
  });
  if ((forma && r.forma !== forma) || (venc && r.proximoVencimento !== venc))
    throw new ErroJob('o Asaas não confirmou a alteração: confira no painel do Asaas', {
      definitivo: true,
    });
  await concluir(d, job, 'assinatura_alterada', a.id, ctx.agora);
}

const ABERTAS = ['pendente', 'vencida'];

async function operarFatura(d: DepsSaas, job: JobFila, ctx: ContextoJob) {
  const { acao, faturaId } = job.payload;
  if (typeof faturaId !== 'string' || typeof acao !== 'string')
    throw new ErroJob('pedido inválido', { definitivo: true });
  const [r] = await comPlataforma(d.db, (tx) =>
    tx
      .select({ f: faturasSaas, a: assinaturasSaas })
      .from(faturasSaas)
      .innerJoin(assinaturasSaas, eq(assinaturasSaas.id, faturasSaas.assinaturaId))
      .where(
        and(eq(faturasSaas.id, faturaId), eq(faturasSaas.condominioId, job.condominioId ?? '')),
      ),
  );
  if (!r) throw new ErroJob('fatura não encontrada', { definitivo: true });
  conferirAmbiente(d, r.a.asaasAmbiente);
  const id = r.f.asaasCobrancaId;
  const c = await d.asaas.obterCobranca(id);
  const situacao = c && !c.removida ? STATUS_FATURA[c.status] : 'cancelada';
  const enviado = job.payload.enviado === true;
  // Dinheiro: depois de uma resposta incerta, só o estado do Asaas decide.
  const incerto = () => {
    throw new ErroJob(
      'resposta incerta do Asaas: confira a cobrança no painel do Asaas antes de repetir',
      {
        definitivo: true,
      },
    );
  };
  const marcar = () => ctx.gravarPayload({ ...job.payload, enviado: true });

  switch (acao) {
    case 'prorrogar': {
      const venc = String(job.payload.vencimento ?? '');
      if (c?.vencimento !== venc) {
        if (!ABERTAS.includes(situacao ?? ''))
          throw new ErroJob('a cobrança não está mais em aberto', { definitivo: true });
        await d.asaas.atualizarCobranca(id, {
          forma: (r.a.formaPagamento as 'pix' | 'boleto') ?? 'boleto',
          valorCentavos: r.f.valorCentavos,
          vencimento: venc,
        });
      }
      break;
    }
    case 'cancelar':
      if (situacao !== 'cancelada') {
        if (!ABERTAS.includes(situacao ?? ''))
          throw new ErroJob('a cobrança não está mais em aberto', { definitivo: true });
        await d.asaas.removerCobranca(id);
      }
      break;
    case 'receber_dinheiro':
      if (situacao !== 'paga') {
        if (enviado) incerto();
        if (!ABERTAS.includes(situacao ?? ''))
          throw new ErroJob('a cobrança não está mais em aberto', { definitivo: true });
        await marcar();
        await d.asaas.receberEmDinheiro(id, {
          dia: String(job.payload.pagoEm),
          valorCentavos: r.f.valorCentavos,
        });
      }
      break;
    case 'estornar':
      if (situacao !== 'estornada') {
        if (enviado) incerto();
        if (situacao !== 'paga')
          throw new ErroJob('a cobrança não está paga', { definitivo: true });
        await marcar();
        await d.asaas.estornar(id);
      }
      break;
    default:
      throw new ErroJob('ação desconhecida', { definitivo: true });
  }
  await concluir(d, job, `fatura_${acao}`, r.f.id, ctx.agora);
}

/** Teste de conexão (só leitura): o resultado fica no estado da plataforma, nunca a chave. */
async function testar(d: DepsSaas, ctx: ContextoJob) {
  try {
    await d.asaas.testar();
    await registrarContato(d, ctx.agora, {
      teste: { em: ctx.agora.toISOString(), ok: true, mensagem: 'A chave foi aceita pelo Asaas.' },
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    const mensagem =
      status === 401 || status === 403
        ? 'O Asaas recusou a chave. Confira a secret ASAAS_API_KEY e rode o deploy.'
        : 'O Asaas não respondeu. Tente de novo em alguns minutos.';
    await gravarEstado(d, ctx.agora, {
      teste: { em: ctx.agora.toISOString(), ok: false, mensagem },
    });
  }
}

async function gravarEstado(d: DepsSaas, agora: Date, extra: Record<string, unknown>) {
  const valor = { ambiente: d.asaas.ambiente, ...extra };
  await comPlataforma(d.db, (tx) =>
    tx
      .insert(schema.estadoPlataforma)
      .values({ chave: 'asaas', valor, atualizadoEm: agora })
      .onConflictDoUpdate({
        target: schema.estadoPlataforma.chave,
        set: {
          valor: sql`${schema.estadoPlataforma.valor} || ${JSON.stringify(valor)}::jsonb`,
          atualizadoEm: agora,
        },
      }),
  );
}

/** Confere o webhook do Kondify no Asaas (só leitura). */
async function verificarWebhook(d: DepsSaas, ctx: ContextoJob) {
  const alvo = `${(d.appUrl ?? 'https://www.kondify.com.br').replace(/\/+$/, '')}/api/webhooks/asaas`;
  let webhook: Record<string, unknown>;
  try {
    const nosso = (await d.asaas.listarWebhooks()).find((w) => w.url === alvo);
    const faltando = nosso
      ? EVENTOS_ASAAS.filter((e) => !nosso.eventos.includes(e))
      : [...EVENTOS_ASAAS];
    const problemas = !nosso
      ? 'Não há webhook do Kondify no Asaas. Rode deploy/asaas-webhook.sh na VPS.'
      : !nosso.ativo
        ? 'O webhook está desativado no Asaas.'
        : nosso.interrompido
          ? 'O Asaas interrompeu a fila do webhook. Reative no painel do Asaas.'
          : !nosso.temToken
            ? 'O webhook está sem token de autenticação.'
            : faltando.length
              ? 'Faltam eventos no webhook. Rode deploy/asaas-webhook.sh na VPS.'
              : null;
    webhook = {
      em: ctx.agora.toISOString(),
      ok: !problemas,
      mensagem: problemas ?? 'Webhook ativo, com token e todos os eventos.',
      eventosFaltando: faltando,
    };
    await registrarContato(d, ctx.agora, { webhook });
  } catch {
    webhook = {
      em: ctx.agora.toISOString(),
      ok: false,
      mensagem: 'Não foi possível ler os webhooks no Asaas.',
      eventosFaltando: [],
    };
    await gravarEstado(d, ctx.agora, { webhook });
  }
}

export function criarHandlersPainel(d: DepsSaas, envolver: Envolver): HandlersFila {
  return {
    'saas.alterar': envolver(d, (job, ctx) => alterar(d, job, ctx)),
    'saas.fatura': envolver(d, (job, ctx) => operarFatura(d, job, ctx)),
    'saas.testar': (_job, ctx) => testar(d, ctx),
    'saas.verificar_webhook': (_job, ctx) => verificarWebhook(d, ctx),
  };
}
