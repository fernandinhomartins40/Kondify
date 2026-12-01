/** Visão geral, clientes e acesso manual do /super (A14). */
import { randomUUID } from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comPlataforma, schema } from '@kondify/db';
import { diaEmSaoPaulo, somarDias } from '@kondify/shared';
import type { NomeRota } from '@kondify/shared/api';
import { ID, ativarTotp, criarAmbiente, sessaoDe, type Ambiente, type Chamada } from './ajuda.js';

const {
  assinaturasSaas,
  auditoria,
  condominios,
  configuracoesPlataforma,
  convites,
  emailsPlataforma,
  faturasSaas,
  jobs,
} = schema;
let amb: Ambiente;
let admin: string;
let carlos: string;
const db = <T>(fn: Parameters<typeof comPlataforma<T>>[1]) => comPlataforma(amb.banco.db, fn);
const chamar = (nome: NomeRota, c: Chamada = {}) => amb.chamar(nome, { cookie: admin, ...c });
const hoje = () => diaEmSaoPaulo(amb.relogio.agora());

beforeAll(async () => {
  amb = await criarAmbiente({ rateLimit: false });
  await ativarTotp(amb, ID.super);
  await ativarTotp(amb, ID.carlos);
  admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
  carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
});
afterAll(() => amb.fechar());
beforeEach(async () => {
  // Dono das tabelas: a plataforma não apaga histórico de e-mail nem configuração.
  await amb.banco.db.transaction(async (tx) => {
    for (const t of [faturasSaas, assinaturasSaas, emailsPlataforma, jobs]) await tx.delete(t);
    await tx.update(condominios).set({
      statusAssinatura: 'piloto',
      pilotoAte: '2027-02-28',
      acessoManual: null,
      acessoManualAte: null,
    });
  });
});

const vincular = (condominioId: string, valorCentavos: number) =>
  db((tx) =>
    tx
      .insert(assinaturasSaas)
      .values({ condominioId, asaasAssinaturaId: `sub_${condominioId.slice(-4)}`, valorCentavos })
      .returning(),
  ).then((l) => l[0]!);
const escrever = (nome = `Bloco ${randomUUID().slice(0, 6)}`) =>
  amb.chamar('blocoCriar', { cookie: carlos, condominio: ID.jardim, corpo: { nome } });
const acesso = (corpo: unknown) => chamar('superAcesso', { params: { id: ID.jardim }, corpo });

describe('visão geral', () => {
  it('receita recorrente com valores conhecidos: sem teste, cortesia nem cancelada', async () => {
    const a = await vincular(ID.jardim, 34_900);
    await vincular(ID.aurora, 20_000);
    await db(async (tx) => {
      await tx
        .update(condominios)
        .set({ statusAssinatura: 'ativa' })
        .where(eq(condominios.id, ID.jardim));
      // Aurora está em teste: fora da receita, mesmo vinculada.
      const v = hoje();
      await tx.insert(faturasSaas).values([
        {
          condominioId: ID.jardim,
          assinaturaId: a.id,
          asaasCobrancaId: 'pay_1',
          competencia: v.slice(0, 7),
          valorCentavos: 34_900,
          vencimento: v,
          status: 'paga',
          pagoEm: amb.relogio.agora(),
        },
        {
          condominioId: ID.jardim,
          assinaturaId: a.id,
          asaasCobrancaId: 'pay_2',
          competencia: v.slice(0, 7),
          valorCentavos: 10_000,
          vencimento: somarDias(v, 5),
          status: 'pendente',
        },
        {
          condominioId: ID.jardim,
          assinaturaId: a.id,
          asaasCobrancaId: 'pay_3',
          competencia: v.slice(0, 7),
          valorCentavos: 5_000,
          vencimento: somarDias(v, -3),
          status: 'vencida',
        },
      ]);
    });
    const r = (await chamar('superVisaoGeral')).json();
    expect(r).toMatchObject({
      receitaRecorrenteCentavos: 34_900,
      clientesPagantes: 1,
      recebidoMesCentavos: 34_900,
      emAbertoCentavos: 10_000,
      vencidoCentavos: 5_000,
      porSituacao: { ativa: 1, piloto: 1 },
    });
    // Cortesia vigente sai da receita.
    await acesso({ acao: 'liberar', ate: null, motivo: 'Parceiro' });
    const r2 = (await chamar('superVisaoGeral')).json();
    expect(r2).toMatchObject({ receitaRecorrenteCentavos: 0, cortesias: 1 });
    expect(r2.alertas.map((x: { link: string }) => x.link)).toContain('/super/saude');
  });
});

