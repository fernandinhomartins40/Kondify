/** pnpm --filter @kondify/db seed: migra e roda o seed de DESENVOLVIMENTO (idempotente). */
import { conectar, migrar } from '../cliente.js';
import { semear } from '../seed/index.js';
import { carregarEnv } from './ambiente.js';

carregarEnv();
if (process.env.NODE_ENV === 'production') {
  console.error('O seed de desenvolvimento não roda com NODE_ENV=production.');
  process.exit(1);
}
const conexao = await conectar(process.env.DATABASE_URL_MIGRACAO || process.env.DATABASE_URL, {
  max: 1,
});
try {
  await migrar(conexao);
  const resumo = await semear(conexao.db, {
    log: (m) => console.info(`· ${m}`),
    ...(process.env.SEED_SENHA_HASH ? { senhaHash: process.env.SEED_SENHA_HASH } : {}),
  });
  console.info('Seed concluído:', JSON.stringify(resumo, null, 2));
} finally {
  await conexao.fechar();
}
