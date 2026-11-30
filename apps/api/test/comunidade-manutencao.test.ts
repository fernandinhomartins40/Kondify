/** Manutenção preventiva e contratos (PRD §5.2, §10.7). */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { idFixo } from '@kondify/db/seed';
import { criarComunidade, type Comunidade, type Pessoa } from './comunidade-ajuda.js';

const { documentos, execucoesManutencao, itensManutencao } = schema;
const FORNECEDOR = idFixo('fornecedor:jardim:limpeza');
const DO_AURORA = idFixo('fornecedor:aurora:limpeza');

let c: Comunidade;
beforeAll(async () => {
  c = await criarComunidade();
});
afterAll(async () => {
  await c.amb.fechar();
});
beforeEach(() => c.irPara('2026-11-20T12:00:00-03:00'));

describe('manutenção', () => {
  const criar = (extra: Record<string, unknown> = {}) =>
    c.ok('manutencaoCriar', 'antonia', {
      corpo: {
        titulo: "Limpeza da caixa d'água",
        categoria: 'caixa_dagua',
        recorrencia: 'semestral',
        proximoVencimento: '2026-12-01',
        ...extra,
      },
    });
  const executar = (id: string, executadoEm: string, extra = {}) =>
    c.ok('manutencaoExecucao', 'antonia', { params: { id }, corpo: { executadoEm, ...extra } });

  it('a gestão cadastra, o conselho lê e os outros não acessam', async () => {
    const item = await criar({ fornecedorId: FORNECEDOR, responsavel: 'Zelador' });
    const params = { id: item.id };
    for (const p of ['carlos', 'antonia', 'marta'] as const)
      expect((await c.ok('manutencaoListar', p)).itens.map((i) => i.id)).toContain(item.id);
    for (const p of ['rafael', 'julia', 'antonio'] as const)
      expect(await c.status('manutencaoListar', p)).toBe(403);
    for (const p of ['marta', 'rafael', 'julia', 'antonio'] as const)
      expect(await c.status('manutencaoAtualizar', p, { params, corpo: {} })).toBe(403);
    expect((await c.ok('manutencaoListar', 'beatriz')).itens).toEqual([]);
    const corpo = { executadoEm: '2026-11-20' };
    expect(await c.status('manutencaoAtualizar', 'beatriz', { params, corpo: {} })).toBe(404);
    expect(await c.status('manutencaoExecucao', 'beatriz', { params, corpo })).toBe(404);

    const mudado = await c.ok('manutencaoAtualizar', 'carlos', {
      params,
      corpo: { responsavel: 'Empresa' },
    });
    expect(mudado).toEqual({ ...item, responsavel: 'Empresa' });
    const alheio = { corpo: { fornecedorId: DO_AURORA } };
    expect(await c.status('manutencaoAtualizar', 'carlos', { params, ...alheio })).toBe(400);
  });

  it.each([
    ['mensal', '2026-10-31', '2026-11-30'],
    ['trimestral', '2026-11-20', '2027-02-20'],
    ['semestral', '2026-08-31', '2027-02-28'],
    ['anual', '2024-02-29', '2025-02-28'],
    ['bienal', '2026-11-20', '2028-11-20'],
    ['quinquenal', '2026-11-20', '2031-11-20'],
  ])('recorrência %s: executado em %s vence em %s', async (recorrencia, dia, vence) => {
    const { id } = await criar({ recorrencia });
    expect(await executar(id, dia)).toMatchObject({
      proximoVencimento: vence,
      ultimaExecucao: dia,
    });
  });

  it('execução antiga não muda o vencimento; repetida e futura são recusadas', async () => {
    const { id } = await criar();
    await executar(id, '2026-11-10');
    expect(await executar(id, '2026-05-10')).toMatchObject({
      proximoVencimento: '2027-05-10',
      ultimaExecucao: '2026-11-10',
    });
    const tentar = (executadoEm: string) =>
      c.status('manutencaoExecucao', 'carlos', { params: { id }, corpo: { executadoEm } });
    expect((await Promise.all([tentar('2026-11-15'), tentar('2026-11-15')])).sort()).toEqual([
      200, 409,
    ]);
    expect(await tentar('2026-11-21')).toBe(400);
    // 23h30 do dia 30 em São Paulo: em UTC já é dia 1º, que aqui ainda é futuro.
    await c.irPara('2026-11-30T23:30:00-03:00');
    expect(await tentar('2026-12-01')).toBe(400);
    expect(await tentar('2026-11-30')).toBe(200);
  });

  it('o item único sai dos alertas ao ser executado e volta com um novo vencimento', async () => {
    const { id } = await criar({ recorrencia: 'unica' });
    const ativo = async () =>
      (
        await c.noJardim((tx) =>
          tx.select().from(itensManutencao).where(eq(itensManutencao.id, id)),
        )
      )[0]!.ativo;
    expect(await executar(id, '2026-11-20')).toMatchObject({ proximoVencimento: '2026-12-01' });
    expect(await ativo()).toBe(false);
    expect((await c.ok('manutencaoListar', 'carlos')).itens.at(-1)!.id).toBe(id);
    const corpo = { proximoVencimento: '2027-01-10' };
    await c.ok('manutencaoAtualizar', 'carlos', { params: { id }, corpo });
    expect(await ativo()).toBe(true);
  });

  it('o laudo vira documento do conselho; arquivo de outra pessoa é recusado', async () => {
    const { id } = await criar();
    for (const dono of ['julia', 'beatriz'] as const) {
      const corpo = { executadoEm: '2026-11-20', laudoArquivoId: await c.arquivo(dono) };
      expect(await c.status('manutencaoExecucao', 'antonia', { params: { id }, corpo })).toBe(400);
    }
    const laudoArquivoId = await c.arquivo('antonia');
    await executar(id, '2026-11-20', { laudoArquivoId, custoCentavos: 1_000 });
    const [e] = await c.noJardim((tx) =>
      tx.select().from(execucoesManutencao).where(eq(execucoesManutencao.itemId, id)),
    );
    expect(e).toMatchObject({ laudoArquivoId, custoCentavos: 1_000 });
    const laudos = async (p: Pessoa) =>
      (await c.ok('documentosListar', p, { query: { pasta: 'laudos' } })).itens.map(
        (d) => d.arquivo.id,
      );
    expect(await laudos('marta')).toEqual([laudoArquivoId]);
    expect(await laudos('julia')).toEqual([]);
    expect(await c.status('arquivoBaixar', 'julia', { params: { id: laudoArquivoId } })).toBe(404);
  });
});