describe('clientes', () => {
  it('detalhe sem dados de moradores, finanças ou documentos do condomínio', async () => {
    const r = await chamar('superClienteDetalhe', { params: { id: ID.jardim } });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(
      d.responsaveis.every((x: { papel: string }) => ['sindico', 'subsindico'].includes(x.papel)),
    ).toBe(true);
    expect(d.numeros.moradores).toBeGreaterThan(0);
    const texto = JSON.stringify(d);
    expect(texto).not.toMatch(/lucas@|pedro@|cpf|saldo|lancamento/i);
  });

  it('edita o cadastro com CNPJ válido e único, auditado', async () => {
    const editar = (corpo: unknown) =>
      chamar('superClienteAtualizar', { params: { id: ID.jardim }, corpo });
    expect((await editar({ cnpj: '11111111111111', motivo: 'x' })).statusCode).toBe(400);
    const [aurora] = await db((tx) =>
      tx.select().from(condominios).where(eq(condominios.id, ID.aurora)),
    );
    expect((await editar({ cnpj: aurora!.cnpj, motivo: 'x' })).statusCode).toBe(409);
    const r = await editar({ nomeFantasia: 'Jardim Novo', motivo: 'Pedido do síndico' });
    expect(r.json().nomeFantasia).toBe('Jardim Novo');
    const [a] = await db((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.acao, 'super.cadastro_alterado')),
    );
    expect(a!.depois).toMatchObject({ nomeFantasia: 'Jardim Novo', motivo: 'Pedido do síndico' });
  });

  it('CSV protegido contra injeção de fórmula', async () => {
    await db((tx) =>
      tx
        .update(condominios)
        .set({ nomeFantasia: '=HYPERLINK("x")' })
        .where(eq(condominios.id, ID.aurora)),
    );
    const r = (await chamar('superClientesCsv')).json();
    expect(r.nome).toMatch(/^clientes-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(r.conteudo).toContain(`"'=HYPERLINK(""x"")"`);
    expect(r.conteudo).not.toMatch(/(^|;)"=/m);
  });

  it('cadastra o cliente e convida o síndico uma vez só, sem senha', async () => {
    await db((tx) =>
      tx.insert(configuracoesPlataforma).values({
        precoBaseCentavos: 4990,
        precoPorUnidadeCentavos: 150,
        diasTeste: 30,
        diasTolerancia: 15,
        vigenteDesde: new Date('2026-01-01T00:00:00Z'),
        motivo: 'teste',
        criadoPor: ID.super,
      }),
    );
    const corpo = {
      cnpj: '45.997.418/0001-53',
      razaoSocial: 'Condomínio Novo Ltda',
      nomeFantasia: 'Residencial Novo',
      tipo: 'residencial',
      endereco: {
        cep: '01001-000',
        logradouro: 'Praça da Sé',
        numero: '1',
        bairro: 'Sé',
        cidade: 'São Paulo',
        uf: 'SP',
      },
      diaVencimento: 10,
      sindico: { nome: 'Síndica Nova', email: 'sindica.nova@exemplo.com' },
      motivo: 'Venda direta',
      chave: randomUUID(),
    };
    const [a, b] = await Promise.all([
      chamar('superClienteCriar', { corpo }),
      chamar('superClienteCriar', { corpo }),
    ]);
    expect(a.statusCode, a.body).toBe(200);
    expect(b.json().id).toBe(a.json().id);
    expect(a.json()).toMatchObject({
      statusAssinatura: 'piloto',
      pilotoAte: somarDias(hoje(), 30),
    });
    const cs = await db((tx) =>
      tx.select().from(convites).where(eq(convites.condominioId, a.json().id)),
    );
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ papel: 'sindico', email: 'sindica.nova@exemplo.com' });
    const emails = await db((tx) =>
      tx.select().from(jobs).where(eq(jobs.condominioId, a.json().id)),
    );
    expect(emails.filter((j) => j.tipo === 'email.enviar')).toHaveLength(1);
    // Outra chave com o mesmo CNPJ: recusa, nada duplica.
    const c = await chamar('superClienteCriar', { corpo: { ...corpo, chave: randomUUID() } });
    expect(c.statusCode).toBe(409);
    await amb.banco.db.delete(configuracoesPlataforma);
  });
});

