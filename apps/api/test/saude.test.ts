import { connect, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import type { FastifyInstance } from 'fastify';
import { CAMINHOS_REDACAO, configTeste, criarApp, lerConfig } from '../src/app.js';

let banco: BancoTeste;
let app: FastifyInstance;

beforeAll(async () => {
  banco = await criarBancoTeste();
  app = await criarApp({ db: banco.db, config: configTeste({ versao: 'teste' }) });
});
afterAll(async () => {
  await app.close();
  await banco.fechar();
});

describe('GET /api/saude', () => {
  it('responde { ok, versao } sem detalhes internos', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/saude' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, versao: 'teste' });
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rota desconhecida dá 404 no formato padrão em português', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/nao-existe' });
    expect(r.statusCode).toBe(404);
    expect(r.json()).toEqual({
      erro: 'Não encontramos o que você procurou.',
      codigo: 'nao_encontrado',
    });
  });

  it('mutação sem X-Requested-With é recusada (CSRF)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/entrar', payload: {} });
    expect(r.statusCode).toBe(403);
    const ok = await app.inject({
      method: 'POST',
      url: '/api/auth/entrar',
      headers: { 'x-requested-with': 'kondify' },
      payload: {},
    });
    // Com o cabeçalho, segue para a validação do corpo (400), não para o CSRF (403).
    expect(ok.statusCode).toBe(400);
  });
});

describe('configuração', () => {
  it('produção exige segredos fortes', () => {
    expect(() => lerConfig({ NODE_ENV: 'production', SESSION_SECRET: 'curto' })).toThrow(
      'SESSION_SECRET',
    );
    expect(() =>
      lerConfig({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32), CHAVE_MESTRA: 'abc' }),
    ).toThrow('CHAVE_MESTRA');
    expect(
      lerConfig({
        NODE_ENV: 'production',
        SESSION_SECRET: 'x'.repeat(32),
        CHAVE_MESTRA: 'a'.repeat(64),
      }).ambiente,
    ).toBe('production');
  });

  it('logs ocultam segredos', () => {
    for (const c of [
      'req.headers.cookie',
      'req.headers.authorization',
      '*.senha',
      '*.credenciais',
      '*.cpf',
      '*.token',
    ]) {
      expect(CAMINHOS_REDACAO).toContain(c);
    }
  });
});

it('desligar não espera a conexão que nunca mandou um pedido', async () => {
  const outro = await criarApp({ db: banco.db, config: configTeste() });
  await outro.listen({ host: '127.0.0.1', port: 0 });
  const aceita = new Promise((r) => outro.server.once('connection', r));
  const cliente = connect((outro.server.address() as AddressInfo).port, '127.0.0.1');
  cliente.on('error', () => undefined);
  await aceita;
  const inicio = Date.now();
  await outro.close();
  expect(Date.now() - inicio).toBeLessThan(2000);
  cliente.destroy();
});
