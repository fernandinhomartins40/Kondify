/** Contratos do financeiro (PRD §5.2, §7). Valores sempre em centavos. */
import { z } from 'zod';
import {
  CRITERIOS_RATEIO,
  CRITICIDADES,
  DECISOES_APROVACAO,
  NATUREZAS_PLANO_CONTA,
  STATUS_ACORDO,
  STATUS_COBRANCA,
  STATUS_COMPETENCIA,
  STATUS_CONTA_PAGAR,
  STATUS_PENDENCIA,
  STATUS_PRESTACAO,
  STATUS_RATEIO,
  TIPOS_CONSUMO,
  TIPOS_CONTA_FINANCEIRA,
  TIPOS_ITEM_COBRANCA,
  TIPOS_LANCAMENTO,
  TIPOS_PENDENCIA,
  PROVEDORES_BANCARIOS,
} from '../dominio.js';
import {
  ArquivoRef,
  Centavos,
  CentavosNaoNegativo,
  CentavosPositivo,
  Competencia,
  CpfOuCnpj,
  DataHora,
  Dia,
  Email,
  Telefone,
  Texto,
  TextoOpcional,
  Uuid,
} from './comum.js';

export const ZStatusCobranca = z.enum(STATUS_COBRANCA);

/* ------------------------------------------------------- contas e plano */
export const ContaFinanceiraEntrada = z.object({
  nome: Texto(100),
  tipo: z.enum(TIPOS_CONTA_FINANCEIRA),
  banco: TextoOpcional(60),
  agencia: TextoOpcional(10),
  conta: TextoOpcional(20),
});
export const ContaFinanceiraResposta = z.object({
  id: Uuid,
  nome: z.string(),
  tipo: z.enum(TIPOS_CONTA_FINANCEIRA),
  banco: z.string().nullable(),
  agencia: z.string().nullable(),
  conta: z.string().nullable(),
  saldoCentavos: Centavos,
  ativa: z.boolean(),
});

export const PlanoContaEntrada = z.object({
  codigo: z.string().regex(/^\d+(\.\d+)*$/, 'Código no formato 1.2.3.'),
  nome: Texto(100),
  natureza: z.enum(NATUREZAS_PLANO_CONTA),
  paiId: Uuid.nullable().optional(),
  ativo: z.boolean().default(true),
});
export const PlanoContaResposta = z.object({
  id: Uuid,
  codigo: z.string(),
  nome: z.string(),
  natureza: z.enum(NATUREZAS_PLANO_CONTA),
  paiId: Uuid.nullable(),
  ativo: z.boolean(),
  padrao: z.boolean(),
});

export const FornecedorEntrada = z.object({
  nome: Texto(200),
  documento: CpfOuCnpj,
  email: Email.optional(),
  telefone: Telefone.optional(),
  observacao: TextoOpcional(500),
});
export const FornecedorResposta = z.object({
  id: Uuid,
  nome: z.string(),
  documento: z.string(),
  email: z.string().nullable(),
  telefone: z.string().nullable(),
});

/* ------------------------------------------------------------- cobranças */
export const CobrancaItem = z.object({
  tipo: z.enum(TIPOS_ITEM_COBRANCA),
  descricao: z.string(),
  valorCentavos: Centavos,
});

export const CobrancaResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  unidadeRotulo: z.string(),
  competencia: z.string(),
  vencimento: z.string(),
  valorCentavos: Centavos,
  status: ZStatusCobranca,
  provedor: z.enum(PROVEDORES_BANCARIOS).nullable(),
  nossoNumero: z.string().nullable(),
  linhaDigitavel: z.string().nullable(),
  pixCopiaECola: z.string().nullable(),
  pagoEm: z.string().nullable(),
  valorPagoCentavos: Centavos.nullable(),
  acordoId: Uuid.nullable(),
  cedida: z.boolean(),
  erroRegistro: z.string().nullable(),
  itens: z.array(CobrancaItem),
});

export const CobrancasQuery = z.object({
  competencia: Competencia.optional(),
  status: ZStatusCobranca.optional(),
  unidadeId: Uuid.optional(),
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});

