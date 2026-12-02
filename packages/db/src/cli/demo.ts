/**
 * Ambiente de demonstração (docs/TESTES.md). Na VPS, dentro do container:
 *   docker compose --profile ferramentas run --rm migrate node node_modules/@kondify/db/dist/cli/demo.js
 * Idempotente: rodar de novo acrescenta o mês corrente e restaura o acesso das contas de teste.
 */
import { conectar } from '../cliente.js';
import { semearDemo } from '../seed/demo.js';
import { carregarEnv } from './ambiente.js';

carregarEnv();
const conexao = await conectar(process.env.DATABASE_URL_MIGRACAO || process.env.DATABASE_URL, {
  max: 1,
});
try {
  const resumo = await semearDemo(conexao.db, { log: (m) => console.info(`· ${m}`) });
  console.info('Demonstração pronta:', JSON.stringify(resumo));
} finally {
  await conexao.fechar();
}
