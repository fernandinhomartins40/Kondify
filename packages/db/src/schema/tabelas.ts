/**
 * Schema completo do Kondify (PRD §16). Colunas snake_case, ids uuid v7, datas timestamptz,
 * dias de negócio `date`, dinheiro `bigint` em centavos, enums `text` + CHECK.
 *
 * - Toda tabela de dados de condomínio tem `condominio_id` (NOT NULL, FK, índice) e RLS
 *   (migração 0001: função `kondify_aplicar_rls()`).
 * - Índice em TODA FK (lição R5-13); o teste `indices.test.ts` confere no catálogo.
 * - Tabelas e colunas além do PRD estão marcadas "extra" e explicadas em docs/DECISOES.md (D11).
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  ACESSOS_MANUAIS,
  AMBIENTES_ASAAS,
  BANCOS_CNAB,
  CANAIS_NOTIFICACAO,
  CATEGORIAS_MANUTENCAO,
  CATEGORIAS_NOTIFICACAO,
  CRITERIOS_RATEIO,
  CRITICIDADES,
  DECISOES_APROVACAO,
  FORMAS_PAGAMENTO_SAAS,
  MODALIDADES_ASSEMBLEIA,
  NATUREZAS_PLANO_CONTA,
  PAPEIS_CONDOMINIO,
  PAPEIS_PLATAFORMA,
  PASTAS_DOCUMENTO,
  PROVEDORES_BANCARIOS,
  PUBLICOS_COMUNICADO,
  RECORRENCIAS,
  STATUS_ACORDO,
  STATUS_ASSEMBLEIA,
  STATUS_ASSINATURA_SAAS,
  STATUS_COBRANCA,
  STATUS_COMPETENCIA,
  STATUS_CONEXAO,
  STATUS_CONTA_PAGAR,
  STATUS_CONTRATO,
  STATUS_CONVITE,
  STATUS_CONVITE_COTACAO,
  STATUS_COTACAO,
  STATUS_ENCOMENDA,
  STATUS_EXTRATO,
  STATUS_FATURA_SAAS,
  STATUS_IMPORTACAO,
  STATUS_ITEM_ASSEMBLEIA,
  STATUS_EMAIL_PLATAFORMA,
  STATUS_JOB,
  STATUS_MULTA,
  STATUS_OCORRENCIA,
  STATUS_PEDIDO_FALA,
  STATUS_PENDENCIA,
  STATUS_PRESTACAO,
  STATUS_PROCURACAO,
  STATUS_PROPOSTA,
  STATUS_RATEIO,
  STATUS_REMESSA,
  STATUS_RESERVA,
  STATUS_VISITANTE,
  SUBTIPOS_MORADOR,
  TIPOS_ASSEMBLEIA,
  TIPOS_CONDOMINIO,
  TIPOS_CONSUMO,
  TIPOS_CONTA_FINANCEIRA,
  TIPOS_IMPORTACAO,
  TIPOS_ITEM_COBRANCA,
  TIPOS_LANCAMENTO,
  TIPOS_MULTA,
  TIPOS_PENDENCIA,
  TIPOS_PROCURACAO,
  TIPOS_QUORUM,
  TIPOS_UNIDADE,
  TIPOS_VISITANTE,
  USOS_IA,
  VISIBILIDADES_DOCUMENTO,
} from '@kondify/shared';
import { atualizadoEm, centavos, criadoEm, id, noDominio, ts } from './comum.js';

type Colunas = Record<string, AnyPgColumn>;

/** Um índice por coluna (FKs e filtros), com nome `<tabela>_<coluna>_idx`. */
function indices(tabela: string, t: unknown, ...colunas: string[]) {
  const c = t as Colunas;
  return colunas.map((nome) => {
    const col = c[nome];
    if (!col) throw new Error(`coluna inexistente ${tabela}.${nome}`);
    return index(`${tabela}_${col.name}_idx`).on(col);
  });
}

const condominioId = () =>
  uuid('condominio_id')
    .notNull()
    .references((): AnyPgColumn => condominios.id);
const usuarioRef = (nome: string) => uuid(nome).references((): AnyPgColumn => usuarios.id);
const arquivoRef = (nome: string) => uuid(nome).references((): AnyPgColumn => arquivos.id);

/* ===================================================== plataforma e acesso */

