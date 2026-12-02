/** Cotações, prestadores, aprovação e contratação (PRD §5.5, §7.6 e §10.8). */
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import type { NomeRota } from '@kondify/shared/api';
import { configTeste } from '../src/app.js';
import { falha } from '../src/http/erros.js';
import {
  ID,
  SENHA,
  UUID_X,
  avisosNaFila,
  ativarTotp,
  cookieDe,
  criarAmbiente,
  definirSenha,
  ipNovo,
  sessaoDe,
  type Ambiente,
  type Chamada,
} from './ajuda.js';

const {
  aprovacoes,
  avaliacoes,
  contasAPagar,
  contratos,
  cotacaoConvites,
  cotacoes,
  documentoSignatarios,
  itensManutencao,
  jobs,
  lancamentos,
  membros,
  prestadores,
  propostas,
  usuarios,
} = schema;

let amb: Ambiente;
let carlos: string; // síndico do Jardim
let marta: string; // conselheira do Jardim
let julia: string; // moradora do Jardim
let beatriz: string; // síndica do Aurora
let hoje: string;

beforeAll(async () => {
  amb = await criarAmbiente({
    rateLimit: false,
    config: configTeste({
      versao: 'teste',
      arquivosDir: mkdtempSync(join(tmpdir(), 'kondify-cotacoes-')),
    }),
  });
  for (const id of [ID.carlos, ID.marta, ID.beatriz]) await ativarTotp(amb, id);
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
  marta = await sessaoDe(amb, ID.marta, { doisFatores: true });
  beatriz = await sessaoDe(amb, ID.beatriz, { doisFatores: true });
  julia = await sessaoDe(amb, ID.julia);
  hoje = diaEmSaoPaulo(amb.relogio.agora());
});
afterAll(async () => {
  await amb.fechar();
});
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
beforeEach(async () => {
  await configurar({ aprovacoesNecessarias: 1 });
});

const jardim = (nome: NomeRota, cookie: string, c: Chamada = {}) =>
  amb.chamar(nome, { cookie, condominio: ID.jardim, ...c });
const aurora = (nome: NomeRota, c: Chamada = {}) =>
  amb.chamar(nome, { cookie: beatriz, condominio: ID.aurora, ...c });

function configurar(aprovacao: Record<string, unknown>) {
  const valor = { valorLimiteCentavos: 100_000, maioriaDoConselho: false, ...aprovacao };
  return db((tx) =>
    tx.execute(sql`update condominios set configuracoes =
      jsonb_set(configuracoes, '{aprovacao}', ${JSON.stringify(valor)}::jsonb)`),
  );
}

async function criar(extra: object = {}): Promise<string> {
  const r = await jardim('cotacaoCriar', carlos, {
    corpo: {
      titulo: 'Pintura da fachada',
      descricao: 'Pintar a fachada.',
      prazoResposta: somarDias(hoje, 5),
      itens: [{ descricao: 'Latas de tinta', quantidade: 3 }],
      ...extra,
    },
  });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().id;
}
let seq = 0;
const novoEmail = () => `prestador${++seq}@kondify.test`;
const convidar = (id: string, email: string, nome = 'Pinturas Ltda') =>
  jardim('cotacaoConvidar', carlos, { params: { id }, corpo: { novo: { nome, email } } });
async function emailDe(email: string): Promise<string> {
  const linhas = await db((tx) =>
    tx
      .select({ payload: jobs.payload })
      .from(jobs)
      .where(and(eq(jobs.tipo, 'email.enviar'), sql`${jobs.payload}->>'para' = ${email}`))
      .orderBy(jobs.id),
  );
  return (linhas.at(-1)!.payload as { texto: string }).texto;
}
const tokenDe = async (email: string) =>
  /\/prestador\/convite\/([\w-]+)/.exec(await emailDe(email))![1]!;

