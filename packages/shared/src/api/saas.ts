/** Contratos da assinatura do SaaS (Asaas) e do painel /super (PRD §15, §5.6). Só no site. */
import { z } from 'zod';
import {
  ACESSOS_MANUAIS,
  AMBIENTES_ASAAS,
  DIAS_TESTE_MAXIMO,
  FORMAS_PAGAMENTO_SAAS,
  STATUS_ASSINATURA_SAAS,
  STATUS_EMAIL_PLATAFORMA,
  STATUS_FATURA_SAAS,
  STATUS_JOB,
  TOLERANCIA_MAXIMA_DIAS,
} from '../dominio.js';
import {
  Centavos,
  CentavosNaoNegativo,
  CentavosPositivo,
  Cnpj,
  CursorQuery,
  DataHora,
  Dia,
  Email,
  Texto,
  Uuid,
} from './comum.js';
import { Endereco, ZTipoCondominio } from './condominio.js';

/**
 * Eventos assinados no Asaas (deploy/asaas-webhook.sh tem a mesma lista, conferida
 * por teste no apps/api).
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
/** Motivo de toda ação do painel: fica na auditoria. */
const Motivo = Texto(500);
/** Gerada pela tela a cada confirmação: o mesmo pedido nunca é feito duas vezes. */
const ChaveIdempotencia = Uuid;

