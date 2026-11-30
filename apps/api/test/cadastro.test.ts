/** Cadastro de conta pelo site (PRD §4, jornada 1; R1-08). */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { VALIDADE_CADASTRO_MS, emailConfirmado } from '../src/servicos/cadastro.js';
import { gerarToken, hashToken } from '../src/servicos/cripto.js';
import {
  ID,
  SENHA,
  ativarTotp,
  cookieDe,
  criarAmbiente,
  definirSenha,
  ipNovo,
  sessaoDe,
  type Ambiente,
} from './ajuda.js';

let amb: Ambiente;

beforeAll(async () => {
  amb = await criarAmbiente();
});
afterAll(async () => {
  await amb.fechar();
});

const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
const cadastrar = (email: string, nome = 'Nova Síndica', ip = ipNovo()) =>
  amb.chamar('authCadastrar', { corpo: { nome, email, aceiteTermos: true }, ip });
const redefinir = (token: string, senha = SENHA) =>
  amb.chamar('authRedefinir', { corpo: { token, senha }, ip: ipNovo() });
const emailsPara = (para: string) =>
  db((tx) =>
    tx
      .select()
      .from(schema.jobs)
      .where(sql`${schema.jobs.payload}->>'para' = ${para}`)
      .orderBy(schema.jobs.id),
  ).then((l) => l.map((j) => ({ tipo: j.tipo, ...(j.payload as { texto: string }) })));
const usuarioDe = (email: string) =>
  db((tx) => tx.select().from(schema.usuarios).where(eq(schema.usuarios.email, email)));
async function tokenDe(email: string) {
  const ultimo = (await emailsPara(email)).at(-1)!;
  return /\/cadastro\/([A-Za-z0-9_-]+)/.exec(ultimo.texto)![1]!;
}

const CONDOMINIO = {
  cnpj: '11.444.777/0001-61',
  razaoSocial: 'Condomínio Novo',
  nomeFantasia: 'Residencial Novo',
  tipo: 'residencial',
  endereco: {
    cep: '01000-000',
    logradouro: 'Rua Fictícia',
    numero: '1',
    bairro: 'Centro',
    cidade: 'São Paulo',
    uf: 'SP',
  },
  diaVencimento: 10,
  confirmouRequisitosAssembleia: true,
};

