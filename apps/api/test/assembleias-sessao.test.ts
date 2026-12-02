/** Edital, convocação, sessão, presença, fala, chat e procurações (PRD §9.1 a §9.3). */
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { ID, UUID_X } from './ajuda.js';
import {
  A102,
  A201,
  A202,
  AURORA_11,
  INICIO,
  criarAssembleias,
  edital,
  type Teste,
} from './assembleias-ajuda.js';

let t: Teste;
beforeAll(async () => {
  t = await criarAssembleias();
});
afterAll(() => t.amb.fechar());

const criar = (extra = {}) => t.chamar('assembleiaCriar', 'carlos', { corpo: edital(extra) });

describe('edital', () => {
  it('normaliza as opções, guarda a confirmação legal e audita', async () => {
    await t.irPara('2026-11-20T12:00:00-03:00');
    const r = await criar({
      pauta: [
        { titulo: 'Cor', quorum: 'maioria_simples', opcoes: ['Azul', 'Verde', 'Abstenção'] },
        { titulo: 'Obra', quorum: 'dois_tercos', opcoes: ['Sim', 'Não'] },
      ],
    });
    expect(r.statusCode, r.body).toBe(200);
    const a = r.json();
    expect(a).toMatchObject({ status: 'rascunho', convocadaEm: null, ataDocumentoId: null });
    expect(a.itens.map((i: { opcoes: string[] }) => i.opcoes)).toEqual([
      ['Azul', 'Verde', 'abstencao'],
      ['sim', 'nao', 'abstencao'],
    ]);
    const [linha] = await t.noJardim((tx) =>
      tx.select().from(schema.assembleias).where(eq(schema.assembleias.id, a.id)),
    );
    expect(linha!.requisitosConfirmadosEm).toEqual(t.amb.relogio.agora());
    const auditoria = await t.noJardim((tx) =>
      tx.select().from(schema.auditoria).where(eq(schema.auditoria.entidadeId, a.id)),
    );
    expect(auditoria.map((x) => x.acao)).toEqual(['assembleia.criada']);
  });

  it('recusa voto secreto, opções repetidas e datas fora dos limites', async () => {
    const item = { titulo: 'X', quorum: 'maioria_simples' };
    const secreto = await criar({ pauta: [{ ...item, secreto: true }] });
    expect(secreto.statusCode).toBe(501);
    expect(secreto.json().erro).toContain('voto secreto');

    for (const extra of [
      { pauta: [{ ...item, opcoes: ['Azul', 'azul'] }] },
      { pauta: [{ ...item, opcoes: ['Azul', 'abstenção'] }] },
      { dataHora: '2026-11-20T11:00:00-03:00' },
      { encerraEm: INICIO },
      { encerraEm: '2027-01-30T19:00:01-03:00' },
      { pauta: [{ ...item, encerraEm: '2027-02-15T19:00:00-03:00' }] },
      {
        encerraEm: '2026-12-10T19:00:00-03:00',
        pauta: [{ ...item, encerraEm: '2026-12-11T19:00:00-03:00' }],
      },
      { anexoIds: [UUID_X] },
      { confirmouRequisitosLegais: false },
      { linkVideo: 'http://meet.example' },
    ])
      expect((await criar(extra)).statusCode, JSON.stringify(extra)).toBe(400);
    // Exatamente 60 dias pode.
    expect((await criar({ encerraEm: '2027-01-30T19:00:00-03:00' })).statusCode).toBe(200);
  });

  it('anexos do edital: o morador baixa depois da convocação, nunca no rascunho', async () => {
    const pdf = await t.enviarPdf('carlos');
    const a = await t.ok('assembleiaCriar', 'carlos', { corpo: edital({ anexoIds: [pdf] }) });
    expect(a.anexos).toMatchObject([{ id: pdf, tipo: 'application/pdf' }]);
    const baixar = () => t.chamar('arquivoBaixar', 'julia', { params: { id: pdf } });
    expect((await baixar()).statusCode).toBe(404);
    await t.ok('assembleiaConvocar', 'carlos', { params: { id: a.id } });
    const vista = await t.ok('assembleiaObter', 'julia', { params: { id: a.id } });
    expect(vista.anexos.map((x) => x.id)).toEqual([pdf]);
    expect((await baixar()).statusCode).toBe(200);
    // Outro condomínio não alcança o arquivo (RLS), mesmo com o id.
    const fora = await t.amb.chamar('arquivoBaixar', {
      cookie: t.cookie('carlos'),
      condominio: ID.aurora,
      params: { id: pdf },
    });
    expect(fora.statusCode).toBe(404);
  });

  it('rascunho é só da gestão, e depois da convocação o edital não muda', async () => {
    const a = await t.ok('assembleiaCriar', 'carlos', { corpo: edital() });
    const params = { id: a.id };
    expect((await t.chamar('assembleiaObter', 'julia', { params })).statusCode).toBe(404);
    const lista = await t.ok('assembleiasListar', 'julia');
    expect(lista.itens.some((x) => x.status === 'rascunho')).toBe(false);

    const novo = await t.ok('assembleiaAtualizar', 'carlos', {
      params,
      corpo: { titulo: 'Novo título' },
    });
    expect(novo).toMatchObject({ titulo: 'Novo título', itens: [{ titulo: 'Aprovar a pintura' }] });

    await t.ok('assembleiaConvocar', 'carlos', { params });
    await t.ok('assembleiaObter', 'julia', { params });
    const r = await t.chamar('assembleiaAtualizar', 'carlos', { params, corpo: { titulo: 'Y' } });
    expect(r.statusCode).toBe(409);
  });

  it('pagina a lista sem repetir', async () => {
    const vistos: string[] = [];
    let cursor: string | undefined;
    do {
      const p: { itens: { id: string }[]; proximoCursor: string | null } = await t.ok(
        'assembleiasListar',
        'carlos',
        { query: { limite: '2', ...(cursor && { cursor }) } },
      );
      vistos.push(...p.itens.map((x) => x.id));
      cursor = p.proximoCursor ?? undefined;
    } while (cursor);
    const todas = await t.ok('assembleiasListar', 'carlos');
    expect(vistos).toEqual(todas.itens.map((x) => x.id));
    expect(new Set(vistos).size).toBe(vistos.length);
    const ruim = await t.chamar('assembleiasListar', 'carlos', { query: { cursor: 'lixo' } });
    expect(ruim.statusCode).toBe(400);
  });
});

