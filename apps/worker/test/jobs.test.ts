import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { escutar, schema } from '@kondify/db';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { somarDias } from '@kondify/shared';
import { ConfiguracoesCondominio } from '@kondify/shared/api';
import { definirJobs, jobsDoDiaJaVencidos } from '../src/agenda.js';
import { verificarBackup } from '../src/jobs/alertaBackup.js';
import { encerrarItensVencidos } from '../src/jobs/assembleias.js';
import { aplicarRetencao, apagarEmLotes, expirarTokens } from '../src/jobs/limpeza.js';
import { alertarManutencao, marcoDoAlerta } from '../src/jobs/manutencao.js';
import { executarRegua, textoRegua } from '../src/jobs/regua.js';
import type { Notificacao } from '../src/notificacoes.js';
import { AGORA, criarLog, depois, inserirJob, semCanais } from './apoio.js';

const s = schema;
const HORA = 3_600_000;
const DIA = 24 * HORA;

let b: BancoTeste;
let jardim: string;
let aurora: string;
const ids: Record<string, string> = {};
/** Unidades por "condomínio:número" do morador do seed. */
const unidade: Record<string, string> = {};

beforeAll(async () => {
  b = await criarBancoTeste({ seed: true });
  for (const c of await b.db.select().from(s.condominios)) {
    if (c.nomeFantasia.includes('Jardim')) jardim = c.id;
    else aurora = c.id;
  }
  for (const u of await b.db.select().from(s.usuarios)) ids[u.email.split('@')[0]!] = u.id;
  for (const m of await b.db.select().from(s.membros).where(eq(s.membros.papel, 'morador')))
    for (const [nome, id] of Object.entries(ids))
      if (id === m.usuarioId) unidade[nome] = m.unidadeId!;
});
afterAll(() => b.fechar());

beforeEach(async () => {
  await b.db.delete(s.jobs);
  await b.db.update(s.membros).set({ ativo: true });
  await b.db.update(s.unidades).set({ responsavelFinanceiroId: null });
});

const avisos = async (prefixo: string) =>
  (
    await b.db
      .select()
      .from(s.jobs)
      .where(like(s.jobs.chaveUnica, `${prefixo}%`))
  ).map((j) => ({
    ...(j.payload as Notificacao & Record<string, unknown>),
    condominioId: j.condominioId,
    chave: j.chaveUnica,
  }));

