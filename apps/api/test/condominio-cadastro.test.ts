/** Cadastro, configurações, painel, transição, economia e auditoria (PRD §5.2, §6.1, §16). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import type { NomeRota } from '@kondify/shared/api';
import { EMAIL_CONFIRMADO_ATE } from '../src/servicos/cadastro.js';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

let amb: Ambiente;
let carlos: string;
let marta: string;
let julia: string;

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.carlos);
  await ativarTotp(amb, ID.marta);
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
  marta = await sessaoDe(amb, ID.marta, { doisFatores: true });
  julia = await sessaoDe(amb, ID.julia);
  await db((tx) =>
    tx.insert(schema.tokensSenha).values(
      [ID.carlos, ID.marta].map((usuarioId) => ({
        usuarioId,
        tokenHash: `confirmado:${usuarioId}`,
        usadoEm: amb.relogio.agora(),
        expiraEm: EMAIL_CONFIRMADO_ATE,
      })),
    ),
  );
});
afterAll(async () => {
  await amb.fechar();
});

const jardim = (nome: NomeRota, cookie: string, c: Chamada = {}) =>
  amb.chamar(nome, { cookie, condominio: ID.jardim, ...c });
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);

const NOVO = {
  cnpj: '11.444.777/0001-61',
  razaoSocial: 'Condomínio Teste',
  nomeFantasia: 'Residencial Teste',
  tipo: 'residencial',
  endereco: {
    cep: '01000-000',
    logradouro: 'Rua Fictícia',
    numero: '1',
    bairro: 'Centro',
    cidade: 'São Paulo',
    uf: 'SP',
  },
  diaVencimento: 15,
  confirmouRequisitosAssembleia: true,
};

describe('criar condomínio', () => {
  it('exige 2FA; o criador vira síndico, com o plano de contas padrão e o CNPJ único', async () => {
    const sem2fa = await amb.chamar('condominioCriar', { cookie: julia, corpo: NOVO });
    expect(sem2fa.json().codigo).toBe('2fa_obrigatorio');

    const r = await amb.chamar('condominioCriar', { cookie: carlos, corpo: NOVO });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ cnpj: '11444777000161', statusAssinatura: 'piloto' });
    expect(r.json().configuracoes.cobranca).toMatchObject({
      diaVencimento: 15,
      multaPontosBase: 200,
    });
    const condominio = r.json().id as string;
    const obtido = await amb.chamar('condominioObter', { cookie: carlos, condominio });
    expect(obtido.json()).toEqual(r.json());
    const contas = await db((tx) =>
      tx.select().from(schema.planoContas).where(eq(schema.planoContas.condominioId, condominio)),
    );
    const pai = contas.find((c) => c.codigo === '2')!;
    expect(contas.find((c) => c.codigo === '2.10')!.paiId).toBe(pai.id);

    const total = () => db((tx) => tx.select().from(schema.membros)).then((l) => l.length);
    const antes = await total();
    const repetido = await amb.chamar('condominioCriar', {
      cookie: marta,
      corpo: { ...NOVO, cnpj: '11444777000161' },
    });
    expect(repetido.statusCode).toBe(409);
    expect(repetido.json().erro).toContain('CNPJ');
    expect(await total()).toBe(antes);
  });
});

describe('configurações', () => {
  const salvar = (configuracoes: unknown, cookie = carlos) =>
    jardim('condominioAtualizar', cookie, { corpo: { configuracoes } });

  it('mescla em profundidade, troca listas e valida o resultado', async () => {
    const r = await salvar({ cobranca: { multaPontosBase: 100 }, regua: { dias: [1] } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().configuracoes).toMatchObject({
      cobranca: { multaPontosBase: 100, valorOrdinariaMensal: 800_000, diaVencimento: 10 },
      regua: { ativa: true, dias: [1], canais: ['email', 'push'] },
    });
    const multa = await salvar({ cobranca: { multaPontosBase: 201 }, whatsapp: true });
    expect(multa.statusCode).toBe(400);
    expect(multa.json().campos).toHaveProperty(['configuracoes.cobranca.multaPontosBase']);
    expect((await salvar({ cobranca: null })).statusCode).toBe(400);
    // Sem índice de correção, ligar a opção é recusado.
    const correcao = await salvar({ cobranca: { correcaoMonetaria: true } });
    expect(correcao.statusCode).toBe(400);
    expect(correcao.json().erro).toContain('correção monetária');
    const atual = (await jardim('condominioObter', carlos)).json().configuracoes;
    expect(atual).toMatchObject({ cobranca: { multaPontosBase: 100 }, whatsapp: false });
    // Morador: sem a configuração financeira real, mas sabe se a IA está ligada.
    expect((await salvar({ ia: { ligada: true } })).statusCode).toBe(200);
    const doMorador = (await jardim('condominioObter', julia)).json().configuracoes;
    expect(doMorador).toMatchObject({
      cobranca: { valorOrdinariaMensal: 0, multaPontosBase: 200 },
      ia: { ligada: true },
    });
    await salvar({ ia: { ligada: false } });
    expect((await salvar({ whatsapp: true }, marta)).statusCode).toBe(403);
  });

  it('não aceita __proto__, constructor nem prototype, em nenhum nível', async () => {
    for (const chave of ['__proto__', 'constructor', 'prototype'])
      for (const corpo of [
        `{"configuracoes":{"${chave}":{"poluido":true}}}`,
        `{"configuracoes":{"cobranca":{"${chave}":{"poluido":true}}}}`,
      ]) {
        const r = await amb.app.inject({
          method: 'PATCH',
          url: '/api/condominio',
          headers: {
            cookie: carlos,
            'x-condominio': ID.jardim,
            'x-requested-with': 'kondify',
            'content-type': 'application/json',
          },
          payload: corpo,
        });
        expect(r.body).not.toContain('poluido');
        expect(({} as Record<string, unknown>).poluido).toBeUndefined();
        // O Zod descarta o `__proto__` do primeiro nível antes do merge; o resto é recusado.
        if (chave !== '__proto__' || corpo.includes('cobranca')) expect(r.statusCode).toBe(400);
      }
  });

  it('recusa convenção de outro condomínio ou de outra pasta', async () => {
    const criar = (condominioId: string, pasta: string, n: number) =>
      db(async (tx) => {
        const [a] = await tx
          .insert(schema.arquivos)
          .values({
            condominioId,
            nomeOriginal: 'doc.pdf',
            caminho: `${condominioId}/3f0c7a8e-2b1d-4c5e-9f00-00000000000${n}.pdf`,
            tipoMime: 'application/pdf',
            tamanho: 1,
            sha256: 'x',
          })
          .returning();
        const [d] = await tx
          .insert(schema.documentos)
          .values({
            condominioId,
            titulo: 'Documento',
            pasta,
            visibilidade: 'publica',
            hashSha256: '0'.repeat(64),
            arquivoId: a!.id,
          })
          .returning();
        return d!.id;
      });
    const usar = async (convencaoDocumentoId: string) =>
      (await jardim('condominioAtualizar', carlos, { corpo: { convencaoDocumentoId } })).statusCode;
    expect(await usar(await criar(ID.aurora, 'convencao', 1))).toBe(400);
    expect(await usar(await criar(ID.jardim, 'outros', 2))).toBe(400);
    expect(await usar(await criar(ID.jardim, 'convencao', 3))).toBe(200);
  });
});

describe('painel', () => {
  it('soma saldos, atraso e arrecadação do próprio condomínio e mostra os alertas', async () => {
    await db(async (tx) => {
      await tx.insert(schema.competencias).values({ condominioId: ID.jardim, mes: '2026-10' });
      await tx.insert(schema.itensManutencao).values({
        condominioId: ID.jardim,
        titulo: 'Extintores',
        categoria: 'extintores',
        recorrencia: 'anual',
        proximoVencimento: '2026-12-01',
      });
    });
    const r = await jardim('painelGestao', marta);
    expect(r.statusCode, r.body).toBe(200);
    // Seed: 8 cobranças de 1.100,00, 2 pagas; despesa de 1.800,00. Hoje = 20/11, vencimento 10/11.
    expect(r.json()).toMatchObject({
      saldos: [
        { nome: 'Conta corrente', saldoCentavos: 220_000 - 180_000 },
        { nome: 'Fundo de reserva', saldoCentavos: 0 },
      ],
      inadimplencia: { valorCentavos: 660_000, percentual: 75 },
      arrecadacao: { realizadoCentavos: 220_000, previstoCentavos: 880_000 },
      despesasAAprovar: 0,
      proximasManutencoes: [{ titulo: 'Extintores', vencimento: '2026-12-01' }],
      assembleiasAbertas: 0,
      alertas: [{ tipo: 'mes_aberto' }],
    });
    expect((await jardim('painelGestao', julia)).statusCode).toBe(403);
  });

  it('vencimento em feriado só conta como atraso depois do próximo dia útil', async () => {
    const antes = amb.relogio.agora();
    const atraso = async () => {
      const cookie = await sessaoDe(amb, ID.carlos, { doisFatores: true });
      return (await jardim('painelGestao', cookie)).json().inadimplencia;
    };
    const mudarVencimento = (vencimento: string) =>
      db((tx) =>
        tx
          .update(schema.cobrancas)
          .set({ vencimento })
          .where(
            and(
              eq(schema.cobrancas.condominioId, ID.jardim),
              eq(schema.cobrancas.status, 'registrada'),
            ),
          ),
      );
    // 20/11/2026 (sexta) é feriado: vence na segunda, 23/11, e atrasa a partir de 24/11.
    await mudarVencimento('2026-11-20');
    amb.relogio.definir('2026-11-23T12:00:00-03:00');
    expect((await atraso()).valorCentavos).toBe(0);
    amb.relogio.definir('2026-11-24T12:00:00-03:00');
    expect((await atraso()).valorCentavos).toBe(660_000);
    await mudarVencimento('2026-11-10');
    amb.relogio.definir(antes);
  });
});

describe('transição e economia', () => {
  it('marca e desmarca itens do checklist; recusa item desconhecido', async () => {
    const marcar = (chave: string, feito: boolean) =>
      jardim('transicaoAtualizar', carlos, { corpo: { chave, feito } });
    expect((await marcar('edital', true)).statusCode).toBe(200);
    await marcar('conta', true);
    await marcar('edital', false);
    const t = (await jardim('transicaoObter', carlos)).json();
    const feitos = t.checklist.filter((i: { feito: boolean }) => i.feito);
    expect(feitos).toMatchObject([{ chave: 'conta' }]);
    expect(t.documentosPorBanco.Sicredi.length).toBeGreaterThan(3);
    expect((await marcar('__proto__', true)).statusCode).toBe(400);
  });

  it('compara o custo antigo com o que foi faturado, em meses completos', async () => {
    await jardim('condominioAtualizar', carlos, {
      corpo: { configuracoes: { economia: { custoAdministradoraMensalCentavos: 150_000 } } },
    });
    await db(async (tx) => {
      await tx
        .update(schema.condominios)
        .set({ criadoEm: new Date('2026-08-21T12:00:00-03:00') })
        .where(eq(schema.condominios.id, ID.jardim));
      const [a] = await tx
        .insert(schema.assinaturasSaas)
        .values({ condominioId: ID.jardim, valorCentavos: 30_000 })
        .returning();
      await tx.insert(schema.faturasSaas).values(
        (['paga', 'cancelada'] as const).map((status, i) => ({
          condominioId: ID.jardim,
          assinaturaId: a!.id,
          asaasCobrancaId: `pay_${i}`,
          competencia: '2026-10',
          valorCentavos: 30_000,
          status,
          vencimento: '2026-10-10',
        })),
      );
    });
    expect((await jardim('economiaObter', marta)).json()).toEqual({
      custoAdministradoraMensalCentavos: 150_000,
      custoKondifyMensalCentavos: 30_000,
      meses: 2,
      economiaAcumuladaCentavos: 270_000,
    });
  });
});

describe('auditoria', () => {
  it('pagina do mais novo ao mais antigo, filtra e não mostra a de outro condomínio', async () => {
    const dia = (texto: string, acao: string, condominioId = ID.jardim) => ({
      condominioId,
      usuarioId: ID.marta,
      acao,
      entidade: 'teste',
      em: new Date(texto),
    });
    await db((tx) =>
      tx
        .insert(schema.auditoria)
        .values([
          dia('2026-10-01T23:59:00-03:00', 'a'),
          dia('2026-10-02T00:00:00-03:00', 'b'),
          dia('2026-10-02T23:59:00-03:00', 'c'),
          dia('2026-10-03T00:00:00-03:00', 'd'),
          dia('2026-10-02T12:00:00-03:00', 'alheia', ID.aurora),
        ]),
    );
    const listar = async (query: Record<string, string>) => {
      const r = await jardim('auditoriaListar', marta, { query: { entidade: 'teste', ...query } });
      expect(r.statusCode, r.body).toBe(200);
      return r.json() as { itens: { acao: string; usuarioNome: string }[]; proximoCursor: string };
    };
    const acoes: string[] = [];
    let cursor = '';
    do {
      const p = await listar({ limite: '1', ...(cursor ? { cursor } : {}) });
      acoes.push(...p.itens.map((i) => i.acao));
      cursor = p.proximoCursor;
    } while (cursor && acoes.length < 10);
    expect(acoes).toEqual(['d', 'c', 'b', 'a']);
    const doDia = await listar({ de: '2026-10-02', ate: '2026-10-02', usuarioId: ID.marta });
    expect(doDia.itens.map((i) => i.acao)).toEqual(['c', 'b']);
    expect(doDia.itens[0]!.usuarioNome).toBe('Marta Conselheira');
    expect((await listar({ usuarioId: idFixo('usuario:pedro') })).itens).toEqual([]);
    const ruim = await jardim('auditoriaListar', marta, { query: { de: "2026' or 1=1" } });
    expect(ruim.statusCode).toBe(400);
    expect((await jardim('auditoriaListar', julia)).statusCode).toBe(403);
  });
});