describe('acesso manual', () => {
  it('bloqueio manual vence tudo, mas leitura e regularização continuam', async () => {
    await db((tx) => tx.update(condominios).set({ statusAssinatura: 'ativa' }));
    expect((await escrever()).statusCode).toBe(200);
    expect((await acesso({ acao: 'bloquear', motivo: 'Fraude' })).json()).toMatchObject({
      escrita: false,
      motivoAcesso: 'bloqueio_manual',
    });
    expect((await escrever()).statusCode).toBe(402);
    // Leitura e a assinatura (livre de assinatura) continuam.
    expect(
      (await amb.chamar('assinaturaPlano', { cookie: carlos, condominio: ID.jardim })).statusCode,
    ).not.toBe(402);
    expect(
      (await amb.chamar('blocosListar', { cookie: carlos, condominio: ID.jardim })).statusCode,
    ).toBe(200);
    expect((await acesso({ acao: 'regra_normal', motivo: 'Resolvido' })).json().escrita).toBe(true);
    expect((await escrever()).statusCode).toBe(200);
  });

  it('liberação manual vence a falta de pagamento e acaba sozinha no dia seguinte', async () => {
    await db((tx) => tx.update(condominios).set({ statusAssinatura: 'suspensa' }));
    expect((await escrever()).statusCode).toBe(402);
    const ate = somarDias(hoje(), 2);
    expect(
      (await acesso({ acao: 'liberar', ate: somarDias(hoje(), -1), motivo: 'x' })).statusCode,
    ).toBe(400);
    const r = await acesso({ acao: 'liberar', ate, motivo: 'Cortesia de 2 dias' });
    expect(r.json()).toMatchObject({
      escrita: true,
      motivoAcesso: 'liberacao_manual',
      acessoManualAte: ate,
    });
    expect((await escrever()).statusCode).toBe(200);
    // E-mail ao síndico, uma vez.
    const e = await db((tx) =>
      tx.select().from(emailsPlataforma).where(like(emailsPlataforma.tipo, 'liberacao_concedida')),
    );
    expect(e).toHaveLength(1);
    // A sessão de gestão expira com 12 h sem uso: uma nova a cada salto do relógio.
    const andar = async (dias: number) => {
      amb.relogio.avancar(dias * 24 * 60 * 60_000);
      carlos = await sessaoDe(amb, ID.carlos, { doisFatores: true });
      admin = await sessaoDe(amb, ID.super, { doisFatores: true, reautenticado: true });
    };
    await andar(2);
    expect((await escrever()).statusCode).toBe(200);
    await andar(1);
    expect((await escrever()).statusCode).toBe(402);
    await andar(-3);
    // Lista filtrada por acesso.
    const l = await chamar('superCondominios', { query: { acesso: 'liberado' } });
    expect(l.json().itens.map((x: { id: string }) => x.id)).toEqual([ID.jardim]);
    const lim = await chamar('superCondominios', { query: { acesso: 'limitado' } });
    // Aurora também está suspensa, mas sem liberação: só ela é limitada.
    const limitados = lim.json().itens.map((x: { id: string }) => x.id);
    expect(limitados).toContain(ID.aurora);
    expect(limitados).not.toContain(ID.jardim);
  });
});