describe('régua de cobrança (PRD §7.5)', () => {
  // No seed, todas as cobranças vencem em 10/11/2026; as das 2 primeiras unidades estão pagas.
  const em = (passo: number) => new Date(`${somarDias('2026-11-10', passo)}T12:00:00Z`);
  const rodar = (passo: number) => executarRegua(b.db, criarLog(), em(passo));

  it('avisa só o proprietário com cobrança aberta, uma vez por dia, mesmo com dois workers', async () => {
    expect(await Promise.all([rodar(3), rodar(3)])).toEqual([true, true]);
    await rodar(3);
    const lista = await avisos('regua:');
    // Marta, Carlos e Lucas pagaram; Pedro é inquilino.
    expect(lista).toHaveLength(1);
    expect(lista[0]).toMatchObject({
      usuarioId: ids.julia,
      condominioId: jardim,
      categoria: 'cobranca',
      canais: ['email', 'push'],
      validoAteDia: '2026-11-13',
      chave: `regua:${ids.julia}:2026-11-13`,
    });
    await rodar(4);
    expect(await avisos('regua:')).toHaveLength(1);
  });

  it('push e WhatsApp levam texto neutro, sem valor, unidade ou atraso', async () => {
    await rodar(30);
    const [a] = await avisos('regua:');
    expect(`${a!.titulo} ${a!.corpo}`).not.toMatch(/R\$|\d|unidade|atraso|aberto|cobran|débito/i);
    expect(a!.corpoEmail).toContain('R$');
  });

  it('o responsável financeiro ativo recebe no lugar do proprietário; o inativo, não', async () => {
    const responsavel = (nome: string) =>
      b.db
        .update(s.unidades)
        .set({ responsavelFinanceiroId: ids[nome]! })
        .where(eq(s.unidades.id, unidade.julia!));
    const quem = async () => (await avisos('regua:')).map((a) => a.usuarioId);
    await responsavel('pedro');
    await rodar(3);
    expect(await quem()).toEqual([ids.pedro]);
    await b.db.delete(s.jobs);
    // De outro condomínio: não é membro deste.
    await responsavel('lucas');
    await rodar(3);
    expect(await quem()).toEqual([ids.julia]);
    await b.db.delete(s.jobs);
    await b.db.update(s.membros).set({ ativo: false }).where(eq(s.membros.usuarioId, ids.julia!));
    await rodar(3);
    expect(await quem()).toEqual([]);
  });

  it('com dois condomínios no mesmo dia, sai um aviso só: o do atraso maior', async () => {
    for (const id of [unidade.julia!, unidade.lucas!])
      await b.db
        .update(s.unidades)
        .set({ responsavelFinanceiroId: ids.carlos! })
        .where(eq(s.unidades.id, id));
    const doLucas = eq(s.cobrancas.unidadeId, unidade.lucas!);
    const [antes] = await b.db.select().from(s.cobrancas).where(doLucas);
    await b.db
      .update(s.cobrancas)
      .set({ status: 'vencida', vencimento: '2026-10-14' })
      .where(doLucas);
    await b.db
      .update(s.condominios)
      .set({ configuracoes: { regua: { ativa: true, dias: [30], canais: ['email'] } } })
      .where(eq(s.condominios.id, aurora));
    await rodar(3);
    expect(await avisos('regua:')).toMatchObject([
      { usuarioId: ids.carlos, condominioId: aurora, canais: ['email'] },
    ]);
    await b.db.update(s.cobrancas).set(antes!).where(doLucas);
  });

  it('ignora régua desligada, acordo, cessão, cobrança paga e cancelada', async () => {
    const daJulia = eq(s.cobrancas.unidadeId, unidade.julia!);
    const [antes] = await b.db.select().from(s.cobrancas).where(daJulia);
    for (const status of ['paga', 'paga_em_atraso', 'em_acordo', 'cancelada', 'rascunho']) {
      await b.db.update(s.cobrancas).set({ status }).where(daJulia);
      await rodar(3);
    }
    await b.db.update(s.cobrancas).set({ status: 'vencida', cedida: true }).where(daJulia);
    await rodar(3);
    await b.db.update(s.cobrancas).set(antes!).where(daJulia);
    const doJardim = eq(s.condominios.id, jardim);
    const [cond] = await b.db.select().from(s.condominios).where(doJardim);
    await b.db
      .update(s.condominios)
      .set({ configuracoes: { regua: { ativa: false, dias: [3], canais: ['email'] } } })
      .where(doJardim);
    await rodar(3);
    expect(await avisos('regua:')).toEqual([]);
    // Configuração inválida: falha só neste condomínio e o job diz que falhou.
    const log = criarLog();
    await b.db
      .update(s.condominios)
      .set({ configuracoes: { regua: 1 } })
      .where(doJardim);
    expect(await executarRegua(b.db, log, em(3))).toBe(false);
    expect(log.linhas.join()).toContain(jardim);
    await b.db.update(s.condominios).set(cond!).where(doJardim);
  });

  it('segunda via: conta do vencimento original e mostra o devido pela dívida original', async () => {
    const daJulia = eq(s.cobrancas.unidadeId, unidade.julia!);
    const [original] = await b.db.select().from(s.cobrancas).where(daJulia);
    // 110.000 com 1% de encargos já cobrados na segunda via, que vence em 20/11.
    await b.db.update(s.cobrancas).set({ status: 'cancelada' }).where(daJulia);
    const [nova] = await b.db
      .insert(s.cobrancas)
      .values({
        condominioId: jardim,
        unidadeId: unidade.julia!,
        competencia: original!.competencia,
        vencimento: '2026-11-20',
        valorCentavos: 111_100,
        status: 'emitida',
      })
      .returning();
    await b.db.insert(s.cobrancaItens).values([
      {
        condominioId: jardim,
        cobrancaId: nova!.id,
        tipo: 'ordinaria',
        descricao: 'Taxa',
        valorCentavos: 110_000,
      },
      {
        condominioId: jardim,
        cobrancaId: nova!.id,
        tipo: 'encargos',
        descricao: 'Encargos',
        valorCentavos: 1_100,
        referenciaId: original!.id,
      },
    ]);
    try {
      // 30 dias do vencimento original (10/11), não 20 da segunda via.
      await rodar(30);
      const [a] = await avisos('regua:');
      expect(a!.usuarioId).toBe(ids.julia);
      expect(a!.corpoEmail).toContain('vencimento em 10/11/2026');
      // 110.000 + 2% de multa + 1% de juros em 30 dias, sem multa sobre a multa.
      expect(a!.corpoEmail).toMatch(/R\$\s1\.133,00/);
    } finally {
      await b.db.delete(s.cobrancas).where(eq(s.cobrancas.id, nova!.id));
      await b.db.update(s.cobrancas).set(original!).where(eq(s.cobrancas.id, original!.id));
    }
  });

  it('textos de cada etapa', () => {
    const { cobranca } = ConfiguracoesCondominio.parse({});
    const texto = (vencimento: string, hoje: string, passo: number, c = cobranca) =>
      textoRegua(
        'Jardim',
        [{ unidade: '201', vencimento, valorAtualizadoCentavos: 103_000, passo }],
        hoje,
        c,
      );
    expect(texto('2026-11-10', '2026-11-10', 0)).toContain('Lembrete');
    // 14/11/2026 é sábado e 15/11, feriado no domingo: até segunda ainda não há atraso.
    expect(texto('2026-11-14', '2026-11-16', 2)).toContain('Lembrete');
    expect(texto('2026-11-14', '2026-11-17', 3)).toContain('Não identificamos o pagamento');
    // 2% de multa + 1% de juros em 30 dias.
    const formal = texto('2026-11-10', '2026-12-10', 30);
    expect(formal).toMatch(/Aviso formal.*R\$\s1\.030,00/);
    expect(formal).not.toContain('acordo');
    expect(texto('2026-11-10', '2027-01-09', 60)).toContain('acordo de parcelamento');
    const comCorrecao = texto('2026-11-10', '2026-12-10', 30, {
      ...cobranca,
      correcaoMonetaria: true,
    });
    expect(comCorrecao).toContain('O valor atualizado está no Kondify.');
    expect(comCorrecao).not.toContain('R$');
  });
});

