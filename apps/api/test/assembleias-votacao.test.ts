/** Votação, elegibilidade, prazos, concorrência, sigilo e apuração (PRD §9.3, D12). */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { rotasDeCondominio } from '@kondify/shared/api';
import { apurarOpcoes } from '../src/servicos/assembleiasApuracao.js';
import { ID, UUID_X, sessaoDe } from './ajuda.js';
import {
  A101,
  A102,
  A201,
  A202,
  AURORA_11,
  criarAssembleias,
  type Teste,
} from './assembleias-ajuda.js';

const s = schema;
let t: Teste;
beforeAll(async () => {
  t = await criarAssembleias();
});
afterAll(() => t.amb.fechar());

const votosDe = (itemId: string) =>
  t.noJardim((tx) => tx.select().from(s.votos).where(eq(s.votos.itemId, itemId)));

describe('apuração: casos de referência', () => {
  const UM = 1_000_000n;
  const voto = (opcao: string, peso: bigint) => ({ opcao, peso });
  const simNao = ['sim', 'nao', 'abstencao'];
  const apurar = (
    votos: ReturnType<typeof voto>[],
    quorum: Parameters<typeof apurarOpcoes>[2],
    total = UM,
    pb?: number,
  ) => apurarOpcoes(votos, simNao, quorum, total, pb).aprovado;

  it('por fração', () => {
    expect(apurar([voto('sim', 200_001n), voto('nao', 200_000n)], 'maioria_simples')).toBe(true);
    expect(apurar([voto('sim', 200_000n), voto('nao', 200_000n)], 'maioria_simples')).toBe(false);
    expect(apurar([voto('abstencao', 900_000n)], 'maioria_simples')).toBe(false);
    expect(apurar([voto('sim', 500_000n)], 'maioria_absoluta')).toBe(false);
    expect(apurar([voto('sim', 500_001n)], 'maioria_absoluta')).toBe(true);
    expect(apurar([voto('sim', 666_666n)], 'dois_tercos')).toBe(false);
    expect(apurar([voto('sim', 666_667n)], 'dois_tercos')).toBe(true);
    expect(apurar([voto('sim', UM - 1n)], 'unanimidade')).toBe(false);
    expect(apurar([voto('sim', UM)], 'unanimidade')).toBe(true);
    expect(apurar([voto('sim', 749_999n)], 'personalizado', UM, 7500)).toBe(false);
    expect(apurar([voto('sim', 750_000n)], 'personalizado', UM, 7500)).toBe(true);
  });

  it('por unidade (9 unidades)', () => {
    const n = (q: number, opcao = 'sim') => Array.from({ length: q }, () => voto(opcao, UM));
    expect(apurar(n(4), 'maioria_absoluta', 9n * UM)).toBe(false);
    expect(apurar(n(5), 'maioria_absoluta', 9n * UM)).toBe(true);
    expect(apurar(n(5), 'dois_tercos', 9n * UM)).toBe(false);
    expect(apurar(n(6), 'dois_tercos', 9n * UM)).toBe(true);
    expect(
      apurar([...n(2), ...n(1, 'nao'), ...n(6, 'abstencao')], 'maioria_simples', 9n * UM),
    ).toBe(true);
  });

  it('opções personalizadas: a mais votada precisa do quórum, e empate não elege', () => {
    const opcoes = ['Ana', 'Bia', 'Caio', 'abstencao'];
    const r = (
      lista: [string, bigint][],
      quorum: 'maioria_simples' | 'personalizado',
      pb?: number,
    ) =>
      apurarOpcoes(
        lista.map(([o, p]) => voto(o, p)),
        opcoes,
        quorum,
        UM,
        pb,
      );
    expect(
      r(
        [
          ['Ana', 300_000n],
          ['Bia', 200_000n],
          ['abstencao', 500_000n],
        ],
        'maioria_simples',
      ),
    ).toMatchObject({ aprovado: true, abstencoes: 1, pesoTotalVotante: '1.000000' });
    // A mais votada tem 40%, e as outras duas, 60%.
    const semMaioria: [string, bigint][] = [
      ['Ana', 400_000n],
      ['Bia', 300_000n],
      ['Caio', 300_000n],
    ];
    expect(r(semMaioria, 'maioria_simples').aprovado).toBe(false);
    const empate: [string, bigint][] = [
      ['Ana', 400_000n],
      ['Bia', 400_000n],
    ];
    expect(r(empate, 'personalizado', 3000).aprovado).toBe(false);
    expect(r([], 'maioria_simples').aprovado).toBe(false);
  });
});

