/** Contratos de comunidade, documentos, portaria, manutenção e contratos (PRD §10). */
import { z } from 'zod';
import {
  CATEGORIAS_MANUTENCAO,
  PASTAS_DOCUMENTO,
  PUBLICOS_COMUNICADO,
  RECORRENCIAS,
  STATUS_CONTRATO,
  STATUS_ENCOMENDA,
  STATUS_MULTA,
  STATUS_OCORRENCIA,
  STATUS_RESERVA,
  STATUS_VISITANTE,
  TIPOS_MULTA,
  TIPOS_VISITANTE,
  VISIBILIDADES_DOCUMENTO,
} from '../dominio.js';
import { ZPapelCondominio } from './auth.js';
import {
  ArquivoRef,
  Centavos,
  CentavosNaoNegativo,
  CursorQuery,
  DataHora,
  Dia,
  Texto,
  TextoOpcional,
  Uuid,
} from './comum.js';

/* ----------------------------------------------------------- comunicados */
export const ComunicadoEntrada = z.object({
  titulo: Texto(200),
  corpo: Texto(20_000),
  publico: z.enum(PUBLICOS_COMUNICADO),
  blocoIds: z.array(Uuid).max(200).optional(),
  unidadeIds: z.array(Uuid).max(5000).optional(),
  papeis: z.array(ZPapelCondominio).max(10).optional(),
  anexoIds: z.array(Uuid).max(10).default([]),
  fixado: z.boolean().default(false),
  agendadoPara: DataHora.nullable().optional(),
  exigeConfirmacao: z.boolean().default(false),
});
export const ComunicadoResposta = z.object({
  id: Uuid,
  titulo: z.string(),
  corpo: z.string(),
  publico: z.enum(PUBLICOS_COMUNICADO),
  fixado: z.boolean(),
  agendadoPara: DataHora.nullable(),
  publicadoEm: DataHora.nullable(),
  exigeConfirmacao: z.boolean(),
  anexos: z.array(ArquivoRef),
  lido: z.boolean(),
  totalLeituras: z.number().int().optional(),
});

/* -------------------------------------------------------- áreas e reservas */
export const AreaComumEntrada = z.object({
  nome: Texto(100),
  descricao: TextoOpcional(1000),
  antecedenciaMinimaHoras: z
    .number()
    .int()
    .min(0)
    .max(24 * 90)
    .default(24),
  antecedenciaMaximaDias: z.number().int().min(1).max(365).default(60),
  duracaoMaximaHoras: z.number().int().min(1).max(72).default(6),
  limitePorUnidadeMes: z.number().int().min(0).max(31).default(2),
  taxaCentavos: CentavosNaoNegativo.default(0),
  aprovacaoManual: z.boolean().default(false),
  bloquearInadimplente: z.boolean().default(false),
  prazoCancelamentoHoras: z
    .number()
    .int()
    .min(0)
    .max(24 * 30)
    .default(48),
  termoUso: TextoOpcional(10_000),
  ativa: z.boolean().default(true),
});
export const AreaComumResposta = AreaComumEntrada.extend({
  id: Uuid,
  descricao: z.string().nullable(),
  termoUso: z.string().nullable(),
});

export const ReservaEntrada = z.object({
  areaId: Uuid,
  unidadeId: Uuid,
  inicio: DataHora,
  fim: DataHora,
  aceiteTermo: z.literal(true, { error: 'Aceite o termo de uso da área.' }),
  observacao: TextoOpcional(500),
});
export const ReservaResposta = z.object({
  id: Uuid,
  areaId: Uuid,
  areaNome: z.string(),
  unidadeId: Uuid,
  unidadeRotulo: z.string(),
  inicio: DataHora,
  fim: DataHora,
  status: z.enum(STATUS_RESERVA),
  taxaCentavos: Centavos,
  cobrancaId: Uuid.nullable(),
});
export const ReservasQuery = CursorQuery.extend({
  areaId: Uuid.optional(),
  de: Dia.optional(),
  ate: Dia.optional(),
  status: z.enum(STATUS_RESERVA).optional(),
});
export const DecisaoReservaEntrada = z.object({ motivo: TextoOpcional(500) });

/* ------------------------------------------------------------ ocorrências */
export const OcorrenciaEntrada = z.object({
  categoria: Texto(60),
  descricao: Texto(5000),
  fotoIds: z.array(Uuid).max(6).default([]),
  privada: z.boolean().default(true),
  unidadeId: Uuid.optional(),
});
export const OcorrenciaResposta = z.object({
  id: Uuid,
  categoria: z.string(),
  descricao: z.string(),
  privada: z.boolean(),
  status: z.enum(STATUS_OCORRENCIA),
  autorNome: z.string(),
  fotos: z.array(ArquivoRef),
  mensagens: z.array(
    z.object({ id: Uuid, autorNome: z.string(), texto: z.string(), em: DataHora }),
  ),
  criadoEm: DataHora,
});
export const OcorrenciaMensagemEntrada = z.object({
  texto: Texto(5000),
  novoStatus: z.enum(STATUS_OCORRENCIA).optional(),
});
export const OcorrenciasQuery = CursorQuery.extend({
  status: z.enum(STATUS_OCORRENCIA).optional(),
});

