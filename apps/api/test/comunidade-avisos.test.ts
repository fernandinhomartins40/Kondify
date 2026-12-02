/** Comunicados, ocorrências e multas (PRD §10.1, §10.3, §10.4). */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { ID } from './ajuda.js';
import {
  ANTONIA,
  DA_JULIA,
  DO_LUCAS,
  DO_PEDRO,
  criarComunidade,
  type Comunidade,
} from './comunidade-ajuda.js';

const { auditoria, cobrancaItens, cobrancas, multas } = schema;
const HOJE = '2026-11-20T12:00:00-03:00';
const BLOCO_A = idFixo('bloco:jardim:Bloco A');
const BLOCO_B = idFixo('bloco:jardim:Bloco B');

let c: Comunidade;
beforeAll(async () => {
  c = await criarComunidade();
});
afterAll(async () => {
  await c.amb.fechar();
});

const PESSOAS = ['carlos', 'antonia', 'marta', 'rafael', 'julia', 'pedro', 'antonio'] as const;
type Pessoa = (typeof PESSOAS)[number];
const ids = (avisos: Awaited<ReturnType<Comunidade['avisos']>>) =>
  avisos.map((a) => a.payload.usuarioId).sort();

describe('comunicados', () => {
  beforeEach(() => c.irPara(HOJE));

  const criar = (corpo: Record<string, unknown>) =>
    c.ok('comunicadoCriar', 'carlos', {
      corpo: { titulo: 'Segredo do título', corpo: 'Texto', publico: 'todos', ...corpo },
    });

  async function quemVe(id: string) {
    const veem: Pessoa[] = [];
    for (const p of PESSOAS) {
      const naLista = (await c.ok('comunicadosListar', p)).itens.some((x) => x.id === id);
      const status = await c.status('comunicadoObter', p, { params: { id } });
      expect(status, p).toBe(naLista ? 200 : 404);
      if (naLista) veem.push(p);
    }
    expect(await c.status('comunicadoObter', 'lucas', { params: { id } })).toBe(404);
    return veem;
  }

  it('cada público vê e recebe só o que é dele', async () => {
    const todos = await criar({});
    expect(await quemVe(todos.id)).toEqual([...PESSOAS]);
    // Uma vez por pessoa (a Marta tem dois papéis), sem o autor e sem o outro condomínio.
    expect(ids(await c.avisos(`comunicado:${todos.id}`))).toEqual(
      [ANTONIA, ID.marta, ID.rafael, ID.julia, ID.pedro, ID.antonio].sort(),
    );

    const unidade = await criar({ publico: 'unidades', unidadeIds: [DA_JULIA] });
    expect(await quemVe(unidade.id)).toEqual(['carlos', 'antonia', 'julia']);
    const avisos = await c.avisos(`comunicado:${unidade.id}`);
    expect(ids(avisos)).toEqual([ID.julia]);
    expect(avisos[0]).toMatchObject({ tipo: 'notificacao.enviar', condominioId: ID.jardim });
    expect(JSON.stringify(avisos)).not.toContain('Segredo');

    const blocoA = await criar({ publico: 'bloco', blocoIds: [BLOCO_A] });
    expect(await quemVe(blocoA.id)).toEqual(['carlos', 'antonia', 'marta', 'julia', 'pedro']);
    const blocoB = await criar({ publico: 'bloco', blocoIds: [BLOCO_B] });
    expect(await quemVe(blocoB.id)).toEqual(['carlos', 'antonia']);

    const porteiros = await criar({ publico: 'papeis', papeis: ['porteiro'] });
    expect(await quemVe(porteiros.id)).toEqual(['carlos', 'antonia', 'antonio']);
    expect(ids(await c.avisos(`comunicado:${porteiros.id}`))).toEqual([ID.antonio]);
  });

  it('recusa público vazio, ids do outro condomínio e quem não opera', async () => {
    for (const alvo of [
      { publico: 'unidades' },
      { publico: 'papeis', papeis: [] },
      { publico: 'unidades', unidadeIds: [DA_JULIA, DO_LUCAS] },
      { publico: 'bloco', blocoIds: [idFixo('bloco:aurora:x')] },
    ]) {
      const corpo = { titulo: 'x', corpo: 'x', ...alvo };
      expect(await c.status('comunicadoCriar', 'carlos', { corpo })).toBe(400);
    }
    const corpo = { titulo: 'x', corpo: 'x', publico: 'todos' };
    for (const p of ['marta', 'rafael', 'julia', 'antonio'] as const)
      expect(await c.status('comunicadoCriar', p, { corpo })).toBe(403);
    expect(await c.status('comunicadoCriar', 'antonia', { corpo })).toBe(200);
  });

  it('agendado: escondido até a hora, editável, e os avisos acompanham a mudança', async () => {
    const anexo = await c.arquivo('carlos');
    const cm = await criar({
      publico: 'unidades',
      unidadeIds: [DA_JULIA],
      agendadoPara: '2026-11-21T09:00:00-03:00',
      anexoIds: [anexo],
    });
    const baixar = (p: Pessoa) => c.status('arquivoBaixar', p, { params: { id: anexo } });
    expect(cm.publicadoEm).toBeNull();
    expect(await quemVe(cm.id)).toEqual(['carlos', 'antonia']);
    expect(await baixar('julia')).toBe(404);
    expect(await c.status('comunicadoLeitura', 'julia', { params: { id: cm.id } })).toBe(404);

    // Outra pessoa da gestão edita sem perder o anexo já enviado.
    const corpo = {
      unidadeIds: [DO_PEDRO],
      agendadoPara: '2026-11-22T09:00:00-03:00',
      anexoIds: [anexo],
    };
    await c.ok('comunicadoAtualizar', 'antonia', { params: { id: cm.id }, corpo });
    expect(await c.avisos(`comunicado:${cm.id}`)).toMatchObject([
      { executarEm: '2026-11-22T12:00:00.000Z', payload: { usuarioId: ID.pedro } },
    ]);

    await c.irPara('2026-11-22T09:00:00-03:00');
    expect(await quemVe(cm.id)).toEqual(['carlos', 'antonia', 'pedro']);
    expect(await baixar('pedro')).not.toBe(404);
    expect(await baixar('julia')).toBe(404);
    expect(await baixar('antonio')).toBe(404);

    const editar = (mudanca: object) =>
      c.status('comunicadoAtualizar', 'carlos', { params: { id: cm.id }, corpo: mudanca });
    expect(await editar({ corpo: 'outro' })).toBe(409);
    expect(await editar({ publico: 'todos' })).toBe(409);
    expect(await editar({ fixado: true })).toBe(200);
  });

  it('agendamento no passado é recusado; remover tira os avisos da fila', async () => {
    const corpo = {
      titulo: 'x',
      corpo: 'x',
      publico: 'todos',
      agendadoPara: '2026-11-20T11:59:00-03:00',
    };
    expect(await c.status('comunicadoCriar', 'carlos', { corpo })).toBe(400);
    const cm = await criar({ agendadoPara: '2026-12-01T09:00:00-03:00' });
    expect(await c.avisos(`comunicado:${cm.id}`)).toHaveLength(6);
    expect(await c.status('comunicadoRemover', 'julia', { params: { id: cm.id } })).toBe(403);
    expect(await c.status('comunicadoRemover', 'carlos', { params: { id: cm.id } })).toBe(204);
    expect(await c.avisos(`comunicado:${cm.id}`)).toHaveLength(0);
  });

  it('leitura conta uma vez por pessoa e só a gestão vê o total', async () => {
    const cm = await criar({ exigeConfirmacao: true });
    const params = { id: cm.id };
    await c.ok('comunicadoLeitura', 'julia', { params });
    await c.ok('comunicadoLeitura', 'julia', { params });
    await c.ok('comunicadoLeitura', 'pedro', { params });
    const daJulia = await c.ok('comunicadoObter', 'julia', { params });
    expect(daJulia.lido).toBe(true);
    expect(daJulia).not.toHaveProperty('totalLeituras');
    expect(await c.ok('comunicadoObter', 'carlos', { params })).toMatchObject({
      lido: false,
      totalLeituras: 2,
    });
  });

  it('fixados primeiro, sem repetir nem pular na paginação', async () => {
    const vistos: string[] = [];
    let cursor: string | null | undefined;
    const todos = (await c.ok('comunicadosListar', 'carlos')).itens;
    do {
      const query: Record<string, string> = { limite: '2', ...(cursor ? { cursor } : {}) };
      const p = await c.ok('comunicadosListar', 'carlos', { query });
      vistos.push(...p.itens.map((x) => x.id));
      cursor = p.proximoCursor;
    } while (cursor);
    expect(vistos).toEqual(todos.map((x) => x.id));
    expect(todos[0]!.fixado).toBe(true);
    expect(await c.status('comunicadosListar', 'julia', { query: { cursor: 'lixo' } })).toBe(400);
  });

  it('só anexa o que a própria pessoa enviou', async () => {
    for (const dono of ['julia', 'beatriz'] as const) {
      const corpo = {
        titulo: 'x',
        corpo: 'x',
        publico: 'todos',
        anexoIds: [await c.arquivo(dono)],
      };
      expect(await c.status('comunicadoCriar', 'carlos', { corpo })).toBe(400);
    }
  });
});