describe('quem vota', () => {
  it('proprietário em dia vota; inadimplente, inquilino e quem não é da unidade, não', async () => {
    const a = await t.sessaoAberta();
    expect((await t.votar(a, 'marta', A102, 'sim')).statusCode).toBe(409);
    await t.abrirItem(a);

    const v = await t.votar(a, 'marta', A102, 'sim');
    expect(v.json()).toMatchObject({ unidadeId: A102, opcao: 'sim' });
    const devedora = await t.votar(a, 'julia', A201, 'sim');
    expect(devedora.statusCode).toBe(403);
    expect(devedora.json()).toMatchObject({ codigo: 'voto_bloqueado' });
    expect(devedora.json().erro).toContain('Pela convenção, o voto fica liberado');
    expect((await t.votar(a, 'pedro', A202, 'sim')).json().erro).toContain('procuração');

    // Quem não é da unidade recebe a mesma recusa, com ou sem dívida.
    const alheias = [
      await t.votar(a, 'marta', A201, 'sim'),
      await t.votar(a, 'marta', A101, 'sim'),
    ];
    expect(alheias.map((r) => r.statusCode)).toEqual([403, 403]);
    expect(alheias[0]!.json()).toEqual(alheias[1]!.json());

    expect((await t.votar(a, 'marta', AURORA_11, 'sim')).statusCode).toBe(404);
    expect((await t.votar(a, 'marta', A102, 'talvez')).statusCode).toBe(400);
    expect((await t.votar(a, 'carlos', A102, 'sim')).statusCode).toBe(403);
    expect(await votosDe(a.itens[0]!.id)).toHaveLength(1);
  });

  it('a dívida libera ao ser paga, ou se a convenção não bloquear', async () => {
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    await t.configurarVoto({ bloquearInadimplente: false });
    expect((await t.votar(a, 'lucas', A202, 'sim')).statusCode).toBe(200);
    await t.configurarVoto({});
    expect((await t.votar(a, 'lucas', A202, 'nao')).statusCode).toBe(403);
    await t.quitar(A201, A202);
    expect((await t.votar(a, 'lucas', A202, 'nao')).statusCode).toBe(200);
    expect((await t.votar(a, 'julia', A201, 'sim')).statusCode).toBe(200);
  });

  it('a procuração só vale enquanto válida, e o procurador não descobre a dívida', async () => {
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    const params = { id: a.id };
    const p = await t.ok('assembleiaProcuracaoCriar', 'marta', {
      params,
      corpo: {
        tipo: 'pdf',
        unidadeId: A102,
        procuradorUsuarioId: ID.pedro,
        arquivoId: await t.enviarPdf('marta'),
      },
    });
    const votar = () => t.votar(a, 'pedro', A102, 'nao');
    expect((await votar()).statusCode).toBe(403);
    const daProcuracao = { params: { ...params, itemId: p.id } };
    await t.ok('assembleiaProcuracaoValidar', 'carlos', {
      ...daProcuracao,
      corpo: { valida: true },
    });
    expect((await votar()).statusCode).toBe(200);
    const [v] = await votosDe(a.itens[0]!.id);
    expect(v).toMatchObject({ votanteUsuarioId: ID.pedro, procuracaoId: p.id, unidadeId: A102 });

    const cobranca = (status: string) =>
      t.noJardim((tx) =>
        tx.update(s.cobrancas).set({ status }).where(eq(s.cobrancas.unidadeId, A102)),
      );
    await cobranca('vencida');
    const bloqueado = await votar();
    expect(bloqueado.statusCode).toBe(403);
    expect(bloqueado.body).not.toMatch(/cobran|aberto|voto_bloqueado/);
    await cobranca('paga');

    // Se quem outorgou não é mais o dono, a procuração perde o efeito.
    const dona = (ativo: boolean) =>
      t.noJardim((tx) =>
        tx
          .update(s.membros)
          .set({ ativo })
          .where(and(eq(s.membros.usuarioId, ID.marta), eq(s.membros.unidadeId, A102))),
      );
    await dona(false);
    expect((await votar()).statusCode).toBe(403);
    await dona(true);

    expect((await t.chamar('assembleiaProcuracaoRevogar', 'marta', daProcuracao)).statusCode).toBe(
      204,
    );
    expect((await votar()).statusCode).toBe(403);
    // A dona pode trocar o voto dado por procuração.
    expect((await t.votar(a, 'marta', A102, 'sim')).statusCode).toBe(200);
  });
});