/* ---------------------------------------------------------------- multas */
export const MultaEntrada = z.object({
  unidadeId: Uuid,
  tipo: z.enum(TIPOS_MULTA),
  artigoRegimento: Texto(60),
  descricao: Texto(5000),
  valorCentavos: CentavosNaoNegativo.default(0),
  prazoDefesaDias: z.number().int().min(0).max(60).default(15),
  modelo: TextoOpcional(60),
});
export const MultaResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  tipo: z.enum(TIPOS_MULTA),
  artigoRegimento: z.string(),
  descricao: z.string(),
  valorCentavos: Centavos,
  status: z.enum(STATUS_MULTA),
  prazoDefesa: z.string(),
  defesa: z.string().nullable(),
  defesaAnexos: z.array(ArquivoRef),
  decisao: z.string().nullable(),
  cobrancaId: Uuid.nullable(),
  criadoEm: DataHora,
});
export const DefesaMultaEntrada = z.object({
  texto: Texto(5000),
  anexoIds: z.array(Uuid).max(5).default([]),
});
export const DecisaoMultaEntrada = z.object({ manter: z.boolean(), justificativa: Texto(2000) });

/* ------------------------------------------------------------- documentos */
export const DocumentoEntrada = z.object({
  titulo: Texto(200),
  pasta: z.enum(PASTAS_DOCUMENTO),
  visibilidade: z.enum(VISIBILIDADES_DOCUMENTO),
  arquivoId: Uuid,
  /** Nova versão de um documento existente (o assinado é imutável, PRD §9.5). */
  versaoDe: Uuid.optional(),
});
export const DocumentoResposta = z.object({
  id: Uuid,
  titulo: z.string(),
  pasta: z.enum(PASTAS_DOCUMENTO),
  visibilidade: z.enum(VISIBILIDADES_DOCUMENTO),
  versao: z.number().int(),
  hashSha256: z.string(),
  arquivo: ArquivoRef,
  assinado: z.boolean(),
  criadoEm: DataHora,
});
export const DocumentosQuery = CursorQuery.extend({ pasta: z.enum(PASTAS_DOCUMENTO).optional() });

/* ------------------------------------------------------------- encomendas */
export const EncomendaEntrada = z.object({
  unidadeId: Uuid,
  transportadora: TextoOpcional(60),
  descricao: TextoOpcional(200),
  fotoArquivoId: Uuid.optional(),
});
export const EncomendaResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  unidadeRotulo: z.string(),
  transportadora: z.string().nullable(),
  descricao: z.string().nullable(),
  status: z.enum(STATUS_ENCOMENDA),
  recebidaEm: DataHora,
  retiradaEm: DataHora.nullable(),
  retiradaPor: z.string().nullable(),
});
export const RetiradaEncomendaEntrada = z.object({ retiradaPor: Texto(120) });
export const EncomendasQuery = CursorQuery.extend({
  status: z.enum(STATUS_ENCOMENDA).optional(),
  unidadeId: Uuid.optional(),
});

/* ------------------------------------------------------------- visitantes */
export const VisitanteEntrada = z.object({
  unidadeId: Uuid,
  nome: Texto(120),
  tipo: z.enum(TIPOS_VISITANTE),
  documento: TextoOpcional(30),
  validoDe: DataHora,
  validoAte: DataHora,
  /** Gera convite com QR de uso único (PRD §10.5). */
  gerarConvite: z.boolean().default(true),
});
export const VisitanteResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  unidadeRotulo: z.string(),
  nome: z.string(),
  tipo: z.enum(TIPOS_VISITANTE),
  status: z.enum(STATUS_VISITANTE),
  validoDe: DataHora,
  validoAte: DataHora,
  entradaEm: DataHora.nullable(),
  saidaEm: DataHora.nullable(),
  /** Código do convite (só para o morador que criou, na criação). */
  codigoConvite: z.string().optional(),
});
export const ValidarConviteVisitanteEntrada = z.object({ codigo: z.string().min(8).max(100) });
export const VisitantesQuery = CursorQuery.extend({
  status: z.enum(STATUS_VISITANTE).optional(),
  dia: Dia.optional(),
});
export const LivroPortariaEntrada = z.object({ texto: Texto(5000) });
export const LivroPortariaResposta = z.object({
  id: Uuid,
  autorNome: z.string(),
  texto: z.string(),
  em: DataHora,
});

/* ------------------------------------------------------------- manutenção */
export const ItemManutencaoEntrada = z.object({
  titulo: Texto(200),
  categoria: z.enum(CATEGORIAS_MANUTENCAO),
  recorrencia: z.enum(RECORRENCIAS),
  proximoVencimento: Dia,
  responsavel: TextoOpcional(120),
  fornecedorId: Uuid.nullable().optional(),
  observacao: TextoOpcional(2000),
});
export const ItemManutencaoResposta = z.object({
  id: Uuid,
  titulo: z.string(),
  categoria: z.enum(CATEGORIAS_MANUTENCAO),
  recorrencia: z.enum(RECORRENCIAS),
  proximoVencimento: z.string(),
  responsavel: z.string().nullable(),
  fornecedorId: Uuid.nullable(),
  ultimaExecucao: z.string().nullable(),
});
export const ExecucaoManutencaoEntrada = z.object({
  executadoEm: Dia,
  laudoArquivoId: Uuid.optional(),
  observacao: TextoOpcional(2000),
  custoCentavos: CentavosNaoNegativo.optional(),
});

/* -------------------------------------------------------------- contratos */
export const ContratoEntrada = z.object({
  titulo: Texto(200),
  fornecedorId: Uuid.nullable().optional(),
  inicio: Dia,
  fim: Dia.nullable().optional(),
  valorMensalCentavos: CentavosNaoNegativo.optional(),
  arquivoId: Uuid.optional(),
  alertaDiasAntes: z.number().int().min(0).max(365).default(30),
});
export const ContratoResposta = z.object({
  id: Uuid,
  titulo: z.string(),
  fornecedorId: Uuid.nullable(),
  inicio: z.string(),
  fim: z.string().nullable(),
  valorMensalCentavos: Centavos.nullable(),
  status: z.enum(STATUS_CONTRATO),
  documentoId: Uuid.nullable(),
});