describe('alertas de manutenção e contratos', () => {
  it('escolhe o marco', () => {
    expect([31, 30, 29, 16, 15, 8, 7, 0, -1].map((n) => marcoDoAlerta(n))).toEqual([
      null,
      30,
      30,
      30,
      15,
      15,
      7,
      7,
      null,
    ]);
    expect(marcoDoAlerta(60, 60)).toBe(60);
  });

  it('avisa a operação ativa do condomínio uma vez por marco', async () => {
    const hoje = '2026-11-13';
    const item = (condominioId: string, titulo: string, dias: number, ativo = true) => ({
      condominioId,
      titulo,
      categoria: 'elevador',
      recorrencia: 'anual',
      proximoVencimento: somarDias(hoje, dias),
      ativo,
    });
    await b.db
      .insert(s.itensManutencao)
      .values([
        item(jardim, 'Elevador', 30),
        item(jardim, 'Longe', 31),
        item(jardim, 'Inativo', 7, false),
        item(aurora, 'Bomba', 15),
      ]);
    await b.db.insert(s.contratos).values([
      {
        condominioId: jardim,
        titulo: 'Portaria',
        inicio: hoje,
        fim: somarDias(hoje, 60),
        alertaDiasAntes: 60,
      },
      { condominioId: jardim, titulo: 'Sem fim', inicio: hoje },
    ]);
    const rodar = (dias = 0) => alertarManutencao(b.db, criarLog(), depois(dias * DIA));
    await Promise.all([rodar(), rodar()]);
    const resumo = async () =>
      [...(await avisos('manutencao:')), ...(await avisos('contrato:'))]
        .map((a) => [a.usuarioId, a.condominioId, a.corpo.split(':')[0]])
        .sort((x, y) => x[2]!.localeCompare(y[2]!));
    const esperado = [
      [ids.beatriz, aurora, 'Bomba'],
      [ids.carlos, jardim, 'Elevador'],
      [ids.carlos, jardim, 'Portaria'],
    ];
    expect(await resumo()).toEqual(esperado);
    // No dia seguinte, o mesmo marco não repete e "Longe" entra no marco de 30 dias.
    await rodar(1);
    expect(await resumo()).toEqual([
      esperado[0],
      esperado[1],
      [ids.carlos, jardim, 'Longe'],
      esperado[2],
    ]);
  });
});

