/**
 * Cifra do backup de ponta a ponta (ACEITE 30, plano §9.4): roda o infra/backup/backup.sh de verdade
 * num Postgres 16 real, com uma chave age gerada na hora (nenhuma chave no repositório), e confere
 * que o dump e o pacote dos uploads só voltam com a chave privada certa e trazem os mesmos dados.
 * Precisa de TESTE_DATABASE_URL e de pg_dump, pg_restore, psql, age e age-keygen no PATH; sem eles,
 * o teste é pulado (o CI instala o age na rodada do Postgres real).
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../infra/backup/backup.sh',
);
const URL_BASE = process.env.TESTE_DATABASE_URL;
const tem = (cmd: string) => spawnSync('bash', ['-c', `command -v ${cmd}`]).status === 0;
const FERRAMENTAS = ['pg_dump', 'pg_restore', 'psql', 'age', 'age-keygen'];
/** Versão principal do pg_dump e do servidor: a VPS usa as duas iguais (16), e o teste também. */
function versoes() {
  const dump = /(\d+)(?:\.\d+)+/.exec(
    spawnSync('pg_dump', ['--version'], { encoding: 'utf8' }).stdout,
  )?.[1];
  const servidor = spawnSync('psql', ['-X', '-tAc', 'show server_version_num', URL_BASE!], {
    encoding: 'utf8',
  }).stdout.trim();
  return { dump: Number(dump), servidor: Math.floor(Number(servidor) / 10_000) };
}
const ferramentas = !!URL_BASE && FERRAMENTAS.every(tem);
const versao = ferramentas ? versoes() : null;
const pronto = !!versao && versao.dump > 0 && versao.dump === versao.servidor;
if (ferramentas && !pronto)
  console.warn(
    `backup-cifra pulado: pg_dump ${versao?.dump} e servidor ${versao?.servidor} em versões diferentes`,
  );

const MARCA = `marca-ficticia-${randomBytes(8).toString('hex')}`;
const sufixo = randomBytes(4).toString('hex');
const ORIGEM = `kondify_bkp_origem_${sufixo}`;
const RESTAURADO = `kondify_bkp_restaurado_${sufixo}`;