export const SuperCondominiosQuery = CursorQuery.extend({
  busca: z.string().max(100).optional(),
  status: z.enum(STATUS_ASSINATURA_SAAS).optional(),
  acesso: z.enum(['liberado', 'bloqueado', 'limitado']).optional(),
});
export const MOTIVOS_ACESSO = [
  'bloqueio_manual',
  'liberacao_manual',
  'situacao',
  'vencida',
  'em_dia',
] as const;
export const SuperCondominioResposta = z.object({
  id: Uuid,
  nomeFantasia: z.string(),
  cnpj: z.string(),
  statusAssinatura: z.enum(STATUS_ASSINATURA_SAAS),
  unidades: z.number().int(),
  membrosAtivos: z.number().int(),
  pilotoAte: z.string().nullable(),
  criadoEm: DataHora,
  /** Decisão manual e o resultado da regra única de acesso (`decidirAcesso`). */
  acessoManual: z.enum(ACESSOS_MANUAIS).nullable(),
  acessoManualAte: z.string().nullable(),
  escrita: z.boolean(),
  motivoAcesso: z.enum(MOTIVOS_ACESSO),
});
export const SuperPilotoEntrada = z.object({ pilotoAte: Dia.nullable(), motivo: Motivo });
export const SuperStatusEntrada = z.object({
  status: z.enum(STATUS_ASSINATURA_SAAS),
  motivo: Texto(500),
});
export const SITUACOES_SAUDE = ['ok', 'atencao', 'falha', 'sem_informacao'] as const;
export const SuperSaudeItem = z.object({
  chave: z.string(),
  nome: z.string(),
  situacao: z.enum(SITUACOES_SAUDE),
  lidoEm: DataHora,
  detalhe: z.string(),
  /** O que fazer quando não está ok. */
  acao: z.string().nullable(),
});
export const SuperSaudeResposta = z.object({
  versao: z.string(),
  ultimoBackup: z.string().nullable(),
  backupAtrasado: z.boolean(),
  fila: z.partialRecord(z.enum(STATUS_JOB), z.number().int()),
  errosPorRota: z.array(z.object({ rota: z.string(), erros: z.number().int() })),
  conexoesComErro: z.number().int(),
  /** Cada parte com situação, hora da leitura e o que fazer. */
  itens: z.array(SuperSaudeItem),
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
export const SuperAcessosSuporteQuery = z.object({ todos: z.enum(['0', '1']).optional() });
export const SuperAcessoSuporteDetalhe = SuperAcessoSuporteResposta.extend({
  condominioId: Uuid,
  concedidoPorNome: z.string().nullable(),
  criadoEm: DataHora,
  /** Leituras feitas com este acesso (auditoria `suporte.leitura`). */
  usos: z.number().int(),
  ultimoUsoEm: DataHora.nullable(),
});

/* -------------------------------------------------------- administradores */
export const SuperAdminResposta = z.object({
  id: Uuid,
  nome: z.string(),
  email: z.string(),
  totpAtivo: z.boolean(),
  ultimoAcessoEm: DataHora.nullable(),
  euMesmo: z.boolean(),
});
export const SuperAdminPromoverEntrada = z.object({ email: Email, motivo: Motivo });
export const SuperMotivoEntrada = z.object({ motivo: Motivo });

/* ----------------------------------------------------------- visão geral */
export const SuperAlerta = z.object({
  tipo: z.string(),
  gravidade: z.enum(['atencao', 'falha']),
  texto: z.string(),
  /** Caminho do painel já filtrado (ex.: /super/clientes?status=inadimplente). */
  link: z.string(),
});
export const SuperVisaoGeralResposta = z.object({
  calculadoEm: DataHora,
  competencia: z.string(),
  /**
   * Receita recorrente mensal: soma do valor mensal das assinaturas vinculadas ao Asaas de
   * clientes `ativa` ou `inadimplente`, sem liberação manual vigente. Ficam fora: teste
   * (piloto), suspensa, cancelada e cortesia.
   */
  receitaRecorrenteCentavos: Centavos,
  clientesPagantes: z.number().int(),
  recebidoMesCentavos: Centavos,
  emAbertoCentavos: Centavos,
  vencidoCentavos: Centavos,
  testesVencendo: z.number().int(),
  cortesias: z.number().int(),
  porSituacao: z.partialRecord(z.enum(STATUS_ASSINATURA_SAAS), z.number().int()),
  novosMes: z.number().int(),
  canceladosMes: z.number().int(),
  alertas: z.array(SuperAlerta),
});

/* --------------------------------------------------------------- clientes */
export const CsvResposta = z.object({ nome: z.string(), conteudo: z.string() });
export const SuperPrecoClienteResposta = z.object({
  id: Uuid,
  valorMensalCentavos: Centavos.nullable(),
  descontoPercentual: z.number().int().nullable(),
  validoAte: z.string().nullable(),
  motivo: z.string(),
  criadoEm: DataHora,
  revogadoEm: DataHora.nullable(),
});
export const SuperFaturaResposta = z.object({
  id: Uuid,
  condominioId: Uuid,
  condominioNome: z.string(),
  competencia: z.string(),
  valorCentavos: Centavos,
  vencimento: z.string(),
  status: z.enum(STATUS_FATURA_SAAS),
  pagoEm: DataHora.nullable(),
});
export const SuperEmailResposta = z.object({
  id: Uuid,
  tipo: z.string(),
  status: z.enum(STATUS_EMAIL_PLATAFORMA),
  destinatario: z.string(),
  condominioNome: z.string().nullable(),
  criadoEm: DataHora,
  enviadoEm: DataHora.nullable(),
});
export const SuperClienteDetalhe = z.object({
  cliente: SuperCondominioResposta,
  cadastro: z.object({
    razaoSocial: z.string(),
    nomeFantasia: z.string(),
    cnpj: z.string(),
    tipo: ZTipoCondominio,
    endereco: Endereco,
  }),
  /** Só os responsáveis (síndico e subsíndico): moradores nunca aparecem aqui. */
  responsaveis: z.array(z.object({ nome: z.string(), email: z.string(), papel: z.string() })),
  convitesSindico: z.array(z.object({ email: z.string(), status: z.string(), expiraEm: DataHora })),
  numeros: z.object({
    unidades: z.number().int(),
    membrosAtivos: z.number().int(),
    moradores: z.number().int(),
  }),
  acesso: z.object({
    acessoManualMotivo: z.string().nullable(),
    acessoManualPorNome: z.string().nullable(),
    acessoManualEm: DataHora.nullable(),
  }),
  assinatura: z.object({
    vinculada: z.boolean(),
    ambiente: z.enum(AMBIENTES_ASAAS).nullable(),
    formaPagamento: z.enum(FORMAS_PAGAMENTO_SAAS).nullable(),
    valorCentavos: Centavos,
    proximoVencimento: z.string().nullable(),
    /** Pedido na fila ou criação no Asaas sem resposta. */
    emProcessamento: z.boolean(),
    criacaoSemResposta: z.boolean(),
  }),
  preco: z.object({
    /** Valor que vale hoje (o do Asaas, se vinculada). */
    atualCentavos: Centavos.nullable(),
    /** Pela configuração e pelo preço do cliente. Nulo: sem preço configurado. */
    calculadoCentavos: Centavos.nullable(),
    precosCliente: z.array(SuperPrecoClienteResposta),
  }),
  faturas: z.array(SuperFaturaResposta),
  emails: z.array(SuperEmailResposta),
  notas: z.array(
    z.object({ id: Uuid, autorNome: z.string().nullable(), texto: z.string(), criadoEm: DataHora }),
  ),
  historico: z.array(
    z.object({
      acao: z.string(),
      usuarioNome: z.string().nullable(),
      em: DataHora,
      motivo: z.string().nullable(),
    }),
  ),
});
export const SuperClienteAtualizarEntrada = z.object({
  razaoSocial: Texto(200).optional(),
  nomeFantasia: Texto(200).optional(),
  cnpj: Cnpj.optional(),
  tipo: ZTipoCondominio.optional(),
  endereco: Endereco.optional(),
  motivo: Motivo,
});
export const SuperClienteCriarEntrada = z.object({
  cnpj: Cnpj,
  razaoSocial: Texto(200),
  nomeFantasia: Texto(200),
  tipo: ZTipoCondominio,
  endereco: Endereco,
  diaVencimento: z.number().int().min(1).max(28),
  sindico: z.object({ nome: Texto(120), email: Email }),
  motivo: Motivo,
  chave: ChaveIdempotencia,
});
export const SuperNotaEntrada = z.object({ texto: Texto(2000) });

/* ----------------------------------------------------------------- acesso */
export const SuperAcessoEntrada = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('liberar'), ate: Dia.nullable(), motivo: Motivo }),
  z.object({ acao: z.literal('bloquear'), motivo: Motivo }),
  /** Volta à regra normal (fim antecipado da liberação ou desbloqueio). */
  z.object({ acao: z.literal('regra_normal'), motivo: Motivo }),
]);