describe('convocação e abertura', () => {
  it('respeita a antecedência em dias corridos de São Paulo e avisa os moradores uma vez', async () => {
    await t.irPara('2026-11-22T00:30:00-03:00');
    const a = await t.ok('assembleiaCriar', 'carlos', { corpo: edital() });
    const params = { id: a.id };
    // 22/11 a 01/12 são 9 dias corridos.
    const tarde = await t.chamar('assembleiaConvocar', 'carlos', { params });
    expect(tarde.statusCode).toBe(409);
    expect(tarde.json().erro).toContain('10 dias');

    // 23h30 de 21/11 em São Paulo já é 22/11 em UTC, mas ainda são 10 dias.
    await t.irPara('2026-11-21T23:30:00-03:00');
    const c = await t.ok('assembleiaConvocar', 'carlos', { params });
    expect(c).toMatchObject({ status: 'convocada', convocadaEm: '2026-11-22T02:30:00.000Z' });

    const jobs = await t.noJardim((tx) =>
      tx
        .select()
        .from(schema.jobs)
        .where(like(schema.jobs.chaveUnica, `assembleia:${a.id}:convocada:%`)),
    );
    expect(jobs.map((j) => (j.payload as { usuarioId: string }).usuarioId).sort()).toEqual(
      [ID.marta, ID.julia, ID.pedro, ID.lucas].sort(),
    );
    // O e-mail da convocação é obrigatório para os proprietários; o inquilino segue as preferências.
    const inquilinos = await t.noJardim((tx) =>
      tx
        .select({ id: schema.membros.usuarioId })
        .from(schema.membros)
        .where(eq(schema.membros.subtipo, 'inquilino')),
    );
    for (const j of jobs) {
      const p = j.payload as { usuarioId: string; obrigatorio?: boolean };
      expect(p).toMatchObject({ categoria: 'assembleia', caminho: '/m/assembleias' });
      expect(p.obrigatorio).toBe(inquilinos.some((i) => i.id === p.usuarioId) ? undefined : true);
    }
    const [log] = await t.noJardim((tx) =>
      tx.select().from(schema.auditoria).where(eq(schema.auditoria.acao, 'assembleia.convocada')),
    );
    expect(log!.depois).toMatchObject({ destinatarios: 4 });
    expect((await t.chamar('assembleiaConvocar', 'carlos', { params })).statusCode).toBe(409);

    // Não abre antes da hora do edital.
    await t.irPara('2026-12-01T18:59:59-03:00');
    expect((await t.chamar('assembleiaAbrir', 'carlos', { params })).statusCode).toBe(409);
    expect((await t.chamar('assembleiaAbrir', 'julia', { params })).statusCode).toBe(403);
    await t.irPara(INICIO);
    expect(await t.ok('assembleiaAbrir', 'carlos', { params })).toMatchObject({ status: 'aberta' });
    expect(await t.ok('assembleiaCancelar', 'carlos', { params })).toMatchObject({
      status: 'cancelada',
    });
    expect((await t.chamar('assembleiaAbrir', 'carlos', { params })).statusCode).toBe(409);
  });

  it('com peso por fração, exige frações que somem 1', async () => {
    const mudar = (fracaoIdeal: string) =>
      t.noJardim((tx) =>
        tx.update(schema.unidades).set({ fracaoIdeal }).where(eq(schema.unidades.id, A102)),
      );
    await t.irPara('2026-11-20T12:00:00-03:00');
    const a = await t.ok('assembleiaCriar', 'carlos', { corpo: edital() });
    await mudar('0.100000');
    const r = await t.chamar('assembleiaConvocar', 'carlos', { params: { id: a.id } });
    expect(r.json().codigo).toBe('fracoes_invalidas');
    await mudar('0.125000');
  });
});

