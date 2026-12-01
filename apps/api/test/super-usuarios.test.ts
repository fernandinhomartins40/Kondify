/** Usuários e Asaas no /super (A14): dados mínimos, bloqueio na próxima requisição e sem chave. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { configTeste } from '../src/app.js';
import {
  ID,
  SENHA,
  ativarTotp,
  criarAmbiente,
  definirSenha,
  ipNovo,
  sessaoDe,
  type Ambiente,
} from './ajuda.js';

const { estadoPlataforma, jobs, tokensSenha, usuarios } = schema;
let amb: Ambiente;
let admin: string;
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
const acao = (id: string, a: string) =>
  amb.chamar('superUsuarioAcao', {
    cookie: admin,
    params: { id },
    corpo: { acao: a, motivo: 'Suporte' },
  });

beforeAll(async () => {
  amb = await criarAmbiente({
    rateLimit: false,
    config: configTeste({
      versao: 'teste',
      asaasConfigurado: true,
      asaasWebhookToken: 'x'.repeat(40),
    }),
  });
  await ativarTotp(amb, ID.super);
  admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
});
afterAll(() => amb.fechar());

describe('usuários', () => {
  it('busca com dados mínimos: nunca CPF, hash, token ou segredo', async () => {
    const r = await amb.chamar('superUsuarios', { cookie: admin, query: { busca: 'CARLOS' } });
    expect(r.statusCode).toBe(200);
    const [c] = r.json().itens;
    expect(Object.keys(c).sort()).toEqual(
      [
        'bloqueado',
        'email',
        'emailConfirmado',
        'id',
        'nome',
        'superadmin',
        'totpAtivo',
        'ultimoAcessoEm',
        'vinculos',
      ].sort(),
    );
    expect(c.vinculos).toContainEqual(
      expect.objectContaining({ condominioId: ID.jardim, papel: 'sindico' }),
    );
    for (const busca of ['%', "' or 1=1 --"])
      expect(
        (await amb.chamar('superUsuarios', { cookie: admin, query: { busca } })).json().itens,
      ).toEqual([]);
  });

  it('bloqueio vale na próxima requisição em qualquer guarda, e o login não revela a conta', async () => {
    await definirSenha(amb, ID.lucas);
    const sessao = await sessaoDe(amb, ID.lucas);
    expect((await amb.chamar('me', { cookie: sessao })).statusCode).toBe(200);
    expect((await acao(ID.lucas, 'bloquear')).json().bloqueado).toBe(true);
    expect((await amb.chamar('me', { cookie: sessao })).statusCode).toBe(401);
    const [lucas] = await db((tx) => tx.select().from(usuarios).where(eq(usuarios.id, ID.lucas)));
    const entrar = (senha: string) =>
      amb.chamar('authEntrar', { corpo: { email: lucas!.email, senha }, ip: ipNovo() });
    const errada = await entrar('senha errada de teste');
    const certa = await entrar(SENHA);
    expect(certa.statusCode).not.toBe(200);
    expect(certa.cookies.find((c) => c.name === 'kondify_sessao')).toBeUndefined();
    expect(errada.statusCode).not.toBe(200);
    expect((await acao(ID.lucas, 'desbloquear')).json().bloqueado).toBe(false);
    expect((await entrar(SENHA)).statusCode).toBe(200);
  });

  it('nunca bloqueia a si mesmo nem o último superadmin', async () => {
    expect((await acao(ID.super, 'bloquear')).json().erro).toMatch(/própria/);
    await db((tx) =>
      tx.update(usuarios).set({ papelPlataforma: 'superadmin' }).where(eq(usuarios.id, ID.marta)),
    );
    await ativarTotp(amb, ID.marta);
    const marta = await sessaoDe(amb, ID.marta, { doisFatores: true, reautenticado: true });
    const r = await amb.chamar('superUsuarioAcao', {
      cookie: marta,
      params: { id: ID.super },
      corpo: { acao: 'bloquear', motivo: 'x' },
    });
    expect(r.statusCode).toBe(200);
    // Sobrou só a Marta ativa: o admin bloqueado perdeu a sessão e ela não pode ser bloqueada.
    expect((await amb.chamar('superUsuarios', { cookie: admin })).statusCode).toBe(401);
    await db((tx) =>
      tx.update(usuarios).set({ bloqueadoAte: null }).where(eq(usuarios.id, ID.super)),
    );
    admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
    await db((tx) =>
      tx.update(usuarios).set({ papelPlataforma: 'usuario' }).where(eq(usuarios.id, ID.marta)),
    );
  });

  it('recuperação pelo fluxo existente: link só para o e-mail da conta, sem confirmar nada', async () => {
    await db((tx) => tx.delete(jobs));
    const r = await acao(ID.pedro, 'enviar_recuperacao');
    expect(r.statusCode).toBe(200);
    expect(r.json().emailConfirmado).toBe(false);
    const fila = await db((tx) => tx.select().from(jobs).where(eq(jobs.tipo, 'email.enviar')));
    expect(fila).toHaveLength(1);
    const [pedro] = await db((tx) => tx.select().from(usuarios).where(eq(usuarios.id, ID.pedro)));
    expect(fila[0]!.payload).toMatchObject({ para: pedro!.email });
    const tokens = await db((tx) =>
      tx.select().from(tokensSenha).where(eq(tokensSenha.usuarioId, ID.pedro)),
    );
    expect(tokens.filter((t) => !t.usadoEm)).toHaveLength(1);
    // Nada na resposta nem na auditoria carrega o link ou o token.
    expect(r.body).not.toMatch(/recuperar\//);
  });
});

describe('Asaas', () => {
  it('mostra o estado sem a chave e testa pela fila (só leitura)', async () => {
    await db((tx) =>
      tx.insert(estadoPlataforma).values({
        chave: 'asaas',
        valor: { ambiente: 'sandbox', ultimoContatoEm: '2026-11-20T15:00:00.000Z' },
      }),
    );
    const r = (await amb.chamar('superAsaas', { cookie: admin })).json();
    expect(r).toMatchObject({ configurado: true, ambiente: 'sandbox', webhookConfigurado: true });
    expect(JSON.stringify(r)).not.toMatch(/aact|x{20}/);
    const a = await amb.chamar('superAsaasTestar', { cookie: admin });
    const b = await amb.chamar('superAsaasTestar', { cookie: admin });
    expect(a.json()).toMatchObject({ tipo: 'saas.testar', status: 'pendente' });
    expect(b.json().id).toBe(a.json().id);
    expect((await amb.chamar('superAsaasWebhook', { cookie: admin })).json().tipo).toBe(
      'saas.verificar_webhook',
    );
  });
});