describe('troca, repetição e concorrência', () => {
  it('vale o último voto, com histórico e auditoria; repetir não cria outro', async () => {
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    const itemId = a.itens[0]!.id;
    const primeiro = (await t.votar(a, 'marta', A102, 'sim')).json();
    t.amb.relogio.avancar(1000);
    expect((await t.votar(a, 'marta', A102, 'sim')).json()).toEqual(primeiro);
    const segundo = (await t.votar(a, 'marta', A102, 'nao')).json();
    expect(segundo.comprovante).not.toBe(primeiro.comprovante);

    const linhas = await votosDe(itemId);
    expect(linhas).toHaveLength(2);
    expect(linhas.filter((v) => !v.substituidoEm).map((v) => v.opcao)).toEqual(['nao']);
    const trocas = await t.noJardim((tx) =>
      tx.select().from(s.auditoria).where(eq(s.auditoria.acao, 'assembleia.voto_trocado')),
    );
    expect(trocas.at(-1)).toMatchObject({
      usuarioId: ID.marta,
      antes: { votoId: linhas.find((v) => v.substituidoEm)!.id },
      depois: { unidadeId: A102, itemId },
    });
    // A auditoria é lida durante a votação: não pode mostrar a opção.
    for (const quem of ['carlos', 'marta'] as const) {
      const r = await t.chamar('auditoriaListar', quem, { query: { limite: '100' } });
      const doVoto = (r.json().itens as { acao: string }[]).filter((x) =>
        x.acao.startsWith('assembleia.voto'),
      );
      expect(doVoto.length).toBeGreaterThan(1);
      expect(JSON.stringify(doVoto)).not.toMatch(/opcao|"(sim|nao|abstencao)"/);
    }

    // Cada um vê só o próprio voto, e ninguém vê parcial.
    const ver = async (quem: 'marta' | 'pedro' | 'carlos') =>
      (await t.ok('assembleiaObter', quem, { params: { id: a.id } })).itens[0];
    expect(await ver('marta')).toMatchObject({ meuVoto: 'nao', resultado: null });
    expect(await ver('carlos')).toMatchObject({ meuVoto: null, resultado: null });
    expect(await ver('pedro')).toMatchObject({ meuVoto: null, resultado: null });

    expect((await t.encerrarItem(a)).resultado).toEqual({
      pesoTotalVotante: '0.125000',
      porOpcao: [
        { opcao: 'sim', peso: '0.000000', votos: 0 },
        { opcao: 'nao', peso: '0.125000', votos: 1 },
        { opcao: 'abstencao', peso: '0.000000', votos: 0 },
      ],
      abstencoes: 0,
      quorumAtingido: true,
      aprovado: false,
    });
    expect((await t.votar(a, 'marta', A102, 'sim')).statusCode).toBe(409);
    expect((await ver('marta'))!.meuVoto).toBe('nao');
  });

  it('votos simultâneos da mesma unidade deixam um só valendo', async () => {
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    const opcoes = ['sim', 'nao', 'abstencao', 'sim', 'nao', 'abstencao', 'sim', 'nao'];
    const rs = await Promise.all(opcoes.map((o) => t.votar(a, 'marta', A102, o)));
    expect(rs.map((r) => r.statusCode)).toEqual(opcoes.map(() => 200));
    const linhas = await votosDe(a.itens[0]!.id);
    expect(linhas.filter((v) => !v.substituidoEm)).toHaveLength(1);
    const r = (await t.encerrarItem(a)).resultado!;
    expect(r.porOpcao.reduce((n, o) => n + o.votos, 0)).toBe(1);
  });

  it('voto durante o encerramento entra na apuração ou é recusado, nunca se perde', async () => {
    await t.quitar(A201, A202);
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    const itemId = a.itens[0]!.id;
    const params = { id: a.id, itemId };
    const [v1, fim, v2, v3, fim2] = await Promise.all([
      t.votar(a, 'marta', A102, 'sim'),
      t.chamar('assembleiaItemEncerrar', 'carlos', { params }),
      t.votar(a, 'julia', A201, 'sim'),
      t.votar(a, 'lucas', A202, 'nao'),
      t.chamar('assembleiaItemEncerrar', 'carlos', { params }),
    ]);
    expect([fim.statusCode, fim2.statusCode].sort()).toEqual([200, 409]);
    const aceitos = [v1, v2, v3].filter((r) => r.statusCode === 200).length;
    expect([v1, v2, v3].filter((r) => r.statusCode === 409)).toHaveLength(3 - aceitos);
    const [item] = await t.noJardim((tx) =>
      tx.select().from(s.assembleiaItens).where(eq(s.assembleiaItens.id, itemId)),
    );
    const { porOpcao } = item!.resultado as { porOpcao: { votos: number }[] };
    expect(porOpcao.reduce((n, o) => n + o.votos, 0)).toBe(aceitos);
    expect(await votosDe(itemId)).toHaveLength(aceitos);
  });

  it('o banco recusa dois votos vigentes da mesma unidade', async () => {
    const a = await t.sessaoAberta();
    const linha = {
      condominioId: ID.jardim,
      itemId: a.itens[0]!.id,
      unidadeId: A102,
      opcao: 'sim',
      peso: '0.125000',
      votanteUsuarioId: ID.marta,
      comprovante: 'c',
    };
    await expect(t.noJardim((tx) => tx.insert(s.votos).values([linha, linha]))).rejects.toThrow();
  });
});

