import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  criarClienteHttp,
  LIMITE_RESPOSTA_BYTES,
  montarUrl,
  TIMEOUT_MS,
  transporteUndici,
  validarUrl,
} from '../src/http.js';
import { ErroBancario } from '../src/tipos.js';
import { transporteFixture } from './apoio.js';

const HOSTS = ['api.banco.exemplo'];

describe('allowlist de hosts (sem SSRF)', () => {
  it.each([
    'http://api.banco.exemplo/x',
    'https://outro.exemplo/x',
    'https://api.banco.exemplo.atacante.com/x',
    'https://usuario:senha@api.banco.exemplo/x',
    'https://api.banco.exemplo:8443/x',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/x',
    'file:///etc/passwd',
    'não é url',
  ])('recusa %s', (url) => {
    expect(() => validarUrl(url, HOSTS)).toThrowError(ErroBancario);
  });

  it('aceita host permitido com porta 443 explícita e maiúsculas', () => {
    expect(validarUrl('https://API.banco.exemplo:443/v1', HOSTS).hostname).toBe(
      'api.banco.exemplo',
    );
  });

  it('não chama o transporte para host fora da allowlist', async () => {
    const { transporte, chamadas } = transporteFixture([]);
    const http = criarClienteHttp(HOSTS, transporte);
    await expect(
      http.requisitar({ metodo: 'GET', url: 'https://evil.exemplo/' }),
    ).rejects.toMatchObject({
      codigo: 'host_nao_permitido',
    });
    expect(chamadas).toHaveLength(0);
  });

  it('montarUrl codifica segmentos vindos de dados (sem path traversal)', () => {
    const url = montarUrl('https://api.banco.exemplo/v1/', ['boletos', '../../admin?x=1#y'], {
      a: 'b c',
      z: undefined,
    });
    expect(url).toBe('https://api.banco.exemplo/v1/boletos/..%2F..%2Fadmin%3Fx%3D1%23y?a=b+c');
    expect(() => validarUrl(url, HOSTS)).not.toThrow();
  });
});

describe('cliente HTTP', () => {
  it('passa o timeout de 15 s ao transporte', async () => {
    const { transporte, chamadas } = transporteFixture([
      { metodo: 'GET', url: 'https://api.banco.exemplo/ok', corpo: '{"a":1}' },
    ]);
    const http = criarClienteHttp(HOSTS, transporte);
    await expect(
      http.json({ metodo: 'GET', url: 'https://api.banco.exemplo/ok' }),
    ).resolves.toEqual({ status: 200, dados: { a: 1 } });
    expect(chamadas[0]!.timeoutMs).toBe(15_000);
    expect(TIMEOUT_MS).toBe(15_000);
  });

  it.each([
    [401, 'credenciais_invalidas'],
    [403, 'nao_autorizado'],
    [404, 'nao_encontrado'],
    [500, 'recusado'],
  ])('HTTP %i vira %s, sem ecoar o corpo', async (status, codigo) => {
    const { transporte } = transporteFixture([
      {
        metodo: 'GET',
        url: 'https://api.banco.exemplo/x',
        status,
        corpo: '{"segredo":"NAO-VAZAR"}',
      },
    ]);
    const http = criarClienteHttp(HOSTS, transporte);
    const erro = await http
      .json({ metodo: 'GET', url: 'https://api.banco.exemplo/x' })
      .catch((e: unknown) => e);
    expect(erro).toMatchObject({ codigo, status });
    expect(String((erro as Error).message)).not.toContain('NAO-VAZAR');
  });

  it('corpo vazio e JSON ilegível', async () => {
    const { transporte } = transporteFixture([
      { metodo: 'DELETE', url: 'https://api.banco.exemplo/vazio', status: 204, corpo: '' },
      { metodo: 'GET', url: 'https://api.banco.exemplo/ruim', corpo: '<html>' },
    ]);
    const http = criarClienteHttp(HOSTS, transporte);
    await expect(
      http.json({ metodo: 'DELETE', url: 'https://api.banco.exemplo/vazio' }),
    ).resolves.toEqual({ status: 204, dados: undefined });
    await expect(
      http.json({ metodo: 'GET', url: 'https://api.banco.exemplo/ruim' }),
    ).rejects.toMatchObject({ codigo: 'resposta_invalida' });
  });

  it('timeout e falha de rede viram erros neutros', async () => {
    const timeout = criarClienteHttp(HOSTS, async () => {
      throw Object.assign(new Error('x'), { name: 'TimeoutError' });
    });
    await expect(
      timeout.requisitar({ metodo: 'GET', url: 'https://api.banco.exemplo/' }),
    ).rejects.toMatchObject({ codigo: 'timeout' });
    const timeoutUndici = criarClienteHttp(HOSTS, async () => {
      throw Object.assign(new Error('x'), { code: 'UND_ERR_HEADERS_TIMEOUT' });
    });
    await expect(
      timeoutUndici.requisitar({ metodo: 'GET', url: 'https://api.banco.exemplo/' }),
    ).rejects.toMatchObject({ codigo: 'timeout' });
    const rede = criarClienteHttp(HOSTS, async () => {
      throw new Error('ECONNREFUSED segredo=abc');
    });
    const erro = await rede
      .requisitar({ metodo: 'GET', url: 'https://api.banco.exemplo/' })
      .catch((e: unknown) => e);
    expect(erro).toMatchObject({ codigo: 'rede' });
    expect((erro as Error).message).not.toContain('segredo');
    const banco = criarClienteHttp(HOSTS, async () => {
      throw new ErroBancario('resposta_invalida', 'grande');
    });
    await expect(
      banco.requisitar({ metodo: 'GET', url: 'https://api.banco.exemplo/' }),
    ).rejects.toMatchObject({ codigo: 'resposta_invalida' });
  });
});