/** Gera o rascunho da competência para aprovação (PRD §7.4). */
export const CobrancaLoteEntrada = z.object({
  competencia: Competencia,
  vencimento: Dia.optional(),
});
export const CobrancaLoteResposta = z.object({
  competencia: z.string(),
  quantidade: z.number().int(),
  totalCentavos: Centavos,
  cobrancas: z.array(CobrancaResposta),
});
export const CobrancaAprovarLoteEntrada = z.object({
  competencia: Competencia,
  ids: z.array(Uuid).max(5000).optional(),
});
export const CobrancaAvulsaEntrada = z.object({
  unidadeId: Uuid,
  competencia: Competencia,
  vencimento: Dia,
  itens: z
    .array(
      z.object({
        tipo: z.enum(TIPOS_ITEM_COBRANCA),
        descricao: Texto(200),
        valorCentavos: Centavos,
      }),
    )
    .min(1)
    .max(30),
});
export const SegundaViaEntrada = z.object({ novoVencimento: Dia });
export const AlterarVencimentoEntrada = z.object({ novoVencimento: Dia, motivo: Texto(300) });
export const CancelarCobrancaEntrada = z.object({ motivo: Texto(300) });
/** Baixa manual com comprovante (auditada, PRD §7.4). */
export const BaixaManualEntrada = z.object({
  pagoEm: Dia,
  valorPagoCentavos: CentavosPositivo,
  contaFinanceiraId: Uuid,
  comprovanteArquivoId: Uuid,
  observacao: TextoOpcional(300),
});

/* ---------------------------------------------------------------- rateios */
export const RateioEntrada = z.object({
  descricao: Texto(200),
  totalCentavos: CentavosPositivo,
  parcelas: z.number().int().min(1).max(60),
  criterio: z.enum(CRITERIOS_RATEIO).exclude(['tipo_unidade']),
  primeiraCompetencia: Competencia,
  planoContaId: Uuid,
});
export const RateioParcela = z.object({
  numero: z.number().int(),
  competencia: z.string(),
  valorCentavos: Centavos,
});
export const RateioResposta = z.object({
  id: Uuid,
  descricao: z.string(),
  totalCentavos: Centavos,
  parcelas: z.number().int(),
  criterio: z.string(),
  status: z.enum(STATUS_RATEIO),
  cronograma: z.array(RateioParcela),
});

/* ------------------------------------------------------------ lançamentos */
export const LancamentoEntrada = z.object({
  contaFinanceiraId: Uuid,
  planoContaId: Uuid,
  tipo: z.enum(TIPOS_LANCAMENTO),
  valorCentavos: CentavosPositivo,
  data: Dia,
  competencia: Competencia.optional(),
  historico: Texto(300),
  fornecedorId: Uuid.nullable().optional(),
  documentoArquivoId: Uuid.nullable().optional(),
  /** Anexo visível ao morador na transparência (PRD §7.9). */
  anexoPublico: z.boolean().default(false),
});
export const LancamentoResposta = z.object({
  id: Uuid,
  contaFinanceiraId: Uuid,
  planoContaId: Uuid,
  planoContaNome: z.string(),
  tipo: z.enum(TIPOS_LANCAMENTO),
  valorCentavos: Centavos,
  data: z.string(),
  competencia: z.string().nullable(),
  historico: z.string(),
  fornecedorId: Uuid.nullable(),
  documento: ArquivoRef.nullable(),
  estornoDe: Uuid.nullable(),
  estornadoPor: Uuid.nullable(),
  criadoEm: DataHora,
});
export const LancamentosQuery = z.object({
  tipo: z.enum(TIPOS_LANCAMENTO).optional(),
  contaFinanceiraId: Uuid.optional(),
  de: Dia.optional(),
  ate: Dia.optional(),
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});
/** Estorno com data de hoje e justificativa (PRD §2.4). */
export const EstornarEntrada = z.object({ justificativa: Texto(500) });

/* -------------------------------------------------------- contas a pagar */
export const ContaPagarEntrada = z.object({
  fornecedorId: Uuid,
  descricao: Texto(300),
  valorCentavos: CentavosPositivo,
  vencimento: Dia,
  planoContaId: Uuid,
  anexoArquivoId: Uuid.nullable().optional(),
  linhaDigitavel: z.string().max(60).optional(),
  enviarParaAprovacao: z.boolean().default(true),
});
export const ContaPagarResposta = z.object({
  id: Uuid,
  fornecedorId: Uuid,
  fornecedorNome: z.string(),
  descricao: z.string(),
  valorCentavos: Centavos,
  vencimento: z.string(),
  planoContaId: Uuid,
  status: z.enum(STATUS_CONTA_PAGAR),
  aprovacoesNecessarias: z.number().int(),
  aprovacoes: z.array(
    z.object({
      membroNome: z.string(),
      decisao: z.enum(DECISOES_APROVACAO),
      comentario: z.string().nullable(),
      em: DataHora,
    }),
  ),
  anexo: ArquivoRef.nullable(),
  pagoEm: z.string().nullable(),
  lancamentoId: Uuid.nullable(),
});
export const ContasPagarQuery = z.object({
  status: z.enum(STATUS_CONTA_PAGAR).optional(),
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});
export const DecisaoAprovacaoEntrada = z.object({ comentario: TextoOpcional(500) });
export const RegistrarPagamentoEntrada = z.object({
  pagoEm: Dia,
  contaFinanceiraId: Uuid,
  comprovanteArquivoId: Uuid.nullable().optional(),
});

