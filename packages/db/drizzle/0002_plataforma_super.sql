CREATE TABLE "comunicados_plataforma" (
	"id" uuid PRIMARY KEY NOT NULL,
	"titulo" text NOT NULL,
	"texto" text NOT NULL,
	"filtro" jsonb NOT NULL,
	"destinatarios" integer NOT NULL,
	"chave_idempotencia" text NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comunicados_plataforma_chave_uq" UNIQUE("chave_idempotencia")
);
--> statement-breakpoint
CREATE TABLE "configuracoes_plataforma" (
	"id" uuid PRIMARY KEY NOT NULL,
	"preco_base_centavos" bigint NOT NULL,
	"preco_por_unidade_centavos" bigint NOT NULL,
	"dias_teste" integer NOT NULL,
	"dias_tolerancia" integer NOT NULL,
	"vigente_desde" timestamp with time zone NOT NULL,
	"motivo" text NOT NULL,
	"criado_por" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "configuracoes_plataforma_precos_ck" CHECK ("configuracoes_plataforma"."preco_base_centavos" >= 0 and "configuracoes_plataforma"."preco_por_unidade_centavos" >= 0
        and "configuracoes_plataforma"."preco_base_centavos" + "configuracoes_plataforma"."preco_por_unidade_centavos" > 0),
	CONSTRAINT "configuracoes_plataforma_dias_ck" CHECK ("configuracoes_plataforma"."dias_teste" between 0 and 180 and "configuracoes_plataforma"."dias_tolerancia" between 0 and 15)
);
--> statement-breakpoint
CREATE TABLE "emails_plataforma" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid,
	"usuario_id" uuid,
	"tipo" text NOT NULL,
	"destinatario_mascarado" text NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"chave_unica" text NOT NULL,
	"enviado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "emails_plataforma_chave_uq" UNIQUE("chave_unica"),
	CONSTRAINT "emails_plataforma_status_ck" CHECK ("status" in ('pendente', 'enviado', 'falhou'))
);
--> statement-breakpoint
CREATE TABLE "estado_plataforma" (
	"chave" text PRIMARY KEY NOT NULL,
	"valor" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notas_clientes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"autor_id" uuid NOT NULL,
	"texto" text NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "precos_clientes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"condominio_id" uuid NOT NULL,
	"valor_mensal_centavos" bigint,
	"desconto_percentual" integer,
	"valido_ate" date,
	"motivo" text NOT NULL,
	"criado_por" uuid NOT NULL,
	"revogado_em" timestamp with time zone,
	"revogado_por" uuid,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "precos_clientes_um_ck" CHECK (("precos_clientes"."valor_mensal_centavos" is null) <> ("precos_clientes"."desconto_percentual" is null)
        and coalesce("precos_clientes"."valor_mensal_centavos", 1) > 0
        and coalesce("precos_clientes"."desconto_percentual", 1) between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "assinaturas_saas" ADD COLUMN "asaas_ambiente" text;--> statement-breakpoint
ALTER TABLE "condominios" ADD COLUMN "acesso_manual" text;--> statement-breakpoint
ALTER TABLE "condominios" ADD COLUMN "acesso_manual_ate" date;--> statement-breakpoint
ALTER TABLE "condominios" ADD COLUMN "acesso_manual_motivo" text;--> statement-breakpoint
ALTER TABLE "condominios" ADD COLUMN "acesso_manual_por" uuid;--> statement-breakpoint
ALTER TABLE "condominios" ADD COLUMN "acesso_manual_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "email_confirmado_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comunicados_plataforma" ADD CONSTRAINT "comunicados_plataforma_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "configuracoes_plataforma" ADD CONSTRAINT "configuracoes_plataforma_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails_plataforma" ADD CONSTRAINT "emails_plataforma_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emails_plataforma" ADD CONSTRAINT "emails_plataforma_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notas_clientes" ADD CONSTRAINT "notas_clientes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notas_clientes" ADD CONSTRAINT "notas_clientes_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precos_clientes" ADD CONSTRAINT "precos_clientes_condominio_id_condominios_id_fk" FOREIGN KEY ("condominio_id") REFERENCES "public"."condominios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precos_clientes" ADD CONSTRAINT "precos_clientes_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precos_clientes" ADD CONSTRAINT "precos_clientes_revogado_por_usuarios_id_fk" FOREIGN KEY ("revogado_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comunicados_plataforma_criado_por_idx" ON "comunicados_plataforma" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "configuracoes_plataforma_criado_por_idx" ON "configuracoes_plataforma" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "configuracoes_plataforma_vigente_desde_idx" ON "configuracoes_plataforma" USING btree ("vigente_desde");--> statement-breakpoint
CREATE INDEX "emails_plataforma_condominio_id_idx" ON "emails_plataforma" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "emails_plataforma_usuario_id_idx" ON "emails_plataforma" USING btree ("usuario_id");--> statement-breakpoint
CREATE INDEX "emails_plataforma_criado_em_idx" ON "emails_plataforma" USING btree ("criado_em");--> statement-breakpoint
CREATE INDEX "emails_plataforma_tipo_idx" ON "emails_plataforma" USING btree ("tipo");--> statement-breakpoint
CREATE INDEX "notas_clientes_condominio_id_idx" ON "notas_clientes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "notas_clientes_autor_id_idx" ON "notas_clientes" USING btree ("autor_id");--> statement-breakpoint
CREATE INDEX "precos_clientes_condominio_id_idx" ON "precos_clientes" USING btree ("condominio_id");--> statement-breakpoint
CREATE INDEX "precos_clientes_criado_por_idx" ON "precos_clientes" USING btree ("criado_por");--> statement-breakpoint
CREATE INDEX "precos_clientes_revogado_por_idx" ON "precos_clientes" USING btree ("revogado_por");--> statement-breakpoint
ALTER TABLE "condominios" ADD CONSTRAINT "condominios_acesso_manual_por_usuarios_id_fk" FOREIGN KEY ("acesso_manual_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "condominios_acesso_manual_por_idx" ON "condominios" USING btree ("acesso_manual_por");--> statement-breakpoint
ALTER TABLE "assinaturas_saas" ADD CONSTRAINT "assinaturas_saas_ambiente_ck" CHECK ("asaas_ambiente" in ('producao', 'sandbox'));--> statement-breakpoint
ALTER TABLE "condominios" ADD CONSTRAINT "condominios_acesso_manual_ck" CHECK ("acesso_manual" in ('liberado', 'bloqueado'));;--> statement-breakpoint
-- A14: e-mail confirmado em coluna própria. Migra a marca antiga (token usado com validade
-- 9999-12-31, D45); a versão anterior do código continua gravando essa marca durante a troca.
UPDATE "usuarios" u SET "email_confirmado_em" = t.usado
  FROM (SELECT "usuario_id", min("usado_em") AS usado FROM "tokens_senha"
         WHERE "usado_em" IS NOT NULL AND "expira_em" >= '9999-12-31T00:00:00Z'
         GROUP BY "usuario_id") t
 WHERE u."id" = t."usuario_id" AND u."email_confirmado_em" IS NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kondify_aplicar_rls() RETURNS void
  LANGUAGE plpgsql
  AS $$
DECLARE
  t record;
BEGIN
  -- Privilégios base.
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kondify_plataforma, kondify_aplicacao';

  -- Tabelas só da plataforma (sessão, rate limit, tokens, Marco Civil, push, Asaas).
  REVOKE ALL ON sessoes, tokens_senha, codigos_recuperacao, tentativas_acesso, registros_acesso,
    webhook_asaas_eventos, inscricoes_push, assinaturas_saas FROM kondify_aplicacao;
  GRANT SELECT ON assinaturas_saas TO kondify_aplicacao;

  -- Plataforma (A14): só o /super e o worker, nunca a aplicação.
  REVOKE ALL ON configuracoes_plataforma, precos_clientes, notas_clientes, emails_plataforma,
    comunicados_plataforma, estado_plataforma FROM kondify_aplicacao;
  -- Histórico só acrescenta; o resto nunca apaga.
  REVOKE UPDATE, DELETE ON configuracoes_plataforma, notas_clientes, comunicados_plataforma FROM kondify_plataforma;
  REVOKE DELETE ON precos_clientes, emails_plataforma, estado_plataforma FROM kondify_plataforma;

  -- Usuários: a aplicação só lê colunas sem segredo (nunca senha, TOTP ou CPF cifrado).
  REVOKE ALL ON usuarios FROM kondify_aplicacao;
  GRANT SELECT (id, nome, email, telefone, totp_ativo, papel_plataforma, anonimizado_em) ON usuarios TO kondify_aplicacao;
  REVOKE INSERT, UPDATE, DELETE ON prestadores FROM kondify_aplicacao;

  -- Imutáveis (PRD §2.4, §9.3, §9.5): também protegidos por trigger.
  REVOKE UPDATE, DELETE ON lancamentos, assinaturas, votos_secretos FROM kondify_aplicacao, kondify_plataforma;
  REVOKE UPDATE, DELETE ON auditoria FROM kondify_aplicacao;

  -- RLS em toda tabela com condominio_id.
  FOR t IN
    SELECT c.table_name
      FROM information_schema.columns c
      JOIN information_schema.tables tb
        ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
     WHERE c.table_schema = 'public' AND c.column_name = 'condominio_id' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.table_name);
    EXECUTE format('DROP POLICY IF EXISTS kondify_isolamento ON %I', t.table_name);
    EXECUTE format(
      'CREATE POLICY kondify_isolamento ON %I TO kondify_aplicacao USING (condominio_id = kondify_condominio_atual()) WITH CHECK (condominio_id = kondify_condominio_atual())',
      t.table_name);
    EXECUTE format('DROP POLICY IF EXISTS kondify_plataforma ON %I', t.table_name);
    EXECUTE format('CREATE POLICY kondify_plataforma ON %I TO kondify_plataforma USING (true) WITH CHECK (true)', t.table_name);
  END LOOP;

  -- A tabela do próprio inquilino.
  ALTER TABLE condominios ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS kondify_isolamento ON condominios;
  CREATE POLICY kondify_isolamento ON condominios TO kondify_aplicacao
    USING (id = kondify_condominio_atual()) WITH CHECK (id = kondify_condominio_atual());
  DROP POLICY IF EXISTS kondify_plataforma ON condominios;
  CREATE POLICY kondify_plataforma ON condominios TO kondify_plataforma USING (true) WITH CHECK (true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION kondify_aplicar_rls() FROM PUBLIC;
--> statement-breakpoint
SELECT kondify_aplicar_rls();
