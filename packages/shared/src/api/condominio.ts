/** Contratos de condomínio, unidades, membros, convites, importação e suporte (PRD §5.2, §6). */
import { z } from 'zod';
import {
  CRITERIOS_RATEIO,
  PESOS_VOTO,
  STATUS_ASSINATURA_SAAS,
  STATUS_CONVITE,
  STATUS_IMPORTACAO,
  TIPOS_CONDOMINIO,
  TIPOS_IMPORTACAO,
  TIPOS_UNIDADE,
  MULTA_MAXIMA_PONTOS_BASE,
} from '../dominio.js';
import { ZPapelCondominio, ZSubtipoMorador } from './auth.js';
import {
  CentavosNaoNegativo,
  Cnpj,
  DataHora,
  Email,
  FracaoIdeal,
  Json,
  PontosBase,
  Telefone,
  Texto,
  TextoOpcional,
  Uuid,
  Uuid as UuidRef,
} from './comum.js';

export const ZTipoCondominio = z.enum(TIPOS_CONDOMINIO);
export const ZTipoUnidade = z.enum(TIPOS_UNIDADE);

export const Endereco = z.object({
  cep: z.string().regex(/^\d{5}-?\d{3}$/, 'CEP inválido.'),
  logradouro: Texto(200),
  numero: Texto(20),
  complemento: TextoOpcional(100),
  bairro: Texto(100),
  cidade: Texto(100),
  uf: z.string().regex(/^[A-Z]{2}$/, 'UF inválida.'),
});

/** Régua de cobrança: dias relativos ao vencimento (PRD §7.5). */
export const ReguaCobranca = z.object({
  ativa: z.boolean(),
  dias: z.array(z.number().int().min(-30).max(120)).max(12),
  canais: z.array(z.enum(['email', 'push', 'whatsapp'])).min(1),
});

/**
 * `condominios.configuracoes` (jsonb validado por este schema, PRD §16). Toda leitura no
 * servidor passa por `ConfiguracoesCondominio.parse`, com padrões do PRD.
 */
export const ConfiguracoesCondominio = z.object({
  cobranca: z
    .object({
      diaVencimento: z.number().int().min(1).max(28).default(10),
      diasAntecedenciaGeracao: z.number().int().min(1).max(25).default(10),
      aprovacaoAutomatica: z.boolean().default(false),
      criterioOrdinaria: z.enum(CRITERIOS_RATEIO).default('fracao'),
      valorOrdinariaMensal: CentavosNaoNegativo.default(0),
      fundoReservaPontosBase: PontosBase.default(1000),
      multaPontosBase: z
        .number()
        .int()
        .min(0)
        .max(MULTA_MAXIMA_PONTOS_BASE, 'A multa não pode passar de 2% (limite legal).')
        .default(200),
      jurosMensalPontosBase: PontosBase.default(100),
      correcaoMonetaria: z.boolean().default(false),
      descontoPontualidadePontosBase: PontosBase.default(0),
    })
    .prefault({}),
  regua: ReguaCobranca.default({
    ativa: true,
    dias: [-3, 0, 3, 10, 30, 60],
    canais: ['email', 'push'],
  }),
  aprovacao: z
    .object({
      valorLimiteCentavos: CentavosNaoNegativo.default(100_000),
      aprovacoesNecessarias: z.number().int().min(1).max(20).default(2),
      maioriaDoConselho: z.boolean().default(false),
    })
    .prefault({}),
  voto: z
    .object({
      peso: z.enum(PESOS_VOTO).default('fracao'),
      bloquearInadimplente: z.boolean().default(true),
      limiteProcuracoesPorProcurador: z.number().int().min(0).max(50).default(3),
      antecedenciaEditalDias: z.number().int().min(0).max(60).default(10),
    })
    .prefault({}),
  acordos: z.object({ parcelasMaximas: z.number().int().min(1).max(60).default(12) }).prefault({}),
  ia: z
    .object({
      ligada: z.boolean().default(false),
      limiteDiario: z.number().int().min(0).max(1000).default(50),
    })
    .prefault({}),
  economia: z
    .object({ custoAdministradoraMensalCentavos: CentavosNaoNegativo.default(0) })
    .prefault({}),
  whatsapp: z.boolean().default(false),
});
export type ConfiguracoesCondominio = z.infer<typeof ConfiguracoesCondominio>;

/* ------------------------------------------------------------- condomínio */
export const CondominioCriarEntrada = z.object({
  cnpj: Cnpj,
  razaoSocial: Texto(200),
  nomeFantasia: Texto(200),
  tipo: ZTipoCondominio,
  endereco: Endereco,
  diaVencimento: z.number().int().min(1).max(28),
  /** Requisitos da assembleia eletrônica (Lei 14.309/2022) confirmados no assistente. */
  confirmouRequisitosAssembleia: z.boolean().default(false),
});