describe('ocorrências', () => {
  beforeEach(() => c.irPara(HOJE));

  const abrir = (quem: Pessoa, corpo: Record<string, unknown> = {}) =>
    c.ok('ocorrenciaCriar', quem, {
      corpo: { categoria: 'Barulho', descricao: 'Festa até tarde', ...corpo },
    });

  it('privada: só o autor e o síndico, inclusive as fotos', async () => {
    const foto = await c.arquivo('julia', 'image/png');
    const o = await abrir('julia', { fotoIds: [foto], unidadeId: DA_JULIA });
    expect(o.fotos).toHaveLength(1);
    for (const p of PESSOAS) {
      const ve = p === 'carlos' || p === 'julia';
      const params = { id: o.id };
      expect(
        (await c.ok('ocorrenciasListar', p)).itens.some((x) => x.id === o.id),
        p,
      ).toBe(ve);
      expect(await c.status('ocorrenciaObter', p, { params }), p).toBe(ve ? 200 : 404);
      if (!ve)
        expect(await c.status('ocorrenciaMensagem', p, { params, corpo: { texto: 'oi' } }), p).toBe(
          404,
        );
    }
    for (const p of ['pedro', 'antonio'] as const)
      expect(await c.status('arquivoBaixar', p, { params: { id: foto } })).toBe(404);
    expect(ids(await c.avisos(`ocorrencia:${o.id}`))).toEqual([ID.carlos]);
    const registros = await c.noJardim((tx) =>
      tx.select().from(auditoria).where(eq(auditoria.entidadeId, o.id)),
    );
    expect(JSON.stringify(registros)).not.toMatch(new RegExp(`Festa|${foto}`));
  });

  it('pública: os vizinhos leem sem saber quem abriu e não respondem', async () => {
    const foto = await c.arquivo('julia', 'image/png');
    const { id } = await abrir('julia', { privada: false, fotoIds: [foto] });
    const params = { id };
    await c.ok('ocorrenciaMensagem', 'julia', { params, corpo: { texto: 'De novo' } });
    const r = await c.ok('ocorrenciaMensagem', 'carlos', {
      params,
      corpo: { texto: 'Vou ver', novoStatus: 'em_andamento' },
    });
    expect(r).toMatchObject({ status: 'em_andamento', autorNome: 'Júlia Moradora' });
    const doPedro = await c.ok('ocorrenciaObter', 'pedro', { params });
    expect(doPedro.autorNome).toBe('Outro condômino');
    expect(doPedro.mensagens.map((m) => m.autorNome)).toEqual([
      'Outro condômino',
      'Carlos Síndico',
    ]);
    expect((await c.ok('ocorrenciaObter', 'julia', { params })).autorNome).toBe('Júlia Moradora');
    expect(await c.status('ocorrenciaMensagem', 'pedro', { params, corpo: { texto: 'x' } })).toBe(
      403,
    );
    expect(await c.status('arquivoBaixar', 'pedro', { params: { id: foto } })).not.toBe(404);
    expect(await c.status('ocorrenciaObter', 'lucas', { params })).toBe(404);
    const [msg] = r.mensagens.slice(-1);
    expect(ids(await c.avisos(`ocorrencia-mensagem:${msg!.id}`))).toEqual([ID.julia]);
  });

  it('segue as situações do PRD e só o síndico muda', async () => {
    const { id } = await abrir('pedro');
    const mudar = (quem: Pessoa, novoStatus: string) =>
      c.status('ocorrenciaMensagem', quem, { params: { id }, corpo: { texto: 'ok', novoStatus } });
    expect(await mudar('pedro', 'resolvida')).toBe(403);
    expect(await mudar('carlos', 'resolvida')).toBe(409);
    expect(await mudar('carlos', 'em_andamento')).toBe(200);
    expect(await mudar('carlos', 'resolvida')).toBe(200);
    expect(await mudar('carlos', 'em_andamento')).toBe(409);
    const query = { status: 'resolvida' };
    expect((await c.ok('ocorrenciasListar', 'pedro', { query })).itens.map((o) => o.id)).toEqual([
      id,
    ]);
  });

  it('recusa unidade alheia, foto alheia e arquivo que não é foto', async () => {
    const tentar = (corpo: object) =>
      c.status('ocorrenciaCriar', 'julia', {
        corpo: { categoria: 'x', descricao: 'x', ...corpo },
      });
    expect(await tentar({ unidadeId: DO_PEDRO })).toBe(403);
    expect(await tentar({ fotoIds: [await c.arquivo('pedro', 'image/png')] })).toBe(400);
    expect(await tentar({ fotoIds: [await c.arquivo('julia')] })).toBe(400);
    const corpo = { categoria: 'x', descricao: 'x', unidadeId: DO_LUCAS };
    expect(await c.status('ocorrenciaCriar', 'antonio', { corpo })).toBe(400);
  });
});

