import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@kondify/db';
import { criarBancoTeste, type BancoTeste } from '@kondify/db/teste';
import { criarExecucao } from '../src/execucao.js';
import {
  concluirJob,
  descreverErro,
  ErroJob,
  esperaAposFalha,
  falharJob,
  LEASE_MS,
  pegarJob,
  processarFila,
  type HandlerJob,
} from '../src/fila.js';
import { AGORA, criarLog, depois, inserirJob, lerJob } from './apoio.js';

let b: BancoTeste;
beforeAll(async () => {
  b = await criarBancoTeste();
});
afterAll(() => b.fechar());
beforeEach(async () => {
  await b.db.delete(schema.jobs);
});

const rodar = (handler: HandlerJob, agora = AGORA, log = criarLog()) =>
  processarFila({ db: b.db, log, handlers: { teste: handler }, agora: () => agora });

describe('fila no Postgres (D3)', () => {
  it('dois workers nunca pegam o mesmo job', async () => {
    for (let i = 0; i < 6; i++) await inserirJob(b.db, { tipo: 'teste', payload: { i } });
    const vistos: unknown[] = [];
    const handler: HandlerJob = async (j) => {
      await new Promise((r) => setTimeout(r, 2));
      vistos.push(j.payload.i);
    };
    await Promise.all([rodar(handler), rodar(handler), rodar(handler)]);
    expect([...vistos].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('roda o handler sem transação aberta e apaga o payload ao concluir', async () => {
    const id = await inserirJob(b.db, { tipo: 'teste', payload: { link: 'segredo' } });
    // No PGlite, uma transação aberta travaria esta consulta.
    await rodar(async () => {
      expect((await lerJob(b.db, id)).status).toBe('executando');
    });
    expect(await lerJob(b.db, id)).toMatchObject({
      status: 'concluido',
      payload: {},
      tentativas: 1,
      bloqueadoAte: null,
    });
  });

  it('não pega job futuro nem tipo sem handler', async () => {
    const futuro = await inserirJob(b.db, { tipo: 'teste', executarEm: depois(1000) });
    const outro = await inserirJob(b.db, { tipo: 'bancos.registrar' });
    expect(await rodar(async () => {})).toBe(0);
    for (const id of [futuro, outro])
      expect(await lerJob(b.db, id)).toMatchObject({ status: 'pendente', tentativas: 0 });
  });

  it('lease: só vale para outro worker depois de vencer, e quem o perdeu não altera o job', async () => {
    const log = criarLog();
    const id = await inserirJob(b.db, { tipo: 'teste', payload: { a: 1 } });
    const primeiro = (await pegarJob(b.db, ['teste'], AGORA, log))!;
    expect(await pegarJob(b.db, ['teste'], depois(LEASE_MS - 1), log)).toBeNull();
    const t2 = depois(LEASE_MS + 1);
    const segundo = (await pegarJob(b.db, ['teste'], t2, log))!;
    expect(segundo).toMatchObject({ id, tentativas: 2 });

    expect(await concluirJob(b.db, primeiro, t2)).toBe(false);
    expect((await falharJob(b.db, primeiro, new Error('x'), t2)).gravou).toBe(false);
    expect(await lerJob(b.db, id)).toMatchObject({ status: 'executando', payload: { a: 1 } });
    expect(await concluirJob(b.db, segundo, t2)).toBe(true);
    expect(await concluirJob(b.db, segundo, t2)).toBe(false);
  });

  it('reprocessado pelo painel (tentativas zeradas), o dono antigo continua sem poder', async () => {
    const log = criarLog();
    const id = await inserirJob(b.db, { tipo: 'teste' });
    const antigo = (await pegarJob(b.db, ['teste'], AGORA, log))!;
    await b.db.update(schema.jobs).set({ status: 'pendente', tentativas: 0, bloqueadoAte: null });
    const novo = (await pegarJob(b.db, ['teste'], depois(1000), log))!;
    expect(novo.tentativas).toBe(antigo.tentativas);
    expect(await concluirJob(b.db, antigo, depois(1000))).toBe(false);
    expect((await lerJob(b.db, id)).status).toBe('executando');
  });

  it('quem perdeu o lease no meio do handler não grava o payload nem conclui', async () => {
    const log = criarLog();
    const id = await inserirJob(b.db, { tipo: 'teste' });
    let enviou = false;
    await rodar(
      async (_j, ctx) => {
        await pegarJob(b.db, ['teste'], depois(LEASE_MS + 1), log);
        await ctx.gravarPayload({ marca: true });
        enviou = true;
      },
      AGORA,
      log,
    );
    expect(enviou).toBe(false);
    expect(await lerJob(b.db, id)).toMatchObject({
      status: 'executando',
      tentativas: 2,
      payload: {},
    });
    expect(log.linhas.join()).toContain('lease perdido');
  });

  it('backoff exponencial e dead-letter na 8ª tentativa', async () => {
    const id = await inserirJob(b.db, { tipo: 'teste', payload: { a: 1 } });
    let agora = AGORA;
    for (let n = 1; n <= 8; n++) {
      expect(
        await rodar(async () => {
          throw new ErroJob('fora do ar');
        }, agora),
      ).toBe(1);
      const j = await lerJob(b.db, id);
      expect(j.tentativas).toBe(n);
      if (n === 8) {
        expect(j).toMatchObject({ status: 'morto', ultimoErro: 'fora do ar', payload: { a: 1 } });
        break;
      }
      expect(j.status).toBe('falhou');
      expect(j.executarEm.getTime() - agora.getTime()).toBe(30_000 * 2 ** (n - 1));
      expect(await rodar(async () => {}, new Date(j.executarEm.getTime() - 1))).toBe(0);
      agora = j.executarEm;
    }
    expect(await rodar(async () => {}, depois(86_400_000, agora))).toBe(0);
    expect(esperaAposFalha(20)).toBe(60 * 60_000);
  });

  it('falha definitiva vai direto ao dead-letter; lease vencido na última tentativa também', async () => {
    const definitivo = await inserirJob(b.db, { tipo: 'teste', payload: { link: 'x' } });
    await rodar(async () => {
      throw new ErroJob('recusado', { definitivo: true, limparPayload: true });
    });
    expect(await lerJob(b.db, definitivo)).toMatchObject({
      status: 'morto',
      tentativas: 1,
      payload: {},
    });
    const travado = await inserirJob(b.db, {
      tipo: 'teste',
      status: 'executando',
      tentativas: 8,
      bloqueadoAte: depois(-1),
    });
    const log = criarLog();
    expect(await rodar(async () => {}, AGORA, log)).toBe(0);
    expect((await lerJob(b.db, travado)).status).toBe('morto');
    expect(log.linhas.join()).toContain('dead-letter');
  });

  it('adiar não gasta tentativa', async () => {
    const id = await inserirJob(b.db, { tipo: 'teste', payload: { a: 1 } });
    await rodar(async () => ({ adiarPara: depois(60_000) }));
    expect(await lerJob(b.db, id)).toMatchObject({
      status: 'pendente',
      tentativas: 0,
      executarEm: depois(60_000),
      payload: { a: 1 },
    });
  });

  it('erro inesperado não leva a mensagem para o log nem para o banco', async () => {
    const log = criarLog();
    const id = await inserirJob(b.db, { tipo: 'teste' });
    await rodar(
      async () => {
        throw Object.assign(new Error('params: julia@kondify.test'), { code: '23505' });
      },
      AGORA,
      log,
    );
    expect((await lerJob(b.db, id)).ultimoErro).toBe('erro inesperado: Error 23505');
    expect(log.linhas.join()).not.toContain('julia');
    expect(descreverErro(null)).toBe('erro inesperado: Error');
  });
});

describe('desligamento', () => {
  it('termina o job atual, não pega outro e espera o que está em andamento', async () => {
    const a = await inserirJob(b.db, { tipo: 'teste', executarEm: depois(-2) });
    const c = await inserirJob(b.db, { tipo: 'teste', executarEm: depois(-1) });
    const execucao = criarExecucao();
    let liberar!: () => void;
    let comecou!: () => void;
    const inicio = new Promise<void>((r) => (comecou = r));
    const rodada = execucao.rodar(() =>
      processarFila({
        db: b.db,
        log: criarLog(),
        agora: () => AGORA,
        continuar: execucao.continuar,
        handlers: {
          teste: () => {
            comecou();
            return new Promise<void>((r) => (liberar = r));
          },
        },
      }),
    );
    await inicio;
    const fim = execucao.encerrar(10_000);
    liberar();
    await fim;
    expect((await lerJob(b.db, a)).status).toBe('concluido');
    expect(await lerJob(b.db, c)).toMatchObject({ status: 'pendente', tentativas: 0 });
    await rodada;
    let rodou = false;
    await execucao.rodar(async () => (rodou = true));
    expect(rodou).toBe(false);
  });

  it('não espera para sempre', async () => {
    const execucao = criarExecucao();
    void execucao.rodar(() => new Promise(() => {}));
    await execucao.encerrar(5);
    expect(execucao.continuar()).toBe(false);
  });
});
