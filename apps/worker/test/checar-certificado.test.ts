/**
 * Aviso de certificado perto de vencer (deploy/checar-certificado.sh, P0 dos certificados): sobe
 * servidores TLS locais com certificados autoassinados de validades diferentes, gerados na hora, e
 * confere ok, aviso, falha e vencido. Precisa de openssl no PATH; sem ele, o teste é pulado.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../../deploy/checar-certificado.sh',
);
const pronto = spawnSync('bash', ['-c', 'command -v openssl']).status === 0;

let raiz = '';
const servidores: ChildProcess[] = [];

function portaLivre(): Promise<number> {
  return new Promise((ok) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
}

function openssl(args: string[]) {
  const r = spawnSync('openssl', args, { cwd: raiz, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`openssl ${args[0]} falhou: ${r.stderr}`);
}

/** Certificado autoassinado para localhost, válido por `dias`. */
function certificado(nome: string, dias: number) {
  openssl([
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-nodes',
    '-keyout',
    `${nome}.key`,
    '-out',
    `${nome}.crt`,
    '-days',
    String(dias),
    '-subj',
    '/CN=localhost',
  ]);
}

/** Certificado que venceu ontem: o `req -days` do OpenSSL 3.0 não aceita datas no passado. */
function certificadoVencido(nome: string) {
  certificado('ca', 30);
  openssl(
    ['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'].concat([
      '-keyout',
      `${nome}.key`,
      '-out',
      `${nome}.csr`,
      '-subj',
      '/CN=localhost',
    ]),
  );
  writeFileSync(join(raiz, 'index.txt'), '');
  writeFileSync(join(raiz, 'serial'), '01\n');
  writeFileSync(
    join(raiz, 'ca.cnf'),
    [
      '[ca]',
      'default_ca = teste',
      '[teste]',
      `dir = ${raiz}`,
      'database = $dir/index.txt',
      'serial = $dir/serial',
      'new_certs_dir = $dir',
      'default_md = sha256',
      'policy = livre',
      '[livre]',
      'commonName = supplied',
      '',
    ].join('\n'),
  );
  const fmt = (d: Date) => `${d.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`;
  const dia = 86_400_000;
  openssl([
    'ca',
    '-batch',
    '-config',
    'ca.cnf',
    '-cert',
    'ca.crt',
    '-keyfile',
    'ca.key',
    '-in',
    `${nome}.csr`,
    '-out',
    `${nome}.crt`,
    '-startdate',
    fmt(new Date(Date.now() - 10 * dia)),
    '-enddate',
    fmt(new Date(Date.now() - dia)),
  ]);
}

async function servir(nome: string): Promise<number> {
  const porta = await portaLivre();
  const p = spawn(
    'openssl',
    [
      's_server',
      '-quiet',
      '-accept',
      `127.0.0.1:${porta}`,
      '-cert',
      `${nome}.crt`,
      '-key',
      `${nome}.key`,
    ],
    { cwd: raiz, stdio: 'ignore' },
  );
  servidores.push(p);
  // Espera o s_server aceitar conexões.
  for (let i = 0; i < 50; i++) {
    const r = spawnSync('bash', ['-c', `exec 3<>/dev/tcp/127.0.0.1/${porta}`]);
    if (r.status === 0) return porta;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  throw new Error(`s_server não subiu na porta ${porta}`);
}

function checar(porta: number, hosts = ['localhost']) {
  const r = spawnSync('bash', [SCRIPT, ...hosts], {
    env: { ...process.env, PORTA: String(porta) },
    encoding: 'utf8',
  });
  return { codigo: r.status, saida: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const portas: Record<string, number> = {};

describe.skipIf(!pronto)('checar-certificado.sh', () => {
  beforeAll(async () => {
    raiz = mkdtempSync(join(tmpdir(), 'kondify-cert-'));
    for (const [nome, dias] of [
      ['ok', 60],
      ['aviso', 18],
      ['falha', 5],
    ] as const) {
      certificado(nome, dias);
      portas[nome] = await servir(nome);
    }
    certificadoVencido('vencido');
    portas.vencido = await servir('vencido');
  }, 30_000);
  afterAll(() => {
    for (const p of servidores) p.kill();
    if (raiz) rmSync(raiz, { recursive: true, force: true });
  });

  it('ok com folga', () => {
    const r = checar(portas.ok!);
    expect(r.codigo, r.saida).toBe(0);
    expect(r.saida).toMatch(/localhost: ok, vence em (59|60) dias/);
  });

  it('avisa abaixo de 21 dias sem falhar', () => {
    const r = checar(portas.aviso!);
    expect(r.codigo, r.saida).toBe(0);
    expect(r.saida).toMatch(
      /::warning title=Certificado::localhost: o certificado vence em 1[78] dias/,
    );
  });

  it('falha abaixo de 14 dias', () => {
    const r = checar(portas.falha!);
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(
      /::error title=Certificado::localhost: o certificado vence em [45] dias/,
    );
  });

  it('falha com certificado vencido', () => {
    const r = checar(portas.vencido!);
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('o certificado VENCEU');
  });

  it('falha quando não há TLS na porta e pula nome que não resolve', () => {
    const r = checar(1, ['localhost', 'nao-existe.invalid']);
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('localhost: não consegui ler o certificado na porta 1');
    expect(r.saida).toContain('nao-existe.invalid: não resolve no DNS; pulado.');
  });
});