describe('prazo e encerramento', () => {
  it('vota até 1 ms antes do prazo e só encerra a partir dele', async () => {
    const a = await t.sessaoAberta({ encerraEm: '2026-12-10T20:00:00-03:00' });
    await t.abrirItem(a);
    const encerrar = (nome: 'assembleiaItemEncerrar' | 'assembleiaEncerrar') =>
      t.chamar(nome, 'carlos', { params: { id: a.id, itemId: a.itens[0]!.id } });

    await t.irPara('2026-12-10T19:59:59.999-03:00');
    expect((await t.votar(a, 'marta', A102, 'sim')).statusCode).toBe(200);
    expect((await encerrar('assembleiaItemEncerrar')).json().erro).toContain('prazo divulgado');
    expect((await encerrar('assembleiaEncerrar')).statusCode).toBe(409);

    await t.irPara('2026-12-10T20:00:00-03:00');
    expect((await t.votar(a, 'marta', A102, 'nao')).statusCode).toBe(409);
    expect((await encerrar('assembleiaEncerrar')).json()).toMatchObject({
      status: 'encerrada',
      itens: [{ status: 'encerrado', resultado: { aprovado: true } }],
    });
    expect((await encerrar('assembleiaEncerrar')).statusCode).toBe(409);
  });

  it('o prazo do item vale mais que o da assembleia, e item vencido não abre', async () => {
    const item = { titulo: 'A', quorum: 'maioria_simples' };
    const a = await t.sessaoAberta({
      encerraEm: '2026-12-10T20:00:00-03:00',
      pauta: [
        { ...item, encerraEm: '2026-12-02T20:00:00-03:00' },
        { ...item, encerraEm: '2026-12-02T20:00:00-03:00' },
        item,
      ],
    });
    await t.abrirItem(a, 0);
    await t.irPara('2026-12-02T20:00:00-03:00');
    expect((await t.votar(a, 'marta', A102, 'sim', 0)).statusCode).toBe(409);
    expect((await t.encerrarItem(a, 0)).status).toBe('encerrado');
    const params = (n: number) => ({ params: { id: a.id, itemId: a.itens[n]!.id } });
    expect((await t.chamar('assembleiaItemAbrir', 'carlos', params(1))).statusCode).toBe(409);
    expect((await t.chamar('assembleiaItemAbrir', 'carlos', params(0))).statusCode).toBe(409);
    expect((await t.abrirItem(a, 2)).status).toBe('aberto');
    // Com item apurado, cancelar apagaria o efeito de uma votação já conhecida.
    expect((await t.chamar('assembleiaCancelar', 'carlos', params(0))).statusCode).toBe(409);
  });

  it('sem prazo no edital, o voto acaba em 60 dias', async () => {
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    await t.irPara('2027-01-30T18:59:59-03:00');
    expect((await t.votar(a, 'marta', A102, 'sim')).statusCode).toBe(200);
    await t.irPara('2027-01-30T19:00:00-03:00');
    expect((await t.votar(a, 'marta', A102, 'nao')).statusCode).toBe(409);
  });

  it('encerrar exige reautenticação e papel da gestão', async () => {
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    const params = { id: a.id, itemId: a.itens[0]!.id };
    const semReauth = await sessaoDe(t.amb, ID.carlos, { doisFatores: true });
    for (const nome of ['assembleiaItemEncerrar', 'assembleiaEncerrar'] as const) {
      const r = await t.amb.chamar(nome, { cookie: semReauth, condominio: ID.jardim, params });
      expect(r.json().codigo).toBe('reautenticar');
      expect((await t.chamar(nome, 'marta', { params })).statusCode).toBe(403);
    }
  });

  it('por unidade grava peso 1; mudar a regra no meio impede apurar com pesos misturados', async () => {
    await t.configurarVoto({ peso: 'unidade', bloquearInadimplente: false });
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    await t.votar(a, 'marta', A102, 'sim');
    expect((await votosDe(a.itens[0]!.id))[0]!.peso).toBe('1.000000');
    await t.configurarVoto({ peso: 'fracao' });
    const r = await t.chamar('assembleiaItemEncerrar', 'carlos', {
      params: { id: a.id, itemId: a.itens[0]!.id },
    });
    expect(r.json().codigo).toBe('quorum_invalido');
    await t.configurarVoto({ peso: 'unidade' });
    expect((await t.encerrarItem(a)).resultado).toMatchObject({
      pesoTotalVotante: '1.000000',
      aprovado: true,
    });
    await t.configurarVoto({});
  });
});

