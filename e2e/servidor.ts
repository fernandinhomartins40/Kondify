/**
 * API de teste do E2E: a API real (`criarApp`) sobre um banco PGlite NOVO em memória, com as
 * migrações e o seed de desenvolvimento. Sem rede externa.
 *   pnpm --filter @kondify/e2e servidor   (o Playwright sobe sozinho)
 */
import { configTeste, criarApp } from '@kondify/api';
import { comPlataforma, schema } from '@kondify/db';
import { criarBancoTeste } from '@kondify/db/teste';

process.env.TZ = 'America/Sao_Paulo';

const PORTA = Number(process.env.E2E_API_PORTA ?? 3100);
const banco = await criarBancoTeste({ seed: true });
const app = await criarApp({
  db: banco.db,
  config: configTeste({ versao: 'e2e', cookieSeguro: false }),
  logger: { level: process.env.E2E_LOG ?? 'warn' },
});

/**
 * Caixa de saída SÓ do servidor de teste (fora de /api, que é o que o site repassa): os e-mails que
 * a API gravou na fila, do mais novo ao mais antigo, para o teste ler o link. Nada disso existe em
 * produção.
 */
app.get('/e2e/emails', async (req) => {
  const para = String((req.query as { para?: string }).para ?? '').toLowerCase();
  const linhas = await comPlataforma(banco.db, (tx) => tx.select().from(schema.jobs));
  return linhas
    .filter((j) => j.tipo === 'email.enviar')
    .map((j) => ({ ...(j.payload as { para?: string }), criadoEm: j.criadoEm }))
    .filter((e) => String(e.para).toLowerCase() === para)
    .sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime());
});

const encerrar = async () => {
  await app.close();
  await banco.fechar();
  process.exit(0);
};
process.on('SIGTERM', () => void encerrar());
process.on('SIGINT', () => void encerrar());

await app.listen({ host: '127.0.0.1', port: PORTA });