describe('encerramento dos itens de assembleia', () => {
  const prazo = depois(-1);

  async function preparar(status = 'em_votacao') {
    const [a] = await b.db
      .insert(s.assembleias)
      .values({
        condominioId: jardim,
        tipo: 'AGE',
        titulo: 'Teste',
        dataHora: AGORA,
        modalidade: 'virtual',
        status,
        encerraEm: prazo,
        requisitosConfirmadosEm: AGORA,
        criadoPor: ids.carlos!,
      })
      .returning();
    const criarItem = async (ordem: number, extra = {}) => {
      const [i] = await b.db
        .insert(s.assembleiaItens)
        .values({
          condominioId: jardim,
          assembleiaId: a!.id,
          ordem,
          titulo: `Item ${ordem}`,
          quorum: 'maioria_simples',
          status: 'aberto',
          ...extra,
        })
        .returning();
      return i!.id;
    };
    return criarItem;
  }
  const ler = async (id: string) =>
    (await b.db.select().from(s.assembleiaItens).where(eq(s.assembleiaItens.id, id)))[0]!;

  it('apura os votos vigentes uma vez só, mesmo com dois workers, e audita', async () => {
    const criarItem = await preparar();
    const id = await criarItem(1);
    const voto = (quem: string, opcao: string, substituidoEm: Date | null = null) => ({
      condominioId: jardim,
      itemId: id,
      unidadeId: unidade[quem]!,
      opcao,
      peso: '0.125000',
      votanteUsuarioId: ids[quem]!,
      comprovante: 'c',
      substituidoEm,
    });
    await b.db
      .insert(s.votos)
      .values([
        voto('julia', 'nao', AGORA),
        voto('julia', 'sim'),
        voto('marta', 'sim'),
        voto('pedro', 'abstencao'),
      ]);
    const avisosSse: string[] = [];
    const parar = await escutar(
      b.db,
      'kondify_assembleia',
      (x) => avisosSse.push(x),
      () => {},
    );
    const rodar = () => encerrarItensVencidos(b.db, criarLog(), AGORA);
    expect(await Promise.all([rodar(), rodar()])).toEqual([true, true]);
    const { assembleiaId } = await ler(id);
    await vi.waitFor(() => expect(avisosSse).toHaveLength(1));
    expect(JSON.parse(avisosSse[0]!)).toEqual({
      condominioId: jardim,
      assembleiaId,
      tipo: 'item',
      id,
    });
    await parar();
    expect(await ler(id)).toMatchObject({
      status: 'encerrado',
      encerradoEm: AGORA,
      resultado: {
        pesoTotalVotante: '0.375000',
        porOpcao: [
          { opcao: 'sim', peso: '0.250000', votos: 2 },
          { opcao: 'nao', peso: '0.000000', votos: 0 },
          { opcao: 'abstencao', peso: '0.125000', votos: 1 },
        ],
        abstencoes: 1,
        quorumAtingido: true,
        aprovado: true,
      },
    });
    const registros = await b.db
      .select()
      .from(s.auditoria)
      .where(and(eq(s.auditoria.entidadeId, id), eq(s.auditoria.condominioId, jardim)));
    expect(registros.map((r) => r.acao)).toEqual(['assembleia.item_encerrado']);
  });

  it('maioria absoluta conta o condomínio inteiro, e 50% exatos não bastam', async () => {
    const criarItem = await preparar();
    const id = await criarItem(1, { quorum: 'maioria_absoluta' });
    const todas = await b.db.select().from(s.unidades).where(eq(s.unidades.condominioId, jardim));
    const votar = (lista: typeof todas, itemId: string, opcao = 'sim') =>
      b.db.insert(s.votos).values(
        lista.map((u) => ({
          condominioId: jardim,
          itemId,
          unidadeId: u.id,
          opcao,
          peso: u.fracaoIdeal,
          votanteUsuarioId: ids.julia!,
          comprovante: 'c',
        })),
      );
    await votar(todas.slice(0, 4), id);
    const cinco = await criarItem(2, { quorum: 'maioria_absoluta' });
    await votar(todas.slice(0, 5), cinco);
    expect(await encerrarItensVencidos(b.db, criarLog(), AGORA)).toBe(true);
    expect((await ler(id)).resultado).toMatchObject({
      pesoTotalVotante: '0.500000',
      quorumAtingido: false,
      aprovado: false,
    });
    expect((await ler(cinco)).resultado).toMatchObject({ aprovado: true });
  });

  it('opções personalizadas: a mais votada precisa do quórum, e empate não elege', async () => {
    const criarItem = await preparar();
    const todas = await b.db.select().from(s.unidades).where(eq(s.unidades.condominioId, jardim));
    const criar = async (ordem: number, escolhas: string[], quorum = 'maioria_simples') => {
      const id = await criarItem(ordem, {
        quorum,
        opcoes: ['Azul', 'Verde', 'Cinza', 'abstencao'],
      });
      await b.db.insert(s.votos).values(
        escolhas.map((opcao, i) => ({
          condominioId: jardim,
          itemId: id,
          unidadeId: todas[i]!.id,
          opcao,
          peso: todas[i]!.fracaoIdeal,
          votanteUsuarioId: ids.julia!,
          comprovante: 'c',
        })),
      );
      return id;
    };
    const eleita = await criar(1, ['Verde', 'Verde', 'Azul', 'abstencao']);
    const empate = await criar(2, ['Verde', 'Azul']);
    const minoria = await criar(3, ['Verde', 'Verde', 'Azul', 'Cinza']);
    const qualificada = await criar(4, ['Verde', 'Verde'], 'dois_tercos');
    const semVotos = await criar(5, ['abstencao']);
    expect(await encerrarItensVencidos(b.db, criarLog(), AGORA)).toBe(true);
    expect((await ler(eleita)).resultado).toMatchObject({
      porOpcao: [
        { opcao: 'Azul', peso: '0.125000', votos: 1 },
        { opcao: 'Verde', peso: '0.250000', votos: 2 },
        { opcao: 'Cinza', peso: '0.000000', votos: 0 },
        { opcao: 'abstencao', peso: '0.125000', votos: 1 },
      ],
      abstencoes: 1,
      aprovado: true,
    });
    for (const id of [empate, minoria, qualificada, semVotos])
      expect(await ler(id)).toMatchObject({ status: 'encerrado', resultado: { aprovado: false } });
  });

  it('sem prazo informado, o item termina 60 dias depois do início', async () => {
    const criarItem = await preparar();
    const id = await criarItem(1);
    await b.db.update(s.assembleias).set({ encerraEm: null });
    await encerrarItensVencidos(b.db, criarLog(), new Date(AGORA.getTime() + 60 * DIA - 1));
    expect((await ler(id)).status).toBe('aberto');
    await encerrarItensVencidos(b.db, criarLog(), new Date(AGORA.getTime() + 60 * DIA));
    expect((await ler(id)).status).toBe('encerrado');
  });

  it('não encerra fora do prazo, em assembleia cancelada, secreto ou com peso mudado', async () => {
    const criarItem = await preparar();
    const futuro = await criarItem(1, { encerraEm: depois(1) });
    const pendente = await criarItem(2, { status: 'pendente' });
    const secreto = await criarItem(3, { secreto: true });
    const pesoMudado = await criarItem(4);
    await b.db.insert(s.votos).values({
      condominioId: jardim,
      itemId: pesoMudado,
      unidadeId: unidade.julia!,
      opcao: 'sim',
      peso: '1.000000',
      votanteUsuarioId: ids.julia!,
      comprovante: 'c',
    });
    const cancelada = await (await preparar('cancelada'))(1);
    const log = criarLog();
    expect(await encerrarItensVencidos(b.db, log, AGORA)).toBe(false);
    expect(log.linhas.join()).toContain('D12');
    for (const id of [futuro, pendente, secreto, pesoMudado, cancelada])
      expect(await ler(id)).toMatchObject({ resultado: null, encerradoEm: null });
    await b.db.update(s.assembleiaItens).set({ status: 'encerrado' });
  });
});