export const CondominioResposta = z.object({
  id: Uuid,
  cnpj: z.string(),
  razaoSocial: z.string(),
  nomeFantasia: z.string(),
  tipo: ZTipoCondominio,
  endereco: Endereco,
  configuracoes: ConfiguracoesCondominio,
  statusAssinatura: z.enum(STATUS_ASSINATURA_SAAS),
  convencaoDocumentoId: Uuid.nullable(),
  regimentoDocumentoId: Uuid.nullable(),
  criadoEm: DataHora,
});

export const CondominioAtualizarEntrada = z.object({
  razaoSocial: Texto(200).optional(),
  nomeFantasia: Texto(200).optional(),
  tipo: ZTipoCondominio.optional(),
  endereco: Endereco.optional(),
  /**
   * Configurações parciais: o servidor faz merge profundo com as atuais e valida o RESULTADO
   * com `ConfiguracoesCondominio` (multa ≤ 2% etc.) antes de gravar.
   */
  configuracoes: z.record(z.string(), z.unknown()).optional(),
  convencaoDocumentoId: Uuid.nullable().optional(),
  regimentoDocumentoId: Uuid.nullable().optional(),
});

/* ----------------------------------------------------------------- blocos */
export const BlocoEntrada = z.object({
  nome: Texto(60),
  ordem: z.number().int().min(0).default(0),
});
export const BlocoResposta = z.object({
  id: Uuid,
  nome: z.string(),
  ordem: z.number().int(),
  totalUnidades: z.number().int(),
});

/* --------------------------------------------------------------- unidades */
export const UnidadeEntrada = z.object({
  blocoId: Uuid.nullable(),
  numero: Texto(20),
  tipo: ZTipoUnidade,
  fracaoIdeal: FracaoIdeal,
  areaM2: z
    .string()
    .regex(/^\d{1,6}(\.\d{1,2})?$/, 'Área inválida.')
    .nullable()
    .optional(),
  /** Usuário que recebe a cobrança (responsável financeiro). */
  responsavelFinanceiroId: Uuid.nullable().optional(),
});
export const UnidadeAtualizarEntrada = UnidadeEntrada.partial();
export const UnidadeResposta = z.object({
  id: Uuid,
  blocoId: Uuid.nullable(),
  blocoNome: z.string().nullable(),
  numero: z.string(),
  rotulo: z.string(),
  tipo: ZTipoUnidade,
  fracaoIdeal: z.string(),
  areaM2: z.string().nullable(),
  responsavelFinanceiroId: Uuid.nullable(),
  cedidaGarantidora: z.boolean(),
  moradores: z.array(
    z.object({ usuarioId: Uuid, nome: z.string(), subtipo: ZSubtipoMorador.nullable() }),
  ),
});
export const UnidadesQuery = z.object({
  blocoId: Uuid.optional(),
  busca: z.string().max(60).optional(),
});
export const SomaFracoesResposta = z.object({ soma: z.string(), valida: z.boolean() });

export const VeiculoEntrada = z.object({
  unidadeId: Uuid,
  placa: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}-?\d[A-Z0-9]\d{2}$/, 'Placa inválida.'),
  modelo: Texto(60),
  cor: TextoOpcional(30),
});
export const VeiculoResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  placa: z.string(),
  modelo: z.string(),
  cor: z.string().nullable(),
});
export const PetEntrada = z.object({
  unidadeId: Uuid,
  nome: Texto(60),
  especie: Texto(30),
  observacao: TextoOpcional(200),
});
export const PetResposta = z.object({
  id: Uuid,
  unidadeId: Uuid,
  nome: z.string(),
  especie: z.string(),
  observacao: z.string().nullable(),
});

/* ---------------------------------------------------------------- membros */
export const MembroResposta = z.object({
  id: Uuid,
  usuarioId: Uuid,
  nome: z.string(),
  email: z.string(),
  papel: ZPapelCondominio,
  subtipo: ZSubtipoMorador.nullable(),
  unidadeId: Uuid.nullable(),
  ativo: z.boolean(),
  totpAtivo: z.boolean(),
  criadoEm: DataHora,
});
export const MembroAtualizarEntrada = z.object({
  papel: ZPapelCondominio.optional(),
  subtipo: ZSubtipoMorador.nullable().optional(),
  unidadeId: Uuid.nullable().optional(),
  ativo: z.boolean().optional(),
});
/** Troca de síndico (PRD §8.6): só com ata assinada e reautenticação. */
export const TrocarSindicoEntrada = z.object({ novoSindicoMembroId: Uuid, ataDocumentoId: Uuid });