/* ------------------------------------------------------------------ planos */
export const SuperPlanoEntrada = z
  .object({
    precoBaseCentavos: CentavosNaoNegativo,
    precoPorUnidadeCentavos: CentavosNaoNegativo,
    diasTeste: z.number().int().min(0).max(DIAS_TESTE_MAXIMO),
    diasTolerancia: z.number().int().min(0).max(TOLERANCIA_MAXIMA_DIAS),
    /** Vazio = agora. Só vale para frente. */
    vigenteDesde: DataHora.optional(),
    motivo: Motivo,
  })
  .refine((p) => p.precoBaseCentavos + p.precoPorUnidadeCentavos > 0, {
    message: 'Defina um preço maior que zero.',
    path: ['precoBaseCentavos'],
  });
export const SuperPlanoResposta = z.object({
  id: Uuid,
  precoBaseCentavos: Centavos,
  precoPorUnidadeCentavos: Centavos,
  diasTeste: z.number().int(),
  diasTolerancia: z.number().int(),
  vigenteDesde: DataHora,
  motivo: z.string(),
  criadoPorNome: z.string().nullable(),
  criadoEm: DataHora,
});
export const SuperPlanosResposta = z.object({
  /** De onde vem o preço que vale agora. */
  origem: z.enum(['banco', 'ambiente', 'nenhuma']),
  vigente: z
    .object({
      precoBaseCentavos: Centavos,
      precoPorUnidadeCentavos: Centavos,
      diasTeste: z.number().int().nullable(),
      diasTolerancia: z.number().int(),
    })
    .nullable(),
  historico: z.array(SuperPlanoResposta),
  /** Clientes vinculados cujo valor no Asaas difere do calculado hoje. */
  divergentes: z.number().int(),
});
export const SuperPrecoClienteEntrada = z
  .object({
    valorMensalCentavos: CentavosPositivo.optional(),
    descontoPercentual: z.number().int().min(1).max(100).optional(),
    validoAte: Dia.nullable(),
    motivo: Motivo,
  })
  .refine((p) => (p.valorMensalCentavos === undefined) !== (p.descontoPercentual === undefined), {
    message: 'Informe um valor fixo ou um desconto, não os dois.',
    path: ['valorMensalCentavos'],
  });