describe('expiração e retenção', () => {
  it('expira convites, visitas, códigos, tokens e sessões, e mantém os válidos', async () => {
    const usuarioId = ids.julia!;
    const convite = (tokenHash: string, expiraEm: Date, status = 'pendente') => ({
      condominioId: jardim,
      nome: 'X',
      papel: 'porteiro',
      tokenHash,
      expiraEm,
      status,
      criadoPor: ids.carlos!,
    });
    await b.db
      .insert(s.convites)
      .values([
        convite('vencido', depois(-1)),
        convite('valido', depois(1)),
        convite('aceito', depois(-1), 'aceito'),
      ]);
    const visita = (nome: string, validoAte: Date, status = 'pre_autorizado') => ({
      condominioId: jardim,
      unidadeId: unidade.julia!,
      nome,
      tipo: 'visitante',
      status,
      validoDe: depois(-DIA),
      validoAte,
      autorizadoPor: usuarioId,
    });
    await b.db
      .insert(s.visitantes)
      .values([
        visita('vencida', depois(-1)),
        visita('valida', depois(1)),
        visita('dentro', depois(-1), 'dentro'),
      ]);
    await b.db.insert(s.tokensSenha).values([
      { usuarioId, tokenHash: 'a', expiraEm: depois(-1) },
      { usuarioId, tokenHash: 'b', expiraEm: depois(1) },
    ]);
    await b.db.insert(s.sessoes).values([
      { usuarioId, tokenHash: 'vencida', expiraEm: depois(-1) },
      { usuarioId, tokenHash: 'revogada', expiraEm: depois(DIA), revogadaEm: depois(-31 * DIA) },
      { usuarioId, tokenHash: 'ativa', expiraEm: depois(DIA) },
    ]);
    await b.db.insert(s.tentativasAcesso).values([
      { chave: 'parada', atualizadoEm: depois(-3 * DIA) },
      { chave: 'bloqueada', atualizadoEm: depois(-3 * DIA), bloqueadoAte: depois(1) },
      { chave: 'recente', atualizadoEm: depois(-DIA) },
    ]);
    expect(await expirarTokens(b.db, AGORA)).toEqual({
      convites: 1,
      convitesCotacao: 0,
      visitantes: 1,
      codigosAssinatura: 0,
      tokensSenha: 1,
      sessoes: 2,
      tentativas: 1,
    });
    const convites = await b.db.select().from(s.convites);
    expect(Object.fromEntries(convites.map((c) => [c.tokenHash, c.status]))).toEqual({
      vencido: 'expirado',
      valido: 'pendente',
      aceito: 'aceito',
    });
    const repetido = await expirarTokens(b.db, AGORA);
    expect(Object.values(repetido).every((n) => n === 0)).toBe(true);
  });

  it('aplica só os prazos do PRD', async () => {
    await b.db.delete(s.auditoria);
    const registro = (acao: string, em: string) => ({ acao, entidade: 'x', em: new Date(em) });
    await b.db
      .insert(s.auditoria)
      .values([
        registro('auth.entrar', '2025-11-12T00:00:00Z'),
        registro('2fa.ativado', '2025-11-14T00:00:00Z'),
        registro('lancamento.criado', '2021-11-12T00:00:00Z'),
        registro('lancamento.estornado', '2021-11-14T00:00:00Z'),
        registro('conta.atualizada', '2024-01-01T00:00:00Z'),
      ]);
    await b.db.insert(s.registrosAcesso).values(
      ['2026-05-12T00:00:00Z', '2026-05-14T00:00:00Z'].map((em) => ({
        usuarioId: ids.julia!,
        ip: '10.0.0.1',
        em: new Date(em),
      })),
    );

    const [conta] = await b.db
      .select()
      .from(s.contasFinanceiras)
      .where(eq(s.contasFinanceiras.condominioId, jardim));
    const [conexao] = await b.db
      .insert(s.conexoesBancarias)
      .values({
        condominioId: jardim,
        contaFinanceiraId: conta!.id,
        provedor: 'simulado',
        credenciaisCifradas: 'x',
        chaveVersao: 1,
        criadoPor: ids.carlos!,
      })
      .returning();
    const antigo = depois(-181 * DIA);
    const evento = (idEvento: string, criadoEm: Date, processadoEm: Date | null = criadoEm) => ({
      condominioId: jardim,
      conexaoId: conexao!.id,
      provedor: 'simulado',
      idEvento,
      payloadResumido: {},
      criadoEm,
      processadoEm,
    });
    const eventos = await b.db
      .insert(s.eventosBancarios)
      .values([
        evento('antigo', antigo),
        evento('recente', depois(-179 * DIA)),
        evento('sem-baixa', antigo, null),
        evento('com-pendencia', antigo),
      ])
      .returning();
    await b.db.insert(s.conciliacaoPendencias).values({
      condominioId: jardim,
      tipo: 'valor_divergente',
      descricao: 'x',
      eventoBancarioId: eventos[3]!.id,
    } as typeof s.conciliacaoPendencias.$inferInsert);
    const asaas = (idEvento: string, criadoEm: Date) => ({
      idEvento,
      evento: 'x',
      payloadResumido: {},
      criadoEm,
      processadoEm: criadoEm,
    });
    await b.db
      .insert(s.webhookAsaasEventos)
      .values([asaas('antigo', antigo), asaas('recente', depois(-179 * DIA))]);
    const status = { tipo: 'bancos.x', atualizadoEm: antigo };
    await inserirJob(b.db, { ...status, status: 'morto' });
    await inserirJob(b.db, { ...status, status: 'pendente' });
    await inserirJob(b.db, { ...status, status: 'morto', atualizadoEm: depois(-179 * DIA) });

    expect(await aplicarRetencao(b.db, AGORA)).toEqual({
      auditoriaAcesso: 1,
      auditoria: 1,
      registrosAcesso: 1,
      eventosBancarios: 1,
      eventosAsaas: 1,
      jobsMortos: 1,
    });
    expect((await b.db.select().from(s.auditoria)).map((a) => a.acao).sort()).toEqual([
      '2fa.ativado',
      'conta.atualizada',
      'lancamento.estornado',
    ]);
    expect((await b.db.select().from(s.eventosBancarios)).map((e) => e.idEvento).sort()).toEqual([
      'com-pendencia',
      'recente',
      'sem-baixa',
    ]);
  });

  it('6 meses no fim do mês nunca apagam antes da hora', async () => {
    await b.db.delete(s.registrosAcesso);
    await b.db.insert(s.registrosAcesso).values(
      ['2027-02-28T11:59:00Z', '2027-02-28T12:01:00Z'].map((em) => ({
        usuarioId: ids.julia!,
        ip: '10.0.0.1',
        em: new Date(em),
      })),
    );
    const r = await aplicarRetencao(b.db, new Date('2027-08-31T12:00:00Z'));
    expect(r.registrosAcesso).toBe(1);
  });

  it('apaga em lotes até acabar', async () => {
    for (let i = 0; i < 5; i++) await inserirJob(b.db, { tipo: 'lote', status: 'morto' });
    await inserirJob(b.db, { tipo: 'outro', status: 'morto' });
    expect(await apagarEmLotes(b.db, s.jobs, eq(s.jobs.tipo, 'lote'), 2)).toBe(5);
    expect(await b.db.select().from(s.jobs)).toHaveLength(1);
  });
});