describe('sessão', () => {
  it('presença só do proprietário ou do procurador, uma por unidade', async () => {
    const a = await t.sessaoAberta();
    const presenca = (quem: 'julia' | 'pedro' | 'marta', unidadeId: string) =>
      t.chamar('assembleiaPresenca', quem, { params: { id: a.id }, corpo: { unidadeId } });

    const p = await presenca('julia', A201);
    expect(p.json()).toMatchObject({
      unidadeRotulo: 'Bloco A · 201',
      nome: 'Júlia Moradora',
      peso: '0.125000',
    });
    t.amb.relogio.avancar(60_000);
    expect((await presenca('julia', A201)).json()).toEqual(p.json());
    expect((await presenca('pedro', A202)).statusCode).toBe(403);
    expect((await presenca('marta', A201)).statusCode).toBe(403);
    expect((await presenca('marta', AURORA_11)).statusCode).toBe(404);
    const lista = await t.ok('assembleiaPresencas', 'pedro', { params: { id: a.id } });
    expect(lista.itens).toHaveLength(1);

    await t.configurarVoto({ peso: 'unidade' });
    expect((await presenca('marta', A102)).json()).toMatchObject({ peso: '1.000000' });
    await t.configurarVoto({});
  });

  it('fila de fala: um pedido por pessoa, moderada só pela gestão', async () => {
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    const p = await t.ok('assembleiaFalaPedir', 'julia', { params });
    expect((await t.ok('assembleiaFalaPedir', 'julia', { params })).id).toBe(p.id);
    await t.ok('assembleiaFalaPedir', 'pedro', { params });
    const fila = await t.ok('assembleiaFalaListar', 'marta', { params });
    expect(fila.itens.map((x) => x.nome)).toEqual(['Júlia Moradora', 'Pedro Inquilino']);

    const mudar = (quem: 'carlos' | 'julia', status: string, itemId = p.id) =>
      t.chamar('assembleiaFalaAtualizar', quem, {
        params: { ...params, itemId },
        corpo: { status },
      });
    expect((await mudar('julia', 'falando')).statusCode).toBe(403);
    expect((await mudar('carlos', 'concluido')).statusCode).toBe(409);
    expect((await mudar('carlos', 'falando')).json()).toMatchObject({ status: 'falando' });
    expect((await mudar('carlos', 'concluido')).json()).toMatchObject({ status: 'concluido' });
    expect((await mudar('carlos', 'falando')).statusCode).toBe(409);
    expect((await mudar('carlos', 'falando', UUID_X)).statusCode).toBe(404);
  });

  it('presença, fala e chat só com a sessão aberta', async () => {
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    await t.ok('assembleiaChat', 'julia', { params, corpo: { texto: 'Bom dia' } });
    await t.ok('assembleiaCancelar', 'carlos', { params });
    for (const r of [
      await t.chamar('assembleiaChat', 'julia', { params, corpo: { texto: 'Oi' } }),
      await t.chamar('assembleiaFalaPedir', 'julia', { params }),
      await t.chamar('assembleiaPresenca', 'julia', { params, corpo: { unidadeId: A201 } }),
    ])
      expect(r.statusCode).toBe(409);
  });
});