function urlDo(banco: string) {
  const u = new URL(URL_BASE!);
  u.pathname = `/${banco}`;
  return u.toString();
}
function rodar(
  cmd: string,
  args: string[],
  opcoes: { env?: NodeJS.ProcessEnv; entrada?: string } = {},
) {
  const r = spawnSync(cmd, args, {
    env: { ...process.env, ...opcoes.env },
    input: opcoes.entrada,
    encoding: 'utf8',
  });
  return { codigo: r.status, saida: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}
const sql = (banco: string, comando: string) =>
  rodar('psql', [
    '-X',
    '-q',
    '-t',
    '-A',
    '-v',
    'ON_ERROR_STOP=1',
    '-d',
    urlDo(banco),
    '-c',
    comando,
  ]);

function novaChave(dir: string, nome: string) {
  const arquivo = join(dir, nome);
  const r = rodar('age-keygen', ['-o', arquivo]);
  expect(r.codigo, r.saida).toBe(0);
  const publica = /age1[0-9a-z]{58}/.exec(readFileSync(arquivo, 'utf8'))![0];
  return { arquivo, publica };
}

/** Roda o backup.sh no modo local (o mesmo do container do worker) contra o banco de origem. */
function backup(dir: string, arquivos: string, chavePublica: string) {
  const backups = join(dir, 'backups');
  const r = rodar('bash', [SCRIPT], {
    env: {
      BACKUP_MODO: 'local',
      BACKUP_DIR: backups,
      ARQUIVOS_DIR: arquivos,
      DATABASE_URL_BACKUP: urlDo(ORIGEM),
      BACKUP_CHAVE_PUBLICA: chavePublica,
      BACKUP_SEMANAL: '0',
    },
  });
  return { ...r, backups };
}

describe.skipIf(!pronto)('backup cifrado com age (Postgres real)', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'kondify-backup-cifra-'));
    for (const banco of [ORIGEM, RESTAURADO])
      expect(sql('postgres', `CREATE DATABASE ${banco}`).codigo).toBe(0);
    const criar = sql(
      ORIGEM,
      `CREATE TABLE moradores (id int PRIMARY KEY, nome text NOT NULL);
       INSERT INTO moradores SELECT g, '${MARCA}-' || g FROM generate_series(1, 50) g;`,
    );
    expect(criar.codigo, criar.saida).toBe(0);
    rodar('mkdir', ['-p', join(dir, 'arquivos')]);
    writeFileSync(join(dir, 'arquivos', 'ata.txt'), `ata fictícia ${MARCA}\n`);
  });

  afterAll(() => {
    for (const banco of [ORIGEM, RESTAURADO]) sql('postgres', `DROP DATABASE IF EXISTS ${banco}`);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('com a chave pública, dump e uploads saem cifrados e só voltam com a chave privada certa', () => {
    const dono = novaChave(dir, 'dono.txt');
    const outra = novaChave(dir, 'outra.txt');
    const r = backup(join(dir, 'com-chave'), join(dir, 'arquivos'), dono.publica);
    expect(r.codigo, r.saida).toBe(0);
    expect(r.saida).toContain('cifrado=sim');

    const diario = readdirSync(join(r.backups, 'diario'));
    expect(diario).toHaveLength(1);
    expect(diario[0]).toMatch(/^kondify_\d{4}-\d{2}-\d{2}_\d{6}\.dump\.age$/);
    const [pacote] = readdirSync(join(r.backups, 'arquivos'));
    expect(pacote).toMatch(/\.tar\.gz\.age$/);
    expect(readFileSync(join(r.backups, 'ULTIMO_BACKUP'), 'utf8')).toMatch(
      /arquivos=ok cifrado=sim\n$/,
    );

    const dump = join(r.backups, 'diario', diario[0]!);
    const tar = join(r.backups, 'arquivos', pacote!);
    // Nenhum dado legível no disco da VPS.
    for (const f of [dump, tar]) {
      expect(readFileSync(f).includes(Buffer.from(MARCA))).toBe(false);
      expect(readFileSync(f).subarray(0, 21).toString()).toBe('age-encryption.org/v1');
    }

    // A chave de outra pessoa não abre.
    expect(
      rodar('age', ['-d', '-i', outra.arquivo, '-o', join(dir, 'x.dump'), dump]).codigo,
    ).not.toBe(0);

    // A do dono abre, e o banco restaurado tem as mesmas linhas.
    const aberto = join(dir, 'aberto.dump');
    expect(rodar('age', ['-d', '-i', dono.arquivo, '-o', aberto, dump]).codigo).toBe(0);
    const restore = rodar('pg_restore', ['--no-owner', '-d', urlDo(RESTAURADO), aberto]);
    expect(restore.codigo, restore.saida).toBe(0);
    const contar = `SELECT count(*) || ':' || sum(length(nome)) FROM moradores`;
    expect(sql(RESTAURADO, contar).saida.trim()).toBe(sql(ORIGEM, contar).saida.trim());

    const abertoTar = join(dir, 'aberto.tar.gz');
    expect(rodar('age', ['-d', '-i', dono.arquivo, '-o', abertoTar, tar]).codigo).toBe(0);
    expect(rodar('tar', ['-xzOf', abertoTar, './ata.txt']).saida).toContain(MARCA);
  });

  it('sem a chave, avisa e marca cifrado=nao (o /super/saude mostra o alerta)', () => {
    const r = backup(join(dir, 'sem-chave'), join(dir, 'arquivos'), '');
    expect(r.codigo, r.saida).toBe(0);
    expect(r.saida).toContain('AVISO: BACKUP_CHAVE_PUBLICA vazia');
    expect(readFileSync(join(r.backups, 'ULTIMO_BACKUP'), 'utf8')).toMatch(/cifrado=nao\n$/);
    expect(readdirSync(join(r.backups, 'diario'))[0]).toMatch(/\.dump$/);
  });

  it('chave em formato errado falha antes de gravar qualquer arquivo', () => {
    const r = backup(join(dir, 'chave-ruim'), join(dir, 'arquivos'), 'age1-nao-e-uma-chave');
    expect(r.codigo).not.toBe(0);
    expect(r.saida).toContain('não é uma chave pública age');
    expect(rodar('ls', [join(r.backups, 'diario')]).codigo).not.toBe(0);
  });
});