describe('contratos', () => {
  const criar = (extra: Record<string, unknown> = {}) =>
    c.ok('contratoCriar', 'carlos', {
      corpo: { titulo: 'Elevadores', inicio: '2026-01-01', fim: '2026-11-30', ...extra },
    });
  const atualizar = (id: string, corpo: object, quem: Pessoa = 'carlos') =>
    c.status('contratoAtualizar', quem, { params: { id }, corpo });

  it('permissões, isolamento e período', async () => {
    const k = await criar({ fornecedorId: FORNECEDOR, valorMensalCentavos: 50_000 });
    expect(k).toMatchObject({ valorMensalCentavos: 50_000, status: 'vigente', documentoId: null });
    for (const p of ['rafael', 'julia', 'antonio'] as const)
      expect(await c.status('contratosListar', p)).toBe(403);
    expect((await c.ok('contratosListar', 'marta')).itens.map((x) => x.id)).toContain(k.id);
    expect((await c.ok('contratosListar', 'beatriz')).itens).toEqual([]);
    expect(await atualizar(k.id, { titulo: 'x' }, 'marta')).toBe(403);
    expect(await atualizar(k.id, { titulo: 'x' }, 'beatriz')).toBe(404);
    expect(await atualizar(k.id, { fornecedorId: DO_AURORA })).toBe(400);
    expect(await atualizar(k.id, { inicio: '2026-12-01' })).toBe(400);
    expect(await atualizar(k.id, { fim: '2025-12-31' })).toBe(400);
    expect(await atualizar(k.id, { inicio: '2026-12-01', fim: null })).toBe(200);
  });

  it('encerra só depois do último dia em São Paulo', async () => {
    const { id } = await criar();
    const status = async () =>
      (await c.ok('contratosListar', 'carlos')).itens.find((x) => x.id === id)!.status;
    await c.irPara('2026-11-30T23:30:00-03:00');
    expect(await status()).toBe('vigente');
    await c.irPara('2026-12-01T00:00:00-03:00');
    expect(await status()).toBe('encerrado');
  });

  it('o arquivo vira documento com versões, e o assinado não é trocado', async () => {
    const k = await criar({ arquivoId: await c.arquivo('carlos') });
    const obterDoc = async () => {
      const atual = (await c.ok('contratosListar', 'marta')).itens.find((x) => x.id === k.id)!;
      return c.ok('documentoObter', 'marta', { params: { id: atual.documentoId! } });
    };
    expect(await obterDoc()).toMatchObject({ versao: 1, pasta: 'contratos' });
    expect(await c.status('documentoObter', 'julia', { params: { id: k.documentoId! } })).toBe(404);
    expect(await c.status('documentoRemover', 'carlos', { params: { id: k.documentoId! } })).toBe(
      409,
    );
    expect(await atualizar(k.id, { arquivoId: await c.arquivo('julia') })).toBe(400);
    expect(await atualizar(k.id, { arquivoId: await c.arquivo('carlos') })).toBe(200);
    const v2 = await obterDoc();
    expect(v2.versao).toBe(2);
    await c.noJardim((tx) =>
      tx.update(documentos).set({ assinado: true }).where(eq(documentos.id, v2.id)),
    );
    expect(await atualizar(k.id, { arquivoId: await c.arquivo('carlos') })).toBe(409);
    expect(await atualizar(k.id, { alertaDiasAntes: 60 })).toBe(200);
    expect((await obterDoc()).id).toBe(v2.id);
  });
});
