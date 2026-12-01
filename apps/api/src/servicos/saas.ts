/**
 * Assinatura do SaaS (PRD §15). O preço é sempre calculado aqui. A API não chama o Asaas: ela só
 * enfileira o pedido, e quem fala com o Asaas é o worker (apps/worker/src/saas.ts).
 */
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import type { SaidaHandler } from '../http/registrar.js';
import type { Config } from '../config.js';
import { falha } from '../http/erros.js';
import {
  aplicarPrecoCliente,
  comoPlataforma,
  lerPlanoVigente,
  precoClienteVigente,
} from './plataforma.js';

const { assinaturasSaas, condominios, jobs, unidades } = schema;

type Plano = SaidaHandler<'assinaturaPlano'>;
type Forma = NonNullable<Plano['formaPagamento']>;

/**
 * Eventos assinados no Asaas (deploy/asaas-webhook.sh tem a mesma lista, conferida por teste).
 * Cobranças e assinaturas, conferidas em docs.asaas.com em 30/11/2026.
 */
export const EVENTOS_ASAAS = [
  'PAYMENT_CREATED',
  'PAYMENT_UPDATED',
  'PAYMENT_CONFIRMED',
  'PAYMENT_RECEIVED',
  'PAYMENT_OVERDUE',
  'PAYMENT_DELETED',
  'PAYMENT_RESTORED',
  'PAYMENT_REFUNDED',
  'PAYMENT_REFUND_IN_PROGRESS',
  'PAYMENT_RECEIVED_IN_CASH_UNDONE',
  'PAYMENT_CHARGEBACK_REQUESTED',
  'SUBSCRIPTION_UPDATED',
  'SUBSCRIPTION_INACTIVATED',
  'SUBSCRIPTION_DELETED',
];

/** Jobs do SaaS, um por (tipo, id). O payload não tem dado pessoal. */
export async function enfileirarSaas(
  tx: Transacao,
  tipo: 'saas.contratar' | 'saas.cancelar',
  condominioId: string,
  payload: Record<string, unknown>,
  agora: Date,
): Promise<void> {
  await tx
    .insert(jobs)
    .values({
      tipo,
      condominioId,
      payload,
      chaveUnica: `${tipo}:${condominioId}`,
      executarEm: agora,
    })
    .onConflictDoUpdate({
      target: jobs.chaveUnica,
      set: {
        status: 'pendente',
        payload: sql`excluded.payload`,
        executarEm: sql`excluded.executar_em`,
        tentativas: 0,
        bloqueadoAte: null,
        ultimoErro: null,
        atualizadoEm: agora,
      },
      // Um pedido em andamento nunca ganha um gêmeo, que criaria outra assinatura.
      setWhere: inArray(jobs.status, ['concluido', 'morto']),
    });
}

interface Pedido {
  forma?: Forma;
  valorCentavos?: number;
  criacaoIniciada?: boolean;
}

/** Pedido ainda sem resultado, inclusive o que parou depois de falar com o Asaas. */
async function pedidoAberto(tx: Transacao, condominioId: string) {
  const [j] = await tx
    .select({ status: jobs.status, payload: jobs.payload })
    .from(jobs)
    .where(
      and(
        eq(jobs.chaveUnica, `saas.contratar:${condominioId}`),
        inArray(jobs.status, ['pendente', 'executando', 'falhou', 'morto']),
      ),
    );
  if (!j) return null;
  const dados = j.payload as Pedido;
  const parado = j.status === 'morto';
  return parado && !dados.criacaoIniciada ? null : { dados, parado };
}

/** Assinatura vinculada ou pedido que ainda pode virar uma. */
export async function temContratacao(tx: Transacao, condominioId: string): Promise<boolean> {
  const [a] = await tx
    .select({ id: assinaturasSaas.asaasAssinaturaId })
    .from(assinaturasSaas)
    .where(eq(assinaturasSaas.condominioId, condominioId));
  return !!a?.id || !!(await pedidoAberto(tx, condominioId));
}

/** Inclui o que parou no dead-letter: ele vale até o superadmin reprocessar. */
export async function cancelamentoEmAndamento(tx: Transacao, condominioId: string) {
  const [j] = await tx
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.chaveUnica, `saas.cancelar:${condominioId}`), ne(jobs.status, 'concluido')));
  return !!j;
}

