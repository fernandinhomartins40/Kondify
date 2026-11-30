/** Blocos, unidades, veículos e pets (PRD §6.2): regras, permissões e isolamento por referência. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import type { NomeRota } from '@kondify/shared/api';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

const BLOCO_A = idFixo('bloco:jardim:Bloco A');
const BLOCO_B = idFixo('bloco:jardim:Bloco B');
const A101 = idFixo('unidade:jardim:0:101');
const DA_JULIA = idFixo('unidade:jardim:0:201');
const DO_PEDRO = idFixo('unidade:jardim:0:202');
const DO_AURORA = idFixo('unidade:aurora:-:11');

let amb: Ambiente;
let carlos: string;
let beatriz: string;
let julia: string;
let antonio: string;

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.carlos);
  await ativarTotp(amb, ID.beatriz);
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
  beatriz = await sessaoDe(amb, ID.beatriz, { doisFatores: true });
  julia = await sessaoDe(amb, ID.julia);
  antonio = await sessaoDe(amb, ID.antonio);
});
afterAll(async () => {
  await amb.fechar();
});

const jardim = (nome: NomeRota, cookie: string, c: Chamada = {}) =>
  amb.chamar(nome, { cookie, condominio: ID.jardim, ...c });

const unidade = (extra: Record<string, unknown> = {}) => ({
  blocoId: BLOCO_A,
  numero: '901',
  tipo: 'apartamento',
  fracaoIdeal: '0',
  ...extra,
});

describe('blocos', () => {
  it('cria, renomeia sem perder a ordem, recusa repetido e remove, com auditoria', async () => {
    const criado = await jardim('blocoCriar', carlos, { corpo: { nome: 'Bloco C', ordem: 7 } });
    expect(criado.statusCode, criado.body).toBe(200);
    const params = { id: criado.json().id as string };

    const repetido = await jardim('blocoCriar', carlos, { corpo: { nome: 'Bloco C' } });
    expect(repetido.statusCode).toBe(409);
    expect(repetido.json().erro).toContain('Já existe um bloco');

    const novo = await jardim('blocoAtualizar', carlos, { params, corpo: { nome: 'Torre C' } });
    expect(novo.json()).toEqual({ ...params, nome: 'Torre C', ordem: 7, totalUnidades: 0 });

    expect((await jardim('blocoRemover', carlos, { params })).statusCode).toBe(204);
    const linhas = await comPlataforma(amb.banco.db, (tx) =>
      tx
        .select({ acao: schema.auditoria.acao })
        .from(schema.auditoria)
        .where(
          and(
            eq(schema.auditoria.entidadeId, params.id),
            eq(schema.auditoria.condominioId, ID.jardim),
            eq(schema.auditoria.usuarioId, ID.carlos),
          ),
        ),
    );
    expect(linhas.map((l) => l.acao).sort()).toEqual([
      'bloco.atualizado',
      'bloco.criado',
      'bloco.removido',
    ]);
  });

  it('não remove bloco com unidades; bloco de outro condomínio é 404', async () => {
    const r = await jardim('blocoRemover', carlos, { params: { id: BLOCO_A } });
    expect(r.statusCode).toBe(409);
    const alheio = { cookie: beatriz, condominio: ID.aurora, params: { id: BLOCO_A } };
    expect((await amb.chamar('blocoRemover', alheio)).statusCode).toBe(404);
    const troca = await amb.chamar('blocoAtualizar', { ...alheio, corpo: { nome: 'X' } });
    expect(troca.statusCode).toBe(404);
  });
});

describe('unidades', () => {
  it('pagina sem repetir nem pular, em ordem natural', async () => {
    const r = await jardim('unidadeCriar', carlos, { corpo: unidade({ numero: '9' }) });
    expect(r.statusCode, r.body).toBe(200);
    const rotulos: string[] = [];
    let cursor: string | null = null;
    do {
      const pagina = await jardim('unidadesListar', carlos, {
        query: { limite: '2', ...(cursor ? { cursor } : {}) },
      });
      expect(pagina.statusCode, pagina.body).toBe(200);
      const corpo = pagina.json() as { itens: { rotulo: string }[]; proximoCursor: string | null };
      rotulos.push(...corpo.itens.map((u) => u.rotulo));
      cursor = corpo.proximoCursor;
    } while (cursor && rotulos.length < 50);
    expect(rotulos).toEqual([
      ...['9', '101', '102', '201', '202'].map((n) => `Bloco A · ${n}`),
      ...['101', '102', '201', '202'].map((n) => `Bloco B · ${n}`),
    ]);
    const params = { id: r.json().id as string };
    expect((await jardim('unidadeRemover', carlos, { params })).statusCode).toBe(204);
  });

  it('filtra por bloco e por texto, trata % como texto e recusa cursor adulterado', async () => {
    const itens = async (query: Record<string, string>) =>
      (await jardim('unidadesListar', carlos, { query })).json().itens as { rotulo: string }[];
    expect(await itens({ blocoId: BLOCO_B })).toHaveLength(4);
    expect((await itens({ busca: 'bloco b · 10' })).map((u) => u.rotulo)).toEqual([
      'Bloco B · 101',
      'Bloco B · 102',
    ]);
    expect(await itens({ busca: '%' })).toEqual([]);
    const ruim = await jardim('unidadesListar', carlos, { query: { cursor: 'lixo' } });
    expect(ruim.statusCode).toBe(400);
  });

  it('soma as frações sem float e acusa quando passa de 1', async () => {
    const soma = async () => (await jardim('unidadesFracoes', carlos)).json();
    expect(await soma()).toEqual({ soma: '1.000000', valida: true });
    const r = await jardim('unidadeCriar', carlos, { corpo: unidade({ fracaoIdeal: '0.000002' }) });
    expect(await soma()).toEqual({ soma: '1.000002', valida: false });
    const params = { id: r.json().id as string };
    expect((await jardim('unidadeRemover', carlos, { params })).statusCode).toBe(204);
  });

  it('recusa bloco e responsável de outro condomínio (a FK não passa pelo RLS)', async () => {
    const bloco = await amb.chamar('unidadeCriar', {
      cookie: beatriz,
      condominio: ID.aurora,
      corpo: unidade(),
    });
    expect(bloco.statusCode).toBe(400);
    expect(bloco.json().campos).toHaveProperty('blocoId');
    const responsavel = await jardim('unidadeAtualizar', carlos, {
      params: { id: A101 },
      corpo: { responsavelFinanceiroId: ID.lucas },
    });
    expect(responsavel.statusCode).toBe(400);
    expect(responsavel.json().campos).toHaveProperty('responsavelFinanceiroId');
  });

  it('recusa número repetido e remoção com histórico; id alheio é 404', async () => {
    const r = await jardim('unidadeCriar', carlos, { corpo: unidade({ numero: '101' }) });
    expect(r.statusCode).toBe(409);
    const params = { id: A101 };
    expect((await jardim('unidadeRemover', carlos, { params })).statusCode).toBe(409);
    const alheia = await jardim('unidadeObter', carlos, { params: { id: DO_AURORA } });
    expect(alheia.statusCode).toBe(404);
  });

  it('porteiro vê as unidades, sem dado financeiro; morador não lista', async () => {
    const params = { id: DA_JULIA };
    await jardim('unidadeAtualizar', carlos, {
      params,
      corpo: { responsavelFinanceiroId: ID.julia },
    });
    await comPlataforma(amb.banco.db, (tx) =>
      tx.insert(schema.garantidoras).values({
        condominioId: ID.jardim,
        unidadeId: DA_JULIA,
        garantidora: 'Garantidora Fictícia',
        inicio: '2026-01-01',
      }),
    );
    const financeiro = (cookie: string) =>
      jardim('unidadeObter', cookie, { params }).then((r) => r.json());
    expect(await financeiro(carlos)).toMatchObject({
      responsavelFinanceiroId: ID.julia,
      cedidaGarantidora: true,
    });
    const doPorteiro = await financeiro(antonio);
    expect(doPorteiro).toMatchObject({ responsavelFinanceiroId: null, cedidaGarantidora: false });
    expect(doPorteiro.moradores).toEqual([
      { usuarioId: ID.julia, nome: 'Júlia Moradora', subtipo: 'proprietario' },
    ]);
    expect((await jardim('unidadesListar', julia)).statusCode).toBe(403);
  });
});

describe.each([
  {
    nome: 'veículos',
    rotas: ['veiculosListar', 'veiculoCriar', 'veiculoRemover'] as const,
    dados: (n: number) => ({ placa: `ABC-100${n}`, modelo: 'Carro' }),
  },
  {
    nome: 'pets',
    rotas: ['petsListar', 'petCriar', 'petRemover'] as const,
    dados: (n: number) => ({ nome: `Pet ${n}`, especie: 'cão' }),
  },
])('$nome', ({ rotas: [listar, criar, remover], dados }) => {
  it('morador só vê e altera os da própria unidade', async () => {
    const meu = await jardim(criar, julia, { corpo: { unidadeId: DA_JULIA, ...dados(1) } });
    expect(meu.statusCode, meu.body).toBe(200);
    const negado = await jardim(criar, julia, { corpo: { unidadeId: DO_PEDRO, ...dados(2) } });
    expect(negado.statusCode).toBe(403);
    const outro = await jardim(criar, carlos, { corpo: { unidadeId: DO_PEDRO, ...dados(2) } });
    expect(outro.statusCode, outro.body).toBe(200);

    const ids = async (cookie: string, query?: Record<string, string>) =>
      ((await jardim(listar, cookie, { query })).json().itens as { id: string }[]).map((i) => i.id);
    expect(await ids(julia)).toEqual([meu.json().id]);
    expect(await ids(julia, { unidadeId: DO_PEDRO })).toEqual([]);
    expect(await ids(antonio)).toEqual([meu.json().id, outro.json().id]);

    const tirar = (cookie: string, r: typeof meu) =>
      jardim(remover, cookie, { params: { id: r.json().id as string } });
    expect((await tirar(julia, outro)).statusCode).toBe(404);
    expect((await tirar(julia, meu)).statusCode).toBe(204);
    expect((await tirar(carlos, outro)).statusCode).toBe(204);
  });

  it('recusa unidade de outro condomínio, mesmo para o síndico', async () => {
    const r = await jardim(criar, carlos, { corpo: { unidadeId: DO_AURORA, ...dados(3) } });
    expect(r.statusCode).toBe(400);
  });
});

it('a mesma placa com e sem hífen conta como repetida', async () => {
  const corpo = { unidadeId: DA_JULIA, modelo: 'Carro' };
  const r = await jardim('veiculoCriar', julia, { corpo: { ...corpo, placa: 'xyz-1a23' } });
  expect(r.json().placa).toBe('XYZ1A23');
  const repetida = await jardim('veiculoCriar', julia, { corpo: { ...corpo, placa: 'XYZ1A23' } });
  expect(repetida.statusCode).toBe(409);
});