describe('procurações', () => {
  const pdf = async (quem: 'marta' | 'julia' | 'pedro', corpo: Record<string, unknown>) => ({
    tipo: 'pdf',
    arquivoId: await t.enviarPdf(quem),
    ...corpo,
  });

  it('PDF só vale depois da conferência, e o limite por procurador é respeitado', async () => {
    await t.configurarVoto({ limiteProcuracoesPorProcurador: 1 });
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    const criarP = (quem: 'marta' | 'julia' | 'pedro', corpo: unknown) =>
      t.chamar('assembleiaProcuracaoCriar', quem, { params, corpo });
    const validar = (quem: 'carlos' | 'marta', itemId: string, corpo: unknown = { valida: true }) =>
      t.chamar('assembleiaProcuracaoValidar', quem, { params: { ...params, itemId }, corpo });

    const de = { procuradorUsuarioId: ID.pedro };
    const marta = await criarP('marta', await pdf('marta', { unidadeId: A102, ...de }));
    const julia = await criarP('julia', await pdf('julia', { unidadeId: A201, ...de }));
    expect(marta.json()).toMatchObject({
      status: 'pendente',
      outorganteNome: 'Marta Conselheira',
      procuradorNome: 'Pedro Inquilino',
    });
    expect((await validar('marta', marta.json().id)).statusCode).toBe(403);

    const presenca = () =>
      t.chamar('assembleiaPresenca', 'pedro', { params, corpo: { unidadeId: A102 } });
    expect((await presenca()).statusCode).toBe(403);
    expect((await validar('carlos', marta.json().id)).json()).toMatchObject({ status: 'valida' });
    expect((await presenca()).statusCode).toBe(200);

    const acima = await validar('carlos', julia.json().id);
    expect(acima.statusCode).toBe(409);
    expect(acima.json().erro).toContain('limite de 1');
    expect((await validar('carlos', julia.json().id, { valida: false })).statusCode).toBe(400);
    const recusa = { valida: false, motivo: 'Sem assinatura' };
    expect((await validar('carlos', julia.json().id, recusa)).json().status).toBe('rejeitada');
    expect((await validar('carlos', julia.json().id)).statusCode).toBe(409);

    // Cada um vê as suas; a gestão vê todas. Só o outorgante revoga.
    const ver = async (quem: 'carlos' | 'julia' | 'pedro' | 'lucas') =>
      (await t.ok('assembleiaProcuracoes', quem, { params })).itens.length;
    expect([
      await ver('carlos'),
      await ver('pedro'),
      await ver('julia'),
      await ver('lucas'),
    ]).toEqual([2, 2, 1, 0]);
    const revogar = (quem: 'carlos' | 'pedro' | 'marta') =>
      t.chamar('assembleiaProcuracaoRevogar', quem, {
        params: { ...params, itemId: marta.json().id },
      });
    expect((await revogar('carlos')).statusCode).toBe(404);
    expect((await revogar('pedro')).statusCode).toBe(404);
    expect((await revogar('marta')).statusCode).toBe(204);
    expect((await revogar('marta')).statusCode).toBe(409);
    await t.configurarVoto({});
  });

  it('recusa quem não é dono, procurador de fora e arquivo inválido ou reutilizado', async () => {
    const a = await t.sessaoAberta();
    const criarP = (quem: 'marta' | 'julia' | 'pedro', corpo: Record<string, unknown>) =>
      t.chamar('assembleiaProcuracaoCriar', quem, { params: { id: a.id }, corpo });
    const digital = (unidadeId: string, procuradorUsuarioId: string) => ({
      tipo: 'digital',
      unidadeId,
      procuradorUsuarioId,
    });
    expect((await criarP('pedro', digital(A202, ID.julia))).statusCode).toBe(403);
    expect((await criarP('julia', digital(AURORA_11, ID.pedro))).statusCode).toBe(403);
    expect((await criarP('julia', digital(A201, ID.beatriz))).statusCode).toBe(400);
    expect((await criarP('julia', digital(A201, ID.julia))).statusCode).toBe(400);

    const arquivoDaMarta = await t.enviarPdf('marta');
    const comPdf = (quem: 'marta' | 'julia', arquivoId: string, unidadeId: string) =>
      criarP(quem, { tipo: 'pdf', unidadeId, procuradorUsuarioId: ID.pedro, arquivoId });
    expect((await comPdf('julia', UUID_X, A201)).statusCode).toBe(400);
    expect((await comPdf('julia', arquivoDaMarta, A201)).statusCode).toBe(400);
    expect((await comPdf('marta', arquivoDaMarta, A102)).statusCode).toBe(200);
    expect((await comPdf('marta', await t.enviarPdf('marta'), A102)).statusCode).toBe(409);

    // O procurador também pode enviar o PDF: quem outorga é o único proprietário cadastrado.
    const doProcurador = await criarP('pedro', await pdf('pedro', { unidadeId: A202 }));
    expect(doProcurador.json()).toMatchObject({
      outorganteNome: 'Lucas Morador',
      procuradorNome: 'Pedro Inquilino',
      status: 'pendente',
    });
  });

  it('a digital nasce pendente, com documento só para o outorgante assinar', async () => {
    const a = await t.sessaoAberta();
    const p = await t.ok('assembleiaProcuracaoCriar', 'julia', {
      params: { id: a.id },
      corpo: { tipo: 'digital', unidadeId: A201, procuradorUsuarioId: ID.pedro },
    });
    expect(p.status).toBe('pendente');
    const r = await t.chamar('assembleiaProcuracaoValidar', 'carlos', {
      params: { id: a.id, itemId: p.id },
      corpo: { valida: true },
    });
    expect(r.statusCode).toBe(409);
    const assinam = await t.noJardim((tx) =>
      tx
        .select({
          usuarioId: schema.documentoSignatarios.usuarioId,
          titulo: schema.documentos.titulo,
        })
        .from(schema.procuracoes)
        .innerJoin(schema.documentos, eq(schema.documentos.arquivoId, schema.procuracoes.arquivoId))
        .innerJoin(
          schema.documentoSignatarios,
          eq(schema.documentoSignatarios.documentoId, schema.documentos.id),
        )
        .where(eq(schema.procuracoes.id, p.id)),
    );
    expect(assinam).toEqual([
      { usuarioId: ID.julia, titulo: 'Procuração para a assembleia: Bloco A · 201' },
    ]);
  });
});