describe('multas e advertências', () => {
  beforeEach(() => c.irPara(HOJE));

  const notificar = (corpo: Record<string, unknown> = {}) =>
    c.ok('multaCriar', 'carlos', {
      corpo: {
        unidadeId: DA_JULIA,
        tipo: 'multa',
        artigoRegimento: 'Art. 12',
        descricao: 'Barulho depois das 22h',
        valorCentavos: 10_000,
        prazoDefesaDias: 10,
        ...corpo,
      },
    });
  const decidir = (id: string, manter: boolean) =>
    c.status('multaDecidir', 'carlos', {
      params: { id },
      corpo: { manter, justificativa: 'Conforme o regimento.' },
    });

  it('cada morador vê só as da unidade; contador e porteiro não veem', async () => {
    const m = await notificar();
    expect(m).toMatchObject({ status: 'notificada', prazoDefesa: '2026-11-30' });
    const ve = async (p: Pessoa) =>
      (await c.ok('multasListar', p)).itens.some((x) => x.id === m.id);
    expect(await Promise.all((['carlos', 'antonia', 'marta', 'julia'] as const).map(ve))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(await ve('pedro')).toBe(false);
    for (const p of ['rafael', 'antonio'] as const)
      expect(await c.status('multasListar', p)).toBe(403);
    expect((await c.ok('multasListar', 'lucas')).itens).toEqual([]);
    const avisos = await c.avisos(`multa:${m.id}`);
    expect(ids(avisos)).toEqual([ID.julia]);
    expect(JSON.stringify(avisos)).not.toContain('Barulho');

    const defesa = { params: { id: m.id }, corpo: { texto: 'Não fui eu.' } };
    expect(await c.status('multaDefesa', 'pedro', defesa)).toBe(404);
    expect(await c.status('multaDecidir', 'antonia', { params: { id: m.id } })).toBe(403);
    expect(
      await c.status('multaDecidir', 'beatriz', {
        ...defesa,
        corpo: { manter: true, justificativa: 'x' },
      }),
    ).toBe(404);
  });

  it('valida o valor, o prazo e a unidade', async () => {
    const tentar = (corpo: object) =>
      c.status('multaCriar', 'carlos', {
        corpo: {
          unidadeId: DA_JULIA,
          tipo: 'multa',
          artigoRegimento: 'x',
          descricao: 'x',
          valorCentavos: 1,
          ...corpo,
        },
      });
    expect(await tentar({ valorCentavos: 0 })).toBe(400);
    expect(await tentar({ tipo: 'advertencia' })).toBe(400);
    expect(await tentar({ unidadeId: DO_LUCAS })).toBe(400);
    expect(await tentar({ tipo: 'advertencia', valorCentavos: 0 })).toBe(200);
  });

  it('o prazo de defesa vale até o fim do dia em São Paulo', async () => {
    // 23h30 de 30/11 em São Paulo já é dezembro em UTC.
    await c.irPara('2026-11-30T23:30:00-03:00');
    const a = await notificar({ prazoDefesaDias: 1 });
    const b = await notificar({ prazoDefesaDias: 1 });
    expect(a.prazoDefesa).toBe('2026-12-01');
    await c.irPara('2026-12-01T23:59:00-03:00');
    expect(await decidir(b.id, true)).toBe(409);
    const defesa = (id: string, extra = {}) =>
      c.status('multaDefesa', 'julia', { params: { id }, corpo: { texto: 'Defesa', ...extra } });
    // Arquivo de outra pessoa não entra; o próprio fica guardado na multa.
    expect(await defesa(a.id, { anexoIds: [await c.arquivo('carlos')] })).toBe(400);
    const anexo = await c.arquivo('julia');
    const comAnexo = await c.ok('multaDefesa', 'julia', {
      params: { id: a.id },
      corpo: { texto: 'Defesa', anexoIds: [anexo] },
    });
    expect(comAnexo.defesaAnexos.map((x) => x.id)).toEqual([anexo]);
    expect(await defesa(a.id)).toBe(409);
    await c.irPara('2026-12-02T00:01:00-03:00');
    expect(await defesa(b.id)).toBe(409);
    expect(await decidir(b.id, true)).toBe(200);
    expect(await decidir(b.id, false)).toBe(409);
    expect(await decidir(a.id, false)).toBe(200);
  });

  it('a multa mantida entra uma única vez na cobrança; as outras, nunca', async () => {
    await c.noJardim((tx) => tx.update(multas).set({ status: 'cancelada' }));
    const mantida = await notificar({ unidadeId: DO_PEDRO, prazoDefesaDias: 0 });
    const cancelada = await notificar({ unidadeId: DO_PEDRO, prazoDefesaDias: 0 });
    const advertencia = await notificar({
      unidadeId: DO_PEDRO,
      prazoDefesaDias: 0,
      tipo: 'advertencia',
      valorCentavos: 0,
    });
    const emAberto = await notificar({ unidadeId: DO_PEDRO });
    await c.irPara('2026-11-21T09:00:00-03:00');
    const decisoes = await Promise.all([decidir(mantida.id, true), decidir(mantida.id, true)]);
    expect(decisoes.sort()).toEqual([200, 409]);
    expect(await decidir(cancelada.id, false)).toBe(200);
    expect(await decidir(advertencia.id, true)).toBe(200);

    for (const competencia of ['2026-12', '2026-12', '2027-01'])
      await c.ok('cobrancasLote', 'carlos', { corpo: { competencia } });
    const itens = await c.noJardim((tx) =>
      tx
        .select({ referencia: cobrancaItens.referenciaId, valor: cobrancaItens.valorCentavos })
        .from(cobrancaItens)
        .innerJoin(cobrancas, eq(cobrancas.id, cobrancaItens.cobrancaId))
        .where(and(eq(cobrancaItens.tipo, 'multa_regimental'), eq(cobrancas.unidadeId, DO_PEDRO))),
    );
    expect(itens).toEqual([{ referencia: mantida.id, valor: 10_000 }]);
    const lista = (await c.ok('multasListar', 'pedro')).itens;
    const situacao = (id: string) => lista.find((m) => m.id === id)!;
    expect(situacao(mantida.id)).toMatchObject({ status: 'lancada' });
    expect(situacao(mantida.id).cobrancaId).not.toBeNull();
    expect(situacao(advertencia.id)).toMatchObject({ status: 'mantida', cobrancaId: null });
    expect(situacao(emAberto.id)).toMatchObject({ status: 'notificada', cobrancaId: null });
  });
});