/**
 * Pede a criação da assinatura (síndico em /assinatura ou superadmin no painel). Um pedido por
 * vez: trava o condomínio, e o job tem chave única. Devolve `pedido` nulo se já havia um andando.
 */
export async function pedirContratacao(
  tx: Transacao,
  config: Config,
  condominioId: string,
  forma: Forma,
  usuarioId: string,
  agora: Date,
) {
  await tx
    .select({ id: condominios.id })
    .from(condominios)
    .where(eq(condominios.id, condominioId))
    .for('no key update');
  const { plano, vinculada, pedido: aberto } = await montarPlano(tx, config, condominioId, agora);
  if (!config.asaasConfigurado)
    throw falha(
      'estado_invalido',
      'O pagamento da assinatura ainda não foi configurado. Fale com o suporte do Kondify.',
    );
  if (await cancelamentoEmAndamento(tx, condominioId))
    throw falha('conflito', 'Há um cancelamento em andamento. Tente de novo mais tarde.');
  if (vinculada)
    throw falha('conflito', 'A assinatura já foi contratada. Para regularizar, pague a fatura.');
  // O Asaas pode ter criado a assinatura: pedir outra poderia cobrar em dobro.
  if (aberto?.parado)
    throw falha(
      'conflito',
      'O Asaas não confirmou o pedido anterior. Fale com o suporte do Kondify antes de tentar de novo.',
    );
  if (aberto) return { plano, pedido: null };
  if (!plano.unidadesAtivas)
    throw falha('estado_invalido', 'Cadastre as unidades antes de contratar a assinatura.');
  if (plano.valorMensalCentavos <= 0)
    throw falha('estado_invalido', 'O preço da assinatura está zerado. Fale com o suporte.');
  const pedido = { forma, valorCentavos: plano.valorMensalCentavos, usuarioId };
  await enfileirarSaas(tx, 'saas.contratar', condominioId, pedido, agora);
  return { plano, pedido };
}

export async function montarPlano(
  tx: Transacao,
  config: Config,
  condominioId: string,
  agora: Date,
): Promise<{ plano: Plano; vinculada: boolean; pedido: { parado: boolean } | null }> {
  // A14: a configuração do banco vale assim que existir; antes, o ambiente. Sem preço, ninguém contrata.
  const { vigente, precoCliente } = await comoPlataforma(tx, async () => ({
    vigente: await lerPlanoVigente(tx, config, agora),
    precoCliente: await precoClienteVigente(tx, condominioId, agora),
  }));
  const { precoBaseCentavos: base, precoPorUnidadeCentavos: porUnidade } = vigente;
  if (base === null || porUnidade === null)
    throw falha(
      'estado_invalido',
      'O preço da assinatura ainda não foi configurado. Fale com o suporte do Kondify.',
    );
  const [c] = await tx
    .select({
      status: condominios.statusAssinatura,
      pilotoAte: condominios.pilotoAte,
      assinatura: assinaturasSaas,
      unidades: sql<number>`(select count(*)::int from ${unidades}
        where ${unidades.condominioId} = ${condominios.id})`,
    })
    .from(condominios)
    .leftJoin(assinaturasSaas, eq(assinaturasSaas.condominioId, condominios.id))
    .where(eq(condominios.id, condominioId));
  if (!c) throw falha('nao_encontrado');
  const vinculada = !!c.assinatura?.asaasAssinaturaId;
  const pedido = await pedidoAberto(tx, condominioId);
  const dados = pedido?.dados;
  const calculado = aplicarPrecoCliente(base + porUnidade * c.unidades, precoCliente);
  return {
    vinculada,
    pedido,
    plano: {
      status: c.status as Plano['status'],
      precoBaseCentavos: base,
      precoPorUnidadeCentavos: porUnidade,
      unidadesAtivas: c.unidades,
      // Depois de contratada, vale o valor que está no Asaas.
      valorMensalCentavos: vinculada
        ? c.assinatura!.valorCentavos
        : (dados?.valorCentavos ?? calculado),
      pilotoAte: c.pilotoAte,
      proximoVencimento: vinculada ? c.assinatura!.proximoVencimento : null,
      formaPagamento: vinculada
        ? (c.assinatura!.formaPagamento as Forma | null)
        : (dados?.forma ?? null),
    },
  };
}
