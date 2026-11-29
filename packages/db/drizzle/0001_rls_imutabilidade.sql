-- =============================================================================
-- Kondify 0001: papéis do banco, RLS por condomínio e regras imutáveis (plano §6.1, PRD §2.4/§2.5)
--
-- Papéis (NOLOGIN, NOINHERIT):
--   kondify_aplicacao   rotas de condomínio; sujeito à política kondify_isolamento
--                       (condominio_id = current_setting('app.condominio_id'));
--   kondify_plataforma  auth, /super, webhooks e worker entre condomínios (papel explícito).
-- O usuário de login da API/worker é criado pelo deploy/deploy.sh: NOINHERIT, sem BYPASSRLS,
-- membro dos dois papéis. Sem `SET LOCAL ROLE` ele não enxerga tabela nenhuma.
--
-- Migrações futuras que criarem tabelas com condominio_id devem terminar com
--   SELECT kondify_aplicar_rls();
-- (o teste packages/db/test/rls.test.ts falha se alguma ficar sem RLS).
-- =============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kondify_aplicacao') THEN
    CREATE ROLE kondify_aplicacao NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kondify_plataforma') THEN
    CREATE ROLE kondify_plataforma NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION kondify_condominio_atual() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.condominio_id', true), '')::uuid $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO kondify_aplicacao, kondify_plataforma;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION kondify_condominio_atual() TO kondify_aplicacao, kondify_plataforma;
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
-- Só o dono (migrações) executa: PUBLIC tem EXECUTE em funções por padrão.
REVOKE ALL ON FUNCTION kondify_aplicar_rls() FROM PUBLIC;
--> statement-breakpoint
SELECT kondify_aplicar_rls();
--> statement-breakpoint
-- Lançamento imutável (PRD §2.4).
CREATE OR REPLACE FUNCTION kondify_bloquear_alteracao() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'registro imutável: %', TG_TABLE_NAME USING ERRCODE = 'KD001';
END $$;
--> statement-breakpoint
CREATE TRIGGER lancamentos_imutavel BEFORE UPDATE OR DELETE ON lancamentos
  FOR EACH ROW EXECUTE FUNCTION kondify_bloquear_alteracao();
--> statement-breakpoint
CREATE TRIGGER assinaturas_imutavel BEFORE UPDATE OR DELETE ON assinaturas
  FOR EACH ROW EXECUTE FUNCTION kondify_bloquear_alteracao();
--> statement-breakpoint
CREATE TRIGGER votos_secretos_imutavel BEFORE UPDATE OR DELETE ON votos_secretos
  FOR EACH ROW EXECUTE FUNCTION kondify_bloquear_alteracao();
--> statement-breakpoint
-- Mês fechado não aceita lançamento com data dele (PRD §2.4).
CREATE OR REPLACE FUNCTION kondify_lancamento_mes_aberto() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM competencias c
     WHERE c.condominio_id = NEW.condominio_id
       AND c.mes = to_char(NEW.data, 'YYYY-MM')
       AND c.status = 'fechada'
  ) THEN
    RAISE EXCEPTION 'mes_fechado: %', to_char(NEW.data, 'YYYY-MM') USING ERRCODE = 'KD002';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER lancamentos_mes_aberto BEFORE INSERT ON lancamentos
  FOR EACH ROW EXECUTE FUNCTION kondify_lancamento_mes_aberto();
--> statement-breakpoint
-- Documento assinado é imutável (PRD §9.5): nova versão = novo documento.
CREATE OR REPLACE FUNCTION kondify_documento_assinado() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF OLD.assinado THEN
    IF TG_OP = 'DELETE' OR NEW.hash_sha256 <> OLD.hash_sha256 OR NEW.arquivo_id <> OLD.arquivo_id OR NOT NEW.assinado THEN
      RAISE EXCEPTION 'documento assinado é imutável' USING ERRCODE = 'KD003';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER documentos_assinado BEFORE UPDATE OR DELETE ON documentos
  FOR EACH ROW EXECUTE FUNCTION kondify_documento_assinado();
--> statement-breakpoint
REVOKE ALL ON FUNCTION kondify_bloquear_alteracao(), kondify_lancamento_mes_aberto(), kondify_documento_assinado() FROM PUBLIC;
