/**
 * Cópia dos backups para fora da VPS (ACEITE 30, lição R1-14): roda o infra/backup/copia-externa.sh
 * de verdade, com pastas locais no papel da VPS e da máquina da cópia e uma chave age gerada na hora.
 * Confere que só arquivos cifrados saem, que nada é apagado no destino, que a cópia abre com a
 * chave do dono e que o recibo ULTIMA_COPIA_EXTERNA volta para a origem.
 * Precisa de rsync, age e age-keygen no PATH; sem eles, o teste é pulado.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../infra/backup/copia-externa.sh',
);
const tem = (cmd: string) => spawnSync('bash', ['-c', `command -v ${cmd}`]).status === 0;
const pronto = ['rsync', 'age', 'age-keygen'].every(tem);

function rodar(args: string[]) {
  const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

let raiz = '';
let identidade = '';
let outraIdentidade = '';
let chavePublica = '';
const MARCA = `marca-ficticia-${randomBytes(8).toString('hex')}`;

function gerarChave(arquivo: string) {
  const r = spawnSync('age-keygen', ['-o', arquivo], { encoding: 'utf8' });
  const publica = /age1[0-9a-z]+/.exec(`${r.stdout}${r.stderr}`)?.[0];
  if (r.status !== 0 || !publica) throw new Error(`age-keygen falhou: ${r.stderr}`);
  return publica;
}

function cifrar(destino: string, conteudo: string) {
  const r = spawnSync('age', ['-r', chavePublica, '-o', destino], {
    input: conteudo,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`age falhou: ${r.stderr}`);
}

/** Uma pasta no formato do backup.sh: diario/, semanal/, arquivos/ e o ULTIMO_BACKUP. */
function vps(nome: string, cifrado: 'sim' | 'nao') {
  const dir = join(raiz, nome);
  for (const p of ['diario', 'semanal', 'arquivos']) mkdirSync(join(dir, p), { recursive: true });
  const ext = cifrado === 'sim' ? '.age' : '';
  const dump = join(dir, 'diario', `kondify_2026-12-10_030000.dump${ext}`);
  if (cifrado === 'sim') {
    cifrar(dump, `dump ficticio ${MARCA}`);
    cifrar(join(dir, 'diario', 'kondify_2026-12-11_030000.dump.age'), `dump novo ${MARCA}`);
    cifrar(join(dir, 'semanal', 'kondify_2026-W50.dump.age'), `semanal ${MARCA}`);
    cifrar(join(dir, 'arquivos', 'kondify_arquivos_2026-12-11.tar.gz.age'), `uploads ${MARCA}`);
    // Restos que não podem sair da VPS: um dump antigo sem cifra e um arquivo parcial.
    writeFileSync(join(dir, 'diario', 'kondify_2026-11-01_030000.dump'), `sem cifra ${MARCA}`);
    writeFileSync(join(dir, 'diario', '.kondify_2026-12-11_040000.parcial'), MARCA);
  } else {
    writeFileSync(dump, `sem cifra ${MARCA}`);
  }
  writeFileSync(
    join(dir, 'ULTIMO_BACKUP'),
    `2026-12-11T03:00:00+00:00 ${dump} arquivos=ok cifrado=${cifrado}\n`,
  );
  return dir;
}

function arquivosEm(dir: string): string[] {
  const r = spawnSync('find', [dir, '-type', 'f', '-printf', '%P\\n'], { encoding: 'utf8' });
  return r.stdout.split('\n').filter(Boolean).sort();
}

describe.skipIf(!pronto)('copia-externa.sh', () => {
  beforeAll(() => {
    raiz = mkdtempSync(join(tmpdir(), 'kondify-copia-'));
    identidade = join(raiz, 'chave-do-dono.txt');
    outraIdentidade = join(raiz, 'chave-de-outra-pessoa.txt');
    chavePublica = gerarChave(identidade);
    gerarChave(outraIdentidade);
  });
  afterAll(() => {
    if (raiz) rmSync(raiz, { recursive: true, force: true });
  });

  it('copia só os .age, abre com a chave do dono, grava o recibo e nunca apaga no destino', () => {
    const origem = vps('vps-cifrada', 'sim');
    const destino = join(raiz, 'copia');

    const r = rodar(['--origem', origem, '--destino', destino, '--identidade', identidade]);
    expect(r.codigo, r.saida).toBe(0);
    expect(r.saida).toContain('arquivos novos: 4');
    expect(r.saida).toContain('decifrado com sucesso: kondify_2026-12-11_030000.dump.age');

    expect(arquivosEm(destino)).toEqual([
      'arquivos/kondify_arquivos_2026-12-11.tar.gz.age',
      'diario/kondify_2026-12-10_030000.dump.age',
      'diario/kondify_2026-12-11_030000.dump.age',
      'semanal/kondify_2026-W50.dump.age',
    ]);
    for (const f of arquivosEm(destino)) {
      const bruto = readFileSync(join(destino, f), 'latin1');
      expect(bruto.startsWith('age-encryption.org/v1')).toBe(true);
      expect(bruto).not.toContain(MARCA);
    }

    const recibo = readFileSync(join(origem, 'ULTIMA_COPIA_EXTERNA'), 'utf8');
    expect(recibo).toMatch(/^\d{4}-\d{2}-\d{2}T\S+ arquivos=4 decifra=ok\n$/);

    // A VPS apagou um diário pela retenção: a cópia externa continua com ele.
    unlinkSync(join(origem, 'diario', 'kondify_2026-12-10_030000.dump.age'));
    const r2 = rodar(['--origem', origem, '--destino', destino]);
    expect(r2.codigo, r2.saida).toBe(0);
    expect(r2.saida).toContain('arquivos novos: 0; total no destino: 4');
    expect(existsSync(join(destino, 'diario', 'kondify_2026-12-10_030000.dump.age'))).toBe(true);
    expect(readFileSync(join(origem, 'ULTIMA_COPIA_EXTERNA'), 'utf8')).toContain(
      'arquivos=4 decifra=nao_testado',
    );
  });

  it('recusa backup sem cifra com saída 2 e não copia nada', () => {
    const origem = vps('vps-sem-cifra', 'nao');
    const destino = join(raiz, 'copia-sem-cifra');
    const r = rodar(['--origem', origem, '--destino', destino]);
    expect(r.codigo).toBe(2);
    expect(r.saida).toContain('não está cifrado');
    expect(arquivosEm(destino)).toEqual([]);
    expect(existsSync(join(origem, 'ULTIMA_COPIA_EXTERNA'))).toBe(false);
  });

  it('falha quando a chave não é a do dono, sem gravar recibo', () => {
    const origem = vps('vps-outra-chave', 'sim');
    const r = rodar([
      '--origem',
      origem,
      '--destino',
      join(raiz, 'copia-outra-chave'),
      '--identidade',
      outraIdentidade,
    ]);
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('a chave não abre');
    expect(existsSync(join(origem, 'ULTIMA_COPIA_EXTERNA'))).toBe(false);
  });

  it('para quando um .age da origem não é um arquivo age', () => {
    const origem = vps('vps-falsa', 'sim');
    writeFileSync(join(origem, 'diario', 'kondify_2026-12-09_030000.dump.age'), `texto ${MARCA}`);
    const r = rodar(['--origem', origem, '--destino', join(raiz, 'copia-falsa')]);
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('não é um arquivo age');
    expect(existsSync(join(origem, 'ULTIMA_COPIA_EXTERNA'))).toBe(false);
  });

  it('exige origem e destino', () => {
    const r = rodar(['--destino', join(raiz, 'x')]);
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('informe --origem');
  });
});
