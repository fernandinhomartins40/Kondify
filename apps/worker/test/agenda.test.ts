import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import cron from 'node-cron';
import { describe, expect, it } from 'vitest';
import { AGENDA, definirJobs } from '../src/agenda.js';
import { executarBackup } from '../src/jobs/backup.js';
import type { Log } from '../src/log.js';
import { semCanais } from './apoio.js';

const mensagens: string[] = [];
const log: Log = {
  info: (_d, m) => mensagens.push(m),
  warn: (_d, m) => mensagens.push(m),
  error: (_d, m) => mensagens.push(m),
};

describe('agenda do worker (PRD §13.4)', () => {
  it('tem todos os jobs do PRD com cron válido', () => {
    expect(Object.keys(AGENDA).sort()).toEqual(
      [
        'alertas-manutencao',
        'assinaturas-saas',
        'backup',
        'consultar-cobrancas',
        'encerrar-assembleias',
        'expirar-tokens',
        'gerar-cobrancas',
        'processar-fila',
        'regua-cobranca',
        'retencao-lgpd',
        'vigilancia',
      ].sort(),
    );
    for (const { cron: expr } of Object.values(AGENDA))
      expect(cron.validate(expr), expr).toBe(true);
  });

  it('backup às 04:15, fora do horário do Fuse Aprova (03:30)', () => {
    expect(AGENDA.backup.cron).toBe('15 4 * * *');
    expect(AGENDA['retencao-lgpd'].cron).toBe('0 4 * * 0');
  });

  it('os jobs que dependem de outros módulos não simulam sucesso', async () => {
    const jobs = definirJobs({
      db: {} as never,
      log,
      backupScript: '/nao/existe.sh',
      canais: semCanais,
    });
    expect(jobs).toHaveLength(Object.keys(AGENDA).length);
    for (const [nome, tarefa] of [
      ['gerar-cobrancas', 'A6'],
      ['consultar-cobrancas', 'A7'],
      ['assinaturas-saas', 'A10'],
    ]) {
      expect(await jobs.find((j) => j.nome === nome)!.executar()).toBe(false);
      expect(mensagens.at(-1)).toContain(`depende da tarefa ${tarefa}`);
    }
    expect(await jobs.find((j) => j.nome === 'backup')!.executar()).toBe(false);
  });
});

describe('job de backup (lição A-03)', () => {
  it('falha com mensagem clara se o script não existe', async () => {
    const r = await executarBackup('/nao/existe.sh', log);
    expect(r.ok).toBe(false);
    expect(r.erro).toContain('não encontrado');
  });

  it('executa o script com bash e devolve o código', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kondify-backup-'));
    const ok = join(dir, 'ok.sh');
    writeFileSync(ok, 'set -euo pipefail\nmapfile -t x < <(echo a)\necho "${x[0]}"\n');
    chmodSync(ok, 0o755);
    expect((await executarBackup(ok, log)).ok).toBe(true);
    const ruim = join(dir, 'ruim.sh');
    writeFileSync(ruim, 'exit 3\n');
    const r = await executarBackup(ruim, log);
    expect(r).toMatchObject({ ok: false, codigo: 3 });
  });
});
