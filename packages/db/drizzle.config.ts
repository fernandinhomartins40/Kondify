import { defineConfig } from 'drizzle-kit';

// `pnpm --filter @kondify/db generate` gera as migrações SQL em ./drizzle a partir do schema.
// Não precisa de banco para gerar. Para aplicar, use `pnpm --filter @kondify/db migrate`.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