describe('cadastro de conta', () => {
  it('cria a conta sem senha; o link de uso único cria a senha e libera o condomínio', async () => {
    const email = 'nova@kondify.test';
    expect((await cadastrar(email)).json()).toEqual({ ok: true });
    const [u] = await usuarioDe(email);
    expect(u).toMatchObject({ senhaHash: null, papelPlataforma: 'usuario' });
    expect(u!.termosAceitosEm).not.toBeNull();
    const entrar = () => amb.chamar('authEntrar', { corpo: { email, senha: SENHA }, ip: ipNovo() });
    expect((await entrar()).statusCode).toBe(401);

    const token = await tokenDe(email);
    const [t] = await db((tx) =>
      tx.select().from(schema.tokensSenha).where(eq(schema.tokensSenha.usuarioId, u!.id)),
    );
    expect(t!.tokenHash).not.toContain(token);
    expect((await emailsPara(email))[0]!.tipo).toBe('email.enviar');

    expect((await redefinir(token, '1234567890')).statusCode).toBe(400);
    expect((await redefinir(token)).statusCode).toBe(200);
    expect((await redefinir(token, 'uma outra frase 2026')).json().codigo).toBe('token_invalido');

    const cookie = cookieDe(await entrar());
    const sem2fa = await amb.chamar('condominioCriar', { cookie, corpo: CONDOMINIO });
    expect(sem2fa.json().codigo).toBe('2fa_obrigatorio');
    await ativarTotp(amb, u!.id);
    const verificado = await sessaoDe(amb, u!.id, { doisFatores: true });
    const criado = await amb.chamar('condominioCriar', { cookie: verificado, corpo: CONDOMINIO });
    expect(criado.statusCode, criado.body).toBe(200);
  });

  it('conta com senha, mas sem e-mail confirmado, não cria condomínio', async () => {
    await ativarTotp(amb, ID.marta);
    const cookie = await sessaoDe(amb, ID.marta, { doisFatores: true });
    const r = await amb.chamar('condominioCriar', {
      cookie,
      corpo: { ...CONDOMINIO, cnpj: '11.222.333/0001-81' },
    });
    expect(r.statusCode).toBe(403);
    expect(r.json().erro).toContain('Confirme seu e-mail');
  });

  it('e-mail que já existe: mesma resposta e conta intacta, mesmo com outra caixa', async () => {
    await definirSenha(amb, ID.julia);
    const [antes] = await usuarioDe('julia@kondify.test');
    const existente = await cadastrar('JULIA@kondify.test', 'Nome do Invasor');
    const nova = await cadastrar('outra@kondify.test');
    expect(existente.statusCode).toBe(nova.statusCode);
    expect(existente.json()).toEqual(nova.json());
    expect(existente.cookies).toEqual([]);
    expect(await usuarioDe('julia@kondify.test')).toEqual([antes]);
    const tokens = await db((tx) =>
      tx.select().from(schema.tokensSenha).where(eq(schema.tokensSenha.usuarioId, ID.julia)),
    );
    expect(tokens).toEqual([]);
    const aviso = (await emailsPara('julia@kondify.test')).at(-1)!;
    expect(aviso.texto).toContain('/recuperar');
    expect(JSON.stringify(aviso)).not.toContain('Invasor');
    expect(aviso.texto).not.toContain('/cadastro/');
  });

  it('pedidos simultâneos criam uma conta e um token só', async () => {
    const email = 'dupla@kondify.test';
    const rs = await Promise.all([cadastrar(email), cadastrar(email)]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200]);
    const [u, ...resto] = await usuarioDe(email);
    expect(resto).toEqual([]);
    const tokens = await db((tx) =>
      tx.select().from(schema.tokensSenha).where(eq(schema.tokensSenha.usuarioId, u!.id)),
    );
    expect(tokens).toHaveLength(1);
  });

  it('o link vence em 24 horas, no instante exato', async () => {
    await cadastrar('prazo@kondify.test');
    const token = await tokenDe('prazo@kondify.test');
    amb.relogio.avancar(VALIDADE_CADASTRO_MS);
    expect((await redefinir(token)).json().codigo).toBe('token_invalido');
    const [u] = await usuarioDe('prazo@kondify.test');
    expect(u!.senhaHash).toBeNull();
  });

  it('limita por IP e, sem revelar, por e-mail', async () => {
    const ip = ipNovo();
    for (let i = 0; i < 5; i++)
      expect((await cadastrar(`ip${i}@kondify.test`, 'Ana', ip)).statusCode).toBe(200);
    expect((await cadastrar('ip5@kondify.test', 'Ana', ip)).statusCode).toBe(429);
    const email = 'alvo@kondify.test';
    for (let i = 0; i < 5; i++) expect((await cadastrar(email)).json()).toEqual({ ok: true });
    expect(await emailsPara(email)).toHaveLength(3);
  });

  it('o token usado nunca volta a valer, nem com nova recuperação, e sai com a conta', async () => {
    const email = 'sair@kondify.test';
    await cadastrar(email);
    const token = await tokenDe(email);
    expect((await redefinir(token)).statusCode).toBe(200);
    const [u] = await usuarioDe(email);
    const tokens = () =>
      db((tx) =>
        tx.select().from(schema.tokensSenha).where(eq(schema.tokensSenha.usuarioId, u!.id)),
      );
    await amb.chamar('authRecuperar', { corpo: { email }, ip: ipNovo() });
    await amb.chamar('authRecuperar', { corpo: { email }, ip: ipNovo() });
    for (const dias of [0, 1, 400]) {
      amb.relogio.avancar(dias * 24 * 60 * 60_000);
      expect((await redefinir(token, 'outra frase 2026 ok')).json().codigo).toBe('token_invalido');
    }
    expect(await db((tx) => emailConfirmado(tx, u!.id))).toBe(true);

    const r = await amb.chamar('meExcluir', {
      cookie: await sessaoDe(amb, u!.id),
      corpo: { senha: SENHA, confirmacao: 'EXCLUIR' },
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(await tokens()).toEqual([]);
    expect(await db((tx) => emailConfirmado(tx, u!.id))).toBe(false);
  });

  it('pedir recuperação não confirma o e-mail: só usar o link', async () => {
    for (let i = 0; i < 2; i++)
      await amb.chamar('authRecuperar', {
        corpo: { email: 'pedro@kondify.test' },
        ip: ipNovo(),
      });
    expect(await db((tx) => emailConfirmado(tx, ID.pedro))).toBe(false);
  });

  it('conta criada por convite confirma o e-mail por "Esqueci minha senha"', async () => {
    const email = 'convidada@kondify.test';
    const tokenConvite = gerarToken(32);
    await db((tx) =>
      tx.insert(schema.convites).values({
        condominioId: ID.jardim,
        nome: 'Convidada',
        email,
        papel: 'porteiro',
        tokenHash: hashToken(amb.config, tokenConvite),
        expiraEm: new Date(amb.relogio.agora().getTime() + 60_000),
        criadoPor: ID.carlos,
      }),
    );
    const aceite = await amb.chamar('authConviteAceitar', {
      corpo: { token: tokenConvite, nome: 'Convidada', senha: SENHA, aceiteTermos: true },
      ip: ipNovo(),
    });
    expect(aceite.statusCode, aceite.body).toBe(200);
    const [u] = await usuarioDe(email);
    await ativarTotp(amb, u!.id);
    const criar = async () =>
      amb.chamar('condominioCriar', {
        cookie: await sessaoDe(amb, u!.id, { doisFatores: true }),
        corpo: { ...CONDOMINIO, cnpj: '04.252.011/0001-10' },
      });
    expect((await criar()).json().erro).toContain('Esqueci minha senha');

    await amb.chamar('authRecuperar', { corpo: { email }, ip: ipNovo() });
    await amb.app.deps.aguardarTarefas();
    const recebido = amb.mailer.enviados.filter((m) => m.para === email).at(-1)!;
    const token = /\/recuperar\/([A-Za-z0-9_-]+)/.exec(recebido.texto)![1]!;
    expect((await redefinir(token, 'nova frase longa 2026')).statusCode).toBe(200);
    const criado = await criar();
    expect(criado.statusCode, criado.body).toBe(200);
  });

  it('exige o aceite dos termos', async () => {
    const r = await amb.chamar('authCadastrar', {
      corpo: { nome: 'Ana', email: 'termos@kondify.test', aceiteTermos: false },
      ip: ipNovo(),
    });
    expect(r.statusCode).toBe(400);
    expect(await usuarioDe('termos@kondify.test')).toEqual([]);
  });
});
