/**
 * pnpm --filter @kondify/db migrate: aplica as migrações. Em produção roda no serviço
 * `migrate` com DATABASE_URL_MIGRACAO (usuário dono das tabelas; plano §6.1).
 */
import { conectar, migrar } from '../cliente.js';
import { carregarEnv } from './ambiente.js';

carregarEnv();
const url = process.env.DATABASE_URL_MIGRACAO || process.env.DATABASE_URL;
const conexao = await conectar(url, { max: 1, statementTimeoutMs: 0 });
try {
  await migrar(conexao);
  console.info('Migrações aplicadas.');
} finally {
  await conexao.fechar();
}
