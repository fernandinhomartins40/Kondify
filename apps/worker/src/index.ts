/**
 * Worker do Kondify: fila no Postgres + node-cron no fuso America/Sao_Paulo.
 *   node dist/index.js          agenda e fica rodando
 *   node dist/index.js <job>    roda um job uma vez e sai (ex.: backup); código 1 se falhar
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cron from 'node-cron';
import { conectar, migrar } from '@kondify/db';
import { definirJobs, FUSO, jobsDoDiaJaVencidos } from './agenda.js';
import { criarCanais } from './canais.js';
import { criarExecucao } from './execucao.js';
import { logConsole } from './log.js';

/** O docker precisa de `stop_grace_period` maior que isto + 5 s (fechamento do banco). */
const LIMITE_DESLIGAMENTO_MS = 25_000;

const env = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
process.env.TZ ??= FUSO;

const conexao = await conectar(process.env.DATABASE_URL, { max: 3 });
if (conexao.tipo === 'pglite') await migrar(conexao);

const execucao = criarExecucao();
const jobs = definirJobs({
  db: conexao.db,
  log: logConsole,
  backupScript: process.env.BACKUP_SCRIPT ?? '/app/infra/backup/backup.sh',
  backupDir: process.env.BACKUP_DIR,
  arquivosDir: process.env.ARQUIVOS_DIR,
  canais: criarCanais(process.env, logConsole),
  continuar: execucao.continuar,
});

const unico = process.argv[2];
if (unico) {
  const j = jobs.find((x) => x.nome === unico);
  if (!j) {
    console.error(`Job desconhecido: ${unico}. Jobs: ${jobs.map((x) => x.nome).join(', ')}`);
    process.exitCode = 1;
  } else if (!(await j.executar())) process.exitCode = 1;
  await conexao.fechar();
} else {
  const tarefas = jobs.map((j) =>
    // A promessa precisa ser devolvida: é por ela que o noOverlap sabe que o job ainda roda.
    cron.schedule(j.cron, () => execucao.rodar(j.executar), {
      timezone: FUSO,
      name: j.nome,
      noOverlap: true,
    }),
  );
  logConsole.info({ jobs: jobs.map((j) => `${j.nome} (${j.cron})`) }, 'worker iniciado');
  const atrasados = jobsDoDiaJaVencidos(new Date());
  for (const j of jobs) if (atrasados.includes(j.nome)) void execucao.rodar(j.executar);

  let encerrando = false;
  const encerrar = async () => {
    if (encerrando) return;
    encerrando = true;
    logConsole.info({}, 'worker encerrando');
    for (const t of tarefas) await t.stop();
    await execucao.encerrar(LIMITE_DESLIGAMENTO_MS);
    await conexao.fechar();
    process.exit(0);
  };
  process.on('SIGTERM', () => void encerrar());
  process.on('SIGINT', () => void encerrar());
}
