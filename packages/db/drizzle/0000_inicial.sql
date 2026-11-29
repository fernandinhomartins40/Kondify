CREATE TABLE "acessos_suporte" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"concedido_por" uuid NOT NULL,
	"motivo" text NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"revogado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "acordos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"status" text DEFAULT 'vigente' NOT NULL,
	"total_centavos" bigint NOT NULL,
	"entrada_centavos" bigint DEFAULT 0 NOT NULL,
	"parcelas" integer NOT NULL,
	"quebrado_em" timestamp with time zone,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "acordos_status_ck" CHECK ("status" in ('vigente', 'quitado', 'quebrado', 'cancelado'))
);
--> statement-breakpoint
CREATE TABLE "aprovacoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"conta_pagar_id" uuid,
	"cotacao_id" uuid,
	"membro_id" uuid NOT NULL,
	"decisao" text NOT NULL,
	"comentario" text,
	"em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "aprovacoes_conta_membro_uq" UNIQUE("conta_pagar_id","membro_id"),
	CONSTRAINT "aprovacoes_cotacao_membro_uq" UNIQUE("cotacao_id","membro_id"),
	CONSTRAINT "aprovacoes_decisao_ck" CHECK ("decisao" in ('aprovada', 'reprovada')),
	CONSTRAINT "aprovacoes_alvo_ck" CHECK (num_nonnulls("aprovacoes"."conta_pagar_id", "aprovacoes"."cotacao_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "areas_comuns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"descricao" text,
	"regras" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"taxa_centavos" bigint DEFAULT 0 NOT NULL,
	"termo_uso" text,
	"ativa" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "arquivos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"nome_original" text NOT NULL,
	"caminho" text NOT NULL,
	"tipo_mime" text NOT NULL,
	"tamanho" integer NOT NULL,
	"sha256" text NOT NULL,
	"enviado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arquivos_caminho_uq" UNIQUE("caminho")
);
--> statement-breakpoint
CREATE TABLE "assembleia_itens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"assembleia_id" uuid NOT NULL,
	"ordem" integer NOT NULL,
	"titulo" text NOT NULL,
	"descricao" text,
	"quorum" text NOT NULL,
	"quorum_personalizado_pb" integer,
	"secreto" boolean DEFAULT false NOT NULL,
	"opcoes" jsonb DEFAULT '["sim","nao","abstencao"]'::jsonb NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"encerra_em" timestamp with time zone,
	"resultado" jsonb,
	"aberto_em" timestamp with time zone,
	"encerrado_em" timestamp with time zone,
	CONSTRAINT "assembleia_itens_ordem_uq" UNIQUE("assembleia_id","ordem"),
	CONSTRAINT "assembleia_itens_quorum_ck" CHECK ("quorum" in ('maioria_simples', 'maioria_absoluta', 'dois_tercos', 'unanimidade', 'personalizado')),
	CONSTRAINT "assembleia_itens_status_ck" CHECK ("status" in ('pendente', 'aberto', 'encerrado'))
);
--> statement-breakpoint
CREATE TABLE "assembleias" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"titulo" text NOT NULL,
	"data_hora" timestamp with time zone NOT NULL,
	"modalidade" text NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"instrucoes" text,
	"link_video" text,
	"anexos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"convocada_em" timestamp with time zone,
	"encerra_em" timestamp with time zone,
	"ata_conteudo" text,
	"ata_documento_id" uuid,
	"requisitos_confirmados_em" timestamp with time zone NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assembleias_tipo_ck" CHECK ("tipo" in ('AGO', 'AGE')),
	CONSTRAINT "assembleias_modalidade_ck" CHECK ("modalidade" in ('virtual', 'hibrida', 'presencial')),
	CONSTRAINT "assembleias_status_ck" CHECK ("status" in ('rascunho', 'convocada', 'aberta', 'em_votacao', 'encerrada', 'ata_em_redacao', 'ata_em_assinatura', 'concluida', 'cancelada')),
	CONSTRAINT "assembleias_link_ck" CHECK ("assembleias"."link_video" is null or "assembleias"."link_video" like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "assinaturas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"documento_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"evidencias" jsonb NOT NULL,
	"codigo_verificacao" text NOT NULL,
	"assinado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assinaturas_codigo_uq" UNIQUE("codigo_verificacao"),
	CONSTRAINT "assinaturas_documento_usuario_uq" UNIQUE("documento_id","usuario_id")
);
--> statement-breakpoint
CREATE TABLE "assinaturas_saas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"asaas_cliente_id" text,
	"asaas_assinatura_id" text,
	"status" text DEFAULT 'piloto' NOT NULL,
	"forma_pagamento" text,
	"valor_centavos" bigint DEFAULT 0 NOT NULL,
	"proximo_vencimento" date,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assinaturas_saas_condominio_uq" UNIQUE("condominio_id"),
	CONSTRAINT "assinaturas_saas_asaas_uq" UNIQUE("asaas_assinatura_id"),
	CONSTRAINT "assinaturas_saas_status_ck" CHECK ("status" in ('piloto', 'ativa', 'inadimplente', 'suspensa', 'cancelada')),
	CONSTRAINT "assinaturas_saas_forma_ck" CHECK ("forma_pagamento" in ('pix', 'boleto'))
);
--> statement-breakpoint
CREATE TABLE "auditoria" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid,
	"usuario_id" uuid,
	"acao" text NOT NULL,
	"entidade" text NOT NULL,
	"entidade_id" text,
	"antes" jsonb,
	"depois" jsonb,
	"ip" text,
	"porta" integer,
	"em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "avaliacoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"prestador_id" uuid NOT NULL,
	"contrato_id" uuid NOT NULL,
	"nota" smallint NOT NULL,
	"comentario" text,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "avaliacoes_contrato_uq" UNIQUE("contrato_id"),
	CONSTRAINT "avaliacoes_nota_ck" CHECK ("avaliacoes"."nota" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "blocos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"ordem" integer DEFAULT 0 NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocos_nome_uq" UNIQUE("condominio_id","nome")
);
--> statement-breakpoint
CREATE TABLE "cobranca_itens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"cobranca_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"descricao" text NOT NULL,
	"valor_centavos" bigint NOT NULL,
	"referencia_id" uuid,
	CONSTRAINT "cobranca_itens_tipo_ck" CHECK ("tipo" in ('ordinaria', 'fundo_reserva', 'rateio_extra', 'consumo_agua', 'consumo_gas', 'reserva', 'multa_regimental', 'desconto', 'parcela_acordo', 'encargos', 'outro'))
);
--> statement-breakpoint
CREATE TABLE "cobrancas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"competencia" text NOT NULL,
	"vencimento" date NOT NULL,
	"valor_centavos" bigint NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"provedor" text,
	"conexao_id" uuid,
	"nosso_numero" text,
	"linha_digitavel" text,
	"codigo_barras" text,
	"pix_copia_cola" text,
	"url_pdf" text,
	"pago_em" date,
	"valor_pago_centavos" bigint,
	"acordo_id" uuid,
	"origem_acordo_id" uuid,
	"cedida" boolean DEFAULT false NOT NULL,
	"erro_registro" text,
	"emitida_em" timestamp with time zone,
	"registrada_em" timestamp with time zone,
	"cancelada_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cobrancas_status_ck" CHECK ("status" in ('rascunho', 'emitida', 'registrada', 'paga', 'vencida', 'paga_em_atraso', 'em_acordo', 'cedida', 'cancelada')),
	CONSTRAINT "cobrancas_provedor_ck" CHECK ("provedor" in ('simulado', 'sicredi', 'pjbank', 'condoconta', 'cora', 'efi', 'cnab240', 'cnab400')),
	CONSTRAINT "cobrancas_valor_ck" CHECK ("cobrancas"."valor_centavos" >= 0)
);
--> statement-breakpoint
CREATE TABLE "codigos_assinatura" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"documento_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"tentativas" integer DEFAULT 0 NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"usado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "codigos_assinatura_tentativas_ck" CHECK ("codigos_assinatura"."tentativas" between 0 and 5)
);
--> statement-breakpoint
CREATE TABLE "codigos_recuperacao" (
	"id" uuid PRIMARY KEY NOT NULL,
	"usuario_id" uuid NOT NULL,
	"codigo_hash" text NOT NULL,
	"usado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "competencias" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"mes" text NOT NULL,
	"status" text DEFAULT 'aberta' NOT NULL,
	"fechada_por" uuid,
	"fechada_em" timestamp with time zone,
	"justificativa" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competencias_mes_uq" UNIQUE("condominio_id","mes"),
	CONSTRAINT "competencias_mes_ck" CHECK ("competencias"."mes" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "competencias_status_ck" CHECK ("status" in ('aberta', 'fechada'))
);
--> statement-breakpoint
CREATE TABLE "comunicado_leituras" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"comunicado_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"lido_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comunicado_leituras_uq" UNIQUE("comunicado_id","usuario_id")
);
--> statement-breakpoint
CREATE TABLE "comunicados" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"titulo" text NOT NULL,
	"corpo" text NOT NULL,
	"publico" text NOT NULL,
	"alvo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"anexos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fixado" boolean DEFAULT false NOT NULL,
	"agendado_para" timestamp with time zone,
	"publicado_em" timestamp with time zone,
	"exige_confirmacao" boolean DEFAULT false NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comunicados_publico_ck" CHECK ("publico" in ('todos', 'bloco', 'unidades', 'papeis'))
);
--> statement-breakpoint
CREATE TABLE "conciliacao_pendencias" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"criticidade" text DEFAULT 'media' NOT NULL,
	"status" text DEFAULT 'aberta' NOT NULL,
	"descricao" text NOT NULL,
	"valor_centavos" bigint,
	"cobranca_id" uuid,
	"lancamento_id" uuid,
	"evento_bancario_id" uuid,
	"extrato_id" uuid,
	"justificativa" text,
	"resolvida_por" uuid,
	"resolvida_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conciliacao_pendencias_tipo_ck" CHECK ("tipo" in ('valor_divergente', 'evento_sem_cobranca', 'extrato_sem_lancamento', 'lancamento_sem_extrato', 'despesa_sem_anexo')),
	CONSTRAINT "conciliacao_pendencias_criticidade_ck" CHECK ("criticidade" in ('baixa', 'media', 'critica')),
	CONSTRAINT "conciliacao_pendencias_status_ck" CHECK ("status" in ('aberta', 'resolvida', 'justificada'))
);
--> statement-breakpoint
CREATE TABLE "condominios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cnpj" text NOT NULL,
	"razao_social" text NOT NULL,
	"nome_fantasia" text NOT NULL,
	"tipo" text NOT NULL,
	"endereco" jsonb NOT NULL,
	"configuracoes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status_assinatura" text DEFAULT 'piloto' NOT NULL,
	"piloto_ate" date,
	"convencao_documento_id" uuid,
	"regimento_documento_id" uuid,
	"requisitos_assembleia_em" timestamp with time zone,
	"transicao" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "condominios_cnpj_uq" UNIQUE("cnpj"),
	CONSTRAINT "condominios_tipo_ck" CHECK ("tipo" in ('residencial', 'comercial', 'misto')),
	CONSTRAINT "condominios_status_assinatura_ck" CHECK ("status_assinatura" in ('piloto', 'ativa', 'inadimplente', 'suspensa', 'cancelada'))
);
--> statement-breakpoint
CREATE TABLE "conexoes_bancarias" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"conta_financeira_id" uuid NOT NULL,
	"provedor" text NOT NULL,
	"banco_cnab" text,
	"credenciais_cifradas" text NOT NULL,
	"chave_versao" integer NOT NULL,
	"certificado_cifrado" text,
	"campos_preenchidos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"ultimo_teste" timestamp with time zone,
	"ultimo_erro" text,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conexoes_bancarias_provedor_ck" CHECK ("provedor" in ('simulado', 'sicredi', 'pjbank', 'condoconta', 'cora', 'efi', 'cnab240', 'cnab400')),
	CONSTRAINT "conexoes_bancarias_banco_cnab_ck" CHECK ("banco_cnab" in ('itau', 'bradesco', 'santander', 'bb', 'caixa', 'sicoob')),
	CONSTRAINT "conexoes_bancarias_status_ck" CHECK ("status" in ('pendente', 'ativa', 'erro', 'desativada'))
);
--> statement-breakpoint
CREATE TABLE "contas_a_pagar" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"fornecedor_id" uuid NOT NULL,
	"descricao" text NOT NULL,
	"valor_centavos" bigint NOT NULL,
	"vencimento" date NOT NULL,
	"plano_conta_id" uuid NOT NULL,
	"anexo_id" uuid,
	"linha_digitavel" text,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"aprovacoes_necessarias" integer DEFAULT 0 NOT NULL,
	"pago_em" date,
	"conta_financeira_id" uuid,
	"lancamento_id" uuid,
	"cotacao_id" uuid,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contas_a_pagar_status_ck" CHECK ("status" in ('rascunho', 'aguardando_aprovacao', 'aprovada', 'reprovada', 'paga', 'cancelada')),
	CONSTRAINT "contas_a_pagar_valor_ck" CHECK ("contas_a_pagar"."valor_centavos" > 0)
);
--> statement-breakpoint
CREATE TABLE "contas_financeiras" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"tipo" text NOT NULL,
	"banco" text,
	"agencia" text,
	"conta" text,
	"ativa" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contas_financeiras_tipo_ck" CHECK ("tipo" in ('bancaria', 'caixa', 'fundo_reserva', 'fundo_especial'))
);
--> statement-breakpoint
CREATE TABLE "contratos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"titulo" text NOT NULL,
	"fornecedor_id" uuid,
	"prestador_id" uuid,
	"cotacao_id" uuid,
	"inicio" date NOT NULL,
	"fim" date,
	"valor_mensal_centavos" bigint,
	"status" text DEFAULT 'vigente' NOT NULL,
	"documento_id" uuid,
	"alerta_dias_antes" integer DEFAULT 30 NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contratos_status_ck" CHECK ("status" in ('aguardando_assinatura', 'vigente', 'encerrado', 'cancelado'))
);
--> statement-breakpoint
CREATE TABLE "convites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"email" text,
	"telefone" text,
	"papel" text NOT NULL,
	"subtipo" text,
	"unidade_id" uuid,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"aceito_em" timestamp with time zone,
	"aceito_por" uuid,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "convites_token_hash_uq" UNIQUE("token_hash"),
	CONSTRAINT "convites_papel_ck" CHECK ("papel" in ('sindico', 'subsindico', 'conselheiro', 'administrativo', 'contador', 'porteiro', 'morador')),
	CONSTRAINT "convites_status_ck" CHECK ("status" in ('pendente', 'aceito', 'expirado', 'revogado')),
	CONSTRAINT "convites_subtipo_ck" CHECK ("subtipo" in ('proprietario', 'inquilino'))
);
--> statement-breakpoint
CREATE TABLE "convites_visitante" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"visitante_id" uuid NOT NULL,
	"codigo_hash" text NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"usado_em" timestamp with time zone,
	CONSTRAINT "convites_visitante_codigo_uq" UNIQUE("codigo_hash")
);
--> statement-breakpoint
CREATE TABLE "cotacao_convites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"cotacao_id" uuid NOT NULL,
	"prestador_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'enviado' NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cotacao_convites_token_uq" UNIQUE("token_hash"),
	CONSTRAINT "cotacao_convites_uq" UNIQUE("cotacao_id","prestador_id"),
	CONSTRAINT "cotacao_convites_status_ck" CHECK ("status" in ('enviado', 'visualizado', 'respondido', 'recusado', 'expirado'))
);
--> statement-breakpoint
CREATE TABLE "cotacoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"titulo" text NOT NULL,
	"descricao" text NOT NULL,
	"prazo_resposta" date NOT NULL,
	"itens" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"anexos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"item_manutencao_id" uuid,
	"proposta_escolhida_id" uuid,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cotacoes_status_ck" CHECK ("status" in ('rascunho', 'aberta', 'encerrada', 'aguardando_aprovacao', 'aprovada', 'contratada', 'cancelada'))
);
--> statement-breakpoint
CREATE TABLE "documento_signatarios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"documento_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documento_signatarios_uq" UNIQUE("documento_id","usuario_id")
);
--> statement-breakpoint
CREATE TABLE "documentos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"titulo" text NOT NULL,
	"pasta" text NOT NULL,
	"visibilidade" text NOT NULL,
	"versao" integer DEFAULT 1 NOT NULL,
	"versao_de" uuid,
	"hash_sha256" text NOT NULL,
	"arquivo_id" uuid NOT NULL,
	"assinado" boolean DEFAULT false NOT NULL,
	"criado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documentos_pasta_ck" CHECK ("pasta" in ('convencao', 'regimento', 'atas', 'prestacoes_contas', 'contratos', 'laudos', 'outros')),
	CONSTRAINT "documentos_visibilidade_ck" CHECK ("visibilidade" in ('publica', 'conselho', 'gestao')),
	CONSTRAINT "documentos_hash_ck" CHECK ("documentos"."hash_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "encomendas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"transportadora" text,
	"descricao" text,
	"foto_arquivo_id" uuid,
	"status" text DEFAULT 'aguardando' NOT NULL,
	"registrada_por" uuid NOT NULL,
	"recebida_em" timestamp with time zone DEFAULT now() NOT NULL,
	"retirada_em" timestamp with time zone,
	"retirada_por" text,
	CONSTRAINT "encomendas_status_ck" CHECK ("status" in ('aguardando', 'retirada'))
);
--> statement-breakpoint
CREATE TABLE "eventos_bancarios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"conexao_id" uuid NOT NULL,
	"provedor" text NOT NULL,
	"id_evento" text NOT NULL,
	"payload_resumido" jsonb NOT NULL,
	"cobranca_id" uuid,
	"processado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eventos_bancarios_uq" UNIQUE("provedor","id_evento")
);
--> statement-breakpoint
CREATE TABLE "execucoes_manutencao" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"executado_em" date NOT NULL,
	"laudo_arquivo_id" uuid,
	"observacao" text,
	"custo_centavos" bigint,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exportacoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"competencia" text NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"colunas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"arquivo_csv_id" uuid,
	"arquivo_zip_id" uuid,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exportacoes_status_ck" CHECK ("exportacoes"."status" in ('pendente', 'pronta', 'falhou'))
);
--> statement-breakpoint
CREATE TABLE "extratos_importados" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"conta_financeira_id" uuid NOT NULL,
	"arquivo_id" uuid NOT NULL,
	"periodo_inicio" date,
	"periodo_fim" date,
	"transacoes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'importado' NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extratos_importados_status_ck" CHECK ("status" in ('importado', 'conciliado'))
);
--> statement-breakpoint
CREATE TABLE "faturas_saas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"assinatura_id" uuid NOT NULL,
	"asaas_cobranca_id" text NOT NULL,
	"competencia" text NOT NULL,
	"valor_centavos" bigint NOT NULL,
	"vencimento" date NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"pix_copia_cola" text,
	"url_boleto" text,
	"pago_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "faturas_saas_asaas_uq" UNIQUE("asaas_cobranca_id"),
	CONSTRAINT "faturas_saas_status_ck" CHECK ("status" in ('pendente', 'paga', 'vencida', 'cancelada', 'estornada'))
);
--> statement-breakpoint
CREATE TABLE "fornecedores" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"documento" text NOT NULL,
	"email" text,
	"telefone" text,
	"observacao" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fornecedores_documento_uq" UNIQUE("condominio_id","documento")
);
--> statement-breakpoint
CREATE TABLE "garantidoras" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"garantidora" text NOT NULL,
	"inicio" date NOT NULL,
	"fim" date,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "importacoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"status" text DEFAULT 'pre_visualizada' NOT NULL,
	"arquivo_id" uuid NOT NULL,
	"resumo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "importacoes_tipo_ck" CHECK ("tipo" in ('unidades_moradores', 'saldos_iniciais', 'inadimplencia', 'cobrancas_abertas', 'fornecedores', 'plano_contas')),
	CONSTRAINT "importacoes_status_ck" CHECK ("status" in ('pre_visualizada', 'confirmada', 'descartada'))
);
--> statement-breakpoint
CREATE TABLE "inscricoes_push" (
	"id" uuid PRIMARY KEY NOT NULL,
	"usuario_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inscricoes_push_endpoint_uq" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "itens_manutencao" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"titulo" text NOT NULL,
	"categoria" text NOT NULL,
	"recorrencia" text NOT NULL,
	"proximo_vencimento" date NOT NULL,
	"responsavel" text,
	"fornecedor_id" uuid,
	"observacao" text,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "itens_manutencao_categoria_ck" CHECK ("categoria" in ('avcb', 'elevador', 'caixa_dagua', 'dedetizacao', 'para_raios', 'extintores', 'laudo', 'outro')),
	CONSTRAINT "itens_manutencao_recorrencia_ck" CHECK ("recorrencia" in ('unica', 'mensal', 'trimestral', 'semestral', 'anual', 'bienal', 'quinquenal'))
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tipo" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"tentativas" integer DEFAULT 0 NOT NULL,
	"max_tentativas" integer DEFAULT 8 NOT NULL,
	"executar_em" timestamp with time zone DEFAULT now() NOT NULL,
	"bloqueado_ate" timestamp with time zone,
	"ultimo_erro" text,
	"condominio_id" uuid,
	"chave_unica" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_chave_unica_uq" UNIQUE("chave_unica"),
	CONSTRAINT "jobs_status_ck" CHECK ("status" in ('pendente', 'executando', 'concluido', 'falhou', 'morto'))
);
--> statement-breakpoint
CREATE TABLE "lancamentos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"conta_financeira_id" uuid NOT NULL,
	"plano_conta_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"valor_centavos" bigint NOT NULL,
	"data" date NOT NULL,
	"competencia" text,
	"historico" text NOT NULL,
	"fornecedor_id" uuid,
	"documento_id" uuid,
	"anexo_publico" boolean DEFAULT false NOT NULL,
	"estorno_de" uuid,
	"justificativa" text,
	"cobranca_id" uuid,
	"criado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lancamentos_tipo_ck" CHECK ("tipo" in ('receita', 'despesa')),
	CONSTRAINT "lancamentos_valor_ck" CHECK ("lancamentos"."valor_centavos" > 0),
	CONSTRAINT "lancamentos_estorno_ck" CHECK ("lancamentos"."estorno_de" is null or "lancamentos"."justificativa" is not null)
);
--> statement-breakpoint
CREATE TABLE "leituras_consumo" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"competencia" text NOT NULL,
	"leitura_anterior" numeric(12, 3) NOT NULL,
	"leitura_atual" numeric(12, 3) NOT NULL,
	"tarifa_centavos" bigint NOT NULL,
	"valor_centavos" bigint NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leituras_consumo_uq" UNIQUE("unidade_id","tipo","competencia"),
	CONSTRAINT "leituras_consumo_tipo_ck" CHECK ("tipo" in ('agua', 'gas'))
);
--> statement-breakpoint
CREATE TABLE "livro_portaria" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"autor_usuario_id" uuid NOT NULL,
	"texto" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "membros" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"papel" text NOT NULL,
	"unidade_id" uuid,
	"subtipo" text,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membros_papel_uq" UNIQUE NULLS NOT DISTINCT("condominio_id","usuario_id","papel","unidade_id"),
	CONSTRAINT "membros_papel_ck" CHECK ("papel" in ('sindico', 'subsindico', 'conselheiro', 'administrativo', 'contador', 'porteiro', 'morador')),
	CONSTRAINT "membros_subtipo_ck" CHECK ("subtipo" in ('proprietario', 'inquilino')),
	CONSTRAINT "membros_morador_unidade_ck" CHECK ("membros"."papel" <> 'morador' or ("membros"."unidade_id" is not null and "membros"."subtipo" is not null))
);
--> statement-breakpoint
CREATE TABLE "mensagens_assembleia" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"assembleia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"texto" text NOT NULL,
	"oculta" boolean DEFAULT false NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "multas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"artigo_regimento" text NOT NULL,
	"descricao" text NOT NULL,
	"valor_centavos" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'notificada' NOT NULL,
	"prazo_defesa" date NOT NULL,
	"defesa" text,
	"decisao" text,
	"cobranca_id" uuid,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "multas_tipo_ck" CHECK ("tipo" in ('advertencia', 'multa')),
	CONSTRAINT "multas_status_ck" CHECK ("status" in ('notificada', 'em_defesa', 'mantida', 'cancelada', 'lancada'))
);
--> statement-breakpoint
CREATE TABLE "notificacoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid,
	"usuario_id" uuid NOT NULL,
	"categoria" text NOT NULL,
	"canal" text NOT NULL,
	"titulo" text NOT NULL,
	"corpo" text NOT NULL,
	"lida_em" timestamp with time zone,
	"enviada_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notificacoes_categoria_ck" CHECK ("categoria" in ('cobranca', 'comunicado', 'assembleia', 'encomenda', 'visitante', 'reserva', 'ocorrencia', 'aprovacao', 'manutencao', 'seguranca')),
	CONSTRAINT "notificacoes_canal_ck" CHECK ("canal" in ('email', 'push', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "ocorrencia_mensagens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"ocorrencia_id" uuid NOT NULL,
	"autor_usuario_id" uuid NOT NULL,
	"texto" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ocorrencias" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"autor_usuario_id" uuid NOT NULL,
	"unidade_id" uuid,
	"categoria" text NOT NULL,
	"descricao" text NOT NULL,
	"fotos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"privada" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'aberta' NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ocorrencias_status_ck" CHECK ("status" in ('aberta', 'em_andamento', 'resolvida', 'arquivada'))
);
--> statement-breakpoint
CREATE TABLE "orcamento_itens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"orcamento_id" uuid NOT NULL,
	"plano_conta_id" uuid NOT NULL,
	"valor_mensal_centavos" bigint NOT NULL,
	CONSTRAINT "orcamento_itens_uq" UNIQUE("orcamento_id","plano_conta_id")
);
--> statement-breakpoint
CREATE TABLE "orcamentos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"ano" integer NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orcamentos_ano_uq" UNIQUE("condominio_id","ano")
);
--> statement-breakpoint
CREATE TABLE "pedidos_fala" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"assembleia_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"status" text DEFAULT 'aguardando' NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pedidos_fala_status_ck" CHECK ("status" in ('aguardando', 'falando', 'concluido', 'cancelado'))
);
--> statement-breakpoint
CREATE TABLE "pets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"especie" text NOT NULL,
	"observacao" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "plano_contas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"codigo" text NOT NULL,
	"nome" text NOT NULL,
	"natureza" text NOT NULL,
	"pai_id" uuid,
	"padrao" boolean DEFAULT false NOT NULL,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plano_contas_codigo_uq" UNIQUE("condominio_id","codigo"),
	CONSTRAINT "plano_contas_natureza_ck" CHECK ("natureza" in ('receita', 'despesa'))
);
--> statement-breakpoint
CREATE TABLE "presencas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"assembleia_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"peso" numeric(9, 6) NOT NULL,
	"em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "presencas_uq" UNIQUE("assembleia_id","unidade_id")
);
--> statement-breakpoint
CREATE TABLE "prestacoes_contas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"competencia" text NOT NULL,
	"status" text DEFAULT 'rascunho' NOT NULL,
	"balancete" jsonb NOT NULL,
	"documento_id" uuid,
	"comentarios" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"aprovada_em" timestamp with time zone,
	"publicada_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prestacoes_contas_uq" UNIQUE("condominio_id","competencia"),
	CONSTRAINT "prestacoes_contas_status_ck" CHECK ("status" in ('rascunho', 'enviada', 'devolvida', 'aprovada', 'publicada'))
);
--> statement-breakpoint
CREATE TABLE "prestadores" (
	"id" uuid PRIMARY KEY NOT NULL,
	"usuario_id" uuid,
	"nome" text NOT NULL,
	"documento" text NOT NULL,
	"email" text NOT NULL,
	"telefone" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prestadores_usuario_uq" UNIQUE("usuario_id"),
	CONSTRAINT "prestadores_documento_uq" UNIQUE("documento")
);
--> statement-breakpoint
CREATE TABLE "procuracoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"assembleia_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"outorgante_usuario_id" uuid NOT NULL,
	"procurador_usuario_id" uuid,
	"tipo" text NOT NULL,
	"arquivo_id" uuid,
	"status" text DEFAULT 'pendente' NOT NULL,
	"validada_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "procuracoes_tipo_ck" CHECK ("tipo" in ('digital', 'pdf')),
	CONSTRAINT "procuracoes_status_ck" CHECK ("status" in ('pendente', 'valida', 'rejeitada', 'revogada'))
);
--> statement-breakpoint
CREATE TABLE "propostas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"cotacao_id" uuid NOT NULL,
	"prestador_id" uuid NOT NULL,
	"valor_centavos" bigint NOT NULL,
	"prazo_dias" integer NOT NULL,
	"validade" date NOT NULL,
	"condicoes" text,
	"anexo_arquivo_id" uuid,
	"status" text DEFAULT 'enviada' NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "propostas_uq" UNIQUE("cotacao_id","prestador_id"),
	CONSTRAINT "propostas_status_ck" CHECK ("status" in ('enviada', 'escolhida', 'recusada')),
	CONSTRAINT "propostas_valor_ck" CHECK ("propostas"."valor_centavos" > 0)
);
--> statement-breakpoint
CREATE TABLE "rateio_parcelas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"rateio_id" uuid NOT NULL,
	"numero" integer NOT NULL,
	"competencia" text NOT NULL,
	"valor_centavos" bigint NOT NULL,
	CONSTRAINT "rateio_parcelas_numero_uq" UNIQUE("rateio_id","numero")
);
--> statement-breakpoint
CREATE TABLE "rateios_extras" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"descricao" text NOT NULL,
	"total_centavos" bigint NOT NULL,
	"parcelas" integer NOT NULL,
	"criterio" text NOT NULL,
	"primeira_competencia" text NOT NULL,
	"plano_conta_id" uuid NOT NULL,
	"status" text DEFAULT 'ativo' NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rateios_extras_criterio_ck" CHECK ("criterio" in ('fracao', 'igual', 'tipo_unidade')),
	CONSTRAINT "rateios_extras_status_ck" CHECK ("status" in ('rascunho', 'ativo', 'concluido', 'cancelado')),
	CONSTRAINT "rateios_extras_total_ck" CHECK ("rateios_extras"."total_centavos" > 0 and "rateios_extras"."parcelas" > 0)
);
--> statement-breakpoint
CREATE TABLE "registros_acesso" (
	"id" uuid PRIMARY KEY NOT NULL,
	"usuario_id" uuid NOT NULL,
	"ip" text NOT NULL,
	"porta" integer,
	"user_agent" text,
	"em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "remessas_cnab" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"conexao_id" uuid NOT NULL,
	"nome_arquivo" text NOT NULL,
	"arquivo_id" uuid NOT NULL,
	"quantidade" integer NOT NULL,
	"status" text DEFAULT 'gerada' NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "remessas_cnab_status_ck" CHECK ("status" in ('gerada', 'enviada', 'processada', 'rejeitada'))
);
--> statement-breakpoint
CREATE TABLE "reservas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"usuario_id" uuid NOT NULL,
	"inicio" timestamp with time zone NOT NULL,
	"fim" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"taxa_centavos" bigint DEFAULT 0 NOT NULL,
	"cobranca_id" uuid,
	"observacao" text,
	"motivo" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservas_status_ck" CHECK ("status" in ('pendente', 'aprovada', 'recusada', 'cancelada')),
	CONSTRAINT "reservas_periodo_ck" CHECK ("reservas"."fim" > "reservas"."inicio")
);
--> statement-breakpoint
CREATE TABLE "retornos_cnab" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"conexao_id" uuid NOT NULL,
	"nome_arquivo" text NOT NULL,
	"arquivo_id" uuid NOT NULL,
	"eventos" integer DEFAULT 0 NOT NULL,
	"baixas" integer DEFAULT 0 NOT NULL,
	"pendencias" integer DEFAULT 0 NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"usuario_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"ultimo_uso_em" timestamp with time zone DEFAULT now() NOT NULL,
	"dois_fatores_em" timestamp with time zone,
	"reautenticado_em" timestamp with time zone,
	"ip" text,
	"user_agent" text,
	"revogada_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessoes_token_hash_uq" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "tentativas_acesso" (
	"id" uuid PRIMARY KEY NOT NULL,
	"chave" text NOT NULL,
	"contador" integer DEFAULT 0 NOT NULL,
	"janela_inicio" timestamp with time zone DEFAULT now() NOT NULL,
	"falhas_seguidas" integer DEFAULT 0 NOT NULL,
	"bloqueado_ate" timestamp with time zone,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tentativas_acesso_chave_uq" UNIQUE("chave")
);
--> statement-breakpoint
CREATE TABLE "tokens_senha" (
	"id" uuid PRIMARY KEY NOT NULL,
	"usuario_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"usado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tokens_senha_token_hash_uq" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "unidades" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"bloco_id" uuid,
	"numero" text NOT NULL,
	"tipo" text NOT NULL,
	"fracao_ideal" numeric(9, 6) NOT NULL,
	"area_m2" numeric(8, 2),
	"responsavel_financeiro_id" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unidades_numero_uq" UNIQUE NULLS NOT DISTINCT("condominio_id","bloco_id","numero"),
	CONSTRAINT "unidades_tipo_ck" CHECK ("tipo" in ('apartamento', 'casa', 'sala', 'loja', 'vaga')),
	CONSTRAINT "unidades_fracao_ck" CHECK ("unidades"."fracao_ideal" >= 0 and "unidades"."fracao_ideal" <= 1)
);
--> statement-breakpoint
CREATE TABLE "uso_ia" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"uso" text NOT NULL,
	"dia" date NOT NULL,
	"quantidade" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "uso_ia_uq" UNIQUE("condominio_id","dia","uso"),
	CONSTRAINT "uso_ia_uso_ck" CHECK ("uso" in ('ler_documento', 'rascunho_ata', 'rascunho_comunicado', 'assistente'))
);
--> statement-breakpoint
CREATE TABLE "usuarios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"nome" text NOT NULL,
	"email" text NOT NULL,
	"cpf_hash" text,
	"cpf_cifrado" text,
	"telefone" text,
	"senha_hash" text,
	"totp_segredo_cifrado" text,
	"totp_ativo" boolean DEFAULT false NOT NULL,
	"totp_ativado_em" timestamp with time zone,
	"papel_plataforma" text DEFAULT 'usuario' NOT NULL,
	"termos_aceitos_em" timestamp with time zone,
	"preferencias" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"bloqueado_ate" timestamp with time zone,
	"anonimizado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuarios_papel_plataforma_ck" CHECK ("papel_plataforma" in ('usuario', 'superadmin'))
);
--> statement-breakpoint
CREATE TABLE "veiculos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"placa" text NOT NULL,
	"modelo" text NOT NULL,
	"cor" text,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "veiculos_placa_uq" UNIQUE("condominio_id","placa")
);
--> statement-breakpoint
CREATE TABLE "visitantes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"tipo" text NOT NULL,
	"documento" text,
	"status" text DEFAULT 'pre_autorizado' NOT NULL,
	"valido_de" timestamp with time zone NOT NULL,
	"valido_ate" timestamp with time zone NOT NULL,
	"entrada_em" timestamp with time zone,
	"saida_em" timestamp with time zone,
	"autorizado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visitantes_tipo_ck" CHECK ("tipo" in ('visitante', 'prestador_servico')),
	CONSTRAINT "visitantes_status_ck" CHECK ("status" in ('pre_autorizado', 'dentro', 'saiu', 'expirado', 'cancelado')),
	CONSTRAINT "visitantes_janela_ck" CHECK ("visitantes"."valido_ate" > "visitantes"."valido_de")
);
--> statement-breakpoint
CREATE TABLE "votos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"opcao" text,
	"peso" numeric(9, 6) NOT NULL,
	"votante_usuario_id" uuid NOT NULL,
	"procuracao_id" uuid,
	"comprovante" text NOT NULL,
	"substituido_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "votos_secretos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"opcao" text NOT NULL,
	"peso" numeric(9, 6) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_asaas_eventos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"id_evento" text NOT NULL,
	"evento" text NOT NULL,
	"payload_resumido" jsonb NOT NULL,
	"processado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_asaas_eventos_uq" UNIQUE("id_evento")
);
--> statement-breakpoint
ALTER TABLE "acessos_suporte" ADD CONSTRAINT "acessos_suporte_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acessos_suporte" ADD CONSTRAINT "acessos_suporte_concedido_por_usuarios_id_fk" FOREIGN KEY ("concedido_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acordos" ADD CONSTRAINT "acordos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acordos" ADD CONSTRAINT "acordos_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acordos" ADD CONSTRAINT "acordos_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aprovacoes" ADD CONSTRAINT "aprovacoes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aprovacoes" ADD CONSTRAINT "aprovacoes_conta_pagar_id_contas_a_pagar_id_fk" FOREIGN KEY ("conta_pagar_id") REFERENCES "public"."contas_a_pagar"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aprovacoes" ADD CONSTRAINT "aprovacoes_cotacao_id_cotacoes_id_fk" FOREIGN KEY ("cotacao_id") REFERENCES "public"."cotacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "aprovacoes" ADD CONSTRAINT "aprovacoes_membro_id_membros_id_fk" FOREIGN KEY ("membro_id") REFERENCES "public"."membros"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "areas_comuns" ADD CONSTRAINT "areas_comuns_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arquivos" ADD CONSTRAINT "arquivos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "arquivos" ADD CONSTRAINT "arquivos_enviado_por_usuarios_id_fk" FOREIGN KEY ("enviado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembleia_itens" ADD CONSTRAINT "assembleia_itens_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembleia_itens" ADD CONSTRAINT "assembleia_itens_assembleia_id_assembleias_id_fk" FOREIGN KEY ("assembleia_id") REFERENCES "public"."assembleias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembleias" ADD CONSTRAINT "assembleias_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembleias" ADD CONSTRAINT "assembleias_ata_documento_id_documentos_id_fk" FOREIGN KEY ("ata_documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assembleias" ADD CONSTRAINT "assembleias_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assinaturas" ADD CONSTRAINT "assinaturas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assinaturas" ADD CONSTRAINT "assinaturas_documento_id_documentos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assinaturas" ADD CONSTRAINT "assinaturas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assinaturas_saas" ADD CONSTRAINT "assinaturas_saas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avaliacoes" ADD CONSTRAINT "avaliacoes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avaliacoes" ADD CONSTRAINT "avaliacoes_prestador_id_prestadores_id_fk" FOREIGN KEY ("prestador_id") REFERENCES "public"."prestadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avaliacoes" ADD CONSTRAINT "avaliacoes_contrato_id_contratos_id_fk" FOREIGN KEY ("contrato_id") REFERENCES "public"."contratos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avaliacoes" ADD CONSTRAINT "avaliacoes_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocos" ADD CONSTRAINT "blocos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobranca_itens" ADD CONSTRAINT "cobranca_itens_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobranca_itens" ADD CONSTRAINT "cobranca_itens_cobranca_id_cobrancas_id_fk" FOREIGN KEY ("cobranca_id") REFERENCES "public"."cobrancas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD CONSTRAINT "cobrancas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD CONSTRAINT "cobrancas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD CONSTRAINT "cobrancas_conexao_id_conexoes_bancarias_id_fk" FOREIGN KEY ("conexao_id") REFERENCES "public"."conexoes_bancarias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD CONSTRAINT "cobrancas_acordo_id_acordos_id_fk" FOREIGN KEY ("acordo_id") REFERENCES "public"."acordos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD CONSTRAINT "cobrancas_origem_acordo_id_acordos_id_fk" FOREIGN KEY ("origem_acordo_id") REFERENCES "public"."acordos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_assinatura" ADD CONSTRAINT "codigos_assinatura_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_assinatura" ADD CONSTRAINT "codigos_assinatura_documento_id_documentos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_assinatura" ADD CONSTRAINT "codigos_assinatura_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_recuperacao" ADD CONSTRAINT "codigos_recuperacao_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competencias" ADD CONSTRAINT "competencias_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competencias" ADD CONSTRAINT "competencias_fechada_por_usuarios_id_fk" FOREIGN KEY ("fechada_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicado_leituras" ADD CONSTRAINT "comunicado_leituras_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicado_leituras" ADD CONSTRAINT "comunicado_leituras_comunicado_id_comunicados_id_fk" FOREIGN KEY ("comunicado_id") REFERENCES "public"."comunicados"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicado_leituras" ADD CONSTRAINT "comunicado_leituras_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicados" ADD CONSTRAINT "comunicados_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comunicados" ADD CONSTRAINT "comunicados_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliacao_pendencias" ADD CONSTRAINT "conciliacao_pendencias_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliacao_pendencias" ADD CONSTRAINT "conciliacao_pendencias_cobranca_id_cobrancas_id_fk" FOREIGN KEY ("cobranca_id") REFERENCES "public"."cobrancas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliacao_pendencias" ADD CONSTRAINT "conciliacao_pendencias_lancamento_id_lancamentos_id_fk" FOREIGN KEY ("lancamento_id") REFERENCES "public"."lancamentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliacao_pendencias" ADD CONSTRAINT "conciliacao_pendencias_evento_bancario_id_eventos_bancarios_id_fk" FOREIGN KEY ("evento_bancario_id") REFERENCES "public"."eventos_bancarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliacao_pendencias" ADD CONSTRAINT "conciliacao_pendencias_extrato_id_extratos_importados_id_fk" FOREIGN KEY ("extrato_id") REFERENCES "public"."extratos_importados"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conciliacao_pendencias" ADD CONSTRAINT "conciliacao_pendencias_resolvida_por_usuarios_id_fk" FOREIGN KEY ("resolvida_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "condominios" ADD CONSTRAINT "condominios_convencao_documento_id_documentos_id_fk" FOREIGN KEY ("convencao_documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "condominios" ADD CONSTRAINT "condominios_regimento_documento_id_documentos_id_fk" FOREIGN KEY ("regimento_documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conexoes_bancarias" ADD CONSTRAINT "conexoes_bancarias_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conexoes_bancarias" ADD CONSTRAINT "conexoes_bancarias_conta_financeira_id_contas_financeiras_id_fk" FOREIGN KEY ("conta_financeira_id") REFERENCES "public"."contas_financeiras"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conexoes_bancarias" ADD CONSTRAINT "conexoes_bancarias_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_fornecedor_id_fornecedores_id_fk" FOREIGN KEY ("fornecedor_id") REFERENCES "public"."fornecedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_plano_conta_id_plano_contas_id_fk" FOREIGN KEY ("plano_conta_id") REFERENCES "public"."plano_contas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_anexo_id_arquivos_id_fk" FOREIGN KEY ("anexo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_conta_financeira_id_contas_financeiras_id_fk" FOREIGN KEY ("conta_financeira_id") REFERENCES "public"."contas_financeiras"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_lancamento_id_lancamentos_id_fk" FOREIGN KEY ("lancamento_id") REFERENCES "public"."lancamentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_cotacao_id_cotacoes_id_fk" FOREIGN KEY ("cotacao_id") REFERENCES "public"."cotacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_a_pagar" ADD CONSTRAINT "contas_a_pagar_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contas_financeiras" ADD CONSTRAINT "contas_financeiras_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_fornecedor_id_fornecedores_id_fk" FOREIGN KEY ("fornecedor_id") REFERENCES "public"."fornecedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_prestador_id_prestadores_id_fk" FOREIGN KEY ("prestador_id") REFERENCES "public"."prestadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_cotacao_id_cotacoes_id_fk" FOREIGN KEY ("cotacao_id") REFERENCES "public"."cotacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contratos" ADD CONSTRAINT "contratos_documento_id_documentos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_aceito_por_usuarios_id_fk" FOREIGN KEY ("aceito_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites_visitante" ADD CONSTRAINT "convites_visitante_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites_visitante" ADD CONSTRAINT "convites_visitante_visitante_id_visitantes_id_fk" FOREIGN KEY ("visitante_id") REFERENCES "public"."visitantes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotacao_convites" ADD CONSTRAINT "cotacao_convites_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotacao_convites" ADD CONSTRAINT "cotacao_convites_cotacao_id_cotacoes_id_fk" FOREIGN KEY ("cotacao_id") REFERENCES "public"."cotacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotacao_convites" ADD CONSTRAINT "cotacao_convites_prestador_id_prestadores_id_fk" FOREIGN KEY ("prestador_id") REFERENCES "public"."prestadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotacoes" ADD CONSTRAINT "cotacoes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotacoes" ADD CONSTRAINT "cotacoes_item_manutencao_id_itens_manutencao_id_fk" FOREIGN KEY ("item_manutencao_id") REFERENCES "public"."itens_manutencao"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotacoes" ADD CONSTRAINT "cotacoes_proposta_escolhida_id_propostas_id_fk" FOREIGN KEY ("proposta_escolhida_id") REFERENCES "public"."propostas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotacoes" ADD CONSTRAINT "cotacoes_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documento_signatarios" ADD CONSTRAINT "documento_signatarios_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documento_signatarios" ADD CONSTRAINT "documento_signatarios_documento_id_documentos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documento_signatarios" ADD CONSTRAINT "documento_signatarios_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_versao_de_documentos_id_fk" FOREIGN KEY ("versao_de") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_arquivo_id_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documentos" ADD CONSTRAINT "documentos_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encomendas" ADD CONSTRAINT "encomendas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encomendas" ADD CONSTRAINT "encomendas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encomendas" ADD CONSTRAINT "encomendas_foto_arquivo_id_arquivos_id_fk" FOREIGN KEY ("foto_arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encomendas" ADD CONSTRAINT "encomendas_registrada_por_usuarios_id_fk" FOREIGN KEY ("registrada_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_bancarios" ADD CONSTRAINT "eventos_bancarios_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_bancarios" ADD CONSTRAINT "eventos_bancarios_conexao_id_conexoes_bancarias_id_fk" FOREIGN KEY ("conexao_id") REFERENCES "public"."conexoes_bancarias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_bancarios" ADD CONSTRAINT "eventos_bancarios_cobranca_id_cobrancas_id_fk" FOREIGN KEY ("cobranca_id") REFERENCES "public"."cobrancas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execucoes_manutencao" ADD CONSTRAINT "execucoes_manutencao_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execucoes_manutencao" ADD CONSTRAINT "execucoes_manutencao_item_id_itens_manutencao_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."itens_manutencao"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execucoes_manutencao" ADD CONSTRAINT "execucoes_manutencao_laudo_arquivo_id_arquivos_id_fk" FOREIGN KEY ("laudo_arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execucoes_manutencao" ADD CONSTRAINT "execucoes_manutencao_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exportacoes" ADD CONSTRAINT "exportacoes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exportacoes" ADD CONSTRAINT "exportacoes_arquivo_csv_id_arquivos_id_fk" FOREIGN KEY ("arquivo_csv_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exportacoes" ADD CONSTRAINT "exportacoes_arquivo_zip_id_arquivos_id_fk" FOREIGN KEY ("arquivo_zip_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exportacoes" ADD CONSTRAINT "exportacoes_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extratos_importados" ADD CONSTRAINT "extratos_importados_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extratos_importados" ADD CONSTRAINT "extratos_importados_conta_financeira_id_contas_financeiras_id_fk" FOREIGN KEY ("conta_financeira_id") REFERENCES "public"."contas_financeiras"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extratos_importados" ADD CONSTRAINT "extratos_importados_arquivo_id_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faturas_saas" ADD CONSTRAINT "faturas_saas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faturas_saas" ADD CONSTRAINT "faturas_saas_assinatura_id_assinaturas_saas_id_fk" FOREIGN KEY ("assinatura_id") REFERENCES "public"."assinaturas_saas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fornecedores" ADD CONSTRAINT "fornecedores_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garantidoras" ADD CONSTRAINT "garantidoras_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garantidoras" ADD CONSTRAINT "garantidoras_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "importacoes" ADD CONSTRAINT "importacoes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "importacoes" ADD CONSTRAINT "importacoes_arquivo_id_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "importacoes" ADD CONSTRAINT "importacoes_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inscricoes_push" ADD CONSTRAINT "inscricoes_push_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itens_manutencao" ADD CONSTRAINT "itens_manutencao_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itens_manutencao" ADD CONSTRAINT "itens_manutencao_fornecedor_id_fornecedores_id_fk" FOREIGN KEY ("fornecedor_id") REFERENCES "public"."fornecedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_conta_financeira_id_contas_financeiras_id_fk" FOREIGN KEY ("conta_financeira_id") REFERENCES "public"."contas_financeiras"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_plano_conta_id_plano_contas_id_fk" FOREIGN KEY ("plano_conta_id") REFERENCES "public"."plano_contas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_fornecedor_id_fornecedores_id_fk" FOREIGN KEY ("fornecedor_id") REFERENCES "public"."fornecedores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_documento_id_arquivos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_estorno_de_lancamentos_id_fk" FOREIGN KEY ("estorno_de") REFERENCES "public"."lancamentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_cobranca_id_cobrancas_id_fk" FOREIGN KEY ("cobranca_id") REFERENCES "public"."cobrancas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lancamentos" ADD CONSTRAINT "lancamentos_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leituras_consumo" ADD CONSTRAINT "leituras_consumo_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leituras_consumo" ADD CONSTRAINT "leituras_consumo_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "livro_portaria" ADD CONSTRAINT "livro_portaria_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "livro_portaria" ADD CONSTRAINT "livro_portaria_autor_usuario_id_usuarios_id_fk" FOREIGN KEY ("autor_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membros" ADD CONSTRAINT "membros_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membros" ADD CONSTRAINT "membros_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membros" ADD CONSTRAINT "membros_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_assembleia" ADD CONSTRAINT "mensagens_assembleia_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_assembleia" ADD CONSTRAINT "mensagens_assembleia_assembleia_id_assembleias_id_fk" FOREIGN KEY ("assembleia_id") REFERENCES "public"."assembleias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_assembleia" ADD CONSTRAINT "mensagens_assembleia_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "multas" ADD CONSTRAINT "multas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "multas" ADD CONSTRAINT "multas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "multas" ADD CONSTRAINT "multas_cobranca_id_cobrancas_id_fk" FOREIGN KEY ("cobranca_id") REFERENCES "public"."cobrancas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "multas" ADD CONSTRAINT "multas_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ocorrencia_mensagens" ADD CONSTRAINT "ocorrencia_mensagens_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ocorrencia_mensagens" ADD CONSTRAINT "ocorrencia_mensagens_ocorrencia_id_ocorrencias_id_fk" FOREIGN KEY ("ocorrencia_id") REFERENCES "public"."ocorrencias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ocorrencia_mensagens" ADD CONSTRAINT "ocorrencia_mensagens_autor_usuario_id_usuarios_id_fk" FOREIGN KEY ("autor_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_autor_usuario_id_usuarios_id_fk" FOREIGN KEY ("autor_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orcamento_itens" ADD CONSTRAINT "orcamento_itens_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orcamento_itens" ADD CONSTRAINT "orcamento_itens_orcamento_id_orcamentos_id_fk" FOREIGN KEY ("orcamento_id") REFERENCES "public"."orcamentos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orcamento_itens" ADD CONSTRAINT "orcamento_itens_plano_conta_id_plano_contas_id_fk" FOREIGN KEY ("plano_conta_id") REFERENCES "public"."plano_contas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orcamentos" ADD CONSTRAINT "orcamentos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedidos_fala" ADD CONSTRAINT "pedidos_fala_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedidos_fala" ADD CONSTRAINT "pedidos_fala_assembleia_id_assembleias_id_fk" FOREIGN KEY ("assembleia_id") REFERENCES "public"."assembleias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pedidos_fala" ADD CONSTRAINT "pedidos_fala_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pets" ADD CONSTRAINT "pets_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pets" ADD CONSTRAINT "pets_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plano_contas" ADD CONSTRAINT "plano_contas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plano_contas" ADD CONSTRAINT "plano_contas_pai_id_plano_contas_id_fk" FOREIGN KEY ("pai_id") REFERENCES "public"."plano_contas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presencas" ADD CONSTRAINT "presencas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presencas" ADD CONSTRAINT "presencas_assembleia_id_assembleias_id_fk" FOREIGN KEY ("assembleia_id") REFERENCES "public"."assembleias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presencas" ADD CONSTRAINT "presencas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presencas" ADD CONSTRAINT "presencas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prestacoes_contas" ADD CONSTRAINT "prestacoes_contas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prestacoes_contas" ADD CONSTRAINT "prestacoes_contas_documento_id_documentos_id_fk" FOREIGN KEY ("documento_id") REFERENCES "public"."documentos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prestadores" ADD CONSTRAINT "prestadores_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procuracoes" ADD CONSTRAINT "procuracoes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procuracoes" ADD CONSTRAINT "procuracoes_assembleia_id_assembleias_id_fk" FOREIGN KEY ("assembleia_id") REFERENCES "public"."assembleias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procuracoes" ADD CONSTRAINT "procuracoes_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procuracoes" ADD CONSTRAINT "procuracoes_outorgante_usuario_id_usuarios_id_fk" FOREIGN KEY ("outorgante_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procuracoes" ADD CONSTRAINT "procuracoes_procurador_usuario_id_usuarios_id_fk" FOREIGN KEY ("procurador_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procuracoes" ADD CONSTRAINT "procuracoes_arquivo_id_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procuracoes" ADD CONSTRAINT "procuracoes_validada_por_usuarios_id_fk" FOREIGN KEY ("validada_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "propostas" ADD CONSTRAINT "propostas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "propostas" ADD CONSTRAINT "propostas_cotacao_id_cotacoes_id_fk" FOREIGN KEY ("cotacao_id") REFERENCES "public"."cotacoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "propostas" ADD CONSTRAINT "propostas_prestador_id_prestadores_id_fk" FOREIGN KEY ("prestador_id") REFERENCES "public"."prestadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "propostas" ADD CONSTRAINT "propostas_anexo_arquivo_id_arquivos_id_fk" FOREIGN KEY ("anexo_arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rateio_parcelas" ADD CONSTRAINT "rateio_parcelas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rateio_parcelas" ADD CONSTRAINT "rateio_parcelas_rateio_id_rateios_extras_id_fk" FOREIGN KEY ("rateio_id") REFERENCES "public"."rateios_extras"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rateios_extras" ADD CONSTRAINT "rateios_extras_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rateios_extras" ADD CONSTRAINT "rateios_extras_plano_conta_id_plano_contas_id_fk" FOREIGN KEY ("plano_conta_id") REFERENCES "public"."plano_contas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rateios_extras" ADD CONSTRAINT "rateios_extras_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registros_acesso" ADD CONSTRAINT "registros_acesso_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remessas_cnab" ADD CONSTRAINT "remessas_cnab_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remessas_cnab" ADD CONSTRAINT "remessas_cnab_conexao_id_conexoes_bancarias_id_fk" FOREIGN KEY ("conexao_id") REFERENCES "public"."conexoes_bancarias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remessas_cnab" ADD CONSTRAINT "remessas_cnab_arquivo_id_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remessas_cnab" ADD CONSTRAINT "remessas_cnab_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservas" ADD CONSTRAINT "reservas_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservas" ADD CONSTRAINT "reservas_area_id_areas_comuns_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas_comuns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservas" ADD CONSTRAINT "reservas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservas" ADD CONSTRAINT "reservas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservas" ADD CONSTRAINT "reservas_cobranca_id_cobrancas_id_fk" FOREIGN KEY ("cobranca_id") REFERENCES "public"."cobrancas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retornos_cnab" ADD CONSTRAINT "retornos_cnab_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retornos_cnab" ADD CONSTRAINT "retornos_cnab_conexao_id_conexoes_bancarias_id_fk" FOREIGN KEY ("conexao_id") REFERENCES "public"."conexoes_bancarias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retornos_cnab" ADD CONSTRAINT "retornos_cnab_arquivo_id_arquivos_id_fk" FOREIGN KEY ("arquivo_id") REFERENCES "public"."arquivos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retornos_cnab" ADD CONSTRAINT "retornos_cnab_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessoes" ADD CONSTRAINT "sessoes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens_senha" ADD CONSTRAINT "tokens_senha_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unidades" ADD CONSTRAINT "unidades_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unidades" ADD CONSTRAINT "unidades_bloco_id_blocos_id_fk" FOREIGN KEY ("bloco_id") REFERENCES "public"."blocos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unidades" ADD CONSTRAINT "unidades_responsavel_financeiro_id_usuarios_id_fk" FOREIGN KEY ("responsavel_financeiro_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uso_ia" ADD CONSTRAINT "uso_ia_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "veiculos" ADD CONSTRAINT "veiculos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "veiculos" ADD CONSTRAINT "veiculos_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitantes" ADD CONSTRAINT "visitantes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitantes" ADD CONSTRAINT "visitantes_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visitantes" ADD CONSTRAINT "visitantes_autorizado_por_usuarios_id_fk" FOREIGN KEY ("autorizado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votos" ADD CONSTRAINT "votos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votos" ADD CONSTRAINT "votos_item_id_assembleia_itens_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."assembleia_itens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votos" ADD CONSTRAINT "votos_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votos" ADD CONSTRAINT "votos_votante_usuario_id_usuarios_id_fk" FOREIGN KEY ("votante_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votos" ADD CONSTRAINT "votos_procuracao_id_procuracoes_id_fk" FOREIGN KEY ("procuracao_id") REFERENCES "public"."procuracoes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votos_secretos" ADD CONSTRAINT "votos_secretos_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votos_secretos" ADD CONSTRAINT "votos_secretos_item_id_assembleia_itens_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."assembleia_itens"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acessos_suporte_condominio_id_idx" ON "acessos_suporte" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "acessos_suporte_concedido_por_idx" ON "acessos_suporte" USING btree ("concedido_por");--> statement-breakpoint
CREATE INDEX "acordos_condominio_id_idx" ON "acordos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "acordos_unidade_id_idx" ON "acordos" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "acordos_criado_por_idx" ON "acordos" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "aprovacoes_condominio_id_idx" ON "aprovacoes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "aprovacoes_conta_pagar_id_idx" ON "aprovacoes" USING btree ("conta_pagar_id");--> statement-breakpoint
CREATE INDEX "aprovacoes_cotacao_id_idx" ON "aprovacoes" USING btree ("cotacao_id");--> statement-breakpoint
CREATE INDEX "aprovacoes_membro_id_idx" ON "aprovacoes" USING btree ("membro_id");--> statement-breakpoint
CREATE INDEX "areas_comuns_condominio_id_idx" ON "areas_comuns" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "arquivos_condominio_id_idx" ON "arquivos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "arquivos_enviado_por_idx" ON "arquivos" USING btree ("enviado_por");--> statement-breakpoint
CREATE INDEX "assembleia_itens_condominio_id_idx" ON "assembleia_itens" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "assembleia_itens_assembleia_id_idx" ON "assembleia_itens" USING btree ("assembleia_id");--> statement-breakpoint
CREATE INDEX "assembleias_condominio_id_idx" ON "assembleias" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "assembleias_ata_documento_id_idx" ON "assembleias" USING btree ("ata_documento_id");--> statement-breakpoint
CREATE INDEX "assembleias_criado_por_idx" ON "assembleias" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "assinaturas_condominio_id_idx" ON "assinaturas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "assinaturas_documento_id_idx" ON "assinaturas" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "assinaturas_usuario_id_idx" ON "assinaturas" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "auditoria_condominio_em_idx" ON "auditoria" USING btree ("condominio_id","em");--> statement-breakpoint
CREATE INDEX "auditoria_usuario_id_idx" ON "auditoria" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "auditoria_em_idx" ON "auditoria" USING btree ("em");--> statement-breakpoint
CREATE INDEX "avaliacoes_condominio_id_idx" ON "avaliacoes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "avaliacoes_prestador_id_idx" ON "avaliacoes" USING btree ("prestador_id");--> statement-breakpoint
CREATE INDEX "avaliacoes_criado_por_idx" ON "avaliacoes" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "blocos_condominio_id_idx" ON "blocos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "cobranca_itens_condominio_id_idx" ON "cobranca_itens" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "cobranca_itens_cobranca_id_idx" ON "cobranca_itens" USING btree ("cobranca_id");--> statement-breakpoint
CREATE INDEX "cobranca_itens_referencia_id_idx" ON "cobranca_itens" USING btree ("referencia_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cobrancas_nosso_numero_uq" ON "cobrancas" USING btree ("condominio_id","provedor","nosso_numero");--> statement-breakpoint
CREATE INDEX "cobrancas_condominio_competencia_idx" ON "cobrancas" USING btree ("condominio_id","competencia");--> statement-breakpoint
CREATE INDEX "cobrancas_condominio_status_vencimento_idx" ON "cobrancas" USING btree ("condominio_id","status","vencimento");--> statement-breakpoint
CREATE INDEX "cobrancas_unidade_id_idx" ON "cobrancas" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "cobrancas_conexao_id_idx" ON "cobrancas" USING btree ("conexao_id");--> statement-breakpoint
CREATE INDEX "cobrancas_acordo_id_idx" ON "cobrancas" USING btree ("acordo_id");--> statement-breakpoint
CREATE INDEX "cobrancas_origem_acordo_id_idx" ON "cobrancas" USING btree ("origem_acordo_id");--> statement-breakpoint
CREATE INDEX "codigos_assinatura_condominio_id_idx" ON "codigos_assinatura" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "codigos_assinatura_documento_id_idx" ON "codigos_assinatura" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "codigos_assinatura_usuario_id_idx" ON "codigos_assinatura" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "codigos_assinatura_expira_em_idx" ON "codigos_assinatura" USING btree ("expira_em");--> statement-breakpoint
CREATE INDEX "codigos_recuperacao_usuario_id_idx" ON "codigos_recuperacao" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "competencias_condominio_id_idx" ON "competencias" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "competencias_fechada_por_idx" ON "competencias" USING btree ("fechada_por");--> statement-breakpoint
CREATE INDEX "comunicado_leituras_condominio_id_idx" ON "comunicado_leituras" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "comunicado_leituras_comunicado_id_idx" ON "comunicado_leituras" USING btree ("comunicado_id");--> statement-breakpoint
CREATE INDEX "comunicado_leituras_usuario_id_idx" ON "comunicado_leituras" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "comunicados_condominio_id_idx" ON "comunicados" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "comunicados_criado_por_idx" ON "comunicados" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "comunicados_publicado_em_idx" ON "comunicados" USING btree ("publicado_em");--> statement-breakpoint
CREATE INDEX "conciliacao_pendencias_condominio_status_idx" ON "conciliacao_pendencias" USING btree ("condominio_id","status");--> statement-breakpoint
CREATE INDEX "conciliacao_pendencias_cobranca_id_idx" ON "conciliacao_pendencias" USING btree ("cobranca_id");--> statement-breakpoint
CREATE INDEX "conciliacao_pendencias_lancamento_id_idx" ON "conciliacao_pendencias" USING btree ("lancamento_id");--> statement-breakpoint
CREATE INDEX "conciliacao_pendencias_evento_bancario_id_idx" ON "conciliacao_pendencias" USING btree ("evento_bancario_id");--> statement-breakpoint
CREATE INDEX "conciliacao_pendencias_extrato_id_idx" ON "conciliacao_pendencias" USING btree ("extrato_id");--> statement-breakpoint
CREATE INDEX "conciliacao_pendencias_resolvida_por_idx" ON "conciliacao_pendencias" USING btree ("resolvida_por");--> statement-breakpoint
CREATE INDEX "condominios_convencao_documento_id_idx" ON "condominios" USING btree ("convencao_documento_id");--> statement-breakpoint
CREATE INDEX "condominios_regimento_documento_id_idx" ON "condominios" USING btree ("regimento_documento_id");--> statement-breakpoint
CREATE INDEX "condominios_status_assinatura_idx" ON "condominios" USING btree ("status_assinatura");--> statement-breakpoint
CREATE INDEX "conexoes_bancarias_condominio_id_idx" ON "conexoes_bancarias" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "conexoes_bancarias_conta_financeira_id_idx" ON "conexoes_bancarias" USING btree ("conta_financeira_id");--> statement-breakpoint
CREATE INDEX "conexoes_bancarias_criado_por_idx" ON "conexoes_bancarias" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_condominio_status_idx" ON "contas_a_pagar" USING btree ("condominio_id","status");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_fornecedor_id_idx" ON "contas_a_pagar" USING btree ("fornecedor_id");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_plano_conta_id_idx" ON "contas_a_pagar" USING btree ("plano_conta_id");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_anexo_id_idx" ON "contas_a_pagar" USING btree ("anexo_id");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_conta_financeira_id_idx" ON "contas_a_pagar" USING btree ("conta_financeira_id");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_lancamento_id_idx" ON "contas_a_pagar" USING btree ("lancamento_id");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_cotacao_id_idx" ON "contas_a_pagar" USING btree ("cotacao_id");--> statement-breakpoint
CREATE INDEX "contas_a_pagar_criado_por_idx" ON "contas_a_pagar" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "contas_financeiras_condominio_id_idx" ON "contas_financeiras" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "contratos_condominio_id_idx" ON "contratos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "contratos_fornecedor_id_idx" ON "contratos" USING btree ("fornecedor_id");--> statement-breakpoint
CREATE INDEX "contratos_prestador_id_idx" ON "contratos" USING btree ("prestador_id");--> statement-breakpoint
CREATE INDEX "contratos_cotacao_id_idx" ON "contratos" USING btree ("cotacao_id");--> statement-breakpoint
CREATE INDEX "contratos_documento_id_idx" ON "contratos" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "contratos_fim_idx" ON "contratos" USING btree ("fim");--> statement-breakpoint
CREATE INDEX "convites_condominio_id_idx" ON "convites" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "convites_unidade_id_idx" ON "convites" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "convites_aceito_por_idx" ON "convites" USING btree ("aceito_por");--> statement-breakpoint
CREATE INDEX "convites_criado_por_idx" ON "convites" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "convites_expira_em_idx" ON "convites" USING btree ("expira_em");--> statement-breakpoint
CREATE INDEX "convites_visitante_condominio_id_idx" ON "convites_visitante" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "convites_visitante_visitante_id_idx" ON "convites_visitante" USING btree ("visitante_id");--> statement-breakpoint
CREATE INDEX "cotacao_convites_condominio_id_idx" ON "cotacao_convites" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "cotacao_convites_cotacao_id_idx" ON "cotacao_convites" USING btree ("cotacao_id");--> statement-breakpoint
CREATE INDEX "cotacao_convites_prestador_id_idx" ON "cotacao_convites" USING btree ("prestador_id");--> statement-breakpoint
CREATE INDEX "cotacoes_condominio_id_idx" ON "cotacoes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "cotacoes_item_manutencao_id_idx" ON "cotacoes" USING btree ("item_manutencao_id");--> statement-breakpoint
CREATE INDEX "cotacoes_proposta_escolhida_id_idx" ON "cotacoes" USING btree ("proposta_escolhida_id");--> statement-breakpoint
CREATE INDEX "cotacoes_criado_por_idx" ON "cotacoes" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "documento_signatarios_condominio_id_idx" ON "documento_signatarios" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "documento_signatarios_documento_id_idx" ON "documento_signatarios" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "documento_signatarios_usuario_id_idx" ON "documento_signatarios" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "documentos_condominio_id_idx" ON "documentos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "documentos_versao_de_idx" ON "documentos" USING btree ("versao_de");--> statement-breakpoint
CREATE INDEX "documentos_arquivo_id_idx" ON "documentos" USING btree ("arquivo_id");--> statement-breakpoint
CREATE INDEX "documentos_criado_por_idx" ON "documentos" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "encomendas_condominio_status_idx" ON "encomendas" USING btree ("condominio_id","status");--> statement-breakpoint
CREATE INDEX "encomendas_unidade_id_idx" ON "encomendas" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "encomendas_foto_arquivo_id_idx" ON "encomendas" USING btree ("foto_arquivo_id");--> statement-breakpoint
CREATE INDEX "encomendas_registrada_por_idx" ON "encomendas" USING btree ("registrada_por");--> statement-breakpoint
CREATE INDEX "eventos_bancarios_condominio_id_idx" ON "eventos_bancarios" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "eventos_bancarios_conexao_id_idx" ON "eventos_bancarios" USING btree ("conexao_id");--> statement-breakpoint
CREATE INDEX "eventos_bancarios_cobranca_id_idx" ON "eventos_bancarios" USING btree ("cobranca_id");--> statement-breakpoint
CREATE INDEX "eventos_bancarios_criado_em_idx" ON "eventos_bancarios" USING btree ("criado_em");--> statement-breakpoint
CREATE INDEX "execucoes_manutencao_condominio_id_idx" ON "execucoes_manutencao" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "execucoes_manutencao_item_id_idx" ON "execucoes_manutencao" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "execucoes_manutencao_laudo_arquivo_id_idx" ON "execucoes_manutencao" USING btree ("laudo_arquivo_id");--> statement-breakpoint
CREATE INDEX "execucoes_manutencao_criado_por_idx" ON "execucoes_manutencao" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "exportacoes_condominio_id_idx" ON "exportacoes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "exportacoes_arquivo_csv_id_idx" ON "exportacoes" USING btree ("arquivo_csv_id");--> statement-breakpoint
CREATE INDEX "exportacoes_arquivo_zip_id_idx" ON "exportacoes" USING btree ("arquivo_zip_id");--> statement-breakpoint
CREATE INDEX "exportacoes_criado_por_idx" ON "exportacoes" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "extratos_importados_condominio_id_idx" ON "extratos_importados" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "extratos_importados_conta_financeira_id_idx" ON "extratos_importados" USING btree ("conta_financeira_id");--> statement-breakpoint
CREATE INDEX "extratos_importados_arquivo_id_idx" ON "extratos_importados" USING btree ("arquivo_id");--> statement-breakpoint
CREATE INDEX "faturas_saas_condominio_id_idx" ON "faturas_saas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "faturas_saas_assinatura_id_idx" ON "faturas_saas" USING btree ("assinatura_id");--> statement-breakpoint
CREATE INDEX "fornecedores_condominio_id_idx" ON "fornecedores" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "garantidoras_condominio_id_idx" ON "garantidoras" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "garantidoras_unidade_id_idx" ON "garantidoras" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "importacoes_condominio_id_idx" ON "importacoes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "importacoes_arquivo_id_idx" ON "importacoes" USING btree ("arquivo_id");--> statement-breakpoint
CREATE INDEX "importacoes_criado_por_idx" ON "importacoes" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "inscricoes_push_usuario_id_idx" ON "inscricoes_push" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "itens_manutencao_condominio_vencimento_idx" ON "itens_manutencao" USING btree ("condominio_id","proximo_vencimento");--> statement-breakpoint
CREATE INDEX "itens_manutencao_fornecedor_id_idx" ON "itens_manutencao" USING btree ("fornecedor_id");--> statement-breakpoint
CREATE INDEX "jobs_fila_idx" ON "jobs" USING btree ("status","executar_em");--> statement-breakpoint
CREATE INDEX "jobs_condominio_id_idx" ON "jobs" USING btree ("condominio_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lancamentos_estorno_de_uq" ON "lancamentos" USING btree ("estorno_de");--> statement-breakpoint
CREATE INDEX "lancamentos_condominio_data_idx" ON "lancamentos" USING btree ("condominio_id","data");--> statement-breakpoint
CREATE INDEX "lancamentos_conta_financeira_id_idx" ON "lancamentos" USING btree ("conta_financeira_id");--> statement-breakpoint
CREATE INDEX "lancamentos_plano_conta_id_idx" ON "lancamentos" USING btree ("plano_conta_id");--> statement-breakpoint
CREATE INDEX "lancamentos_fornecedor_id_idx" ON "lancamentos" USING btree ("fornecedor_id");--> statement-breakpoint
CREATE INDEX "lancamentos_documento_id_idx" ON "lancamentos" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "lancamentos_cobranca_id_idx" ON "lancamentos" USING btree ("cobranca_id");--> statement-breakpoint
CREATE INDEX "lancamentos_criado_por_idx" ON "lancamentos" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "leituras_consumo_condominio_id_idx" ON "leituras_consumo" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "leituras_consumo_unidade_id_idx" ON "leituras_consumo" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "livro_portaria_condominio_id_idx" ON "livro_portaria" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "livro_portaria_autor_usuario_id_idx" ON "livro_portaria" USING btree ("autor_usuario_id");--> statement-breakpoint
CREATE INDEX "membros_condominio_id_idx" ON "membros" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "membros_usuario_id_idx" ON "membros" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "membros_unidade_id_idx" ON "membros" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "mensagens_assembleia_condominio_id_idx" ON "mensagens_assembleia" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "mensagens_assembleia_assembleia_id_idx" ON "mensagens_assembleia" USING btree ("assembleia_id");--> statement-breakpoint
CREATE INDEX "mensagens_assembleia_usuario_id_idx" ON "mensagens_assembleia" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "multas_condominio_id_idx" ON "multas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "multas_unidade_id_idx" ON "multas" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "multas_cobranca_id_idx" ON "multas" USING btree ("cobranca_id");--> statement-breakpoint
CREATE INDEX "multas_criado_por_idx" ON "multas" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "notificacoes_condominio_id_idx" ON "notificacoes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "notificacoes_usuario_id_idx" ON "notificacoes" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "ocorrencia_mensagens_condominio_id_idx" ON "ocorrencia_mensagens" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "ocorrencia_mensagens_ocorrencia_id_idx" ON "ocorrencia_mensagens" USING btree ("ocorrencia_id");--> statement-breakpoint
CREATE INDEX "ocorrencia_mensagens_autor_usuario_id_idx" ON "ocorrencia_mensagens" USING btree ("autor_usuario_id");--> statement-breakpoint
CREATE INDEX "ocorrencias_condominio_id_idx" ON "ocorrencias" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "ocorrencias_autor_usuario_id_idx" ON "ocorrencias" USING btree ("autor_usuario_id");--> statement-breakpoint
CREATE INDEX "ocorrencias_unidade_id_idx" ON "ocorrencias" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "orcamento_itens_condominio_id_idx" ON "orcamento_itens" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "orcamento_itens_orcamento_id_idx" ON "orcamento_itens" USING btree ("orcamento_id");--> statement-breakpoint
CREATE INDEX "orcamento_itens_plano_conta_id_idx" ON "orcamento_itens" USING btree ("plano_conta_id");--> statement-breakpoint
CREATE INDEX "orcamentos_condominio_id_idx" ON "orcamentos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "pedidos_fala_condominio_id_idx" ON "pedidos_fala" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "pedidos_fala_assembleia_id_idx" ON "pedidos_fala" USING btree ("assembleia_id");--> statement-breakpoint
CREATE INDEX "pedidos_fala_usuario_id_idx" ON "pedidos_fala" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "pets_condominio_id_idx" ON "pets" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "pets_unidade_id_idx" ON "pets" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "plano_contas_condominio_id_idx" ON "plano_contas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "plano_contas_pai_id_idx" ON "plano_contas" USING btree ("pai_id");--> statement-breakpoint
CREATE INDEX "presencas_condominio_id_idx" ON "presencas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "presencas_assembleia_id_idx" ON "presencas" USING btree ("assembleia_id");--> statement-breakpoint
CREATE INDEX "presencas_unidade_id_idx" ON "presencas" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "presencas_usuario_id_idx" ON "presencas" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "prestacoes_contas_condominio_id_idx" ON "prestacoes_contas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "prestacoes_contas_documento_id_idx" ON "prestacoes_contas" USING btree ("documento_id");--> statement-breakpoint
CREATE INDEX "prestadores_usuario_id_idx" ON "prestadores" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "procuracoes_condominio_id_idx" ON "procuracoes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "procuracoes_assembleia_id_idx" ON "procuracoes" USING btree ("assembleia_id");--> statement-breakpoint
CREATE INDEX "procuracoes_unidade_id_idx" ON "procuracoes" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "procuracoes_outorgante_usuario_id_idx" ON "procuracoes" USING btree ("outorgante_usuario_id");--> statement-breakpoint
CREATE INDEX "procuracoes_procurador_usuario_id_idx" ON "procuracoes" USING btree ("procurador_usuario_id");--> statement-breakpoint
CREATE INDEX "procuracoes_arquivo_id_idx" ON "procuracoes" USING btree ("arquivo_id");--> statement-breakpoint
CREATE INDEX "procuracoes_validada_por_idx" ON "procuracoes" USING btree ("validada_por");--> statement-breakpoint
CREATE INDEX "propostas_condominio_id_idx" ON "propostas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "propostas_cotacao_id_idx" ON "propostas" USING btree ("cotacao_id");--> statement-breakpoint
CREATE INDEX "propostas_prestador_id_idx" ON "propostas" USING btree ("prestador_id");--> statement-breakpoint
CREATE INDEX "propostas_anexo_arquivo_id_idx" ON "propostas" USING btree ("anexo_arquivo_id");--> statement-breakpoint
CREATE INDEX "rateio_parcelas_condominio_id_idx" ON "rateio_parcelas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "rateio_parcelas_rateio_id_idx" ON "rateio_parcelas" USING btree ("rateio_id");--> statement-breakpoint
CREATE INDEX "rateios_extras_condominio_id_idx" ON "rateios_extras" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "rateios_extras_plano_conta_id_idx" ON "rateios_extras" USING btree ("plano_conta_id");--> statement-breakpoint
CREATE INDEX "rateios_extras_criado_por_idx" ON "rateios_extras" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "registros_acesso_usuario_id_idx" ON "registros_acesso" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "registros_acesso_em_idx" ON "registros_acesso" USING btree ("em");--> statement-breakpoint
CREATE INDEX "remessas_cnab_condominio_id_idx" ON "remessas_cnab" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "remessas_cnab_conexao_id_idx" ON "remessas_cnab" USING btree ("conexao_id");--> statement-breakpoint
CREATE INDEX "remessas_cnab_arquivo_id_idx" ON "remessas_cnab" USING btree ("arquivo_id");--> statement-breakpoint
CREATE INDEX "remessas_cnab_criado_por_idx" ON "remessas_cnab" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "reservas_area_inicio_idx" ON "reservas" USING btree ("area_id","inicio");--> statement-breakpoint
CREATE INDEX "reservas_condominio_id_idx" ON "reservas" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "reservas_unidade_id_idx" ON "reservas" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "reservas_usuario_id_idx" ON "reservas" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "reservas_cobranca_id_idx" ON "reservas" USING btree ("cobranca_id");--> statement-breakpoint
CREATE INDEX "retornos_cnab_condominio_id_idx" ON "retornos_cnab" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "retornos_cnab_conexao_id_idx" ON "retornos_cnab" USING btree ("conexao_id");--> statement-breakpoint
CREATE INDEX "retornos_cnab_arquivo_id_idx" ON "retornos_cnab" USING btree ("arquivo_id");--> statement-breakpoint
CREATE INDEX "retornos_cnab_criado_por_idx" ON "retornos_cnab" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "sessoes_usuario_id_idx" ON "sessoes" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "sessoes_expira_em_idx" ON "sessoes" USING btree ("expira_em");--> statement-breakpoint
CREATE INDEX "tentativas_acesso_atualizado_em_idx" ON "tentativas_acesso" USING btree ("atualizado_em");--> statement-breakpoint
CREATE INDEX "tokens_senha_usuario_id_idx" ON "tokens_senha" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "unidades_condominio_id_idx" ON "unidades" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "unidades_bloco_id_idx" ON "unidades" USING btree ("bloco_id");--> statement-breakpoint
CREATE INDEX "unidades_responsavel_financeiro_id_idx" ON "unidades" USING btree ("responsavel_financeiro_id");--> statement-breakpoint
CREATE INDEX "uso_ia_condominio_id_idx" ON "uso_ia" USING btree ("condominio_id");--> statement-breakpoint
CREATE UNIQUE INDEX "usuarios_email_uq" ON "usuarios" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "usuarios_cpf_hash_uq" ON "usuarios" USING btree ("cpf_hash");--> statement-breakpoint
CREATE INDEX "veiculos_condominio_id_idx" ON "veiculos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "veiculos_unidade_id_idx" ON "veiculos" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "visitantes_condominio_id_idx" ON "visitantes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "visitantes_unidade_id_idx" ON "visitantes" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "visitantes_autorizado_por_idx" ON "visitantes" USING btree ("autorizado_por");--> statement-breakpoint
CREATE UNIQUE INDEX "votos_vigente_uq" ON "votos" USING btree ("item_id","unidade_id") WHERE "votos"."substituido_em" is null;--> statement-breakpoint
CREATE INDEX "votos_condominio_id_idx" ON "votos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "votos_item_id_idx" ON "votos" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "votos_unidade_id_idx" ON "votos" USING btree ("unidade_id");--> statement-breakpoint
CREATE INDEX "votos_votante_usuario_id_idx" ON "votos" USING btree ("votante_usuario_id");--> statement-breakpoint
CREATE INDEX "votos_procuracao_id_idx" ON "votos" USING btree ("procuracao_id");--> statement-breakpoint
CREATE INDEX "votos_secretos_condominio_id_idx" ON "votos_secretos" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "votos_secretos_item_id_idx" ON "votos_secretos" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "webhook_asaas_eventos_criado_em_idx" ON "webhook_asaas_eventos" USING btree ("criado_em");