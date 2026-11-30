/** Documentos (PRD §10.6): quem vê, baixa, publica, versiona e remove. */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { ID } from './ajuda.js';
import { DA_JULIA, DO_PEDRO, criarComunidade, type Comunidade } from './comunidade-ajuda.js';

const { arquivos, documentoSignatarios, documentos, prestacoesContas } = schema;

let c: Comunidade;
beforeAll(async () => {
  c = await criarComunidade();
});
afterAll(async () => {
  await c.amb.fechar();
});

async function publicar(
  visibilidade: string,
  pasta = 'outros',
  extra: Record<string, unknown> = {},
) {
  const arquivoId = await c.arquivo('carlos');
  return c.ok('documentoCriar', 'carlos', {
    corpo: { titulo: `${pasta} ${visibilidade}`, pasta, visibilidade, arquivoId, ...extra },
  });
}

const PESSOAS = ['carlos', 'antonia', 'marta', 'rafael', 'julia', 'pedro', 'antonio'] as const;

/** Quem vê o documento. Lista, detalhe e download precisam concordar. */
async function quemVe(id: string) {
  const [d] = await c.noJardim((tx) =>
    tx
      .select({ caminho: arquivos.caminho })
      .from(documentos)
      .innerJoin(arquivos, eq(arquivos.id, documentos.arquivoId))
      .where(eq(documentos.id, id)),
  );
  const destino = join(c.amb.config.arquivosDir, d!.caminho);
  await mkdir(dirname(destino), { recursive: true });
  await writeFile(destino, '%PDF-teste');
  const veem: string[] = [];
  for (const p of PESSOAS) {
    const lista = await c.ok('documentosListar', p);
    const naLista = lista.itens.some((x) => x.id === id);
    const detalhe = await c.status('documentoObter', p, { params: { id } });
    const download = await c.status('documentoBaixar', p, { params: { id } });
    expect([detalhe, download], p).toEqual(naLista ? [200, 200] : [404, 404]);
    if (naLista) veem.push(p);
  }
  for (const nome of ['documentoObter', 'documentoBaixar'] as const)
    expect(await c.status(nome, 'lucas', { params: { id } })).toBe(404);
  return veem;
}

