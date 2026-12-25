/** Conector do super painel (D64): assinatura, dados mínimos, ações e desligado sem a chave. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { assinar } from '../src/http/fuseAdmin.js';
import { configTeste, lerConfig } from '../src/config.js';
import { ID, criarAmbiente, sessaoDe, type Ambiente } from './ajuda.js';

const CHAVE = 'chave-do-super-painel-so-de-teste-123';
let amb: Ambiente;
beforeAll(async () => {
  amb = await criarAmbiente({ config: configTeste({ fuseAdminKey: CHAVE }) });
});
afterAll(() => amb.fechar());

function chamar(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  caminho: string,
  corpo?: unknown,
  o: { chave?: string; ts?: number } = {},
) {
  const cru = corpo === undefined ? '' : JSON.stringify(corpo);
  const ts = String(o.ts ?? amb.relogio.agora().getTime());
  const url = `/fuse-admin/v1${caminho}`;
  return amb.app.inject({
    method,
    url: `/api${url}`,
    headers: {
      'x-fuse-timestamp': ts,
      'x-fuse-signature': assinar(o.chave ?? CHAVE, ts, method, url, cru),
      ...(cru && { 'content-type': 'application/json' }),
    },
    ...(cru && { payload: cru }),
  });
}

describe('conector Fuse Admin v1', () => {
  it('só responde com assinatura válida e dentro do prazo', async () => {
    const url = '/api/fuse-admin/v1/health';
    expect((await amb.app.inject({ url })).statusCode).toBe(401);
    expect(
      (await amb.app.inject({ method: 'POST', url: '/api/fuse-admin/v1/users/x/actions' }))
        .statusCode,
    ).toBe(401);
    expect((await chamar('GET', '/health', undefined, { chave: 'outra' })).statusCode).toBe(401);
    const velho = amb.relogio.agora().getTime() - 6 * 60_000;
    expect((await chamar('GET', '/health', undefined, { ts: velho })).statusCode).toBe(401);
    expect((await chamar('GET', '/health')).json()).toMatchObject({
      ok: true,
      checks: { db: 'ok' },
    });
    expect((await chamar('GET', '/capabilities')).json()).toMatchObject({ app: 'kondify' });
  });

  it('sem a chave (ou com chave curta) as rotas não existem', async () => {
    expect(lerConfig({ FUSE_ADMIN_KEY: 'curta' }).fuseAdminKey).toBe('');
    await amb.reiniciar({ config: configTeste() });
    expect((await chamar('GET', '/health')).statusCode).toBe(404);
    await amb.reiniciar();
  });

  it('lista só quem administra, sem campo sensível', async () => {
    const r = await chamar('GET', '/users?per_page=500');
    expect(r.statusCode, r.body).toBe(200);
    expect(
      r
        .json()
        .users.map((u: { id: string }) => u.id)
        .sort(),
    ).toEqual([ID.carlos, ID.beatriz].sort());
    expect(Object.keys(r.json().users[0]).sort()).toEqual([
      'created_at',
      'email',
      'id',
      'name',
      'phone',
      'plan',
      'status',
    ]);
    expect((await chamar('GET', '/users?q=CARLOS&status=active')).json()).toMatchObject({
      total: 1,
    });
    expect((await chamar('GET', '/users?status=blocked')).json()).toMatchObject({ total: 0 });
    for (const id of [ID.julia, ID.antonio, ID.super, 'nao-e-uuid'])
      expect((await chamar('GET', `/users/${id}`)).statusCode).toBe(404);
    expect((await chamar('GET', `/users/${ID.carlos}`)).json().extra.condominios).toHaveLength(1);
  });

  it('bloqueia, desbloqueia e manda o link de senha, com auditoria', async () => {
    const url = `/users/${ID.carlos}/actions`;
    const corpo = { action: 'block', reason: 'teste', actor: 'painel' };
    const cookie = await sessaoDe(amb, ID.carlos);
    expect((await chamar('POST', url, corpo)).json()).toMatchObject({
      ok: true,
      user: { status: 'blocked' },
    });
    expect((await amb.chamar('me', { cookie })).statusCode).toBe(401);
    expect((await chamar('POST', url, { ...corpo, action: 'unblock' })).json()).toMatchObject({
      user: { status: 'active' },
    });
    expect((await chamar('POST', url, { ...corpo, action: 'reset_access' })).statusCode).toBe(200);
    expect(await amb.emails('carlos@kondify.test')).toHaveLength(1);
    const [log] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.auditoria).where(eq(schema.auditoria.acao, 'super.usuario_bloquear')),
    );
    expect(log).toMatchObject({
      entidadeId: ID.carlos,
      depois: { via: 'fuse-control', ator: 'painel', motivo: 'teste' },
    });

    expect((await chamar('POST', url, { ...corpo, action: 'set_plan' })).statusCode).toBe(400);
    expect((await chamar('POST', url, { ...corpo, reason: ' ' })).statusCode).toBe(400);
    for (const id of [ID.super, ID.julia])
      expect((await chamar('POST', `/users/${id}/actions`, corpo)).statusCode).toBe(404);
  });

  it('painel /super completo pelo conector, sem abrir as outras rotas', async () => {
    const visao = '/internal/super/visao-geral';
    expect((await amb.app.inject({ url: `/api/fuse-admin/v1${visao}` })).statusCode).toBe(401);
    const v = await chamar('GET', visao);
    expect(v.statusCode, v.body).toBe(200);
    expect(v.json()).toHaveProperty('receitaRecorrenteCentavos');

    // Ação que no site pede reautenticação: quem confirma é o super painel.
    const acesso = `/internal/super/condominios/${ID.jardim}/acesso`;
    const r = await chamar('POST', acesso, { acao: 'liberar', ate: null, motivo: 'cortesia' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ acessoManual: 'liberado' });
    await chamar('POST', acesso, { acao: 'regra_normal', motivo: 'fim' });
    const [log] = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.auditoria).where(eq(schema.auditoria.usuarioId, ID.super)).limit(1),
    );
    expect(log).toBeTruthy();

    const invalido = await chamar('POST', acesso, { acao: 'bloquear' });
    expect(invalido.statusCode).toBe(400);
    expect(typeof invalido.json().error).toBe('string');
    for (const url of [
      '/internal/me',
      '/internal/cobrancas',
      `/internal/visita/${ID.jardim}/unidades`,
    ])
      expect((await chamar('GET', url)).statusCode, url).toBe(404);
  });

  it('visita de suporte: só com o acesso concedido pelo síndico, e auditada', async () => {
    const url = `/internal/visita/${ID.jardim}/cobrancas`;
    expect((await chamar('GET', url)).statusCode).toBe(403);
    const agora = amb.relogio.agora();
    await comPlataforma(amb.banco.db, (tx) =>
      tx.insert(schema.acessosSuporte).values({
        condominioId: ID.jardim,
        concedidoPor: ID.carlos,
        motivo: 'ajuda',
        expiraEm: new Date(agora.getTime() + 3600_000),
      }),
    );
    const r = await chamar('GET', url);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toHaveProperty('itens');
    const logs = await comPlataforma(amb.banco.db, (tx) =>
      tx.select().from(schema.auditoria).where(eq(schema.auditoria.acao, 'suporte.leitura')),
    );
    expect(logs).toHaveLength(1);
  });

  it('métricas e assinaturas', async () => {
    await comPlataforma(amb.banco.db, (tx) =>
      tx.insert(schema.assinaturasSaas).values({
        condominioId: ID.jardim,
        valorCentavos: 9900,
        asaasAssinaturaId: 'sub_1',
        proximoVencimento: '2026-12-10',
      }),
    );
    const m = await chamar('GET', '/metrics/summary?from=2020-01-01&to=2030-01-01');
    expect(m.statusCode, m.body).toBe(200);
    expect(m.json()).toMatchObject({
      signups: 2,
      active_daily: 1,
      paying: 0,
      revenue_cents: 0,
      currency: 'BRL',
    });
    expect((await chamar('GET', '/metrics/summary?from=lixo')).statusCode).toBe(400);
    expect((await chamar('GET', '/billing/subscriptions')).json().subscriptions).toEqual([
      expect.objectContaining({
        user_id: ID.carlos,
        status: 'trialing',
        amount_cents: 9900,
        current_period_end: '2026-12-10',
      }),
    ]);
    expect(
      (await chamar('GET', '/billing/subscriptions?status=active')).json().subscriptions,
    ).toEqual([]);
  });
});
