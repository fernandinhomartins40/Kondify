/**
 * Vocabulário do domínio (PRD §3, §7 a §16). Cada lista vira `CHECK` no banco
 * (`packages/db`) e `z.enum` nos contratos (`packages/shared/src/api`).
 * Mudou aqui? Gere uma migração nova (`pnpm db:generate`).
 */

/* ------------------------------------------------------------ plataforma */
export const PAPEIS_PLATAFORMA = ['usuario', 'superadmin'] as const;
export type PapelPlataforma = (typeof PAPEIS_PLATAFORMA)[number];

/** Papéis dentro de um condomínio (tabela `membros`). O prestador tem conta própria (`prestadores`). */
export const PAPEIS_CONDOMINIO = [
  'sindico',
  'subsindico',
  'conselheiro',
  'administrativo',
  'contador',
  'porteiro',
  'morador',
] as const;
export type PapelCondominio = (typeof PAPEIS_CONDOMINIO)[number];

export const SUBTIPOS_MORADOR = ['proprietario', 'inquilino'] as const;
export type SubtipoMorador = (typeof SUBTIPOS_MORADOR)[number];

/* ------------------------------------------------------------ condomínio */
export const TIPOS_CONDOMINIO = ['residencial', 'comercial', 'misto'] as const;
export const TIPOS_UNIDADE = ['apartamento', 'casa', 'sala', 'loja', 'vaga'] as const;
export const TIPOS_IMPORTACAO = [
  'unidades_moradores',
  'saldos_iniciais',
  'inadimplencia',
  'cobrancas_abertas',
  'fornecedores',
  'plano_contas',
] as const;
export const STATUS_IMPORTACAO = ['pre_visualizada', 'confirmada', 'descartada'] as const;
export const STATUS_CONVITE = ['pendente', 'aceito', 'expirado', 'revogado'] as const;

/* ------------------------------------------------------------ financeiro */
export const TIPOS_CONTA_FINANCEIRA = [
  'bancaria',
  'caixa',
  'fundo_reserva',
  'fundo_especial',
] as const;
export const NATUREZAS_PLANO_CONTA = ['receita', 'despesa'] as const;
export const TIPOS_LANCAMENTO = ['receita', 'despesa'] as const;
export const STATUS_COMPETENCIA = ['aberta', 'fechada'] as const;

/** PRD §7.4: ciclo da cobrança. */
export const STATUS_COBRANCA = [
  'rascunho',
  'emitida',
  'registrada',
  'paga',
  'vencida',
  'paga_em_atraso',
  'em_acordo',
  'cedida',
  'cancelada',
] as const;
export type StatusCobranca = (typeof STATUS_COBRANCA)[number];

export const TIPOS_ITEM_COBRANCA = [
  'ordinaria',
  'fundo_reserva',
  'rateio_extra',
  'consumo_agua',
  'consumo_gas',
  'reserva',
  'multa_regimental',
  'desconto',
  'parcela_acordo',
  'encargos',
  'outro',
] as const;

export const CRITERIOS_RATEIO = ['fracao', 'igual', 'tipo_unidade'] as const;
export const STATUS_RATEIO = ['rascunho', 'ativo', 'concluido', 'cancelado'] as const;

/** PRD §7.6 */
export const STATUS_CONTA_PAGAR = [
  'rascunho',
  'aguardando_aprovacao',
  'aprovada',
  'reprovada',
  'paga',
  'cancelada',
] as const;
export const DECISOES_APROVACAO = ['aprovada', 'reprovada'] as const;

export const STATUS_ACORDO = ['vigente', 'quitado', 'quebrado', 'cancelado'] as const;
export const TIPOS_CONSUMO = ['agua', 'gas'] as const;
export const STATUS_PRESTACAO = [
  'rascunho',
  'enviada',
  'devolvida',
  'aprovada',
  'publicada',
] as const;
export const TIPOS_PENDENCIA = [
  'valor_divergente',
  'evento_sem_cobranca',
  'extrato_sem_lancamento',
  'lancamento_sem_extrato',
  'despesa_sem_anexo',
] as const;
export const STATUS_PENDENCIA = ['aberta', 'resolvida', 'justificada'] as const;
export const CRITICIDADES = ['baixa', 'media', 'critica'] as const;
export const STATUS_EXTRATO = ['importado', 'conciliado'] as const;

/* ---------------------------------------------------------------- bancos */
/** PRD §8.2 */
export const PROVEDORES_BANCARIOS = [
  'simulado',
  'sicredi',
  'pjbank',
  'condoconta',
  'cora',
  'efi',
  'cnab240',
  'cnab400',
] as const;
export type ProvedorBancario = (typeof PROVEDORES_BANCARIOS)[number];
export const BANCOS_CNAB = ['itau', 'bradesco', 'santander', 'bb', 'caixa', 'sicoob'] as const;
export const STATUS_CONEXAO = ['pendente', 'ativa', 'erro', 'desativada'] as const;
export const STATUS_REMESSA = ['gerada', 'enviada', 'processada', 'rejeitada'] as const;