describe('visibilidade', () => {
  it('por papel, visibilidade e pasta', async () => {
    const gestao = ['carlos', 'antonia'];
    const conselho = [...gestao, 'marta', 'rafael'];
    const moradores = [...conselho, 'julia', 'pedro'];
    expect(await quemVe((await publicar('gestao')).id)).toEqual(gestao);
    expect(await quemVe((await publicar('conselho', 'atas')).id)).toEqual(conselho);
    // O porteiro não vê o que pode ter dado financeiro.
    expect(await quemVe((await publicar('publica', 'prestacoes_contas')).id)).toEqual(moradores);
    expect(await quemVe((await publicar('publica', 'atas')).id)).toEqual(moradores);
    for (const pasta of ['convencao', 'regimento'])
      expect(await quemVe((await publicar('publica', pasta)).id)).toEqual([
        ...moradores,
        'antonio',
      ]);
    expect(await quemVe((await publicar('conselho', 'regimento')).id)).toEqual(conselho);
  });

  it('quem precisa assinar lê o documento restrito', async () => {
    const { id } = await publicar('gestao', 'contratos');
    await c.noJardim((tx) =>
      tx
        .insert(documentoSignatarios)
        .values({ condominioId: ID.jardim, documentoId: id, usuarioId: ID.julia }),
    );
    expect(await quemVe(id)).toEqual(['carlos', 'antonia', 'julia']);
  });

  it('nada consta: nem o morador da unidade, nem o de outra, nem o arquivo pelo id', async () => {
    const nada = await c.ok('nadaConsta', 'carlos', { params: { id: DA_JULIA } });
    // A Júlia tem cobrança vencida no seed: sem declaração.
    expect(nada).toMatchObject({ nadaConsta: false, documentoId: null });
    await c.noJardim((tx) =>
      tx
        .update(schema.cobrancas)
        .set({ status: 'paga' })
        .where(eq(schema.cobrancas.unidadeId, DO_PEDRO)),
    );
    const { documentoId } = await c.ok('nadaConsta', 'carlos', { params: { id: DO_PEDRO } });
    expect(await quemVe(documentoId!)).toEqual(['carlos', 'antonia']);
    const { arquivo } = await c.ok('documentoObter', 'carlos', { params: { id: documentoId! } });
    for (const p of ['julia', 'pedro', 'antonio'] as const)
      expect(await c.status('arquivoBaixar', p, { params: { id: arquivo.id } })).toBe(404);
  });

  it('prestação de contas: só os moradores veem depois de publicada', async () => {
    const { id } = await publicar('conselho', 'prestacoes_contas');
    expect(await quemVe(id)).not.toContain('julia');
    await c.noJardim((tx) =>
      tx.update(documentos).set({ visibilidade: 'publica' }).where(eq(documentos.id, id)),
    );
    expect(await quemVe(id)).toContain('julia');
  });

  it('filtra por pasta e pagina sem repetir nem usar cursor de documento restrito', async () => {
    const restrito = await publicar('gestao', 'laudos');
    for (let i = 0; i < 3; i++) await publicar('publica', 'laudos');
    const query = { pasta: 'laudos', limite: '2' };
    const p1 = await c.ok('documentosListar', 'julia', { query });
    const p2 = await c.ok('documentosListar', 'julia', {
      query: { ...query, cursor: p1.proximoCursor! },
    });
    expect(p2.proximoCursor).toBeNull();
    const ids = [...p1.itens, ...p2.itens].map((d) => d.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    expect(ids).not.toContain(restrito.id);
    const r = await c.chamar('documentosListar', 'julia', { query: { cursor: restrito.id } });
    expect(r.statusCode).toBe(404);
  });
});

describe('publicação', () => {
  it('o contador publica só o fiscal e vê o que enviou; os demais não publicam', async () => {
    const corpo = async (pasta: string, quem: 'rafael' | 'marta' | 'julia' = 'rafael') => ({
      corpo: {
        titulo: 'Nota',
        pasta,
        visibilidade: 'gestao',
        arquivoId: await c.arquivo(quem),
      },
    });
    const { id } = await c.ok('documentoCriar', 'rafael', await corpo('outros'));
    expect(await quemVe(id)).toEqual(['carlos', 'antonia', 'rafael']);
    for (const pasta of ['atas', 'convencao', 'contratos'])
      expect(await c.status('documentoCriar', 'rafael', await corpo(pasta))).toBe(403);
    expect(await c.status('documentoCriar', 'marta', await corpo('outros', 'marta'))).toBe(403);
    expect(await c.status('documentoCriar', 'julia', await corpo('outros', 'julia'))).toBe(403);
  });

  it('recusa arquivo de outra pessoa ou de outro condomínio', async () => {
    for (const arquivoId of [await c.arquivo('julia'), await c.arquivo('beatriz')]) {
      const r = await c.chamar('documentoCriar', 'carlos', {
        corpo: { titulo: 'x', pasta: 'outros', visibilidade: 'publica', arquivoId },
      });
      expect(r.statusCode).toBe(400);
      expect(r.json().campos).toHaveProperty('arquivoId');
    }
  });

  it('nova versão é outro documento, uma por vez, e a assinada não muda nem sai', async () => {
    const v1 = await publicar('publica', 'regimento');
    await c.noJardim((tx) =>
      tx.update(documentos).set({ assinado: true }).where(eq(documentos.id, v1.id)),
    );
    const envios = await Promise.all(
      [1, 2].map(async () =>
        c.chamar('documentoCriar', 'carlos', {
          corpo: {
            titulo: 'Regimento novo',
            pasta: 'regimento',
            visibilidade: 'publica',
            arquivoId: await c.arquivo('carlos'),
            versaoDe: v1.id,
          },
        }),
      ),
    );
    expect(envios.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(envios.find((r) => r.statusCode === 200)!.json()).toMatchObject({
      versao: 2,
      assinado: false,
    });
    expect(await c.ok('documentoObter', 'julia', { params: { id: v1.id } })).toEqual({
      ...v1,
      assinado: true,
    });
    const r = await c.chamar('documentoRemover', 'carlos', { params: { id: v1.id } });
    expect([r.statusCode, r.json().codigo]).toEqual([409, 'estado_invalido']);
  });

  it('versão: recusa outra pasta, outro condomínio, documento oculto e prestação de contas', async () => {
    const enviar = async (quem: 'carlos' | 'rafael', versaoDe: string, pasta = 'outros') =>
      c.status('documentoCriar', quem, {
        corpo: {
          titulo: 'x',
          pasta,
          visibilidade: 'publica',
          arquivoId: await c.arquivo(quem),
          versaoDe,
        },
      });
    const oculto = await publicar('gestao', 'outros');
    expect(await enviar('carlos', oculto.id, 'laudos')).toBe(400);
    expect(await enviar('rafael', oculto.id)).toBe(400);
    const alheio = await c.ok('documentoCriar', 'beatriz', {
      corpo: {
        titulo: 'Do Aurora',
        pasta: 'outros',
        visibilidade: 'publica',
        arquivoId: await c.arquivo('beatriz'),
      },
    });
    expect(await enviar('carlos', alheio.id)).toBe(400);
    expect(await c.status('documentoObter', 'carlos', { params: { id: alheio.id } })).toBe(404);
    expect(await c.status('documentoRemover', 'carlos', { params: { id: alheio.id } })).toBe(404);

    const prestacao = await publicar('conselho', 'prestacoes_contas');
    await c.noJardim((tx) =>
      tx.insert(prestacoesContas).values({
        condominioId: ID.jardim,
        competencia: '2026-10',
        balancete: {},
        documentoId: prestacao.id,
      }),
    );
    expect(await enviar('rafael', prestacao.id, 'prestacoes_contas')).toBe(409);
    expect(await c.status('documentoRemover', 'carlos', { params: { id: prestacao.id } })).toBe(
      409,
    );
  });

  it('só síndico e subsíndico removem', async () => {
    const { id } = await publicar('publica');
    for (const p of ['antonia', 'marta', 'rafael', 'julia', 'antonio'] as const)
      expect(await c.status('documentoRemover', p, { params: { id } })).toBe(403);
    expect(await c.status('documentoRemover', 'carlos', { params: { id } })).toBe(204);
    expect(await c.status('documentoObter', 'carlos', { params: { id } })).toBe(404);
  });
});