describe('alerta de backup', () => {
  const verificar = (backupDir: string | undefined, agora = AGORA, log = criarLog()) =>
    verificarBackup(b.db, log, agora, { backupDir, appUrl: 'https://app.test' });
  // A14: o alerta sai como e-mail da plataforma, agrupado por dia.
  const emails = () => b.db.select().from(s.jobs).where(eq(s.jobs.tipo, 'plataforma.email'));

  it('alerta depois de 26 h, sem arquivo ou com data ilegível: um e-mail por dia ao superadmin', async () => {
    const pasta = mkdtempSync(join(tmpdir(), 'kondify-ultimo-'));
    const gravar = (texto: string) => writeFileSync(join(pasta, 'ULTIMO_BACKUP'), texto);
    const linha = (hora: string) => `${hora} /backups/x.dump.age arquivos=ok cifrado=sim\n`;
    expect(await verificar(undefined)).toBe(true);
    gravar(linha('2026-11-12T08:00:00-03:00')); // 26 h exatas
    expect(await verificar(pasta)).toBe(true);
    expect(await emails()).toEqual([]);

    gravar(linha('2026-11-12T07:59:59-03:00'));
    const log = criarLog();
    expect(await verificar(pasta, AGORA, log)).toBe(false);
    expect(await verificar(pasta, depois(HORA))).toBe(false);
    expect((await emails()).map((j) => (j.payload as { para: string }).para)).toEqual([
      'super@kondify.test',
    ]);
    expect(log.linhas.join()).not.toContain('super@');

    gravar('lixo');
    expect(await verificar(pasta, depois(DIA))).toBe(false);
    expect(await verificar(join(pasta, 'nao-existe'), depois(2 * DIA))).toBe(false);
    expect(await emails()).toHaveLength(3);
  });

  it('backup em dia mas sem cifra também alerta (A14)', async () => {
    const pasta = mkdtempSync(join(tmpdir(), 'kondify-ultimo-'));
    writeFileSync(
      join(pasta, 'ULTIMO_BACKUP'),
      `2026-11-13T09:00:00-03:00 /b/diario/x.dump arquivos=ok cifrado=nao`,
    );
    const antes = (await emails()).length;
    expect(await verificar(pasta, depois(5 * DIA))).toBe(false);
    expect((await emails()).length).toBe(antes + 1);
  });
});