export const SuperPrecoRevogarParams = z.object({ id: Uuid, precoId: Uuid });

/* ------------------------------------------------------- assinatura e faturas */
export const OperacaoResposta = z.object({
  /** Job da fila: a tela acompanha até `concluido` ou `morto`. */
  id: Uuid,
  tipo: z.string(),
  status: z.enum(STATUS_JOB),
  ultimoErro: z.string().nullable(),
});
export const SuperAssinaturaCriarEntrada = z.object({
  formaPagamento: z.enum(FORMAS_PAGAMENTO_SAAS),
  motivo: Motivo,
  chave: ChaveIdempotencia,
});
export const SuperAssinaturaAlterarEntrada = z
  .object({
    formaPagamento: z.enum(FORMAS_PAGAMENTO_SAAS).optional(),
    proximoVencimento: Dia.optional(),
    motivo: Motivo,
    chave: ChaveIdempotencia,
  })
  .refine((p) => p.formaPagamento || p.proximoVencimento, {
    message: 'Escolha o que mudar.',
    path: ['formaPagamento'],
  });
export const SuperFaturasQuery = CursorQuery.extend({
  status: z.enum(STATUS_FATURA_SAAS).optional(),
  condominioId: Uuid.optional(),
  de: Dia.optional(),
  ate: Dia.optional(),
});
export const SuperFaturasResposta = z.object({
  itens: z.array(SuperFaturaResposta),
  proximoCursor: z.string().nullable(),
  totais: z.object({ quantidade: z.number().int(), valorCentavos: Centavos }),
});
export const SuperFaturaDetalhe = SuperFaturaResposta.extend({
  formaPagamento: z.enum(FORMAS_PAGAMENTO_SAAS).nullable(),
  pixCopiaECola: z.string().nullable(),
  urlBoleto: z.string().nullable(),
  /** Operação em andamento ou a última desta fatura. */
  operacao: OperacaoResposta.nullable(),
});
export const SuperFaturaAcaoEntrada = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('reenviar_email'), motivo: Motivo, chave: ChaveIdempotencia }),
  z.object({
    acao: z.literal('prorrogar'),
    vencimento: Dia,
    motivo: Motivo,
    chave: ChaveIdempotencia,
  }),
  z.object({ acao: z.literal('cancelar'), motivo: Motivo, chave: ChaveIdempotencia }),
  z.object({
    acao: z.literal('receber_dinheiro'),
    pagoEm: Dia,
    motivo: Motivo,
    chave: ChaveIdempotencia,
  }),
  z.object({ acao: z.literal('estornar'), motivo: Motivo, chave: ChaveIdempotencia }),
]);
export const TIPOS_PENDENCIA_SAAS = [
  'criacao_sem_resposta',
  'falha_asaas',
  'evento_morto',
  'ambiente_divergente',
  'valor_desatualizado',
] as const;
export const SuperPendenciaResposta = z.object({
  tipo: z.enum(TIPOS_PENDENCIA_SAAS),
  condominioId: Uuid.nullable(),
  condominioNome: z.string().nullable(),
  texto: z.string(),
  /** Job que resolve a pendência ao ser reprocessado (o worker consulta o Asaas antes). */
  jobId: Uuid.nullable(),
  desde: DataHora,
});

