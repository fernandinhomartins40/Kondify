/**
 * Servidor da API: `node dist/index.js` (produção) ou `pnpm --filter @kondify/api dev`.
 * Com DATABASE_URL=pglite://… aplica as migrações ao subir (dev sem Docker). Em Postgres,
 * as migrações rodam no serviço `migrate` (usuário dono), nunca pela API.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { conectar, migrar } from '@kondify/db';
import { criarApp, lerConfig } from './app.js';

const env = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
process.env.TZ ??= 'America/Sao_Paulo';

const config = lerConfig();
const conexao = await conectar(process.env.DATABASE_URL, { max: 8 });
if (conexao.tipo === 'pglite') await migrar(conexao);

const app = await criarApp({ db: conexao.db, config });

const encerrar = async (sinal: string) => {
  app.log.info({ sinal }, 'encerrando');
  await app.close();
  await conexao.fechar();
  process.exit(0);
};
process.on('SIGTERM', () => void encerrar('SIGTERM'));
process.on('SIGINT', () => void encerrar('SIGINT'));

await app.listen({ host: config.host, port: config.porta });
