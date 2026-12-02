ALTER TABLE "cobrancas" ADD COLUMN "multa_pontos_base" integer;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD COLUMN "juros_mensal_pontos_base" integer;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD COLUMN "desconto_pontualidade_pontos_base" integer;--> statement-breakpoint
ALTER TABLE "cobrancas" ADD CONSTRAINT "cobrancas_regras_ck" CHECK ("cobrancas"."multa_pontos_base" between 0 and 200 and "cobrancas"."juros_mensal_pontos_base" >= 0 and "cobrancas"."desconto_pontualidade_pontos_base" between 0 and 10000);