/* ---------------------------------------------------------------- acordos */
export const AcordoSimularEntrada = z.object({
  unidadeId: Uuid,
  cobrancaIds: z.array(Uuid).min(1).max(120),
  entradaCentavos: CentavosNaoNegativo,
  parcelas: z.number().int().min(1).max(60),
  primeiroVencimento: Dia,
});
export const AcordoSimulacaoResposta = z.object({
  totalAtualizadoCentavos: Centavos,
  entradaCentavos: Centavos,
  parcelas: z.array(
    z.object({ numero: z.number().int(), vencimento: z.string(), valorCentavos: Centavos }),
  ),
});
export const AcordoResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  status: z.enum(STATUS_ACORDO),
  totalCentavos: Centavos,
  cobrancasOriginais: z.array(Uuid),
  cobrancasAcordo: z.array(Uuid),
  criadoEm: DataHora,
});

/* ------------------------------------------- competências e prestação */
export const CompetenciaParams = z.object({ mes: Competencia });
export const FecharCompetenciaEntrada = z.object({
  justificativaPendencias: TextoOpcional(1000),
  justificativaAnexos: TextoOpcional(1000),
});
export const ReabrirCompetenciaEntrada = z.object({ justificativa: Texto(1000) });
export const CompetenciaResposta = z.object({
  mes: z.string(),
  status: z.enum(STATUS_COMPETENCIA),
  fechadaPor: z.string().nullable(),
  fechadaEm: DataHora.nullable(),
  pendenciasCriticas: z.number().int(),
  despesasSemAnexo: z.number().int(),
});

export const Balancete = z.object({
  saldoInicialCentavos: Centavos,
  receitas: z.array(z.object({ grupo: z.string(), valorCentavos: Centavos })),
  despesas: z.array(z.object({ grupo: z.string(), valorCentavos: Centavos })),
  saldoFinalPorConta: z.array(z.object({ conta: z.string(), saldoCentavos: Centavos })),
  orcadoRealizado: z.array(
    z.object({ grupo: z.string(), orcadoCentavos: Centavos, realizadoCentavos: Centavos }),
  ),
  inadimplenciaCentavos: Centavos,
});
export const PrestacaoContasResposta = z.object({
  id: Uuid,
  competencia: z.string(),
  status: z.enum(STATUS_PRESTACAO),
  balancete: Balancete,
  documentoId: Uuid.nullable(),
  comentarios: z.array(z.object({ autor: z.string(), texto: z.string(), em: DataHora })),
  publicadaEm: DataHora.nullable(),
});
export const PrestacaoCriarEntrada = z.object({ competencia: Competencia });
export const DevolverPrestacaoEntrada = z.object({ comentario: Texto(2000) });

/* -------------------------------------------------------------- orçamento */
export const OrcamentoEntrada = z.object({
  ano: z.number().int().min(2020).max(2100),
  itens: z
    .array(z.object({ planoContaId: Uuid, valorMensalCentavos: CentavosNaoNegativo }))
    .max(500),
});
export const OrcamentoResposta = z.object({
  id: Uuid,
  ano: z.number().int(),
  itens: z.array(
    z.object({ planoContaId: Uuid, planoContaNome: z.string(), valorMensalCentavos: Centavos }),
  ),
  totalAnualCentavos: Centavos,
  taxaOrdinariaSugeridaCentavos: Centavos,
});

/* ---------------------------------------------------------------- consumo */
export const LeituraConsumoEntrada = z.object({
  tipo: z.enum(TIPOS_CONSUMO),
  competencia: Competencia,
  leituras: z
    .array(
      z.object({
        unidadeId: Uuid,
        leituraAnterior: z.string().regex(/^\d+(\.\d{1,3})?$/),
        leituraAtual: z.string().regex(/^\d+(\.\d{1,3})?$/),
      }),
    )
    .min(1)
    .max(5000),
  tarifaCentavosPorUnidadeMedida: CentavosNaoNegativo,
});
export const LeituraConsumoResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  tipo: z.enum(TIPOS_CONSUMO),
  competencia: z.string(),
  leituraAnterior: z.string(),
  leituraAtual: z.string(),
  consumo: z.string(),
  valorCentavos: Centavos,
});
/** Sempre de um mês (sem ele, o atual): a lista não fica sem limite. */
export const ConsumoQuery = z.object({
  competencia: Competencia.optional(),
  tipo: z.enum(TIPOS_CONSUMO).optional(),
});