describe('transporte undici (servidor local)', () => {
  let servidor: Server;
  let base: string;
  beforeAll(async () => {
    servidor = createServer((req, res) => {
      if (req.url === '/lento') return void setTimeout(() => res.end('{}'), 2_000);
      if (req.url === '/grande') {
        res.writeHead(200);
        res.end(Buffer.alloc(LIMITE_RESPOSTA_BYTES + 10, 97));
        return;
      }
      res.writeHead(201, { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'] });
      res.end(JSON.stringify({ metodo: req.method }));
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => servidor.close(() => r())));

  it('faz a chamada e devolve status, cabeçalhos e corpo', async () => {
    const r = await transporteUndici({
      metodo: 'POST',
      url: `${base}/ok`,
      corpo: '{}',
      timeoutMs: 5_000,
    });
    expect(r.status).toBe(201);
    expect(r.cabecalhos['content-type']).toBe('application/json');
    expect(r.cabecalhos['set-cookie']).toBe('a=1');
    expect(JSON.parse(r.corpo)).toEqual({ metodo: 'POST' });
  });

  it('respeita o timeout', async () => {
    await expect(
      transporteUndici({ metodo: 'GET', url: `${base}/lento`, timeoutMs: 200 }),
    ).rejects.toBeTruthy();
  });

  it('corta resposta maior que o limite', async () => {
    await expect(
      transporteUndici({ metodo: 'GET', url: `${base}/grande`, timeoutMs: 5_000 }),
    ).rejects.toMatchObject({
      codigo: 'resposta_invalida',
    });
  });

  it('aceita certificado mTLS PEM e PFX na configuração do agente', async () => {
    // Em HTTP simples o certificado não é usado, mas a configuração do agente é exercitada.
    const pem = await transporteUndici({
      metodo: 'GET',
      url: `${base}/ok`,
      timeoutMs: 5_000,
      certificado: { tipo: 'pem', certificado: 'x', chavePrivada: 'y' },
    });
    expect(pem.status).toBe(201);
    const pfx = await transporteUndici({
      metodo: 'GET',
      url: `${base}/ok`,
      timeoutMs: 5_000,
      certificado: { tipo: 'pfx', pfx: new Uint8Array([1, 2]), senha: 's' },
    });
    expect(pfx.status).toBe(201);
  });
});
