/** Painel da plataforma (PRD §5.6): resumos, situação, filas, auditoria e acesso de suporte. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import { listarRotas, type NomeRota } from '@kondify/shared/api';
import { configTeste } from '../src/app.js';
import {
  ID,
  UUID_X,
  ativarTotp,
  criarAmbiente,
  sessaoDe,
  type Ambiente,
  type Chamada,
} from './ajuda.js';

const { acessosSuporte, assinaturasSaas, auditoria, condominios, jobs } = schema;
const backupDir = mkdtempSync(join(tmpdir(), 'kondify-super-'));

let amb: Ambiente;
let admin: string;
let carlos: string;

beforeAll(async () => {
  amb = await criarAmbiente({
    rateLimit: false,
    config: configTeste({ versao: 'teste', backupDir }),
    handlers: {
      async meNotificacoes() {
        throw new Error('falha de teste');
      },
    },
  });
  await ativarTotp(amb, ID.super);
  await ativarTotp(amb, ID.carlos);
  admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
});
afterAll(async () => {
  await amb.fechar();
});
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
beforeEach(async () => {
  await db(async (tx) => {
    for (const t of [jobs, assinaturasSaas, acessosSuporte]) await tx.delete(t);
    await tx.update(condominios).set({ statusAssinatura: 'piloto', pilotoAte: '2027-02-28' });
  });
});

const chamar = (nome: NomeRota, c: Chamada = {}) => amb.chamar(nome, { cookie: admin, ...c });
const doJardim = { params: { id: ID.jardim } };
const situar = (status: string) =>
  chamar('superStatus', { ...doJardim, corpo: { status, motivo: 'Teste' } });
const pilotar = (pilotoAte: string | null) =>
  chamar('superPiloto', { ...doJardim, corpo: { pilotoAte, motivo: 'Teste' } });
const novoJob = (dados: Partial<typeof jobs.$inferInsert> & { tipo: string }) =>
  db((tx) =>
    tx
      .insert(jobs)
      .values({ status: 'morto', tentativas: 8, ...dados })
      .returning(),
  ).then((l) => l[0]!);
const vincular = () =>
  db((tx) =>
    tx.insert(assinaturasSaas).values({ condominioId: ID.jardim, asaasAssinaturaId: 'sub_1' }),
  );

describe('acesso', () => {
  it('só superadmin com 2FA, e mudar a situação pede reautenticação', async () => {
    const rotas = listarRotas().filter((r) => r.caminho.startsWith('/super'));
    expect(rotas.length).toBeGreaterThanOrEqual(10);
    for (const r of rotas) {
      const c = r.params
        ? { params: { id: ID.jardim, precoId: UUID_X, modelo: 'boas_vindas' } }
        : {};
      expect((await chamar(r.nome, { ...c, cookie: carlos })).statusCode, r.nome).toBe(403);
    }
    const semReautenticar = await sessaoDe(amb, ID.super, { doisFatores: true });
    const r = await chamar('superStatus', {
      ...doJardim,
      cookie: semReautenticar,
      corpo: { status: 'suspensa', motivo: 'x' },
    });
    expect(r.json().codigo).toBe('reautenticar');
  });
});

describe('condomínios', () => {
  it('lista, busca sem curinga, filtra e pagina', async () => {
    const listar = async (query: Record<string, string> = {}) =>
      (await chamar('superCondominios', { query })).json();
    expect((await listar()).itens).toHaveLength(2);
    const [jardim] = (await listar({ busca: 'JARDIM' })).itens;
    expect(jardim).toMatchObject({ id: ID.jardim, unidades: 8, statusAssinatura: 'piloto' });
    expect((await listar({ busca: jardim.cnpj })).itens).toHaveLength(1);
    for (const busca of ['%', '_', "' or 1=1"])
      expect((await listar({ busca })).itens, busca).toEqual([]);
    expect((await listar({ status: 'suspensa' })).itens).toEqual([]);
    const p1 = await listar({ limite: '1' });
    const p2 = await listar({ limite: '1', cursor: p1.proximoCursor });
    expect(new Set([p1.itens[0].id, p2.itens[0].id]).size).toBe(2);
    expect(p2.proximoCursor).toBeNull();
    const nada = await chamar('superCondominio', { params: { id: UUID_X } });
    expect(nada.statusCode).toBe(404);
  });

  it('muda o piloto e a situação, com motivo e antes/depois na auditoria', async () => {
    expect((await situar('suspensa')).json().statusAssinatura).toBe('suspensa');
    const ontem = somarDias(diaEmSaoPaulo(amb.relogio.agora()), -1);
    expect((await pilotar(ontem)).json()).toMatchObject({
      statusAssinatura: 'suspensa',
      pilotoAte: ontem,
    });
    expect((await pilotar('2027-03-31')).json()).toMatchObject({
      statusAssinatura: 'piloto',
      pilotoAte: '2027-03-31',
    });
    const [a] = await db((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.acao, 'super.situacao')),
    );
    expect(a).toMatchObject({
      usuarioId: ID.super,
      condominioId: ID.jardim,
      antes: { status: 'piloto' },
      depois: { status: 'suspensa', motivo: 'Teste' },
    });
  });

  it('piloto com assinatura ou pedido no Asaas é recusado: ela continuaria cobrando', async () => {
    const pedido = { condominioId: ID.jardim, chaveUnica: `saas.contratar:${ID.jardim}` };
    for (const dados of [
      { status: 'pendente', payload: { forma: 'pix' } },
      { status: 'morto', payload: { criacaoIniciada: true } },
    ]) {
      await db((tx) => tx.delete(jobs));
      await novoJob({ tipo: 'saas.contratar', ...pedido, ...dados });
      expect((await pilotar('2027-03-31')).statusCode).toBe(409);
    }
    await db((tx) => tx.delete(jobs));
    await vincular();
    expect((await pilotar(null)).statusCode).toBe(409);
    expect((await situar('piloto')).statusCode).toBe(409);
    expect((await situar('ativa')).statusCode).toBe(200);
  });

  it('cancelar pede a remoção no Asaas uma vez e trava outras mudanças até terminar', async () => {
    await vincular();
    const rs = await Promise.all([situar('cancelada'), situar('cancelada')]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const cancelamentos = () =>
      db((tx) => tx.select().from(jobs).where(eq(jobs.tipo, 'saas.cancelar')));
    const [j, ...resto] = await cancelamentos();
    expect(resto).toEqual([]);
    expect(j!.payload).not.toEqual({});
    expect((await situar('ativa')).statusCode).toBe(409);

    // Falhou de vez: continua travado, aparece no dead-letter e pode ser reprocessado.
    await db((tx) =>
      tx
        .update(jobs)
        .set({ status: 'morto', ultimoErro: 'Asaas 500' })
        .where(eq(jobs.tipo, 'saas.cancelar')),
    );
    expect((await situar('ativa')).statusCode).toBe(409);
    const mortos = (await chamar('superJobs')).json().itens;
    expect(mortos).toMatchObject([{ tipo: 'saas.cancelar', ultimoErro: 'Asaas 500' }]);
    const r = await chamar('superJobReprocessar', { params: { id: j!.id } });
    expect(r.json().status).toBe('pendente');
    await db((tx) =>
      tx.update(jobs).set({ status: 'concluido' }).where(eq(jobs.tipo, 'saas.cancelar')),
    );
    expect((await situar('ativa')).statusCode).toBe(200);
  });
});

describe('filas', () => {
  it('(b) a criação de assinatura sem resposta aparece para o superadmin, sem o payload', async () => {
    await novoJob({
      tipo: 'saas.contratar',
      condominioId: ID.jardim,
      payload: { criacaoIniciada: true, usuarioId: ID.carlos },
      ultimoErro: 'criação sem resposta: a assinatura ainda não aparece no Asaas',
    });
    const r = await chamar('superJobs');
    expect(r.json().itens[0].ultimoErro).toContain('sem resposta');
    expect(r.body).not.toMatch(/criacaoIniciada|payload|usuarioId/);
  });

  it('reprocessa mantendo payload e envioIniciado, e zera as tentativas', async () => {
    const payload = {
      para: 'ana@kondify.test',
      texto: 'link-secreto',
      envioIniciado: 'velomail',
    };
    const j = await novoJob({ tipo: 'email.enviar', payload });
    await novoJob({ tipo: 'email.enviar', payload, status: 'pendente' });
    const lista = await chamar('superJobs');
    expect(lista.json().itens).toHaveLength(1);
    const r = await chamar('superJobReprocessar', { params: { id: j.id } });
    expect(r.json()).toMatchObject({ id: j.id, status: 'pendente', tentativas: 0 });
    for (const corpo of [lista.body, r.body])
      expect(corpo).not.toMatch(/ana@|link-secreto|envioIniciado/);
    const [depois] = await db((tx) => tx.select().from(jobs).where(eq(jobs.id, j.id)));
    expect(depois!.payload).toEqual(payload);
    const [a] = await db((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.acao, 'super.job_reprocessado')),
    );
    expect(JSON.stringify(a)).not.toMatch(/ana@|link-secreto/);
  });

  it('recusa payload vazio, job que não está no dead-letter e id desconhecido', async () => {
    const vazio = await novoJob({ tipo: 'email.enviar', payload: {} });
    const rodando = await novoJob({ tipo: 'x', payload: { a: 1 }, status: 'executando' });
    for (const id of [vazio.id, rodando.id])
      expect((await chamar('superJobReprocessar', { params: { id } })).statusCode).toBe(409);
    const nada = await chamar('superJobReprocessar', { params: { id: UUID_X } });
    expect(nada.statusCode).toBe(404);
    const [v] = await db((tx) => tx.select().from(jobs).where(eq(jobs.id, vazio.id)));
    expect(v).toMatchObject({ status: 'morto', tentativas: 8 });
  });
});

describe('saúde, métricas e auditoria', () => {
  it('mostra fila, backup e erros pelo modelo da rota', async () => {
    await novoJob({ tipo: 'x', payload: { a: 1 } });
    expect((await chamar('superSaude')).json()).toMatchObject({
      versao: 'teste',
      ultimoBackup: null,
      backupAtrasado: true,
      fila: { morto: 1 },
      conexoesComErro: 0,
    });
    const agora = amb.relogio.agora().toISOString();
    writeFileSync(join(backupDir, 'ULTIMO_BACKUP'), `${agora} arquivo.age\n`);
    expect((await chamar('meNotificacoes', { query: { segredo: 'x' } })).statusCode).toBe(500);
    const r = await chamar('superSaude');
    expect(r.json()).toMatchObject({
      ultimoBackup: agora,
      backupAtrasado: false,
      errosPorRota: [{ rota: '/api/me/notificacoes', erros: 1 }],
    });
    expect(r.body).not.toContain('segredo');
    // A14: cada parte com situação; sem sinal do worker, ele é falha e o e-mail fica sem informação.
    const itens = Object.fromEntries(
      r.json().itens.map((i: { chave: string; situacao: string }) => [i.chave, i.situacao]),
    );
    expect(itens).toMatchObject({
      api: expect.stringMatching(/^(ok|atencao)$/),
      banco: 'ok',
      worker: 'falha',
      email: 'sem_informacao',
      push: 'sem_informacao',
      backup: 'atencao',
      copia_externa: 'atencao',
    });
    for (const i of r.json().itens) expect(i.lidoEm).toBeTruthy();
  });

  it('cópia fora da VPS: em dia, atrasada e parada pelo recibo do copia-externa.sh', async () => {
    const copia = async (horasAtras: number, resto = 'arquivos=4 decifra=ok') => {
      const quando = new Date(amb.relogio.agora().getTime() - horasAtras * 3_600_000);
      writeFileSync(join(backupDir, 'ULTIMA_COPIA_EXTERNA'), `${quando.toISOString()} ${resto}\n`);
      const itens = (await chamar('superSaude')).json().itens as {
        chave: string;
        situacao: string;
        detalhe: string;
        acao: string | null;
      }[];
      return itens.find((i) => i.chave === 'copia_externa')!;
    };
    try {
      expect(await copia(3)).toMatchObject({
        situacao: 'ok',
        detalhe: expect.stringContaining('Arquivos: 4. Abre com a chave: sim.'),
        acao: null,
      });
      expect((await copia(10, 'arquivos=4 decifra=nao_testado')).detalhe).toContain(
        'Abre com a chave: não testado.',
      );
      expect(await copia(60)).toMatchObject({
        situacao: 'atencao',
        acao: expect.stringContaining('copia-externa.sh'),
      });
      expect((await copia(24 * 9)).situacao).toBe('falha');
    } finally {
      rmSync(join(backupDir, 'ULTIMA_COPIA_EXTERNA'), { force: true });
    }
  });

  it('jobs filtrados por situação e tipo, sem payload', async () => {
    await novoJob({ tipo: 'email.enviar', status: 'falhou', payload: { para: 'x@y.z' } });
    await novoJob({ tipo: 'saas.sincronizar', status: 'falhou', payload: { a: 1 } });
    const r = await chamar('superJobs', { query: { status: 'falhou', tipo: 'email.enviar' } });
    expect(r.json().itens).toHaveLength(1);
    expect(r.body).not.toContain('x@y.z');
  });

  it('as métricas são só contagens', async () => {
    const m = (await chamar('superMetricas')).json();
    expect(m).toMatchObject({ condominiosAtivos: 2 });
    for (const v of Object.values(m)) expect(Number.isInteger(v)).toBe(true);
    await situar('suspensa');
    expect((await chamar('superMetricas')).json().condominiosAtivos).toBe(1);
  });

  it('a auditoria não mostra a dos condomínios nem os dados das pessoas', async () => {
    const em = amb.relogio.agora();
    const linha = (acao: string, condominioId: string | null) => ({
      acao,
      condominioId,
      entidade: 'teste',
      depois: { dado: `detalhe-${acao}` },
      em,
    });
    await db((tx) =>
      tx
        .insert(auditoria)
        .values([
          linha('lancamento.criado', ID.jardim),
          linha('conta.atualizada', null),
          linha('saas.situacao', ID.jardim),
        ]),
    );
    const r = await chamar('superAuditoria', { query: { entidade: 'teste' } });
    expect(
      r
        .json()
        .itens.map((i: { acao: string }) => i.acao)
        .sort(),
    ).toEqual(['conta.atualizada', 'saas.situacao']);
    expect(r.body).toContain('detalhe-saas.situacao');
    expect(r.body).not.toMatch(/detalhe-(lancamento|conta)/);
    const p1 = (await chamar('superAuditoria', { query: { limite: '1' } })).json();
    const p2 = await chamar('superAuditoria', {
      query: { limite: '1', cursor: p1.proximoCursor },
    });
    expect(p2.json().itens[0].id).not.toBe(p1.itens[0].id);
    const ruim = await chamar('superAuditoria', { query: { de: 'ontem' } });
    expect(ruim.statusCode).toBe(400);
  });
});

describe('acesso de suporte', () => {
  const conceder = (horas: number, condominioId = ID.jardim) =>
    db((tx) =>
      tx
        .insert(acessosSuporte)
        .values({
          condominioId,
          concedidoPor: ID.carlos,
          motivo: 'Ajuda',
          expiraEm: new Date(amb.relogio.agora().getTime() + horas * 3_600_000),
        })
        .returning(),
    ).then((l) => l[0]!);
  const abrir = (condominio = ID.jardim, nome: NomeRota = 'painelGestao') =>
    chamar(nome, { condominio });

  it('abre só com acesso vigente, só daquele condomínio e só para ler', async () => {
    expect((await abrir()).json().codigo).toBe('condominio_invalido');
    const a = await conceder(1);
    expect((await chamar('superAcessosSuporte')).json().itens).toMatchObject([
      { id: a.id, motivo: 'Ajuda' },
    ]);
    expect((await abrir()).statusCode).toBe(200);
    expect((await abrir(ID.aurora)).statusCode).toBe(403);
    const escrita = await chamar('blocoCriar', {
      condominio: ID.jardim,
      corpo: { nome: 'Invadido' },
    });
    expect(escrita.statusCode).toBe(403);
    expect((await abrir(ID.jardim, 'conexoesListar')).statusCode).toBe(403);
    const leituras = await db((tx) =>
      tx
        .select()
        .from(auditoria)
        .where(and(like(auditoria.acao, 'suporte.%'), eq(auditoria.condominioId, ID.jardim))),
    );
    expect(leituras).toMatchObject([{ usuarioId: ID.super, entidadeId: a.id }]);

    // Vence no instante exato.
    amb.relogio.definir(a.expiraEm);
    expect((await abrir()).statusCode).toBe(403);
    expect((await chamar('superAcessosSuporte')).json().itens).toEqual([]);
  });

  it('revogado, fecha na hora', async () => {
    const a = await conceder(10);
    expect((await abrir()).statusCode).toBe(200);
    await db((tx) =>
      tx
        .update(acessosSuporte)
        .set({ revogadoEm: amb.relogio.agora() })
        .where(eq(acessosSuporte.id, a.id)),
    );
    expect((await abrir()).statusCode).toBe(403);
    expect((await chamar('superAcessosSuporte')).json().itens).toEqual([]);
  });
});