describe('agenda ligada aos jobs', () => {
  it('ao subir, recupera só os avisos do dia cujo horário já passou', () => {
    expect(jobsDoDiaJaVencidos(new Date('2026-11-13T10:59:00Z'))).toEqual([]);
    expect(jobsDoDiaJaVencidos(new Date('2026-11-13T11:00:00Z'))).toEqual(['alertas-manutencao']);
    expect(jobsDoDiaJaVencidos(AGORA)).toEqual(['alertas-manutencao', 'regua-cobranca']);
  });

  it('cada job roda de verdade e uma falha vira false, sem dados no log', async () => {
    const log = criarLog();
    const deps = { log, backupScript: '/nao/existe.sh', canais: semCanais, agora: () => AGORA };
    for (const j of definirJobs({ ...deps, db: b.db }))
      if (
        [
          'processar-fila',
          'regua-cobranca',
          'alertas-manutencao',
          'encerrar-assembleias',
          'expirar-tokens',
          'retencao-lgpd',
          'vigilancia',
        ].includes(j.nome)
      )
        expect([j.nome, await j.executar()]).toEqual([j.nome, true]);
    const quebrado = {
      transaction: () => Promise.reject(new Error('senha=segredo')),
    } as never;
    const fila = definirJobs({ ...deps, db: quebrado }).find((j) => j.nome === 'processar-fila')!;
    expect(await fila.executar()).toBe(false);
    expect(log.linhas.at(-1)).toContain('job falhou');
    expect(log.linhas.join()).not.toContain('segredo');
  });
});