/* --------------------------------------------------------------- convites */
export const ConviteEntrada = z
  .object({
    email: Email.optional(),
    telefone: Telefone.optional(),
    nome: Texto(120),
    papel: ZPapelCondominio,
    subtipo: ZSubtipoMorador.optional(),
    unidadeId: Uuid.optional(),
    /** Sem e-mail: gera um link para o síndico enviar à mão (PRD §6.4). */
    gerarLink: z.boolean().default(false),
  })
  .refine((v) => v.papel !== 'morador' || !!v.unidadeId, {
    message: 'Morador precisa de unidade.',
    path: ['unidadeId'],
  })
  .refine((v) => !!v.email || v.gerarLink, {
    message: 'Informe o e-mail ou gere um link.',
    path: ['email'],
  });
export const ConviteResposta = z.object({
  id: Uuid,
  nome: z.string(),
  email: z.string().nullable(),
  papel: ZPapelCondominio,
  unidadeId: Uuid.nullable(),
  status: z.enum(STATUS_CONVITE),
  expiraEm: DataHora,
  /** Só na criação com `gerarLink` (o token nunca é guardado em claro). */
  link: z.string().optional(),
});
export const ConviteInfoResposta = z.object({
  condominioNome: z.string(),
  nome: z.string(),
  papel: ZPapelCondominio,
  expiraEm: DataHora,
  /** Link manual: a conta nova cria a senha pelo e-mail do convite, não nesta tela (D52). */
  confirmarEmail: z.boolean(),
});

/* ------------------------------------------------------------- importação */
export const ImportacaoPreviewEntrada = z.object({
  tipo: z.enum(TIPOS_IMPORTACAO),
  arquivoId: UuidRef,
});
export const ImportacaoPreviewResposta = z.object({
  id: Uuid,
  tipo: z.enum(TIPOS_IMPORTACAO),
  status: z.enum(STATUS_IMPORTACAO),
  totalLinhas: z.number().int(),
  linhasValidas: z.number().int(),
  erros: z.array(
    z.object({ linha: z.number().int(), campo: z.string().nullable(), mensagem: z.string() }),
  ),
  amostra: z.array(Json).max(20),
});
export const ImportacaoConfirmarResposta = z.object({
  id: Uuid,
  gravados: z.record(z.string(), z.number().int()),
});
export const MODELOS_IMPORTACAO_URL = '/api/importacoes/modelos';

/* ----------------------------------------------------- acesso de suporte */
/** PRD §3: superadmin só vê dados detalhados com acesso concedido pelo síndico (72 h). */
export const AcessoSuporteEntrada = z.object({
  motivo: Texto(500),
  horas: z.number().int().min(1).max(72).default(72),
});
export const AcessoSuporteResposta = z.object({
  id: Uuid,
  motivo: z.string(),
  concedidoPor: z.string(),
  expiraEm: DataHora,
  revogadoEm: DataHora.nullable(),
});

/* -------------------------------------------------------------- auditoria */
export const AuditoriaQuery = z.object({
  entidade: z.string().max(60).optional(),
  usuarioId: Uuid.optional(),
  de: z.string().optional(),
  ate: z.string().optional(),
  cursor: z.string().max(200).optional(),
  limite: z.coerce.number().int().min(1).max(100).default(50),
});
export const AuditoriaItem = z.object({
  id: Uuid,
  usuarioNome: z.string().nullable(),
  acao: z.string(),
  entidade: z.string(),
  entidadeId: z.string().nullable(),
  antes: Json.nullable(),
  depois: Json.nullable(),
  ip: z.string().nullable(),
  porta: z.number().int().nullable(),
  em: DataHora,
});

/* --------------------------------------------------------------- arquivos */
export const ArquivoResposta = z.object({
  id: Uuid,
  nome: z.string(),
  tipo: z.string(),
  tamanho: z.number().int(),
  criadoEm: DataHora,
});

/* ------------------------------------------------------------- transição */
export const TransicaoResposta = z.object({
  checklist: z.array(z.object({ chave: z.string(), titulo: z.string(), feito: z.boolean() })),
  documentosPorBanco: z.record(z.string(), z.array(z.string())),
});
export const TransicaoAtualizarEntrada = z.object({
  chave: z.string().max(60),
  feito: z.boolean(),
});
export const EconomiaResposta = z.object({
  custoAdministradoraMensalCentavos: z.number().int(),
  custoKondifyMensalCentavos: z.number().int(),
  economiaAcumuladaCentavos: z.number().int(),
  meses: z.number().int(),
});
export const PainelGestaoResposta = z.object({
  saldos: z.array(z.object({ contaId: Uuid, nome: z.string(), saldoCentavos: z.number().int() })),
  inadimplencia: z.object({ valorCentavos: z.number().int(), percentual: z.number() }),
  arrecadacao: z.object({
    realizadoCentavos: z.number().int(),
    previstoCentavos: z.number().int(),
  }),
  despesasAAprovar: z.number().int(),
  proximasManutencoes: z.array(z.object({ id: Uuid, titulo: z.string(), vencimento: z.string() })),
  assembleiasAbertas: z.number().int(),
  alertas: z.array(z.object({ tipo: z.string(), mensagem: z.string() })),
});
