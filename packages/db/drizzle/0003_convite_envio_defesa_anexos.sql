ALTER TABLE "convites" ADD COLUMN "envio" text DEFAULT 'email' NOT NULL;--> statement-breakpoint
ALTER TABLE "multas" ADD COLUMN "defesa_anexos" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "convites" ADD CONSTRAINT "convites_envio_ck" CHECK ("envio" in ('email', 'manual'));--> statement-breakpoint
-- Convites pendentes criados com link manual antes desta coluna (a auditoria guarda o envio).
UPDATE "convites" SET "envio" = 'manual'
WHERE "status" = 'pendente'
  AND "id"::text IN (SELECT "entidade_id" FROM "auditoria" WHERE "acao" = 'convite.criado' AND "depois"->>'envio' = 'manual')
  AND "id"::text NOT IN (SELECT "entidade_id" FROM "auditoria" WHERE "acao" = 'convite.reenviado' AND "entidade_id" IS NOT NULL);