export const usuarios = pgTable(
  'usuarios',
  {
    id: id(),
    nome: text('nome').notNull(),
    email: text('email').notNull(),
    /** HMAC do CPF: busca só por igualdade (R1-11). */
    cpfHash: text('cpf_hash'),
    cpfCifrado: text('cpf_cifrado'),
    telefone: text('telefone'),
    senhaHash: text('senha_hash'),
    totpSegredoCifrado: text('totp_segredo_cifrado'),
    totpAtivo: boolean('totp_ativo').notNull().default(false),
    totpAtivadoEm: ts('totp_ativado_em'),
    papelPlataforma: text('papel_plataforma').notNull().default('usuario'),
    termosAceitosEm: ts('termos_aceitos_em'),
    /** extra: preferências de notificação (PRD §12). */
    preferencias: jsonb('preferencias').notNull().default({}),
    /** Bloqueio da conta (login e todas as sessões). O superadmin bloqueia com 9999-12-31. */
    bloqueadoAte: ts('bloqueado_ate'),
    /** extra (A14): quando o link de senha enviado ao e-mail foi usado. */
    emailConfirmadoEm: ts('email_confirmado_em'),
    anonimizadoEm: ts('anonimizado_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    uniqueIndex('usuarios_email_uq').on(sql`lower(${t.email})`),
    uniqueIndex('usuarios_cpf_hash_uq').on(t.cpfHash),
    noDominio('usuarios_papel_plataforma_ck', 'papel_plataforma', PAPEIS_PLATAFORMA),
  ],
);

export const codigosRecuperacao = pgTable(
  'codigos_recuperacao',
  {
    id: id(),
    usuarioId: usuarioRef('usuario_id').notNull(),
    codigoHash: text('codigo_hash').notNull(),
    usadoEm: ts('usado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('codigos_recuperacao', t, 'usuarioId')],
);

export const sessoes = pgTable(
  'sessoes',
  {
    id: id(),
    usuarioId: usuarioRef('usuario_id').notNull(),
    tokenHash: text('token_hash').notNull().unique('sessoes_token_hash_uq'),
    expiraEm: ts('expira_em').notNull(),
    ultimoUsoEm: ts('ultimo_uso_em').notNull().defaultNow(),
    /** TOTP confirmado nesta sessão. */
    doisFatoresEm: ts('dois_fatores_em'),
    /** Reautenticação (senha + TOTP) para ações críticas: vale 10 min (PRD §3). */
    reautenticadoEm: ts('reautenticado_em'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    revogadaEm: ts('revogada_em'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('sessoes', t, 'usuarioId', 'expiraEm')],
);

/** extra: token de recuperação de senha (hash, uso único). */
export const tokensSenha = pgTable(
  'tokens_senha',
  {
    id: id(),
    usuarioId: usuarioRef('usuario_id').notNull(),
    tokenHash: text('token_hash').notNull().unique('tokens_senha_token_hash_uq'),
    expiraEm: ts('expira_em').notNull(),
    usadoEm: ts('usado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('tokens_senha', t, 'usuarioId')],
);

/** Rate limit persistente (PRD §13.1, lição R1-10): sobrevive a reinício e deploy. */
export const tentativasAcesso = pgTable(
  'tentativas_acesso',
  {
    id: id(),
    chave: text('chave').notNull().unique('tentativas_acesso_chave_uq'),
    contador: integer('contador').notNull().default(0),
    janelaInicio: ts('janela_inicio').notNull().defaultNow(),
    /** Bloqueio progressivo (login por conta). */
    falhasSeguidas: integer('falhas_seguidas').notNull().default(0),
    bloqueadoAte: ts('bloqueado_ate'),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [...indices('tentativas_acesso', t, 'atualizadoEm')],
);

/** Registro de acesso (Marco Civil, PRD §14.12): IP, porta e data/hora; 6 meses. */
export const registrosAcesso = pgTable(
  'registros_acesso',
  {
    id: id(),
    usuarioId: usuarioRef('usuario_id').notNull(),
    ip: text('ip').notNull(),
    porta: integer('porta'),
    userAgent: text('user_agent'),
    em: ts('em').notNull().defaultNow(),
  },
  (t) => [...indices('registros_acesso', t, 'usuarioId', 'em')],
);

/* ================================================================ condomínio */

export const condominios = pgTable(
  'condominios',
  {
    id: id(),
    cnpj: text('cnpj').notNull().unique('condominios_cnpj_uq'),
    razaoSocial: text('razao_social').notNull(),
    nomeFantasia: text('nome_fantasia').notNull(),
    tipo: text('tipo').notNull(),
    endereco: jsonb('endereco').notNull(),
    /** Validado por `ConfiguracoesCondominio` (@kondify/shared/api) em toda leitura. */
    configuracoes: jsonb('configuracoes').notNull().default({}),
    statusAssinatura: text('status_assinatura').notNull().default('piloto'),
    pilotoAte: date('piloto_ate'),
    convencaoDocumentoId: uuid('convencao_documento_id').references(
      (): AnyPgColumn => documentos.id,
    ),
    regimentoDocumentoId: uuid('regimento_documento_id').references(
      (): AnyPgColumn => documentos.id,
    ),
    /** extra: confirmação dos requisitos da assembleia eletrônica (Lei 14.309/2022). */
    requisitosAssembleiaEm: ts('requisitos_assembleia_em'),
    /** extra: checklist de transição da administradora. */
    transicao: jsonb('transicao').notNull().default({}),
    /** extra (A14): decisão manual do superadmin (regra `decidirAcesso`, @kondify/shared). */
    acessoManual: text('acesso_manual'),
    /** Último dia da liberação manual (inclusive); nulo = sem prazo. */
    acessoManualAte: date('acesso_manual_ate'),
    acessoManualMotivo: text('acesso_manual_motivo'),
    acessoManualPor: usuarioRef('acesso_manual_por'),
    acessoManualEm: ts('acesso_manual_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('condominios_tipo_ck', 'tipo', TIPOS_CONDOMINIO),
    noDominio('condominios_acesso_manual_ck', 'acesso_manual', ACESSOS_MANUAIS),
    noDominio('condominios_status_assinatura_ck', 'status_assinatura', STATUS_ASSINATURA_SAAS),
    ...indices(
      'condominios',
      t,
      'convencaoDocumentoId',
      'regimentoDocumentoId',
      'statusAssinatura',
      'acessoManualPor',
    ),
  ],
);

/** extra: arquivos enviados (PRD §13.3). Caminho aleatório fora do webroot; hash para integridade. */
export const arquivos = pgTable(
  'arquivos',
  {
    id: id(),
    condominioId: condominioId(),
    nomeOriginal: text('nome_original').notNull(),
    caminho: text('caminho').notNull().unique('arquivos_caminho_uq'),
    tipoMime: text('tipo_mime').notNull(),
    tamanho: integer('tamanho').notNull(),
    sha256: text('sha256').notNull(),
    enviadoPor: usuarioRef('enviado_por'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('arquivos', t, 'condominioId', 'enviadoPor')],
);

export const blocos = pgTable(
  'blocos',
  {
    id: id(),
    condominioId: condominioId(),
    nome: text('nome').notNull(),
    ordem: integer('ordem').notNull().default(0),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('blocos_nome_uq').on(t.condominioId, t.nome),
    ...indices('blocos', t, 'condominioId'),
  ],
);

export const unidades = pgTable(
  'unidades',
  {
    id: id(),
    condominioId: condominioId(),
    blocoId: uuid('bloco_id').references(() => blocos.id),
    numero: text('numero').notNull(),
    tipo: text('tipo').notNull(),
    fracaoIdeal: numeric('fracao_ideal', { precision: 9, scale: 6 }).notNull(),
    areaM2: numeric('area_m2', { precision: 8, scale: 2 }),
    responsavelFinanceiroId: usuarioRef('responsavel_financeiro_id'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    unique('unidades_numero_uq').on(t.condominioId, t.blocoId, t.numero).nullsNotDistinct(),
    noDominio('unidades_tipo_ck', 'tipo', TIPOS_UNIDADE),
    check('unidades_fracao_ck', sql`${t.fracaoIdeal} >= 0 and ${t.fracaoIdeal} <= 1`),
    ...indices('unidades', t, 'condominioId', 'blocoId', 'responsavelFinanceiroId'),
  ],
);

export const membros = pgTable(
  'membros',
  {
    id: id(),
    condominioId: condominioId(),
    usuarioId: usuarioRef('usuario_id').notNull(),
    papel: text('papel').notNull(),
    unidadeId: uuid('unidade_id').references(() => unidades.id),
    subtipo: text('subtipo'),
    ativo: boolean('ativo').notNull().default(true),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    unique('membros_papel_uq')
      .on(t.condominioId, t.usuarioId, t.papel, t.unidadeId)
      .nullsNotDistinct(),
    noDominio('membros_papel_ck', 'papel', PAPEIS_CONDOMINIO),
    noDominio('membros_subtipo_ck', 'subtipo', SUBTIPOS_MORADOR),
    check(
      'membros_morador_unidade_ck',
      sql`${t.papel} <> 'morador' or (${t.unidadeId} is not null and ${t.subtipo} is not null)`,
    ),
    ...indices('membros', t, 'condominioId', 'usuarioId', 'unidadeId'),
  ],
);

export const veiculos = pgTable(
  'veiculos',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    placa: text('placa').notNull(),
    modelo: text('modelo').notNull(),
    cor: text('cor'),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('veiculos_placa_uq').on(t.condominioId, t.placa),
    ...indices('veiculos', t, 'condominioId', 'unidadeId'),
  ],
);

export const pets = pgTable(
  'pets',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    nome: text('nome').notNull(),
    especie: text('especie').notNull(),
    observacao: text('observacao'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('pets', t, 'condominioId', 'unidadeId')],
);

export const convites = pgTable(
  'convites',
  {
    id: id(),
    condominioId: condominioId(),
    nome: text('nome').notNull(),
    email: text('email'),
    telefone: text('telefone'),
    papel: text('papel').notNull(),
    subtipo: text('subtipo'),
    unidadeId: uuid('unidade_id').references(() => unidades.id),
    /** Token de 32 bytes: só o hash fica no banco (PRD §6.4). */
    tokenHash: text('token_hash').notNull().unique('convites_token_hash_uq'),
    status: text('status').notNull().default('pendente'),
    /**
     * `manual`: o link saiu na tela, sem passar pelo e-mail. No aceite de conta nova, a senha só
     * é criada pelo link enviado ao e-mail do convite (D52).
     */
    envio: text('envio').notNull().default('email'),
    expiraEm: ts('expira_em').notNull(),
    aceitoEm: ts('aceito_em'),
    aceitoPor: usuarioRef('aceito_por'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('convites_papel_ck', 'papel', PAPEIS_CONDOMINIO),
    noDominio('convites_status_ck', 'status', STATUS_CONVITE),
    noDominio('convites_envio_ck', 'envio', ['email', 'manual']),
    noDominio('convites_subtipo_ck', 'subtipo', SUBTIPOS_MORADOR),
    ...indices('convites', t, 'condominioId', 'unidadeId', 'aceitoPor', 'criadoPor', 'expiraEm'),
  ],
);

/** PRD §3: acesso do superadmin aos dados de um condomínio, concedido pelo síndico, 72 h. */
export const acessosSuporte = pgTable(
  'acessos_suporte',
  {
    id: id(),
    condominioId: condominioId(),
    concedidoPor: usuarioRef('concedido_por').notNull(),
    motivo: text('motivo').notNull(),
    expiraEm: ts('expira_em').notNull(),
    revogadoEm: ts('revogado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('acessos_suporte', t, 'condominioId', 'concedidoPor')],
);

/** extra: importação da administradora antiga (pré-visualização → confirmação). */
export const importacoes = pgTable(
  'importacoes',
  {
    id: id(),
    condominioId: condominioId(),
    tipo: text('tipo').notNull(),
    status: text('status').notNull().default('pre_visualizada'),
    arquivoId: arquivoRef('arquivo_id').notNull(),
    resumo: jsonb('resumo').notNull().default({}),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('importacoes_tipo_ck', 'tipo', TIPOS_IMPORTACAO),
    noDominio('importacoes_status_ck', 'status', STATUS_IMPORTACAO),
    ...indices('importacoes', t, 'condominioId', 'arquivoId', 'criadoPor'),
  ],
);

/* ================================================================ financeiro */

export const contasFinanceiras = pgTable(
  'contas_financeiras',
  {
    id: id(),
    condominioId: condominioId(),
    nome: text('nome').notNull(),
    tipo: text('tipo').notNull(),
    banco: text('banco'),
    agencia: text('agencia'),
    conta: text('conta'),
    ativa: boolean('ativa').notNull().default(true),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('contas_financeiras_tipo_ck', 'tipo', TIPOS_CONTA_FINANCEIRA),
    ...indices('contas_financeiras', t, 'condominioId'),
  ],
);

export const planoContas = pgTable(
  'plano_contas',
  {
    id: id(),
    condominioId: condominioId(),
    codigo: text('codigo').notNull(),
    nome: text('nome').notNull(),
    natureza: text('natureza').notNull(),
    paiId: uuid('pai_id').references((): AnyPgColumn => planoContas.id),
    padrao: boolean('padrao').notNull().default(false),
    ativo: boolean('ativo').notNull().default(true),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('plano_contas_codigo_uq').on(t.condominioId, t.codigo),
    noDominio('plano_contas_natureza_ck', 'natureza', NATUREZAS_PLANO_CONTA),
    ...indices('plano_contas', t, 'condominioId', 'paiId'),
  ],
);

export const fornecedores = pgTable(
  'fornecedores',
  {
    id: id(),
    condominioId: condominioId(),
    nome: text('nome').notNull(),
    /** CPF ou CNPJ (só dígitos): bloqueia o conselheiro-fornecedor (PRD §7.6). */
    documento: text('documento').notNull(),
    email: text('email'),
    telefone: text('telefone'),
    observacao: text('observacao'),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('fornecedores_documento_uq').on(t.condominioId, t.documento),
    ...indices('fornecedores', t, 'condominioId'),
  ],
);

export const competencias = pgTable(
  'competencias',
  {
    id: id(),
    condominioId: condominioId(),
    mes: text('mes').notNull(),
    status: text('status').notNull().default('aberta'),
    fechadaPor: usuarioRef('fechada_por'),
    fechadaEm: ts('fechada_em'),
    justificativa: text('justificativa'),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('competencias_mes_uq').on(t.condominioId, t.mes),
    check('competencias_mes_ck', sql`${t.mes} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    noDominio('competencias_status_ck', 'status', STATUS_COMPETENCIA),
    ...indices('competencias', t, 'condominioId', 'fechadaPor'),
  ],
);

/**
 * Lançamento IMUTÁVEL (PRD §2.4): sem UPDATE/DELETE (trigger e REVOKE na migração 0001).
 * Corrigir = estornar (`estorno_de`) e lançar de novo. Mês fechado recusa lançamento com data dele.
 */
export const lancamentos = pgTable(
  'lancamentos',
  {
    id: id(),
    condominioId: condominioId(),
    contaFinanceiraId: uuid('conta_financeira_id')
      .notNull()
      .references(() => contasFinanceiras.id),
    planoContaId: uuid('plano_conta_id')
      .notNull()
      .references(() => planoContas.id),
    tipo: text('tipo').notNull(),
    valorCentavos: centavos('valor_centavos').notNull(),
    data: date('data').notNull(),
    competencia: text('competencia'),
    historico: text('historico').notNull(),
    fornecedorId: uuid('fornecedor_id').references(() => fornecedores.id),
    documentoId: arquivoRef('documento_id'),
    anexoPublico: boolean('anexo_publico').notNull().default(false),
    estornoDe: uuid('estorno_de').references((): AnyPgColumn => lancamentos.id),
    justificativa: text('justificativa'),
    cobrancaId: uuid('cobranca_id').references((): AnyPgColumn => cobrancas.id),
    criadoPor: usuarioRef('criado_por'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('lancamentos_tipo_ck', 'tipo', TIPOS_LANCAMENTO),
    check('lancamentos_valor_ck', sql`${t.valorCentavos} > 0`),
    check('lancamentos_estorno_ck', sql`${t.estornoDe} is null or ${t.justificativa} is not null`),
    uniqueIndex('lancamentos_estorno_de_uq').on(t.estornoDe),
    index('lancamentos_condominio_data_idx').on(t.condominioId, t.data),
    ...indices(
      'lancamentos',
      t,
      'contaFinanceiraId',
      'planoContaId',
      'fornecedorId',
      'documentoId',
      'cobrancaId',
      'criadoPor',
    ),
  ],
);

export const acordos = pgTable(
  'acordos',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    status: text('status').notNull().default('vigente'),
    totalCentavos: centavos('total_centavos').notNull(),
    entradaCentavos: centavos('entrada_centavos').notNull().default(0),
    parcelas: integer('parcelas').notNull(),
    quebradoEm: ts('quebrado_em'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('acordos_status_ck', 'status', STATUS_ACORDO),
    ...indices('acordos', t, 'condominioId', 'unidadeId', 'criadoPor'),
  ],
);

export const cobrancas = pgTable(
  'cobrancas',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    competencia: text('competencia').notNull(),
    vencimento: date('vencimento').notNull(),
    valorCentavos: centavos('valor_centavos').notNull(),
    status: text('status').notNull().default('rascunho'),
    provedor: text('provedor'),
    conexaoId: uuid('conexao_id').references((): AnyPgColumn => conexoesBancarias.id),
    nossoNumero: text('nosso_numero'),
    linhaDigitavel: text('linha_digitavel'),
    codigoBarras: text('codigo_barras'),
    pixCopiaCola: text('pix_copia_cola'),
    urlPdf: text('url_pdf'),
    pagoEm: date('pago_em'),
    valorPagoCentavos: centavos('valor_pago_centavos'),
    /** Cobrança original que entrou num acordo. */
    acordoId: uuid('acordo_id').references(() => acordos.id),
    /** extra: parcela gerada pelo acordo. */
    origemAcordoId: uuid('origem_acordo_id').references(() => acordos.id),
    cedida: boolean('cedida').notNull().default(false),
    /**
     * Regras de atraso gravadas na emissão: mudar a configuração não vale para trás. Nulas nas
     * cobranças anteriores a estas colunas, que seguem a configuração atual.
     */
    multaPontosBase: integer('multa_pontos_base'),
    jurosMensalPontosBase: integer('juros_mensal_pontos_base'),
    descontoPontualidadePontosBase: integer('desconto_pontualidade_pontos_base'),
    erroRegistro: text('erro_registro'),
    emitidaEm: ts('emitida_em'),
    registradaEm: ts('registrada_em'),
    canceladaEm: ts('cancelada_em'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('cobrancas_status_ck', 'status', STATUS_COBRANCA),
    // NULL passa no CHECK: cobrança ainda sem provedor.
    noDominio('cobrancas_provedor_ck', 'provedor', PROVEDORES_BANCARIOS),
    check('cobrancas_valor_ck', sql`${t.valorCentavos} >= 0`),
    check(
      'cobrancas_regras_ck',
      sql`${t.multaPontosBase} between 0 and 200 and ${t.jurosMensalPontosBase} >= 0 and ${t.descontoPontualidadePontosBase} between 0 and 10000`,
    ),
    uniqueIndex('cobrancas_nosso_numero_uq').on(t.condominioId, t.provedor, t.nossoNumero),
    index('cobrancas_condominio_competencia_idx').on(t.condominioId, t.competencia),
    index('cobrancas_condominio_status_vencimento_idx').on(t.condominioId, t.status, t.vencimento),
    ...indices('cobrancas', t, 'unidadeId', 'conexaoId', 'acordoId', 'origemAcordoId'),
  ],
);

export const cobrancaItens = pgTable(
  'cobranca_itens',
  {
    id: id(),
    condominioId: condominioId(),
    cobrancaId: uuid('cobranca_id')
      .notNull()
      .references(() => cobrancas.id, { onDelete: 'cascade' }),
    tipo: text('tipo').notNull(),
    descricao: text('descricao').notNull(),
    valorCentavos: centavos('valor_centavos').notNull(),
    /** Parcela de rateio, reserva ou multa que originou o item. */
    referenciaId: uuid('referencia_id'),
  },
  (t) => [
    noDominio('cobranca_itens_tipo_ck', 'tipo', TIPOS_ITEM_COBRANCA),
    ...indices('cobranca_itens', t, 'condominioId', 'cobrancaId', 'referenciaId'),
  ],
);

export const rateiosExtras = pgTable(
  'rateios_extras',
  {
    id: id(),
    condominioId: condominioId(),
    descricao: text('descricao').notNull(),
    totalCentavos: centavos('total_centavos').notNull(),
    parcelas: integer('parcelas').notNull(),
    criterio: text('criterio').notNull(),
    primeiraCompetencia: text('primeira_competencia').notNull(),
    planoContaId: uuid('plano_conta_id')
      .notNull()
      .references(() => planoContas.id),
    status: text('status').notNull().default('ativo'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('rateios_extras_criterio_ck', 'criterio', CRITERIOS_RATEIO),
    noDominio('rateios_extras_status_ck', 'status', STATUS_RATEIO),
    check('rateios_extras_total_ck', sql`${t.totalCentavos} > 0 and ${t.parcelas} > 0`),
    ...indices('rateios_extras', t, 'condominioId', 'planoContaId', 'criadoPor'),
  ],
);

export const rateioParcelas = pgTable(
  'rateio_parcelas',
  {
    id: id(),
    condominioId: condominioId(),
    rateioId: uuid('rateio_id')
      .notNull()
      .references(() => rateiosExtras.id),
    numero: integer('numero').notNull(),
    competencia: text('competencia').notNull(),
    valorCentavos: centavos('valor_centavos').notNull(),
  },
  (t) => [
    unique('rateio_parcelas_numero_uq').on(t.rateioId, t.numero),
    ...indices('rateio_parcelas', t, 'condominioId', 'rateioId'),
  ],
);

export const contasAPagar = pgTable(
  'contas_a_pagar',
  {
    id: id(),
    condominioId: condominioId(),
    fornecedorId: uuid('fornecedor_id')
      .notNull()
      .references(() => fornecedores.id),
    descricao: text('descricao').notNull(),
    valorCentavos: centavos('valor_centavos').notNull(),
    vencimento: date('vencimento').notNull(),
    planoContaId: uuid('plano_conta_id')
      .notNull()
      .references(() => planoContas.id),
    anexoId: arquivoRef('anexo_id'),
    linhaDigitavel: text('linha_digitavel'),
    status: text('status').notNull().default('rascunho'),
    aprovacoesNecessarias: integer('aprovacoes_necessarias').notNull().default(0),
    pagoEm: date('pago_em'),
    contaFinanceiraId: uuid('conta_financeira_id').references(() => contasFinanceiras.id),
    lancamentoId: uuid('lancamento_id').references(() => lancamentos.id),
    cotacaoId: uuid('cotacao_id').references((): AnyPgColumn => cotacoes.id),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('contas_a_pagar_status_ck', 'status', STATUS_CONTA_PAGAR),
    check('contas_a_pagar_valor_ck', sql`${t.valorCentavos} > 0`),
    index('contas_a_pagar_condominio_status_idx').on(t.condominioId, t.status),
    ...indices(
      'contas_a_pagar',
      t,
      'fornecedorId',
      'planoContaId',
      'anexoId',
      'contaFinanceiraId',
      'lancamentoId',
      'cotacaoId',
      'criadoPor',
    ),
  ],
);

export const aprovacoes = pgTable(
  'aprovacoes',
  {
    id: id(),
    condominioId: condominioId(),
    contaPagarId: uuid('conta_pagar_id').references(() => contasAPagar.id),
    cotacaoId: uuid('cotacao_id').references((): AnyPgColumn => cotacoes.id),
    membroId: uuid('membro_id')
      .notNull()
      .references(() => membros.id),
    decisao: text('decisao').notNull(),
    comentario: text('comentario'),
    em: ts('em').notNull().defaultNow(),
  },
  (t) => [
    noDominio('aprovacoes_decisao_ck', 'decisao', DECISOES_APROVACAO),
    check('aprovacoes_alvo_ck', sql`num_nonnulls(${t.contaPagarId}, ${t.cotacaoId}) = 1`),
    unique('aprovacoes_conta_membro_uq').on(t.contaPagarId, t.membroId),
    unique('aprovacoes_cotacao_membro_uq').on(t.cotacaoId, t.membroId),
    ...indices('aprovacoes', t, 'condominioId', 'contaPagarId', 'cotacaoId', 'membroId'),
  ],
);

export const leiturasConsumo = pgTable(
  'leituras_consumo',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    tipo: text('tipo').notNull(),
    competencia: text('competencia').notNull(),
    leituraAnterior: numeric('leitura_anterior', { precision: 12, scale: 3 }).notNull(),
    leituraAtual: numeric('leitura_atual', { precision: 12, scale: 3 }).notNull(),
    tarifaCentavos: centavos('tarifa_centavos').notNull(),
    valorCentavos: centavos('valor_centavos').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('leituras_consumo_tipo_ck', 'tipo', TIPOS_CONSUMO),
    unique('leituras_consumo_uq').on(t.unidadeId, t.tipo, t.competencia),
    ...indices('leituras_consumo', t, 'condominioId', 'unidadeId'),
  ],
);

export const orcamentos = pgTable(
  'orcamentos',
  {
    id: id(),
    condominioId: condominioId(),
    ano: integer('ano').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    unique('orcamentos_ano_uq').on(t.condominioId, t.ano),
    ...indices('orcamentos', t, 'condominioId'),
  ],
);

export const orcamentoItens = pgTable(
  'orcamento_itens',
  {
    id: id(),
    condominioId: condominioId(),
    orcamentoId: uuid('orcamento_id')
      .notNull()
      .references(() => orcamentos.id, { onDelete: 'cascade' }),
    planoContaId: uuid('plano_conta_id')
      .notNull()
      .references(() => planoContas.id),
    valorMensalCentavos: centavos('valor_mensal_centavos').notNull(),
  },
  (t) => [
    unique('orcamento_itens_uq').on(t.orcamentoId, t.planoContaId),
    ...indices('orcamento_itens', t, 'condominioId', 'orcamentoId', 'planoContaId'),
  ],
);

export const prestacoesContas = pgTable(
  'prestacoes_contas',
  {
    id: id(),
    condominioId: condominioId(),
    competencia: text('competencia').notNull(),
    status: text('status').notNull().default('rascunho'),
    balancete: jsonb('balancete').notNull(),
    documentoId: uuid('documento_id').references((): AnyPgColumn => documentos.id),
    comentarios: jsonb('comentarios').notNull().default([]),
    aprovadaEm: ts('aprovada_em'),
    publicadaEm: ts('publicada_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('prestacoes_contas_uq').on(t.condominioId, t.competencia),
    noDominio('prestacoes_contas_status_ck', 'status', STATUS_PRESTACAO),
    ...indices('prestacoes_contas', t, 'condominioId', 'documentoId'),
  ],
);

export const extratosImportados = pgTable(
  'extratos_importados',
  {
    id: id(),
    condominioId: condominioId(),
    contaFinanceiraId: uuid('conta_financeira_id')
      .notNull()
      .references(() => contasFinanceiras.id),
    arquivoId: arquivoRef('arquivo_id').notNull(),
    periodoInicio: date('periodo_inicio'),
    periodoFim: date('periodo_fim'),
    transacoes: jsonb('transacoes').notNull().default([]),
    status: text('status').notNull().default('importado'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('extratos_importados_status_ck', 'status', STATUS_EXTRATO),
    ...indices('extratos_importados', t, 'condominioId', 'contaFinanceiraId', 'arquivoId'),
  ],
);

export const conciliacaoPendencias = pgTable(
  'conciliacao_pendencias',
  {
    id: id(),
    condominioId: condominioId(),
    tipo: text('tipo').notNull(),
    criticidade: text('criticidade').notNull().default('media'),
    status: text('status').notNull().default('aberta'),
    descricao: text('descricao').notNull(),
    valorCentavos: centavos('valor_centavos'),
    cobrancaId: uuid('cobranca_id').references(() => cobrancas.id),
    lancamentoId: uuid('lancamento_id').references(() => lancamentos.id),
    eventoBancarioId: uuid('evento_bancario_id').references((): AnyPgColumn => eventosBancarios.id),
    extratoId: uuid('extrato_id').references(() => extratosImportados.id),
    justificativa: text('justificativa'),
    resolvidaPor: usuarioRef('resolvida_por'),
    resolvidaEm: ts('resolvida_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('conciliacao_pendencias_tipo_ck', 'tipo', TIPOS_PENDENCIA),
    noDominio('conciliacao_pendencias_criticidade_ck', 'criticidade', CRITICIDADES),
    noDominio('conciliacao_pendencias_status_ck', 'status', STATUS_PENDENCIA),
    index('conciliacao_pendencias_condominio_status_idx').on(t.condominioId, t.status),
    ...indices(
      'conciliacao_pendencias',
      t,
      'cobrancaId',
      'lancamentoId',
      'eventoBancarioId',
      'extratoId',
      'resolvidaPor',
    ),
  ],
);

/** extra: unidade com crédito cedido à garantidora (PRD §7.10). */
export const garantidoras = pgTable(
  'garantidoras',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    garantidora: text('garantidora').notNull(),
    inicio: date('inicio').notNull(),
    fim: date('fim'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('garantidoras', t, 'condominioId', 'unidadeId')],
);

/** extra: exportação ao contador (PRD §7.11), gerada no worker. */
export const exportacoes = pgTable(
  'exportacoes',
  {
    id: id(),
    condominioId: condominioId(),
    competencia: text('competencia').notNull(),
    status: text('status').notNull().default('pendente'),
    colunas: jsonb('colunas').notNull().default([]),
    arquivoCsvId: arquivoRef('arquivo_csv_id'),
    arquivoZipId: arquivoRef('arquivo_zip_id'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    check('exportacoes_status_ck', sql`${t.status} in ('pendente', 'pronta', 'falhou')`),
    ...indices('exportacoes', t, 'condominioId', 'arquivoCsvId', 'arquivoZipId', 'criadoPor'),
  ],
);

/* ==================================================================== bancos */

export const conexoesBancarias = pgTable(
  'conexoes_bancarias',
  {
    id: id(),
    condominioId: condominioId(),
    contaFinanceiraId: uuid('conta_financeira_id')
      .notNull()
      .references(() => contasFinanceiras.id),
    provedor: text('provedor').notNull(),
    bancoCnab: text('banco_cnab'),
    /** AES-256-GCM com nonce aleatório (PRD §2.8). Nunca em resposta, log ou dump em claro. */
    credenciaisCifradas: text('credenciais_cifradas').notNull(),
    chaveVersao: integer('chave_versao').notNull(),
    certificadoCifrado: text('certificado_cifrado'),
    camposPreenchidos: jsonb('campos_preenchidos').notNull().default([]),
    status: text('status').notNull().default('pendente'),
    ultimoTeste: ts('ultimo_teste'),
    ultimoErro: text('ultimo_erro'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('conexoes_bancarias_provedor_ck', 'provedor', PROVEDORES_BANCARIOS),
    noDominio('conexoes_bancarias_banco_cnab_ck', 'banco_cnab', BANCOS_CNAB),
    noDominio('conexoes_bancarias_status_ck', 'status', STATUS_CONEXAO),
    ...indices('conexoes_bancarias', t, 'condominioId', 'contaFinanceiraId', 'criadoPor'),
  ],
);

/** Idempotência por (provedor, id_evento) com ON CONFLICT DO NOTHING (PRD §8.4). */
export const eventosBancarios = pgTable(
  'eventos_bancarios',
  {
    id: id(),
    condominioId: condominioId(),
    conexaoId: uuid('conexao_id')
      .notNull()
      .references(() => conexoesBancarias.id),
    provedor: text('provedor').notNull(),
    idEvento: text('id_evento').notNull(),
    /** Só os campos necessários (sem payload Pix completo, PRD §14.10). */
    payloadResumido: jsonb('payload_resumido').notNull(),
    cobrancaId: uuid('cobranca_id').references(() => cobrancas.id),
    processadoEm: ts('processado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('eventos_bancarios_uq').on(t.provedor, t.idEvento),
    ...indices('eventos_bancarios', t, 'condominioId', 'conexaoId', 'cobrancaId', 'criadoEm'),
  ],
);

export const remessasCnab = pgTable(
  'remessas_cnab',
  {
    id: id(),
    condominioId: condominioId(),
    conexaoId: uuid('conexao_id')
      .notNull()
      .references(() => conexoesBancarias.id),
    nomeArquivo: text('nome_arquivo').notNull(),
    arquivoId: arquivoRef('arquivo_id').notNull(),
    quantidade: integer('quantidade').notNull(),
    status: text('status').notNull().default('gerada'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('remessas_cnab_status_ck', 'status', STATUS_REMESSA),
    ...indices('remessas_cnab', t, 'condominioId', 'conexaoId', 'arquivoId', 'criadoPor'),
  ],
);

export const retornosCnab = pgTable(
  'retornos_cnab',
  {
    id: id(),
    condominioId: condominioId(),
    conexaoId: uuid('conexao_id')
      .notNull()
      .references(() => conexoesBancarias.id),
    nomeArquivo: text('nome_arquivo').notNull(),
    arquivoId: arquivoRef('arquivo_id').notNull(),
    eventos: integer('eventos').notNull().default(0),
    baixas: integer('baixas').notNull().default(0),
    pendencias: integer('pendencias').notNull().default(0),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('retornos_cnab', t, 'condominioId', 'conexaoId', 'arquivoId', 'criadoPor')],
);

/* ================================================================ governança */

export const documentos = pgTable(
  'documentos',
  {
    id: id(),
    condominioId: condominioId(),
    titulo: text('titulo').notNull(),
    pasta: text('pasta').notNull(),
    visibilidade: text('visibilidade').notNull(),
    versao: integer('versao').notNull().default(1),
    versaoDe: uuid('versao_de').references((): AnyPgColumn => documentos.id),
    hashSha256: text('hash_sha256').notNull(),
    arquivoId: arquivoRef('arquivo_id').notNull(),
    /** Documento com assinatura é imutável (PRD §9.5). */
    assinado: boolean('assinado').notNull().default(false),
    criadoPor: usuarioRef('criado_por'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('documentos_pasta_ck', 'pasta', PASTAS_DOCUMENTO),
    noDominio('documentos_visibilidade_ck', 'visibilidade', VISIBILIDADES_DOCUMENTO),
    check('documentos_hash_ck', sql`${t.hashSha256} ~ '^[0-9a-f]{64}$'`),
    ...indices('documentos', t, 'condominioId', 'versaoDe', 'arquivoId', 'criadoPor'),
  ],
);

/** extra: quem precisa assinar cada documento. */
export const documentoSignatarios = pgTable(
  'documento_signatarios',
  {
    id: id(),
    condominioId: condominioId(),
    documentoId: uuid('documento_id')
      .notNull()
      .references(() => documentos.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('documento_signatarios_uq').on(t.documentoId, t.usuarioId),
    ...indices('documento_signatarios', t, 'condominioId', 'documentoId', 'usuarioId'),
  ],
);

export const assinaturas = pgTable(
  'assinaturas',
  {
    id: id(),
    condominioId: condominioId(),
    documentoId: uuid('documento_id')
      .notNull()
      .references(() => documentos.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    /** Usuário, CPF mascarado, e-mail, IP, porta, user agent, hora do servidor, hash, método. */
    evidencias: jsonb('evidencias').notNull(),
    codigoVerificacao: text('codigo_verificacao').notNull().unique('assinaturas_codigo_uq'),
    assinadoEm: ts('assinado_em').notNull().defaultNow(),
  },
  (t) => [
    unique('assinaturas_documento_usuario_uq').on(t.documentoId, t.usuarioId),
    ...indices('assinaturas', t, 'condominioId', 'documentoId', 'usuarioId'),
  ],
);

export const codigosAssinatura = pgTable(
  'codigos_assinatura',
  {
    id: id(),
    condominioId: condominioId(),
    documentoId: uuid('documento_id')
      .notNull()
      .references(() => documentos.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    hash: text('hash').notNull(),
    tentativas: integer('tentativas').notNull().default(0),
    expiraEm: ts('expira_em').notNull(),
    usadoEm: ts('usado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    check('codigos_assinatura_tentativas_ck', sql`${t.tentativas} between 0 and 5`),
    ...indices('codigos_assinatura', t, 'condominioId', 'documentoId', 'usuarioId', 'expiraEm'),
  ],
);

export const assembleias = pgTable(
  'assembleias',
  {
    id: id(),
    condominioId: condominioId(),
    tipo: text('tipo').notNull(),
    titulo: text('titulo').notNull(),
    dataHora: ts('data_hora').notNull(),
    modalidade: text('modalidade').notNull(),
    status: text('status').notNull().default('rascunho'),
    instrucoes: text('instrucoes'),
    linkVideo: text('link_video'),
    anexos: jsonb('anexos').notNull().default([]),
    convocadaEm: ts('convocada_em'),
    encerraEm: ts('encerra_em'),
    ataConteudo: text('ata_conteudo'),
    ataDocumentoId: uuid('ata_documento_id').references(() => documentos.id),
    requisitosConfirmadosEm: ts('requisitos_confirmados_em').notNull(),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('assembleias_tipo_ck', 'tipo', TIPOS_ASSEMBLEIA),
    noDominio('assembleias_modalidade_ck', 'modalidade', MODALIDADES_ASSEMBLEIA),
    noDominio('assembleias_status_ck', 'status', STATUS_ASSEMBLEIA),
    check('assembleias_link_ck', sql`${t.linkVideo} is null or ${t.linkVideo} like 'https://%'`),
    ...indices('assembleias', t, 'condominioId', 'ataDocumentoId', 'criadoPor'),
  ],
);

export const assembleiaItens = pgTable(
  'assembleia_itens',
  {
    id: id(),
    condominioId: condominioId(),
    assembleiaId: uuid('assembleia_id')
      .notNull()
      .references(() => assembleias.id),
    ordem: integer('ordem').notNull(),
    titulo: text('titulo').notNull(),
    descricao: text('descricao'),
    quorum: text('quorum').notNull(),
    quorumPersonalizadoPontosBase: integer('quorum_personalizado_pb'),
    secreto: boolean('secreto').notNull().default(false),
    opcoes: jsonb('opcoes').notNull().default(['sim', 'nao', 'abstencao']),
    status: text('status').notNull().default('pendente'),
    encerraEm: ts('encerra_em'),
    resultado: jsonb('resultado'),
    abertoEm: ts('aberto_em'),
    encerradoEm: ts('encerrado_em'),
  },
  (t) => [
    unique('assembleia_itens_ordem_uq').on(t.assembleiaId, t.ordem),
    noDominio('assembleia_itens_quorum_ck', 'quorum', TIPOS_QUORUM),
    noDominio('assembleia_itens_status_ck', 'status', STATUS_ITEM_ASSEMBLEIA),
    ...indices('assembleia_itens', t, 'condominioId', 'assembleiaId'),
  ],
);

export const presencas = pgTable(
  'presencas',
  {
    id: id(),
    condominioId: condominioId(),
    assembleiaId: uuid('assembleia_id')
      .notNull()
      .references(() => assembleias.id),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    peso: numeric('peso', { precision: 9, scale: 6 }).notNull(),
    em: ts('em').notNull().defaultNow(),
  },
  (t) => [
    unique('presencas_uq').on(t.assembleiaId, t.unidadeId),
    ...indices('presencas', t, 'condominioId', 'assembleiaId', 'unidadeId', 'usuarioId'),
  ],
);

export const procuracoes = pgTable(
  'procuracoes',
  {
    id: id(),
    condominioId: condominioId(),
    assembleiaId: uuid('assembleia_id')
      .notNull()
      .references(() => assembleias.id),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    outorganteUsuarioId: usuarioRef('outorgante_usuario_id').notNull(),
    procuradorUsuarioId: usuarioRef('procurador_usuario_id'),
    tipo: text('tipo').notNull(),
    arquivoId: arquivoRef('arquivo_id'),
    status: text('status').notNull().default('pendente'),
    validadaPor: usuarioRef('validada_por'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('procuracoes_tipo_ck', 'tipo', TIPOS_PROCURACAO),
    noDominio('procuracoes_status_ck', 'status', STATUS_PROCURACAO),
    ...indices(
      'procuracoes',
      t,
      'condominioId',
      'assembleiaId',
      'unidadeId',
      'outorganteUsuarioId',
      'procuradorUsuarioId',
      'arquivoId',
      'validadaPor',
    ),
  ],
);

/**
 * Um voto por unidade por item (o último vale; os anteriores ficam com `substituido_em`).
 * Item secreto: `opcao` fica NULL aqui (só a prova de participação) e a escolha vai para
 * `votos_secretos`, sem unidade, usuário nem horário (PRD §9.3, D12).
 */
export const votos = pgTable(
  'votos',
  {
    id: id(),
    condominioId: condominioId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => assembleiaItens.id),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    opcao: text('opcao'),
    peso: numeric('peso', { precision: 9, scale: 6 }).notNull(),
    votanteUsuarioId: usuarioRef('votante_usuario_id').notNull(),
    procuracaoId: uuid('procuracao_id').references(() => procuracoes.id),
    comprovante: text('comprovante').notNull(),
    substituidoEm: ts('substituido_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    uniqueIndex('votos_vigente_uq')
      .on(t.itemId, t.unidadeId)
      .where(sql`${t.substituidoEm} is null`),
    ...indices(
      'votos',
      t,
      'condominioId',
      'itemId',
      'unidadeId',
      'votanteUsuarioId',
      'procuracaoId',
    ),
  ],
);

/** extra: escolha do voto secreto, sem identidade nem horário. */
export const votosSecretos = pgTable(
  'votos_secretos',
  {
    id: id(),
    condominioId: condominioId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => assembleiaItens.id),
    opcao: text('opcao').notNull(),
    peso: numeric('peso', { precision: 9, scale: 6 }).notNull(),
  },
  (t) => [...indices('votos_secretos', t, 'condominioId', 'itemId')],
);

export const pedidosFala = pgTable(
  'pedidos_fala',
  {
    id: id(),
    condominioId: condominioId(),
    assembleiaId: uuid('assembleia_id')
      .notNull()
      .references(() => assembleias.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    status: text('status').notNull().default('aguardando'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('pedidos_fala_status_ck', 'status', STATUS_PEDIDO_FALA),
    ...indices('pedidos_fala', t, 'condominioId', 'assembleiaId', 'usuarioId'),
  ],
);

/** extra: chat moderado da sessão ao vivo. */
export const mensagensAssembleia = pgTable(
  'mensagens_assembleia',
  {
    id: id(),
    condominioId: condominioId(),
    assembleiaId: uuid('assembleia_id')
      .notNull()
      .references(() => assembleias.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    texto: text('texto').notNull(),
    oculta: boolean('oculta').notNull().default(false),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('mensagens_assembleia', t, 'condominioId', 'assembleiaId', 'usuarioId')],
);

/* ======================================================= comunidade e operação */

export const comunicados = pgTable(
  'comunicados',
  {
    id: id(),
    condominioId: condominioId(),
    titulo: text('titulo').notNull(),
    corpo: text('corpo').notNull(),
    publico: text('publico').notNull(),
    /** blocoIds, unidadeIds ou papéis, conforme o público. */
    alvo: jsonb('alvo').notNull().default({}),
    anexos: jsonb('anexos').notNull().default([]),
    fixado: boolean('fixado').notNull().default(false),
    agendadoPara: ts('agendado_para'),
    publicadoEm: ts('publicado_em'),
    exigeConfirmacao: boolean('exige_confirmacao').notNull().default(false),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('comunicados_publico_ck', 'publico', PUBLICOS_COMUNICADO),
    ...indices('comunicados', t, 'condominioId', 'criadoPor', 'publicadoEm'),
  ],
);

export const comunicadoLeituras = pgTable(
  'comunicado_leituras',
  {
    id: id(),
    condominioId: condominioId(),
    comunicadoId: uuid('comunicado_id')
      .notNull()
      .references(() => comunicados.id, { onDelete: 'cascade' }),
    usuarioId: usuarioRef('usuario_id').notNull(),
    lidoEm: ts('lido_em').notNull().defaultNow(),
  },
  (t) => [
    unique('comunicado_leituras_uq').on(t.comunicadoId, t.usuarioId),
    ...indices('comunicado_leituras', t, 'condominioId', 'comunicadoId', 'usuarioId'),
  ],
);

export const areasComuns = pgTable(
  'areas_comuns',
  {
    id: id(),
    condominioId: condominioId(),
    nome: text('nome').notNull(),
    descricao: text('descricao'),
    /** Antecedência, duração, limite por unidade/mês, aprovação, bloqueio, prazo de cancelamento. */
    regras: jsonb('regras').notNull().default({}),
    taxaCentavos: centavos('taxa_centavos').notNull().default(0),
    termoUso: text('termo_uso'),
    ativa: boolean('ativa').notNull().default(true),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('areas_comuns', t, 'condominioId')],
);

export const reservas = pgTable(
  'reservas',
  {
    id: id(),
    condominioId: condominioId(),
    areaId: uuid('area_id')
      .notNull()
      .references(() => areasComuns.id),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    inicio: ts('inicio').notNull(),
    fim: ts('fim').notNull(),
    status: text('status').notNull().default('pendente'),
    taxaCentavos: centavos('taxa_centavos').notNull().default(0),
    cobrancaId: uuid('cobranca_id').references(() => cobrancas.id),
    observacao: text('observacao'),
    motivo: text('motivo'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('reservas_status_ck', 'status', STATUS_RESERVA),
    check('reservas_periodo_ck', sql`${t.fim} > ${t.inicio}`),
    index('reservas_area_inicio_idx').on(t.areaId, t.inicio),
    ...indices('reservas', t, 'condominioId', 'unidadeId', 'usuarioId', 'cobrancaId'),
  ],
);

export const ocorrencias = pgTable(
  'ocorrencias',
  {
    id: id(),
    condominioId: condominioId(),
    autorUsuarioId: usuarioRef('autor_usuario_id').notNull(),
    unidadeId: uuid('unidade_id').references(() => unidades.id),
    categoria: text('categoria').notNull(),
    descricao: text('descricao').notNull(),
    fotos: jsonb('fotos').notNull().default([]),
    privada: boolean('privada').notNull().default(true),
    status: text('status').notNull().default('aberta'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('ocorrencias_status_ck', 'status', STATUS_OCORRENCIA),
    ...indices('ocorrencias', t, 'condominioId', 'autorUsuarioId', 'unidadeId'),
  ],
);

export const ocorrenciaMensagens = pgTable(
  'ocorrencia_mensagens',
  {
    id: id(),
    condominioId: condominioId(),
    ocorrenciaId: uuid('ocorrencia_id')
      .notNull()
      .references(() => ocorrencias.id),
    autorUsuarioId: usuarioRef('autor_usuario_id').notNull(),
    texto: text('texto').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('ocorrencia_mensagens', t, 'condominioId', 'ocorrenciaId', 'autorUsuarioId')],
);

export const multas = pgTable(
  'multas',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    tipo: text('tipo').notNull(),
    artigoRegimento: text('artigo_regimento').notNull(),
    descricao: text('descricao').notNull(),
    valorCentavos: centavos('valor_centavos').notNull().default(0),
    status: text('status').notNull().default('notificada'),
    prazoDefesa: date('prazo_defesa').notNull(),
    defesa: text('defesa'),
    /** Ids de `arquivos` enviados pelo próprio morador com a defesa. */
    defesaAnexos: jsonb('defesa_anexos').notNull().default([]),
    decisao: text('decisao'),
    cobrancaId: uuid('cobranca_id').references(() => cobrancas.id),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('multas_tipo_ck', 'tipo', TIPOS_MULTA),
    noDominio('multas_status_ck', 'status', STATUS_MULTA),
    ...indices('multas', t, 'condominioId', 'unidadeId', 'cobrancaId', 'criadoPor'),
  ],
);

export const encomendas = pgTable(
  'encomendas',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    transportadora: text('transportadora'),
    descricao: text('descricao'),
    fotoArquivoId: arquivoRef('foto_arquivo_id'),
    status: text('status').notNull().default('aguardando'),
    registradaPor: usuarioRef('registrada_por').notNull(),
    recebidaEm: ts('recebida_em').notNull().defaultNow(),
    retiradaEm: ts('retirada_em'),
    retiradaPor: text('retirada_por'),
  },
  (t) => [
    noDominio('encomendas_status_ck', 'status', STATUS_ENCOMENDA),
    index('encomendas_condominio_status_idx').on(t.condominioId, t.status),
    ...indices('encomendas', t, 'unidadeId', 'fotoArquivoId', 'registradaPor'),
  ],
);

export const visitantes = pgTable(
  'visitantes',
  {
    id: id(),
    condominioId: condominioId(),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidades.id),
    nome: text('nome').notNull(),
    tipo: text('tipo').notNull(),
    documento: text('documento'),
    status: text('status').notNull().default('pre_autorizado'),
    validoDe: ts('valido_de').notNull(),
    validoAte: ts('valido_ate').notNull(),
    entradaEm: ts('entrada_em'),
    saidaEm: ts('saida_em'),
    autorizadoPor: usuarioRef('autorizado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('visitantes_tipo_ck', 'tipo', TIPOS_VISITANTE),
    noDominio('visitantes_status_ck', 'status', STATUS_VISITANTE),
    check('visitantes_janela_ck', sql`${t.validoAte} > ${t.validoDe}`),
    ...indices('visitantes', t, 'condominioId', 'unidadeId', 'autorizadoPor'),
  ],
);

/** Convite com QR de uso único e expirável (hash do código). */
export const convitesVisitante = pgTable(
  'convites_visitante',
  {
    id: id(),
    condominioId: condominioId(),
    visitanteId: uuid('visitante_id')
      .notNull()
      .references(() => visitantes.id),
    codigoHash: text('codigo_hash').notNull().unique('convites_visitante_codigo_uq'),
    expiraEm: ts('expira_em').notNull(),
    usadoEm: ts('usado_em'),
  },
  (t) => [...indices('convites_visitante', t, 'condominioId', 'visitanteId')],
);

/** extra: livro de ocorrências da portaria. */
export const livroPortaria = pgTable(
  'livro_portaria',
  {
    id: id(),
    condominioId: condominioId(),
    autorUsuarioId: usuarioRef('autor_usuario_id').notNull(),
    texto: text('texto').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('livro_portaria', t, 'condominioId', 'autorUsuarioId')],
);

export const itensManutencao = pgTable(
  'itens_manutencao',
  {
    id: id(),
    condominioId: condominioId(),
    titulo: text('titulo').notNull(),
    categoria: text('categoria').notNull(),
    recorrencia: text('recorrencia').notNull(),
    proximoVencimento: date('proximo_vencimento').notNull(),
    responsavel: text('responsavel'),
    fornecedorId: uuid('fornecedor_id').references(() => fornecedores.id),
    observacao: text('observacao'),
    ativo: boolean('ativo').notNull().default(true),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('itens_manutencao_categoria_ck', 'categoria', CATEGORIAS_MANUTENCAO),
    noDominio('itens_manutencao_recorrencia_ck', 'recorrencia', RECORRENCIAS),
    index('itens_manutencao_condominio_vencimento_idx').on(t.condominioId, t.proximoVencimento),
    ...indices('itens_manutencao', t, 'fornecedorId'),
  ],
);

export const execucoesManutencao = pgTable(
  'execucoes_manutencao',
  {
    id: id(),
    condominioId: condominioId(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => itensManutencao.id),
    executadoEm: date('executado_em').notNull(),
    laudoArquivoId: arquivoRef('laudo_arquivo_id'),
    observacao: text('observacao'),
    custoCentavos: centavos('custo_centavos'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    ...indices('execucoes_manutencao', t, 'condominioId', 'itemId', 'laudoArquivoId', 'criadoPor'),
  ],
);

export const contratos = pgTable(
  'contratos',
  {
    id: id(),
    condominioId: condominioId(),
    titulo: text('titulo').notNull(),
    fornecedorId: uuid('fornecedor_id').references(() => fornecedores.id),
    prestadorId: uuid('prestador_id').references((): AnyPgColumn => prestadores.id),
    cotacaoId: uuid('cotacao_id').references((): AnyPgColumn => cotacoes.id),
    inicio: date('inicio').notNull(),
    fim: date('fim'),
    valorMensalCentavos: centavos('valor_mensal_centavos'),
    status: text('status').notNull().default('vigente'),
    documentoId: uuid('documento_id').references(() => documentos.id),
    alertaDiasAntes: integer('alerta_dias_antes').notNull().default(30),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('contratos_status_ck', 'status', STATUS_CONTRATO),
    ...indices(
      'contratos',
      t,
      'condominioId',
      'fornecedorId',
      'prestadorId',
      'cotacaoId',
      'documentoId',
      'fim',
    ),
  ],
);

/* ================================================================ marketplace */

/** Prestador: conta da plataforma (sem condominio_id); vê só o que foi convidado. */
export const prestadores = pgTable(
  'prestadores',
  {
    id: id(),
    usuarioId: usuarioRef('usuario_id').unique('prestadores_usuario_uq'),
    nome: text('nome').notNull(),
    documento: text('documento').notNull().unique('prestadores_documento_uq'),
    email: text('email').notNull(),
    telefone: text('telefone'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('prestadores', t, 'usuarioId')],
);

export const cotacoes = pgTable(
  'cotacoes',
  {
    id: id(),
    condominioId: condominioId(),
    titulo: text('titulo').notNull(),
    descricao: text('descricao').notNull(),
    prazoResposta: date('prazo_resposta').notNull(),
    itens: jsonb('itens').notNull().default([]),
    anexos: jsonb('anexos').notNull().default([]),
    status: text('status').notNull().default('rascunho'),
    itemManutencaoId: uuid('item_manutencao_id').references(() => itensManutencao.id),
    propostaEscolhidaId: uuid('proposta_escolhida_id').references((): AnyPgColumn => propostas.id),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('cotacoes_status_ck', 'status', STATUS_COTACAO),
    ...indices(
      'cotacoes',
      t,
      'condominioId',
      'itemManutencaoId',
      'propostaEscolhidaId',
      'criadoPor',
    ),
  ],
);

export const cotacaoConvites = pgTable(
  'cotacao_convites',
  {
    id: id(),
    condominioId: condominioId(),
    cotacaoId: uuid('cotacao_id')
      .notNull()
      .references(() => cotacoes.id),
    prestadorId: uuid('prestador_id')
      .notNull()
      .references(() => prestadores.id),
    tokenHash: text('token_hash').notNull().unique('cotacao_convites_token_uq'),
    status: text('status').notNull().default('enviado'),
    expiraEm: ts('expira_em').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    unique('cotacao_convites_uq').on(t.cotacaoId, t.prestadorId),
    noDominio('cotacao_convites_status_ck', 'status', STATUS_CONVITE_COTACAO),
    ...indices('cotacao_convites', t, 'condominioId', 'cotacaoId', 'prestadorId'),
  ],
);

export const propostas = pgTable(
  'propostas',
  {
    id: id(),
    condominioId: condominioId(),
    cotacaoId: uuid('cotacao_id')
      .notNull()
      .references(() => cotacoes.id),
    prestadorId: uuid('prestador_id')
      .notNull()
      .references(() => prestadores.id),
    valorCentavos: centavos('valor_centavos').notNull(),
    prazoDias: integer('prazo_dias').notNull(),
    validade: date('validade').notNull(),
    condicoes: text('condicoes'),
    anexoArquivoId: arquivoRef('anexo_arquivo_id'),
    status: text('status').notNull().default('enviada'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    unique('propostas_uq').on(t.cotacaoId, t.prestadorId),
    noDominio('propostas_status_ck', 'status', STATUS_PROPOSTA),
    check('propostas_valor_ck', sql`${t.valorCentavos} > 0`),
    ...indices('propostas', t, 'condominioId', 'cotacaoId', 'prestadorId', 'anexoArquivoId'),
  ],
);

export const avaliacoes = pgTable(
  'avaliacoes',
  {
    id: id(),
    condominioId: condominioId(),
    prestadorId: uuid('prestador_id')
      .notNull()
      .references(() => prestadores.id),
    contratoId: uuid('contrato_id')
      .notNull()
      .references(() => contratos.id)
      .unique('avaliacoes_contrato_uq'),
    nota: smallint('nota').notNull(),
    comentario: text('comentario'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    check('avaliacoes_nota_ck', sql`${t.nota} between 1 and 5`),
    ...indices('avaliacoes', t, 'condominioId', 'prestadorId', 'criadoPor'),
  ],
);

/* ==================================================================== sistema */

/** Fila de jobs no Postgres (plano §6.2): FOR UPDATE SKIP LOCKED, lease, backoff, dead-letter. */
export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    tipo: text('tipo').notNull(),
    payload: jsonb('payload').notNull().default({}),
    status: text('status').notNull().default('pendente'),
    tentativas: integer('tentativas').notNull().default(0),
    maxTentativas: integer('max_tentativas').notNull().default(8),
    executarEm: ts('executar_em').notNull().defaultNow(),
    bloqueadoAte: ts('bloqueado_ate'),
    ultimoErro: text('ultimo_erro'),
    condominioId: uuid('condominio_id').references(() => condominios.id),
    /** Deduplicação opcional (ex.: `registrar:<cobrancaId>`). */
    chaveUnica: text('chave_unica').unique('jobs_chave_unica_uq'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  (t) => [
    noDominio('jobs_status_ck', 'status', STATUS_JOB),
    index('jobs_fila_idx').on(t.status, t.executarEm),
    ...indices('jobs', t, 'condominioId'),
  ],
);

export const notificacoes = pgTable(
  'notificacoes',
  {
    id: id(),
    condominioId: uuid('condominio_id').references(() => condominios.id),
    usuarioId: usuarioRef('usuario_id').notNull(),
    categoria: text('categoria').notNull(),
    canal: text('canal').notNull(),
    titulo: text('titulo').notNull(),
    corpo: text('corpo').notNull(),
    lidaEm: ts('lida_em'),
    enviadaEm: ts('enviada_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('notificacoes_categoria_ck', 'categoria', CATEGORIAS_NOTIFICACAO),
    noDominio('notificacoes_canal_ck', 'canal', CANAIS_NOTIFICACAO),
    ...indices('notificacoes', t, 'condominioId', 'usuarioId'),
  ],
);

export const inscricoesPush = pgTable(
  'inscricoes_push',
  {
    id: id(),
    usuarioId: usuarioRef('usuario_id').notNull(),
    endpoint: text('endpoint').notNull().unique('inscricoes_push_endpoint_uq'),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('inscricoes_push', t, 'usuarioId')],
);

/** Auditoria (PRD §2.9): quem, quando, IP, porta, antes/depois. Anonimizada com o usuário (R1-09). */
export const auditoria = pgTable(
  'auditoria',
  {
    id: id(),
    condominioId: uuid('condominio_id').references(() => condominios.id),
    usuarioId: usuarioRef('usuario_id'),
    acao: text('acao').notNull(),
    entidade: text('entidade').notNull(),
    entidadeId: text('entidade_id'),
    antes: jsonb('antes'),
    depois: jsonb('depois'),
    ip: text('ip'),
    porta: integer('porta'),
    em: ts('em').notNull().defaultNow(),
  },
  (t) => [
    index('auditoria_condominio_em_idx').on(t.condominioId, t.em),
    ...indices('auditoria', t, 'usuarioId', 'em'),
  ],
);

export const assinaturasSaas = pgTable(
  'assinaturas_saas',
  {
    id: id(),
    condominioId: condominioId().unique('assinaturas_saas_condominio_uq'),
    asaasClienteId: text('asaas_cliente_id'),
    asaasAssinaturaId: text('asaas_assinatura_id').unique('assinaturas_saas_asaas_uq'),
    status: text('status').notNull().default('piloto'),
    formaPagamento: text('forma_pagamento'),
    valorCentavos: centavos('valor_centavos').notNull().default(0),
    proximoVencimento: date('proximo_vencimento'),
    /** extra (A14): ambiente do Asaas em que o vínculo foi criado; nulo = anterior à A14. */
    asaasAmbiente: text('asaas_ambiente'),
    criadoEm: criadoEm(),
    atualizadoEm: atualizadoEm(),
  },
  () => [
    noDominio('assinaturas_saas_status_ck', 'status', STATUS_ASSINATURA_SAAS),
    noDominio('assinaturas_saas_ambiente_ck', 'asaas_ambiente', AMBIENTES_ASAAS),
    noDominio('assinaturas_saas_forma_ck', 'forma_pagamento', FORMAS_PAGAMENTO_SAAS),
  ],
);

export const faturasSaas = pgTable(
  'faturas_saas',
  {
    id: id(),
    condominioId: condominioId(),
    assinaturaId: uuid('assinatura_id')
      .notNull()
      .references(() => assinaturasSaas.id),
    asaasCobrancaId: text('asaas_cobranca_id').notNull().unique('faturas_saas_asaas_uq'),
    competencia: text('competencia').notNull(),
    valorCentavos: centavos('valor_centavos').notNull(),
    vencimento: date('vencimento').notNull(),
    status: text('status').notNull().default('pendente'),
    pixCopiaCola: text('pix_copia_cola'),
    urlBoleto: text('url_boleto'),
    pagoEm: ts('pago_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('faturas_saas_status_ck', 'status', STATUS_FATURA_SAAS),
    ...indices('faturas_saas', t, 'condominioId', 'assinaturaId'),
  ],
);

export const webhookAsaasEventos = pgTable(
  'webhook_asaas_eventos',
  {
    id: id(),
    idEvento: text('id_evento').notNull().unique('webhook_asaas_eventos_uq'),
    evento: text('evento').notNull(),
    payloadResumido: jsonb('payload_resumido').notNull(),
    processadoEm: ts('processado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('webhook_asaas_eventos', t, 'criadoEm')],
);

/** Limite de uso da IA por condomínio por dia (PRD §11). */
export const usoIa = pgTable(
  'uso_ia',
  {
    id: id(),
    condominioId: condominioId(),
    uso: text('uso').notNull(),
    dia: date('dia').notNull(),
    quantidade: integer('quantidade').notNull().default(0),
  },
  (t) => [
    noDominio('uso_ia_uso_ck', 'uso', USOS_IA),
    unique('uso_ia_uq').on(t.condominioId, t.dia, t.uso),
    ...indices('uso_ia', t, 'condominioId'),
  ],
);

/* ============================================== plataforma (A14, só o /super) */

/** Preços e prazos da plataforma, com histórico: vale a linha mais nova já vigente. */
export const configuracoesPlataforma = pgTable(
  'configuracoes_plataforma',
  {
    id: id(),
    precoBaseCentavos: centavos('preco_base_centavos').notNull(),
    precoPorUnidadeCentavos: centavos('preco_por_unidade_centavos').notNull(),
    diasTeste: integer('dias_teste').notNull(),
    diasTolerancia: integer('dias_tolerancia').notNull(),
    vigenteDesde: ts('vigente_desde').notNull(),
    motivo: text('motivo').notNull(),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [
    check(
      'configuracoes_plataforma_precos_ck',
      sql`${t.precoBaseCentavos} >= 0 and ${t.precoPorUnidadeCentavos} >= 0
        and ${t.precoBaseCentavos} + ${t.precoPorUnidadeCentavos} > 0`,
    ),
    check(
      'configuracoes_plataforma_dias_ck',
      sql`${t.diasTeste} between 0 and 180 and ${t.diasTolerancia} between 0 and 15`,
    ),
    ...indices('configuracoes_plataforma', t, 'criadoPor', 'vigenteDesde'),
  ],
);

/** Preço próprio ou desconto de um cliente, com validade e motivo. */
export const precosClientes = pgTable(
  'precos_clientes',
  {
    id: id(),
    condominioId: condominioId(),
    valorMensalCentavos: centavos('valor_mensal_centavos'),
    descontoPercentual: integer('desconto_percentual'),
    /** Último dia (inclusive); nulo = sem prazo. */
    validoAte: date('valido_ate'),
    motivo: text('motivo').notNull(),
    criadoPor: usuarioRef('criado_por').notNull(),
    revogadoEm: ts('revogado_em'),
    revogadoPor: usuarioRef('revogado_por'),
    criadoEm: criadoEm(),
  },
  (t) => [
    check(
      'precos_clientes_um_ck',
      sql`(${t.valorMensalCentavos} is null) <> (${t.descontoPercentual} is null)
        and coalesce(${t.valorMensalCentavos}, 1) > 0
        and coalesce(${t.descontoPercentual}, 1) between 1 and 100`,
    ),
    ...indices('precos_clientes', t, 'condominioId', 'criadoPor', 'revogadoPor'),
  ],
);

/** Observações internas do dono sobre um cliente (só acrescenta). */
export const notasClientes = pgTable(
  'notas_clientes',
  {
    id: id(),
    condominioId: condominioId(),
    autorId: usuarioRef('autor_id').notNull(),
    texto: text('texto').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('notas_clientes', t, 'condominioId', 'autorId')],
);

/** Histórico dos e-mails da plataforma: nunca o conteúdo nem links. */
export const emailsPlataforma = pgTable(
  'emails_plataforma',
  {
    id: id(),
    condominioId: uuid('condominio_id').references(() => condominios.id),
    usuarioId: usuarioRef('usuario_id'),
    tipo: text('tipo').notNull(),
    destinatarioMascarado: text('destinatario_mascarado').notNull(),
    status: text('status').notNull().default('pendente'),
    /** Idempotência: um envio por chave. */
    chaveUnica: text('chave_unica').notNull().unique('emails_plataforma_chave_uq'),
    enviadoEm: ts('enviado_em'),
    criadoEm: criadoEm(),
  },
  (t) => [
    noDominio('emails_plataforma_status_ck', 'status', STATUS_EMAIL_PLATAFORMA),
    ...indices('emails_plataforma', t, 'condominioId', 'usuarioId', 'criadoEm', 'tipo'),
  ],
);

/** Comunicado do dono para os síndicos (texto puro, enviado em lotes pela fila). */
export const comunicadosPlataforma = pgTable(
  'comunicados_plataforma',
  {
    id: id(),
    titulo: text('titulo').notNull(),
    texto: text('texto').notNull(),
    filtro: jsonb('filtro').notNull(),
    destinatarios: integer('destinatarios').notNull(),
    chaveIdempotencia: text('chave_idempotencia')
      .notNull()
      .unique('comunicados_plataforma_chave_uq'),
    criadoPor: usuarioRef('criado_por').notNull(),
    criadoEm: criadoEm(),
  },
  (t) => [...indices('comunicados_plataforma', t, 'criadoPor')],
);

/** Sinais da plataforma (vida do worker, último contato com o Asaas, preferências de alerta). */
export const estadoPlataforma = pgTable('estado_plataforma', {
  chave: text('chave').primaryKey(),
  valor: jsonb('valor').notNull().default({}),
  atualizadoEm: atualizadoEm(),
});