/* ------------------------------------------------------------ governança */
/** PRD §9.2 */
export const STATUS_ASSEMBLEIA = [
  'rascunho',
  'convocada',
  'aberta',
  'em_votacao',
  'encerrada',
  'ata_em_redacao',
  'ata_em_assinatura',
  'concluida',
  'cancelada',
] as const;
export const TIPOS_ASSEMBLEIA = ['AGO', 'AGE'] as const;
export const MODALIDADES_ASSEMBLEIA = ['virtual', 'hibrida', 'presencial'] as const;
/** PRD §9.3 */
export const TIPOS_QUORUM = [
  'maioria_simples',
  'maioria_absoluta',
  'dois_tercos',
  'unanimidade',
  'personalizado',
] as const;
export const STATUS_ITEM_ASSEMBLEIA = ['pendente', 'aberto', 'encerrado'] as const;
export const PESOS_VOTO = ['fracao', 'unidade'] as const;
export const OPCOES_VOTO = ['sim', 'nao', 'abstencao'] as const;
export const TIPOS_PROCURACAO = ['digital', 'pdf'] as const;
export const STATUS_PROCURACAO = ['pendente', 'valida', 'rejeitada', 'revogada'] as const;
export const STATUS_PEDIDO_FALA = ['aguardando', 'falando', 'concluido', 'cancelado'] as const;
export const PASTAS_DOCUMENTO = [
  'convencao',
  'regimento',
  'atas',
  'prestacoes_contas',
  'contratos',
  'laudos',
  'outros',
] as const;
export const VISIBILIDADES_DOCUMENTO = ['publica', 'conselho', 'gestao'] as const;
export const METODOS_ASSINATURA = ['codigo_email', 'codigo_whatsapp'] as const;

/* ------------------------------------------------- comunidade e operação */
export const PUBLICOS_COMUNICADO = ['todos', 'bloco', 'unidades', 'papeis'] as const;
export const STATUS_RESERVA = ['pendente', 'aprovada', 'recusada', 'cancelada'] as const;
export const STATUS_OCORRENCIA = ['aberta', 'em_andamento', 'resolvida', 'arquivada'] as const;
export const TIPOS_MULTA = ['advertencia', 'multa'] as const;
export const STATUS_MULTA = ['notificada', 'em_defesa', 'mantida', 'cancelada', 'lancada'] as const;
export const STATUS_ENCOMENDA = ['aguardando', 'retirada'] as const;
export const TIPOS_VISITANTE = ['visitante', 'prestador_servico'] as const;
export const STATUS_VISITANTE = [
  'pre_autorizado',
  'dentro',
  'saiu',
  'expirado',
  'cancelado',
] as const;
export const RECORRENCIAS = [
  'unica',
  'mensal',
  'trimestral',
  'semestral',
  'anual',
  'bienal',
  'quinquenal',
] as const;
export const CATEGORIAS_MANUTENCAO = [
  'avcb',
  'elevador',
  'caixa_dagua',
  'dedetizacao',
  'para_raios',
  'extintores',
  'laudo',
  'outro',
] as const;
export const STATUS_CONTRATO = [
  'aguardando_assinatura',
  'vigente',
  'encerrado',
  'cancelado',
] as const;

/* ----------------------------------------------------------- marketplace */
export const STATUS_COTACAO = [
  'rascunho',
  'aberta',
  'encerrada',
  'aguardando_aprovacao',
  'aprovada',
  'contratada',
  'cancelada',
] as const;
export const STATUS_CONVITE_COTACAO = [
  'enviado',
  'visualizado',
  'respondido',
  'recusado',
  'expirado',
] as const;
export const STATUS_PROPOSTA = ['enviada', 'escolhida', 'recusada'] as const;

/* ------------------------------------------------------------- sistema */
/** PRD §15 */
export const STATUS_ASSINATURA_SAAS = [
  'piloto',
  'ativa',
  'inadimplente',
  'suspensa',
  'cancelada',
] as const;
export type StatusAssinaturaSaas = (typeof STATUS_ASSINATURA_SAAS)[number];
export const STATUS_FATURA_SAAS = [
  'pendente',
  'paga',
  'vencida',
  'cancelada',
  'estornada',
] as const;
export const FORMAS_PAGAMENTO_SAAS = ['pix', 'boleto'] as const;
export const STATUS_JOB = ['pendente', 'executando', 'concluido', 'falhou', 'morto'] as const;
export const CANAIS_NOTIFICACAO = ['email', 'push', 'whatsapp'] as const;
export const CATEGORIAS_NOTIFICACAO = [
  'cobranca',
  'comunicado',
  'assembleia',
  'encomenda',
  'visitante',
  'reserva',
  'ocorrencia',
  'aprovacao',
  'manutencao',
  'seguranca',
] as const;
export const USOS_IA = [
  'ler_documento',
  'rascunho_ata',
  'rascunho_comunicado',
  'assistente',
] as const;
export const FINALIDADES_CODIGO = ['assinatura'] as const;

/** Limite legal da multa por atraso (PRD §7.3, Código Civil art. 1.336 §1º), em pontos-base. */
export const MULTA_MAXIMA_PONTOS_BASE = 200;
/** Assinatura do SaaS vencida há mais de N dias: síndico perde escrita (PRD §3, §15). */
export const DIAS_TOLERANCIA_ASSINATURA = 15;
/** Reautenticação vale por 10 minutos (PRD §3). */
export const MINUTOS_REAUTENTICACAO = 10;
