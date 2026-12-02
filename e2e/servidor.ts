/**
 * API de teste do E2E: a API real (`criarApp`) sobre um banco PGlite NOVO em memória, com as
 * migrações e o seed de desenvolvimento. Sem rede externa.
 *   pnpm --filter @kondify/e2e servidor   (o Playwright sobe sozinho)
 *
 * Junto, no mesmo processo (o PGlite não se divide entre processos), o worker real: a fila roda
 * quando o teste pede (`POST /e2e/worker/processar-fila`), como o cron faria a cada 5 s. Todas as
 * contas do seed têm a senha SENHA_E2E. O relógio da API e do worker anda com o tempo real, mais um
 * deslocamento que o teste ajusta (`POST /e2e/relogio`): é como os fluxos que duram meses (fechar o
 * mês, edital de 10 dias) cabem num teste. Nada disso existe em produção nem passa por /api.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configTeste, criarApp } from '@kondify/api';
import { comPlataforma, schema } from '@kondify/db';
import { criarBancoTeste } from '@kondify/db/teste';
import { ROTAS } from '@kondify/shared/api';
// Fontes internas da API e do worker (só o servidor de teste usa; tsx resolve o .ts).
import { gerarHashSenha } from '../apps/api/src/servicos/senhas.js';
import { definirJobs, type NomeJob } from '../apps/worker/src/agenda.js';
import { lerConfigBancos } from '../apps/worker/src/bancos.js';
import type { Log } from '../apps/worker/src/log.js';
import { SENHA_E2E } from './constantes.js';

process.env.TZ = 'America/Sao_Paulo';

const PORTA = Number(process.env.E2E_API_PORTA ?? 3100);
const arquivosDir = await mkdtemp(join(tmpdir(), 'kondify-e2e-'));
const banco = await criarBancoTeste({ seed: { senhaHash: await gerarHashSenha(SENHA_E2E) } });

let deslocamentoMs = 0;
const agora = () => new Date(Date.now() + deslocamentoMs);

const app = await criarApp({
  db: banco.db,
  config: configTeste({ versao: 'e2e', cookieSeguro: false, arquivosDir }),
  relogio: { agora },
  logger: { level: process.env.E2E_LOG ?? 'warn' },
});

const silencio = () => {};
const log: Log = {
  info: silencio,
  warn: silencio,
  error: (d, m) => console.error(JSON.stringify({ msg: m, ...d })),
};
const jobs = definirJobs({
  db: banco.db,
  log,
  backupScript: 'nao-usado-no-e2e',
  agora,
  canais: {
    email: null,
    push: null,
    whatsapp: null,
    appUrl: 'http://localhost:4173',
    // Mesma chave mestra e pasta da API de teste: o worker decifra a credencial que a API cifrou.
    bancos: lerConfigBancos({ NODE_ENV: 'test', ARQUIVOS_DIR: arquivosDir }, log),
  },
});

/**
 * Caixa de saída SÓ do servidor de teste (fora de /api, que é o que o site repassa): os e-mails que
 * a API gravou na fila, do mais novo ao mais antigo, para o teste ler o link.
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

/** Hora da API e do worker. `para`: ISO (só para a frente, como o tempo real); null volta ao real. */
app.get('/e2e/relogio', async () => ({ agora: agora().toISOString() }));
app.post('/e2e/relogio', async (req, res) => {
  const para = (req.body as { para?: string | null } | null)?.para ?? null;
  const alvo = para === null ? Date.now() : new Date(para).getTime();
  if (Number.isNaN(alvo)) return res.code(400).send({ erro: 'data inválida' });
  deslocamentoMs = alvo - Date.now();
  return { agora: agora().toISOString() };
});

/** Roda um job do worker uma vez (como `node dist/index.js <job>`). */
app.post('/e2e/worker/:job', async (req, res) => {
  const j = jobs.find((x) => x.nome === (req.params as { job: NomeJob }).job);
  if (!j) return res.code(404).send({ erro: 'job desconhecido' });
  return { ok: await j.executar() };
});

/** As rotas GET sem parâmetro do contrato (para varrer "nenhum endpoint" como morador). */
app.get('/e2e/rotas-get', async () =>
  Object.entries(ROTAS)
    .filter(([, r]) => r.metodo === 'GET' && !r.caminho.includes(':'))
    .map(([nome, r]) => ({ nome, caminho: r.caminho })),
);

const encerrar = async () => {
  await app.close();
  await banco.fechar();
  process.exit(0);
};
process.on('SIGTERM', () => void encerrar());
process.on('SIGINT', () => void encerrar());

await app.listen({ host: '127.0.0.1', port: PORTA });
