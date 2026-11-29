/** Contratos da assinatura do SaaS (Asaas) e do painel /super (PRD §15, §5.6). Só no site. */
import { z } from 'zod';
import {
  FORMAS_PAGAMENTO_SAAS,
  STATUS_ASSINATURA_SAAS,
  STATUS_FATURA_SAAS,
  STATUS_JOB,
} from '../dominio.js';
import { Centavos, CursorQuery, DataHora, Dia, Texto, Uuid } from './comum.js';

export const PlanoResposta = z.object({
  status: z.enum(STATUS_ASSINATURA_SAAS),
  precoBaseCentavos: Centavos,
  precoPorUnidadeCentavos: Centavos,
  unidadesAtivas: z.number().int(),
  valorMensalCentavos: Centavos,
  pilotoAte: z.string().nullable(),
  proximoVencimento: z.string().nullable(),
  formaPagamento: z.enum(FORMAS_PAGAMENTO_SAAS).nullable(),
});
export const ContratarEntrada = z.object({ formaPagamento: z.enum(FORMAS_PAGAMENTO_SAAS) });
export const FaturaResposta = z.object({
  id: Uuid,
  competencia: z.string(),
  valorCentavos: Centavos,
  vencimento: z.string(),
  status: z.enum(STATUS_FATURA_SAAS),
  pixCopiaECola: z.string().nullable(),
  urlBoleto: z.string().nullable(),
  pagoEm: DataHora.nullable(),
});

/**
 * Webhook do Asaas: só os campos usados; o resto é ignorado. Token no cabeçalho
 * `asaas-access-token`, comparado em tempo constante; idempotência por `id` do evento.
 * Eventos conferidos em docs.asaas.com pela tarefa A10 antes de codar (D9).
 */
export const AsaasWebhookCorpo = z
  .object({
    id: z.string().min(1).max(100),
    event: z.string().min(1).max(100),
    payment: z
      .object({
        id: z.string(),
        subscription: z.string().nullable().optional(),
        value: z.number(),
        status: z.string(),
        externalReference: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
export const WebhookAsaasResposta = z.object({ recebido: z.literal(true) });

/* ------------------------------------------------------------------- super */
export const SuperCondominiosQuery = CursorQuery.extend({
  busca: z.string().max(100).optional(),
  status: z.enum(STATUS_ASSINATURA_SAAS).optional(),
});
export const SuperCondominioResposta = z.object({
  id: Uuid,
  nomeFantasia: z.string(),
  cnpj: z.string(),
  statusAssinatura: z.enum(STATUS_ASSINATURA_SAAS),
  unidades: z.number().int(),
  membrosAtivos: z.number().int(),
  pilotoAte: z.string().nullable(),
  criadoEm: DataHora,
});
export const SuperPilotoEntrada = z.object({ pilotoAte: Dia.nullable() });
export const SuperStatusEntrada = z.object({
  status: z.enum(STATUS_ASSINATURA_SAAS),
  motivo: Texto(500),
});
export const SuperSaudeResposta = z.object({
  versao: z.string(),
  ultimoBackup: z.string().nullable(),
  backupAtrasado: z.boolean(),
  fila: z.partialRecord(z.enum(STATUS_JOB), z.number().int()),
  errosPorRota: z.array(z.object({ rota: z.string(), erros: z.number().int() })),
  conexoesComErro: z.number().int(),
});
export const SuperJobResposta = z.object({
  id: Uuid,
  tipo: z.string(),
  status: z.enum(STATUS_JOB),
  tentativas: z.number().int(),
  ultimoErro: z.string().nullable(),
  executarEm: DataHora,
});
export const SuperMetricasResposta = z.object({
  condominiosAtivos: z.number().int(),
  unidadesAtivas: z.number().int(),
  moradoresAtivosSemana: z.number().int(),
  cobrancasEmitidasMes: z.number().int(),
  cobrancasPagasMes: z.number().int(),
});
export const SuperAcessoSuporteResposta = z.object({
  id: Uuid,
  condominioNome: z.string(),
  motivo: z.string(),
  expiraEm: DataHora,
  revogadoEm: DataHora.nullable(),
});
