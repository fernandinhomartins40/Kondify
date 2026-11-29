/**
 * Worker do Kondify: node-cron no fuso America/Sao_Paulo (+ fila no Postgres, tarefa A11).
 *   node dist/index.js          agenda e fica rodando
 *   node dist/index.js <job>    roda um job uma vez e sai (ex.: backup)
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cron from 'node-cron';
import { conectar, migrar } from '@kondify/db';
import { definirJobs, FUSO } from './agenda.js';
import { logConsole } from './log.js';

const env = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
process.env.TZ ??= FUSO;

const conexao = await conectar(process.env.DATABASE_URL, { max: 3 });
if (conexao.tipo === 'pglite') await migrar(conexao);

const jobs = definirJobs({
  db: conexao.db,
  log: logConsole,
  backupScript: process.env.BACKUP_SCRIPT ?? '/app/infra/backup/backup.sh',
});

const unico = process.argv[2];
if (unico) {
  const j = jobs.find((x) => x.nome === unico);
  if (!j) {
    console.error(`Job desconhecido: ${unico}. Jobs: ${jobs.map((x) => x.nome).join(', ')}`);
    process.exitCode = 1;
  } else await j.executar();
  await conexao.fechar();
} else {
  const tarefas = jobs.map((j) =>
    cron.schedule(j.cron, () => void j.executar(), {
      timezone: FUSO,
      name: j.nome,
      noOverlap: true,
    }),
  );
  logConsole.info({ jobs: jobs.map((j) => `${j.nome} (${j.cron})`) }, 'worker iniciado');
  const encerrar = async () => {
    for (const t of tarefas) await t.stop();
    await conexao.fechar();
    process.exit(0);
  };
  process.on('SIGTERM', () => void encerrar());
  process.on('SIGINT', () => void encerrar());
}
