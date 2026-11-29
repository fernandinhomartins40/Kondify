/**
 * API de teste do E2E: a API real (`criarApp`) sobre um banco PGlite NOVO em memória, com as
 * migrações e o seed de desenvolvimento. Sem rede externa.
 *   pnpm --filter @kondify/e2e servidor   (o Playwright sobe sozinho)
 */
import { configTeste, criarApp } from '@kondify/api';
import { criarBancoTeste } from '@kondify/db/teste';

process.env.TZ = 'America/Sao_Paulo';

const PORTA = Number(process.env.E2E_API_PORTA ?? 3100);
const banco = await criarBancoTeste({ seed: true });
const app = await criarApp({
  db: banco.db,
  config: configTeste({ versao: 'e2e', cookieSeguro: false }),
  logger: { level: process.env.E2E_LOG ?? 'warn' },
});

const encerrar = async () => {
  await app.close();
  await banco.fechar();
  process.exit(0);
};
process.on('SIGTERM', () => void encerrar());
process.on('SIGINT', () => void encerrar());

await app.listen({ host: '127.0.0.1', port: PORTA });