describe('isolamento', () => {
  it('a assembleia e as partes dela não existem para outro condomínio', async () => {
    const a = await t.sessaoAberta();
    const params = { id: a.id, itemId: a.itens[0]!.id };
    for (const [rota, corpo] of [
      ['assembleiaObter', undefined],
      ['assembleiaAtualizar', { titulo: 'X' }],
      ['assembleiaConvocar', undefined],
      ['assembleiaAbrir', undefined],
      ['assembleiaCancelar', undefined],
      ['assembleiaPresenca', { unidadeId: AURORA_11 }],
      ['assembleiaPresencas', undefined],
      ['assembleiaFalaPedir', undefined],
      ['assembleiaFalaListar', undefined],
      ['assembleiaFalaAtualizar', { status: 'falando' }],
      ['assembleiaChat', { texto: 'oi' }],
      ['assembleiaProcuracoes', undefined],
      [
        'assembleiaProcuracaoCriar',
        { tipo: 'digital', unidadeId: AURORA_11, procuradorUsuarioId: ID.lucas },
      ],
      ['assembleiaProcuracaoValidar', { valida: true }],
      ['assembleiaProcuracaoRevogar', undefined],
    ] as const) {
      const r = await t.chamar(rota, 'beatriz', { condominio: ID.aurora, params, corpo });
      expect(r.statusCode, `${rota}: ${r.body}`).toBe(404);
    }
    const lista = await t.ok('assembleiasListar', 'beatriz', { condominio: ID.aurora });
    expect(lista.itens).toEqual([]);
  });
});