/* ------------------------------------------------------------------ Asaas */
export const SuperAsaasResposta = z.object({
  configurado: z.boolean(),
  ambiente: z.enum(AMBIENTES_ASAAS).nullable(),
  webhookConfigurado: z.boolean(),
  ultimoContatoEm: DataHora.nullable(),
  ultimoEventoEm: DataHora.nullable(),
  eventosPendentes: z.number().int(),
  falhas: z.number().int(),
  /** Vínculos criados em outro ambiente: as operações ficam bloqueadas. */
  vinculosOutroAmbiente: z.number().int(),
  teste: z.object({ em: DataHora, ok: z.boolean(), mensagem: z.string() }).nullable(),
  webhook: z
    .object({
      em: DataHora,
      ok: z.boolean(),
      mensagem: z.string(),
      eventosFaltando: z.array(z.string()),
    })
    .nullable(),
  operacao: OperacaoResposta.nullable(),
});

/* -------------------------------------------------------------- usuários */
export const SuperUsuariosQuery = CursorQuery.extend({ busca: z.string().max(100).optional() });
export const SuperUsuarioResposta = z.object({
  id: Uuid,
  nome: z.string(),
  email: z.string(),
  emailConfirmado: z.boolean(),
  totpAtivo: z.boolean(),
  bloqueado: z.boolean(),
  superadmin: z.boolean(),
  vinculos: z.array(
    z.object({ condominioId: Uuid, condominioNome: z.string(), papel: z.string() }),
  ),
  ultimoAcessoEm: DataHora.nullable(),
});
export const SuperUsuarioAcaoEntrada = z.object({
  acao: z.enum([
    'reenviar_confirmacao',
    'enviar_recuperacao',
    'encerrar_sessoes',
    'bloquear',
    'desbloquear',
  ]),
  motivo: Motivo,
});

/* ------------------------------------------------------------------ saúde */
export const SuperJobsQuery = CursorQuery.extend({
  status: z.enum(STATUS_JOB).optional(),
  tipo: z.string().max(60).optional(),
});

/* ---------------------------------------------------------------- e-mails */
export const SuperEmailsQuery = CursorQuery.extend({
  tipo: z.string().max(60).optional(),
  status: z.enum(STATUS_EMAIL_PLATAFORMA).optional(),
});
export const SuperModeloResposta = z.object({ id: z.string(), nome: z.string(), para: z.string() });
export const SuperModeloParams = z.object({ modelo: z.string().regex(/^[a-z0-9_]{1,60}$/) });
export const SuperModeloTexto = z.object({ assunto: z.string(), texto: z.string() });
export const PublicoComunicado = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('todos') }),
  z.object({
    tipo: z.literal('situacao'),
    status: z.array(z.enum(STATUS_ASSINATURA_SAAS)).min(1),
  }),
  z.object({ tipo: z.literal('escolhidos'), condominioIds: z.array(Uuid).min(1).max(500) }),
]);
export const SuperComunicadoEntrada = z.object({
  titulo: Texto(120),
  /** Texto puro: escapado no e-mail, sem HTML nem links. */
  texto: Texto(4000),
  publico: PublicoComunicado,
});
export const SuperComunicadoPrevia = z.object({
  destinatarios: z.number().int(),
  assunto: z.string(),
  texto: z.string(),
});
export const SuperComunicadoEnviarEntrada = SuperComunicadoEntrada.extend({
  /** Quantidade vista na prévia: se mudou, a tela mostra de novo antes de enviar. */
  destinatariosConfirmados: z.number().int().min(1),
  chave: ChaveIdempotencia,
});
export const SuperComunicadoResposta = z.object({
  id: Uuid,
  titulo: z.string(),
  destinatarios: z.number().int(),
  enviados: z.number().int(),
  falhas: z.number().int(),
  criadoPorNome: z.string().nullable(),
  criadoEm: DataHora,
});

/* ----------------------------------------------------------------- alertas */
export const SuperAlertasResposta = z.object({
  categorias: z.array(
    z.object({ id: z.string(), nome: z.string(), critica: z.boolean(), ativa: z.boolean() }),
  ),
});
export const SuperAlertasEntrada = z.object({ desligadas: z.array(z.string().max(60)).max(30) });