describe('sigilo (D12): voto secreto desativado', () => {
  it('item secreto não abre nem recebe voto, e nada da escolha fica gravado', async () => {
    const a = await t.sessaoAberta();
    const itemId = a.itens[0]!.id;
    const mudar = (dados: Partial<typeof s.assembleiaItens.$inferInsert>) =>
      t.noJardim((tx) =>
        tx.update(s.assembleiaItens).set(dados).where(eq(s.assembleiaItens.id, itemId)),
      );
    const params = { id: a.id, itemId };
    await mudar({ secreto: true });
    const abrir = await t.chamar('assembleiaItemAbrir', 'carlos', { params });
    expect(abrir.statusCode).toBe(501);
    expect(abrir.json().erro).toContain('voto secreto');

    // Mesmo com um item secreto aberto direto no banco.
    await mudar({ status: 'aberto', opcoes: ['ESCOLHA-SIGILOSA', 'Outra', 'abstencao'] });
    await t.noJardim((tx) =>
      tx.update(s.assembleias).set({ status: 'em_votacao' }).where(eq(s.assembleias.id, a.id)),
    );
    expect((await t.votar(a, 'marta', A102, 'ESCOLHA-SIGILOSA')).statusCode).toBe(501);
    expect((await t.chamar('assembleiaItemEncerrar', 'carlos', { params })).statusCode).toBe(501);

    // Confere TODAS as tabelas do banco: a escolha só aparece na pauta.
    const linhas = <T>(r: unknown) => ((r as { rows?: T[] }).rows ?? r) as T[];
    const tabelas = linhas<{ tablename: string }>(
      await t.amb.banco.db.execute(
        sql`select tablename from pg_tables where schemaname = 'public'`,
      ),
    );
    const com: string[] = [];
    for (const { tablename } of tabelas) {
      const achou = linhas(
        await t.amb.banco.db.execute(
          sql`select 1 from ${sql.identifier(tablename)} x where x::text like '%ESCOLHA-SIGILOSA%' limit 1`,
        ),
      );
      if (achou.length) com.push(tablename);
    }
    expect(com).toEqual(['assembleia_itens']);
    expect(await votosDe(itemId)).toEqual([]);
    const secretos = await t.noJardim((tx) => tx.select().from(s.votosSecretos));
    expect(secretos).toEqual([]);
  });

  it('no voto aberto, os avisos e as respostas aos outros não revelam o voto', async () => {
    const a = await t.sessaoAberta();
    await t.abrirItem(a);
    await t.votar(a, 'marta', A102, 'nao');
    const jobs = await t.noJardim((tx) => tx.select().from(s.jobs));
    expect(JSON.stringify(jobs.filter((j) => j.chaveUnica?.includes(a.id)))).not.toMatch(/voto/i);
    for (const rota of rotasDeCondominio().filter(
      (r) =>
        r.metodo === 'GET' &&
        r.caminho.startsWith('/assembleias/:id') &&
        r.nome !== 'assembleiaEventos',
    )) {
      const r = await t.chamar(rota.nome, 'lucas', { params: { id: a.id } });
      expect(r.body, rota.nome).not.toMatch(/"meuVoto":"|"resultado":\{/);
    }
  });
});

describe('isolamento', () => {
  it('votar, abrir e encerrar não alcançam outro condomínio nem item de outra assembleia', async () => {
    const a = await t.sessaoAberta();
    const b = await t.sessaoAberta();
    await t.abrirItem(a);
    const params = { id: a.id, itemId: a.itens[0]!.id };
    const corpo = { unidadeId: AURORA_11, opcao: 'sim' };
    for (const nome of [
      'assembleiaItemAbrir',
      'assembleiaItemEncerrar',
      'assembleiaEncerrar',
      'assembleiaVotar',
    ] as const) {
      const r = await t.chamar(nome, 'beatriz', { condominio: ID.aurora, params, corpo });
      expect(r.statusCode, nome).toBe(404);
    }
    const trocado = { id: b.id, itemId: a.itens[0]!.id };
    for (const p of [trocado, { id: a.id, itemId: UUID_X }])
      expect(
        (
          await t.chamar('assembleiaVotar', 'marta', {
            params: p,
            corpo: { unidadeId: A102, opcao: 'sim' },
          })
        ).statusCode,
      ).toBe(404);
    const vigentes = await t.noJardim((tx) =>
      tx
        .select()
        .from(s.votos)
        .where(
          and(
            isNull(s.votos.substituidoEm),
            inArray(s.votos.itemId, [params.itemId, b.itens[0]!.id]),
          ),
        ),
    );
    expect(vigentes).toEqual([]);
  });
});