/* ------------------------------------------------------------- conciliação */
export const PendenciaResposta = z.object({
  id: Uuid,
  tipo: z.enum(TIPOS_PENDENCIA),
  criticidade: z.enum(CRITICIDADES),
  status: z.enum(STATUS_PENDENCIA),
  descricao: z.string(),
  valorCentavos: Centavos.nullable(),
  cobrancaId: Uuid.nullable(),
  lancamentoId: Uuid.nullable(),
  criadoEm: DataHora,
});
export const ConciliacaoQuery = z.object({
  status: z.enum(STATUS_PENDENCIA).optional(),
  competencia: Competencia.optional(),
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});
/** Para criar um lançamento, use Receitas ou Despesas e depois vincule. */
export const ResolverPendenciaEntrada = z.object({
  acao: z.enum(['vincular_lancamento', 'justificar']),
  lancamentoId: Uuid.optional(),
  justificativa: TextoOpcional(1000),
});
export const OfxImportarEntrada = z.object({ contaFinanceiraId: Uuid, arquivoId: Uuid });
export const OfxImportarResposta = z.object({
  extratoId: Uuid,
  transacoes: z.number().int(),
  conciliadas: z.number().int(),
  pendencias: z.number().int(),
});

/* ------------------------------------------------------------ garantidora */
export const GarantidoraEntrada = z.object({
  unidadeId: Uuid,
  garantidora: Texto(120),
  inicio: Dia,
  fim: Dia.nullable().optional(),
});
export const GarantidoraResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  unidadeRotulo: z.string(),
  garantidora: z.string(),
  inicio: z.string(),
  fim: z.string().nullable(),
});
export const RepasseGarantidoraEntrada = z.object({
  garantidoraId: Uuid,
  competencia: Competencia,
  valorCentavos: CentavosPositivo,
  contaFinanceiraId: Uuid,
  data: Dia,
});

/* ------------------------------------------------------------- exportação */
export const ExportacaoContadorEntrada = z.object({
  competencia: Competencia,
  colunas: z
    .array(
      z.enum([
        'data',
        'conta',
        'codigo_conta',
        'historico',
        'documento',
        'valor',
        'tipo',
        'fornecedor',
      ]),
    )
    .min(1)
    .optional(),
  incluirAnexos: z.boolean().default(true),
});
export const ExportacaoResposta = z.object({
  id: Uuid,
  status: z.enum(['pendente', 'pronta', 'falhou']),
  urlCsv: z.string().nullable(),
  urlZip: z.string().nullable(),
});

/* -------------------------------------------------------------- inadimplência */
export const InadimplenciaResposta = z.object({
  totalCentavos: Centavos,
  percentual: z.number(),
  aging: z.object({ ate30: Centavos, de31a60: Centavos, de61a90: Centavos, acima90: Centavos }),
  unidades: z.array(
    z.object({
      unidadeId: Uuid,
      rotulo: z.string(),
      cobrancasVencidas: z.number().int(),
      totalAtualizadoCentavos: Centavos,
      emAcordo: z.boolean(),
    }),
  ),
});
export const NadaConstaResposta = z.object({
  unidadeId: Uuid,
  nadaConsta: z.boolean(),
  emitidoEm: DataHora,
  documentoId: Uuid.nullable(),
});

/* -------------------------------------------- morador e transparência */
export const MinhaCobrancaResposta = CobrancaResposta.omit({ erroRegistro: true }).extend({
  /** Valor atualizado com encargos para hoje (calculado no servidor). */
  valorAtualizadoCentavos: Centavos,
  pixQrBase64: z.string().nullable(),
  urlPdf: z.string().nullable(),
});
/** PRD §7.9: entradas agregadas (sem unidade), despesas com fornecedor. Nunca a dívida de outra unidade. */
export const TransparenciaResposta = z.object({
  saldoAtualCentavos: Centavos,
  entradas: z.array(z.object({ dia: z.string(), categoria: z.string(), valorCentavos: Centavos })),
  despesas: z.array(
    z.object({
      dia: z.string(),
      categoria: z.string(),
      fornecedor: z.string().nullable(),
      valorCentavos: Centavos,
      anexoPublicoId: Uuid.nullable(),
    }),
  ),
  prestacoesPublicadas: z.array(
    z.object({ id: Uuid, competencia: z.string(), documentoId: Uuid.nullable() }),
  ),
  orcadoRealizado: z.array(
    z.object({ grupo: z.string(), orcadoCentavos: Centavos, realizadoCentavos: Centavos }),
  ),
});
export const TransparenciaQuery = z.object({ competencia: Competencia.optional() });
export const MinhaUnidadeResposta = z.object({
  unidadeId: Uuid,
  rotulo: z.string(),
  moradores: z.array(z.object({ nome: z.string(), subtipo: z.string().nullable() })),
  veiculos: z.array(z.object({ id: Uuid, placa: z.string(), modelo: z.string() })),
  pets: z.array(z.object({ id: Uuid, nome: z.string(), especie: z.string() })),
  acordoVigente: z.object({ id: Uuid, parcelasRestantes: z.number().int() }).nullable(),
});