/** CNPJs válidos, um por prestador. */
function cnpj(n: number): string {
  const base = `${String(n).padStart(8, '0')}0001`;
  const digito = (t: string) => {
    let peso = t.length - 7;
    let soma = 0;
    for (const c of t) {
      soma += Number(c) * peso--;
      if (peso < 2) peso = 9;
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const d1 = digito(base);
  return `${base}${d1}${digito(`${base}${d1}`)}`;
}
const cadastrar = (token: string, email: string, extra: object = {}) =>
  amb.chamar('pCadastro', {
    ip: ipNovo(),
    corpo: {
      token,
      email,
      nome: 'Pinturas Ltda',
      documento: cnpj(4000 + seq),
      telefone: '11987654321',
      senha: SENHA,
      aceiteTermos: true,
      ...extra,
    },
  });
/** Convida, cadastra e devolve a sessão do prestador. */
async function prestador(cotacaoId: string, extra: object = {}) {
  const email = novoEmail();
  expect((await convidar(cotacaoId, email)).statusCode).toBe(200);
  const r = await cadastrar(await tokenDe(email), email, extra);
  expect(r.statusCode, r.body).toBe(200);
  return { email, cookie: cookieDe(r) };
}
const propor = (cookie: string, cotacaoId: string, valorCentavos: number, extra: object = {}) =>
  amb.chamar('pPropostaEnviar', {
    cookie,
    corpo: {
      cotacaoId,
      valorCentavos,
      prazoDias: 30,
      validade: somarDias(hoje, 60),
      condicoes: 'Metade na entrega',
      ...extra,
    },
  });
const escolher = (id: string, propostaId: string) =>
  jardim('cotacaoEscolher', carlos, { params: { id }, corpo: { propostaId } });
const aprovar = (id: string, cookie = marta) =>
  jardim('cotacaoAprovar', cookie, { params: { id }, corpo: {} });
const contratar = (id: string) => jardim('cotacaoContratar', carlos, { params: { id } });
const obter = async (id: string) =>
  (await jardim('cotacaoObter', carlos, { params: { id } })).json();

/** Cotação com proposta escolhida. */
async function escolhida(valorCentavos: number, extra: object = {}) {
  const id = await criar();
  const p = await prestador(id, extra);
  const proposta = (await propor(p.cookie, id, valorCentavos)).json();
  const r = await escolher(id, proposta.id);
  expect(r.statusCode, r.body).toBe(200);
  return { id, proposta, ...p };
}

describe('pedido', () => {
  it('nasce aberta, com os itens no texto e ligada à manutenção deste condomínio', async () => {
    const item = (condominioId: string) =>
      db((tx) =>
        tx
          .insert(itensManutencao)
          .values({
            condominioId,
            titulo: 'Extintores',
            categoria: 'extintores',
            recorrencia: 'anual',
            proximoVencimento: hoje,
          })
          .returning(),
      ).then((l) => l[0]!.id);
    const itemManutencaoId = await item(ID.jardim);
    const id = await criar({ itemManutencaoId });
    expect(await obter(id)).toMatchObject({
      status: 'aberta',
      descricao: 'Pintar a fachada.\n\nItens:\n3 x Latas de tinta',
    });
    const [c] = await db((tx) => tx.select().from(cotacoes).where(eq(cotacoes.id, id)));
    expect(c!.itemManutencaoId).toBe(itemManutencaoId);

    const corpo = { titulo: 'X', descricao: 'Y', prazoResposta: hoje };
    for (const extra of [
      { itemManutencaoId: await item(ID.aurora) },
      { anexoIds: [UUID_X] },
      { prazoResposta: somarDias(hoje, -1) },
    ]) {
      const r = await jardim('cotacaoCriar', carlos, { corpo: { ...corpo, ...extra } });
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
    expect((await jardim('cotacaoCriar', marta, { corpo })).statusCode).toBe(403);
    expect((await jardim('cotacoesListar', julia)).statusCode).toBe(403);
  });

  it('pagina e isola os condomínios em todas as rotas', async () => {
    const { id, proposta } = await escolhida(500_000);
    const p1 = (await jardim('cotacoesListar', carlos, { query: { limite: '1' } })).json();
    expect(p1.itens).toMatchObject([{ id }]);
    const p2 = await jardim('cotacoesListar', carlos, {
      query: { limite: '1', cursor: p1.proximoCursor },
    });
    expect(p2.json().itens[0].id).not.toBe(id);

    expect((await aurora('cotacoesListar')).json().itens).toEqual([]);
    expect((await aurora('prestadoresListar')).json().itens).toEqual([]);
    const convite = { novo: { nome: 'X', email: novoEmail() } };
    const acoes: [NomeRota, object?][] = [
      ['cotacaoObter'],
      ['cotacaoConvidar', convite],
      ['cotacaoEscolher', { propostaId: proposta.id }],
      ['cotacaoAprovar', {}],
      ['cotacaoContratar'],
      ['cotacaoCancelar'],
    ];
    for (const [nome, corpo] of acoes)
      expect((await aurora(nome, { params: { id }, corpo })).statusCode, nome).toBe(404);
    expect((await obter(id)).status).toBe('aguardando_aprovacao');
  });
});

describe('convite e cadastro do prestador', () => {
  it('o token fica só como hash, não volta na resposta e vale uma vez', async () => {
    const id = await criar();
    const email = novoEmail();
    const r = await convidar(id, email);
    expect(r.json().convites).toMatchObject([{ status: 'enviado' }]);
    const token = await tokenDe(email);
    expect(r.body).not.toContain(token);
    const [c] = await db((tx) =>
      tx.select().from(cotacaoConvites).where(eq(cotacaoConvites.cotacaoId, id)),
    );
    expect(c!.tokenHash).not.toContain(token);
    const auditados = await db((tx) => tx.select().from(schema.auditoria));
    expect(JSON.stringify(auditados)).not.toContain(token);

    const errado = await cadastrar(token, 'outro@kondify.test');
    expect(errado.json().campos).toHaveProperty('email');
    expect((await cadastrar(token, email, { senha: '1234567890' })).statusCode).toBe(400);
    expect((await cadastrar(token, email, { aceiteTermos: false })).statusCode).toBe(400);
    const rs = await Promise.all([cadastrar(token, email), cadastrar(token, email)]);
    expect(rs.filter((x) => x.statusCode === 200)).toHaveLength(1);
    expect((await cadastrar(token, email)).json().codigo).toBe('token_invalido');
    const contas = await db((tx) => tx.select().from(usuarios).where(eq(usuarios.email, email)));
    expect(contas).toHaveLength(1);
    expect(contas[0]!.termosAceitosEm).toEqual(amb.relogio.agora());
  });

  it('vence no fim do prazo da cotação, no horário de São Paulo', async () => {
    const id = await criar({ prazoResposta: hoje });
    const email = novoEmail();
    await convidar(id, email);
    const [c] = await db((tx) =>
      tx.select().from(cotacaoConvites).where(eq(cotacaoConvites.cotacaoId, id)),
    );
    expect(c!.expiraEm.toISOString()).toBe(`${somarDias(hoje, 1)}T03:00:00.000Z`);
    const token = await tokenDe(email);
    const antes = amb.relogio.agora();
    amb.relogio.definir(c!.expiraEm);
    expect((await cadastrar(token, email)).json().codigo).toBe('token_invalido');
    amb.relogio.definir(antes);
  });

  it('convidar de novo troca o token antigo', async () => {
    const id = await criar();
    const email = novoEmail();
    await convidar(id, email);
    const antigo = await tokenDe(email);
    expect((await convidar(id, email)).json().convites).toHaveLength(1);
    expect((await cadastrar(antigo, email)).json().codigo).toBe('token_invalido');
    expect((await cadastrar(await tokenDe(email), email)).statusCode).toBe(200);
  });

  it('convites simultâneos ao mesmo e-mail criam um prestador só', async () => {
    const id = await criar();
    const email = novoEmail();
    const rs = await Promise.all([convidar(id, email), convidar(id, email)]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200]);
    const linhas = await db((tx) =>
      tx.select().from(prestadores).where(eq(prestadores.email, email)),
    );
    expect(linhas).toHaveLength(1);
  });

  it('conta que já existe só é ligada com a própria senha e não muda', async () => {
    const id = await criar();
    const email = 'pedro@kondify.test';
    await definirSenha(amb, ID.pedro, 'senha do pedro 2026');
    const pedro = () =>
      db((tx) => tx.select().from(usuarios).where(eq(usuarios.id, ID.pedro))).then((l) => l[0]);
    const antes = await pedro();
    await convidar(id, email);
    const token = await tokenDe(email);
    expect((await cadastrar(token, email)).statusCode).toBe(401);
    const documento = cnpj(7001);
    const ok = await cadastrar(token, email, { senha: 'senha do pedro 2026', documento });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(await pedro()).toEqual(antes);

    // Outro condomínio convida a mesma pessoa: o convite vai para a conta que ela já tem.
    const outra = (
      await aurora('cotacaoCriar', {
        corpo: { titulo: 'Jardim', descricao: 'Poda', prazoResposta: somarDias(hoje, 5) },
      })
    ).json().id;
    const r = await aurora('cotacaoConvidar', {
      params: { id: outra },
      corpo: { novo: { nome: 'Nome dado pelo Aurora', email } },
    });
    // A resposta não mostra o nome nem confirma que a pessoa já atende outro condomínio.
    expect(r.json().convites).toMatchObject([{ prestadorNome: 'Nome dado pelo Aurora' }]);
    const r2 = await cadastrar(await tokenDe(email), email, {
      senha: 'senha do pedro 2026',
      documento,
    });
    const lista = await amb.chamar('pCotacoes', { cookie: cookieDe(r2) });
    expect(
      lista
        .json()
        .itens.map((i: { id: string }) => i.id)
        .sort(),
    ).toEqual([id, outra].sort());
  });

  it('documento de outro prestador é recusado, sem dizer o motivo nem gastar o convite', async () => {
    const id = await criar();
    await prestador(id, { documento: cnpj(8001) });
    const email = novoEmail();
    await convidar(id, email);
    const token = await tokenDe(email);
    const r = await cadastrar(token, email, { documento: cnpj(8001) });
    expect(r.statusCode).toBe(409);
    expect(r.json().erro).not.toMatch(/documento|CNPJ|CPF|já/i);
    expect(r.cookies).toEqual([]);
    const criado = await db((tx) => tx.select().from(usuarios).where(eq(usuarios.email, email)));
    expect(criado).toEqual([]);
    expect((await cadastrar(token, email, { documento: cnpj(8002) })).statusCode).toBe(200);
  });

  it('só convida quem já foi convidado por este condomínio, e mascara o CPF', async () => {
    const id = await criar();
    const { email } = await prestador(id, { documento: '529.982.247-25' });
    const r = await jardim('prestadoresListar', carlos, { query: { limite: '100' } });
    const p = r.json().itens.find((i: { email: string }) => i.email === email);
    expect(p.documento).toContain('*');
    expect(r.body).not.toMatch(/52998224725|529\.982|convite:/);
    const convidarPorId = (prestadorId: string) =>
      jardim('cotacaoConvidar', carlos, { params: { id }, corpo: { prestadorId } });
    expect((await convidarPorId(p.id)).statusCode).toBe(200);
    // Quem já tem conta recebe só o link da área, sem token.
    expect(await emailDe(email)).toMatch(/^https?:\/\/[^/\s]+\/p$/m);

    const [alheio] = await db((tx) =>
      tx
        .insert(prestadores)
        .values({ nome: 'Só do Aurora', email: novoEmail(), documento: cnpj(9001) })
        .returning(),
    );
    expect((await convidarPorId(alheio!.id)).statusCode).toBe(400);
  });

  it('com o prazo vencido, nada é criado', async () => {
    const id = await criar();
    await db((tx) =>
      tx
        .update(cotacoes)
        .set({ prazoResposta: somarDias(hoje, -1) })
        .where(eq(cotacoes.id, id)),
    );
    const email = novoEmail();
    expect((await convidar(id, email)).statusCode).toBe(409);
    const linhas = await db((tx) =>
      tx.select().from(prestadores).where(eq(prestadores.email, email)),
    );
    expect(linhas).toEqual([]);
  });
});

describe('passo depois do commit', () => {
  it('é descartado se o handler falhar, e o erro dele vira a resposta', async () => {
    let rodou = 0;
    const comPasso = async (falhar: boolean, passo: () => Promise<unknown>) => {
      await amb.reiniciar({
        handlers: {
          async blocosListar(ctx) {
            ctx.req.depoisDoCommit = async () => {
              rodou++;
              // No PGlite, isto travaria com a transação da rota ainda aberta.
              await db((tx) => tx.select({ id: cotacoes.id }).from(cotacoes).limit(1));
              return passo();
            };
            if (falhar) throw falha('conflito');
            return { itens: [] };
          },
        },
      });
      return jardim('blocosListar', carlos);
    };
    expect((await comPasso(true, async () => ({}))).statusCode).toBe(409);
    expect(rodou).toBe(0);
    expect((await comPasso(false, async () => ({ trocada: true }))).json()).toEqual({
      trocada: true,
    });
    const comErro = await comPasso(false, async () => {
      throw falha('limite_requisicoes');
    });
    expect(comErro.statusCode).toBe(429);
    expect(comErro.json().codigo).toBe('limite_requisicoes');
    expect(rodou).toBe(2);
    await amb.reiniciar();
  });
});

describe('propostas', () => {
  it('o prestador só vê as próprias cotações e a própria proposta', async () => {
    const id = await criar();
    const a = await prestador(id);
    const b = await prestador(id);
    const deOutro = await prestador(await criar());
    expect((await propor(a.cookie, id, 111_111)).statusCode).toBe(200);
    expect((await propor(b.cookie, id, 222_222)).statusCode).toBe(200);
    for (const [meu, outro, cookie] of [
      [111_111, 222_222, a.cookie],
      [222_222, 111_111, b.cookie],
    ] as const) {
      for (const r of [
        await amb.chamar('pCotacoes', { cookie }),
        await amb.chamar('pCotacao', { cookie, params: { id } }),
      ]) {
        expect(r.body).toContain(String(meu));
        expect(r.body).not.toContain(String(outro));
      }
    }
    const { cookie } = deOutro;
    expect((await amb.chamar('pCotacao', { cookie, params: { id } })).statusCode).toBe(404);
    expect((await propor(cookie, id, 1)).statusCode).toBe(404);
    expect((await amb.chamar('pCotacoes', { cookie })).json().itens).toHaveLength(1);
    expect((await amb.chamar('pCotacoes', { cookie: julia })).statusCode).toBe(403);
    // Prestador não é membro: nada da gestão abre.
    expect((await jardim('cotacoesListar', cookie)).statusCode).toBe(403);
    expect((await obter(id)).propostas).toHaveLength(2);
  });

  it('atualiza até o prazo, uma por prestador, e não revela a escolha antes da contratação', async () => {
    const id = await criar();
    const { cookie } = await prestador(id);
    const ver = async () => (await amb.chamar('pCotacao', { cookie, params: { id } })).json();
    expect((await ver()).minhaProposta).toBeNull();
    expect((await obter(id)).convites).toMatchObject([{ status: 'visualizado' }]);
    expect((await propor(cookie, id, 0)).statusCode).toBe(400);
    expect((await propor(cookie, id, 10, { validade: somarDias(hoje, -1) })).statusCode).toBe(400);
    expect((await propor(cookie, id, 10, { anexoId: UUID_X })).statusCode).toBe(400);
    await propor(cookie, id, 50_000);
    const { id: propostaId } = (await propor(cookie, id, 40_000)).json();
    expect(await obter(id)).toMatchObject({
      convites: [{ status: 'respondido' }],
      propostas: [{ id: propostaId, valorCentavos: 40_000 }],
    });
    // A gestão deste condomínio é avisada uma vez (atualizar a proposta não repete), sem valor.
    const avisos = await avisosNaFila(amb.banco, `proposta:${propostaId}:`);
    const quem = avisos.map((a) => a.usuarioId);
    expect(quem).toContain(ID.carlos);
    expect(quem).not.toContain(ID.julia);
    expect(quem).not.toContain(ID.beatriz); // gestão do outro condomínio
    expect(new Set(quem).size).toBe(quem.length);
    expect(avisos[0]).toMatchObject({ categoria: 'aprovacao', titulo: 'Nova proposta em cotação' });
    expect(JSON.stringify(avisos)).not.toMatch(/400,00|500,00/);
    expect((await escolher(id, propostaId)).statusCode).toBe(200);
    expect((await ver()).minhaProposta.status).toBe('enviada');
    expect((await propor(cookie, id, 1)).statusCode).toBe(409);

    const tarde = await criar({ prazoResposta: hoje });
    const p = await prestador(tarde);
    await propor(p.cookie, tarde, 5);
    const antes = amb.relogio.agora();
    amb.relogio.definir(`${somarDias(hoje, 1)}T00:00:00-03:00`);
    const validade = somarDias(hoje, 90);
    expect((await propor(p.cookie, tarde, 6, { validade })).statusCode).toBe(409);
    amb.relogio.definir(antes);
  });

  it('recusa proposta de outra cotação ou vencida, e some se for cancelada', async () => {
    const id = await criar();
    const { cookie } = await prestador(id);
    const { id: propostaId } = (await propor(cookie, id, 5000)).json();
    expect((await escolher(await criar(), propostaId)).statusCode).toBe(404);
    const validar = (validade: string) =>
      db((tx) => tx.update(propostas).set({ validade }).where(eq(propostas.id, propostaId)));
    await validar(somarDias(hoje, -1));
    expect((await escolher(id, propostaId)).statusCode).toBe(409);
    await validar(hoje);
    expect((await escolher(id, propostaId)).statusCode).toBe(200);
    const cancelar = () => jardim('cotacaoCancelar', carlos, { params: { id } });
    expect((await cancelar()).json().status).toBe('cancelada');
    expect((await cancelar()).statusCode).toBe(409);
    expect((await amb.chamar('pCotacoes', { cookie })).json().itens).toEqual([]);
  });
});

describe('aprovação (PRD §7.6)', () => {
  it('no limite exato decide o síndico; 1 centavo acima, só o conselho', async () => {
    const dentro = await escolhida(100_000);
    expect((await aprovar(dentro.id)).statusCode).toBe(403);
    expect((await aprovar(dentro.id, carlos)).json().status).toBe('aprovada');
    const acima = await escolhida(100_001);
    expect((await aprovar(acima.id, carlos)).statusCode).toBe(403);
    expect((await contratar(acima.id)).statusCode).toBe(409);
    expect((await aprovar(acima.id)).json().status).toBe('aprovada');
  });

  it('conta pessoas: quem aprovou não aprova de novo, e a escolha não muda mais', async () => {
    await configurar({ aprovacoesNecessarias: 2 });
    await ativarTotp(amb, ID.rafael);
    await db(async (tx) => {
      for (const [usuarioId, papel] of [
        [ID.rafael, 'conselheiro'],
        [ID.marta, 'subsindico'],
      ] as const)
        await tx
          .insert(membros)
          .values({ condominioId: ID.jardim, usuarioId, papel })
          .onConflictDoNothing();
    });
    const { id, proposta } = await escolhida(500_000);
    expect((await escolher(id, proposta.id)).statusCode).toBe(200);
    expect((await aprovar(id)).json().status).toBe('aguardando_aprovacao');
    expect((await aprovar(id)).statusCode).toBe(409);
    expect((await escolher(id, proposta.id)).statusCode).toBe(409);
    const rafael = await sessaoDe(amb, ID.rafael, { doisFatores: true });
    const rs = await Promise.all([aprovar(id, rafael), aprovar(id, rafael)]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await obter(id)).status).toBe('aprovada');
    const votos = await db((tx) =>
      tx.select().from(aprovacoes).where(eq(aprovacoes.cotacaoId, id)),
    );
    expect(votos).toHaveLength(2);
    await db((tx) =>
      tx
        .delete(membros)
        .where(and(eq(membros.usuarioId, ID.marta), eq(membros.papel, 'subsindico'))),
    );
  });

  it('ninguém aprova a própria proposta, nem o síndico dentro do limite', async () => {
    for (const [usuarioId, cookie, valor] of [
      [ID.marta, marta, 500_000],
      [ID.carlos, carlos, 1000],
    ] as const) {
      const { id, email } = await escolhida(valor);
      const [antes] = await db((tx) =>
        tx.select().from(prestadores).where(eq(prestadores.email, email)),
      );
      await db((tx) =>
        tx.update(prestadores).set({ usuarioId }).where(eq(prestadores.id, antes!.id)),
      );
      const r = await aprovar(id, cookie);
      expect(r.statusCode).toBe(403);
      expect(r.json().erro).toContain('prestador desta proposta');
      await db((tx) =>
        tx
          .update(prestadores)
          .set({ usuarioId: antes!.usuarioId })
          .where(eq(prestadores.id, antes!.id)),
      );
    }
  });

  it('prestador pessoa física: conselheiro sem CPF no cadastro não decide', async () => {
    const { id } = await escolhida(500_000, { documento: '111.444.777-35' });
    const r = await aprovar(id);
    expect(r.statusCode).toBe(403);
    expect(r.json().erro).toContain('não tem CPF');
  });
});

describe('contratação', () => {
  it('repetida ou simultânea, cria um contrato e uma conta a pagar, e nenhum lançamento', async () => {
    const { id, proposta, cookie, email } = await escolhida(500_000);
    const totalLancamentos = () =>
      db((tx) => tx.select({ id: lancamentos.id }).from(lancamentos)).then((l) => l.length);
    const antes = await totalLancamentos();
    const aprovadas = await Promise.all([aprovar(id), aprovar(id)]);
    expect(aprovadas.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const rs = await Promise.all([contratar(id), contratar(id)]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await contratar(id)).statusCode).toBe(409);
    expect((await aprovar(id)).statusCode).toBe(409);

    const contas = await db((tx) =>
      tx.select().from(contasAPagar).where(eq(contasAPagar.cotacaoId, id)),
    );
    expect(contas).toMatchObject([
      {
        condominioId: ID.jardim,
        valorCentavos: 500_000,
        // Nada pode ser pago antes do envio e da aprovação da conta.
        status: 'rascunho',
        aprovacoesNecessarias: 1,
        vencimento: somarDias(hoje, 30),
        lancamentoId: null,
      },
    ]);
    const pagar = await jardim('contaPagarRegistrarPagamento', carlos, {
      params: { id: contas[0]!.id },
      corpo: { pagoEm: hoje, contaFinanceiraId: randomUUID() },
    });
    expect(pagar.statusCode).toBe(409);
    expect(await totalLancamentos()).toBe(antes);

    const feitos = await db((tx) => tx.select().from(contratos).where(eq(contratos.cotacaoId, id)));
    expect(feitos).toMatchObject([{ status: 'aguardando_assinatura' }]);
    const assinam = await db((tx) =>
      tx
        .select({ email: usuarios.email })
        .from(documentoSignatarios)
        .innerJoin(usuarios, eq(usuarios.id, documentoSignatarios.usuarioId))
        .where(eq(documentoSignatarios.documentoId, feitos[0]!.documentoId!)),
    );
    expect(assinam.map((a) => a.email).sort()).toEqual(['carlos@kondify.test', email].sort());

    const doPrestador = await amb.chamar('pContratos', { cookie });
    expect(doPrestador.json().itens).toMatchObject([{ id: feitos[0]!.id }]);
    const ver = await amb.chamar('pCotacao', { cookie, params: { id } });
    expect(ver.json().minhaProposta).toMatchObject({ id: proposta.id, status: 'escolhida' });
  });

  it('as outras propostas ficam recusadas, sem ver o contrato', async () => {
    const id = await criar();
    const vencedor = await prestador(id);
    const outro = await prestador(id);
    const { id: propostaId } = (await propor(vencedor.cookie, id, 1000)).json();
    await propor(outro.cookie, id, 2000);
    await escolher(id, propostaId);
    await aprovar(id, carlos);
    expect((await contratar(id)).statusCode).toBe(200);
    const ver = await amb.chamar('pCotacao', { cookie: outro.cookie, params: { id } });
    expect(ver.json().minhaProposta.status).toBe('recusada');
    expect((await amb.chamar('pContratos', { cookie: outro.cookie })).json().itens).toEqual([]);
    const [p] = await db((tx) => tx.select().from(propostas).where(eq(propostas.id, propostaId)));
    expect(p!.status).toBe('escolhida');
  });

  it('avalia uma vez, só quem contratou, e a nota é só deste condomínio', async () => {
    const { id, email } = await escolhida(1000);
    await aprovar(id, carlos);
    await contratar(id);
    const [c] = await db((tx) => tx.select().from(contratos).where(eq(contratos.cotacaoId, id)));
    const corpo = { prestadorId: c!.prestadorId!, contratoId: c!.id, nota: 4, comentario: 'Bom' };
    expect((await aurora('avaliacaoCriar', { corpo })).statusCode).toBe(400);
    const errado = { ...corpo, prestadorId: UUID_X };
    expect((await jardim('avaliacaoCriar', carlos, { corpo: errado })).statusCode).toBe(400);
    expect((await jardim('avaliacaoCriar', carlos, { corpo })).statusCode).toBe(200);
    expect((await jardim('avaliacaoCriar', carlos, { corpo })).statusCode).toBe(409);
    const lista = await jardim('prestadoresListar', carlos, { query: { limite: '100' } });
    const p = lista.json().itens.find((i: { email: string }) => i.email === email);
    expect(p.notaMedia).toBe(4);
    expect((await aurora('avaliacoesListar')).json().itens).toEqual([]);
    expect((await jardim('avaliacoesListar', carlos)).json().itens).toHaveLength(1);
    expect(await db((tx) => tx.select().from(avaliacoes))).toHaveLength(1);
  });
});
