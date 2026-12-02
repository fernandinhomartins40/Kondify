/** Contratos do conector bancário (PRD §8). Credenciais nunca voltam em resposta. */
import { z } from 'zod';
import { BANCOS_CNAB, PROVEDORES_BANCARIOS, STATUS_CONEXAO, STATUS_REMESSA } from '../dominio.js';
import { DataHora, Texto, Uuid } from './comum.js';

export const ZProvedorBancario = z.enum(PROVEDORES_BANCARIOS);

/**
 * Credenciais por provedor. Os campos exatos de cada banco são definidos pelo adaptador
 * (packages/bancos, Onda 1) a partir da documentação oficial; aqui só o envelope: um mapa
 * de textos, cifrado com AES-256-GCM antes de gravar (PRD §2.8).
 */
export const CredenciaisBancarias = z.record(z.string().max(100), z.string().max(20_000));

export const ConexaoBancariaEntrada = z.object({
  contaFinanceiraId: Uuid,
  provedor: ZProvedorBancario,
  bancoCnab: z.enum(BANCOS_CNAB).optional(),
  credenciais: CredenciaisBancarias,
  /** Certificado mTLS (arquivo já enviado), cifrado no servidor. */
  certificadoArquivoId: Uuid.optional(),
});
export const ConexaoBancariaAtualizarEntrada = ConexaoBancariaEntrada.omit({
  contaFinanceiraId: true,
  provedor: true,
}).partial();

export const ConexaoBancariaResposta = z.object({
  id: Uuid,
  contaFinanceiraId: Uuid,
  provedor: ZProvedorBancario,
  bancoCnab: z.enum(BANCOS_CNAB).nullable(),
  status: z.enum(STATUS_CONEXAO),
  ultimoTeste: DataHora.nullable(),
  ultimoErro: z.string().nullable(),
  /** Nomes dos campos preenchidos, nunca os valores. */
  camposPreenchidos: z.array(z.string()),
  urlWebhook: z.string().nullable(),
});
export const TesteConexaoResposta = z.object({
  ok: z.boolean(),
  mensagem: z.string(),
  testadoEm: DataHora,
});

/** O worker monta a remessa com todas as cobranças pendentes da conexão (D53). */
export const RemessaCriarEntrada = z.object({ conexaoId: Uuid });
export const RemessaPedidaResposta = z.object({ conexaoId: Uuid, agendada: z.literal(true) });
export const RemessaResposta = z.object({
  id: Uuid,
  conexaoId: Uuid,
  nomeArquivo: z.string(),
  quantidade: z.number().int(),
  status: z.enum(STATUS_REMESSA),
  criadoEm: DataHora,
});
export const RetornoEnviarEntrada = z.object({ conexaoId: Uuid, arquivoId: Uuid });
export const RetornoResposta = z.object({
  id: Uuid,
  nomeArquivo: z.string(),
  eventos: z.number().int(),
  baixas: z.number().int(),
  pendencias: z.number().int(),
  criadoEm: DataHora,
});

export const WebhookBancoParams = z.object({ provedor: ZProvedorBancario, contaId: Uuid });
/** Corpo bruto: validado pelo adaptador (HMAC, token ou mTLS), não por Zod. */
export const WebhookRecebidoResposta = z.object({ recebido: z.literal(true) });

export const DocumentosBancoResposta = z.object({
  banco: Texto(60),
  documentos: z.array(z.string()),
});
