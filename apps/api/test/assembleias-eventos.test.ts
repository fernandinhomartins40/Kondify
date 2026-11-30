/**
 * SSE da assembleia (D4) com HTTP de verdade: menos de 2 s, sem dados no NOTIFY, sem vazamento
 * entre condomínios, limite por usuário e permissão conferida em conexões abertas.
 *
 * No PGlite, o LISTEN/NOTIFY é dentro da própria instância. A conexão separada e a reconexão só
 * são testadas com Postgres real (TESTE_DATABASE_URL).
 */
import type { AddressInfo } from 'node:net';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { escutar, schema } from '@kondify/db';
import type { EventoAssembleia } from '@kondify/shared/api';
import { centralDeEventos } from '../src/servicos/assembleiasEventos.js';
import { ID, sessaoDe } from './ajuda.js';
import { A102, criarAssembleias, type Teste } from './assembleias-ajuda.js';

let t: Teste;
let base: string;
const avisos: string[] = [];
let parar: () => Promise<void>;

beforeAll(async () => {
  t = await criarAssembleias();
  await t.amb.app.listen({ host: '127.0.0.1', port: 0 });
  base = `http://127.0.0.1:${(t.amb.app.server.address() as AddressInfo).port}`;
  parar = await escutar(
    t.amb.banco.db,
    'kondify_assembleia',
    (x) => avisos.push(x),
    () => {},
  );
});
afterAll(async () => {
  await parar();
  await t.amb.fechar();
});

const central = () => centralDeEventos(t.amb.app.deps);

async function conectar(id: string, cookie: string, condominio = ID.jardim) {
  const aborto = new AbortController();
  const r = await fetch(`${base}/api/assembleias/${id}/eventos`, {
    headers: { cookie, 'x-condominio': condominio },
    signal: aborto.signal,
  });
  const c = {
    status: r.status,
    headers: r.headers,
    eventos: [] as EventoAssembleia[],
    texto: '',
    fim: false,
    fechar: () => aborto.abort(),
    /** Espera um evento novo, em no máximo 2 s. */
    async esperar(tipo: EventoAssembleia['tipo'], desde = 0) {
      await vi.waitFor(() => expect(c.eventos.slice(desde).map((e) => e.tipo)).toContain(tipo), {
        timeout: 2000,
        interval: 20,
      });
      return c.eventos.slice(desde).find((e) => e.tipo === tipo)!;
    },
  };
  if (r.status !== 200) {
    c.texto = await r.text();
    return c;
  }
  void (async () => {
    const leitor = r.body!.getReader();
    const decodificador = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await leitor.read();
        if (done) break;
        c.texto += decodificador.decode(value, { stream: true });
        c.eventos = c.texto
          .split('\n\n')
          .slice(0, -1)
          .filter((x) => x.startsWith('data: '))
          .map((x) => JSON.parse(x.slice(6)) as EventoAssembleia);
      }
    } catch {
      // abortada pelo teste
    }
    c.fim = true;
  })();
  return c;
}

const semConexoes = () =>
  vi.waitFor(() => expect(central().total).toBe(0), { timeout: 2000, interval: 20 });

describe('SSE', () => {
  it('manda o estado ao conectar e cada mudança em menos de 2 s, sem votos no caminho', async () => {
    await t.quitar(A102);
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    const c = await conectar(a.id, t.cookie('pedro'));
    expect(c.status).toBe(200);
    expect(c.headers.get('content-type')).toContain('text/event-stream');
    expect(c.headers.get('cache-control')).toContain('no-store');
    expect(c.headers.get('x-content-type-options')).toBe('nosniff');
    await c.esperar('item');
    expect(c.eventos.slice(0, 4)).toEqual([
      { tipo: 'status', status: 'aberta' },
      { tipo: 'presenca', presentes: 0, pesoPresente: '0.000000' },
      { tipo: 'fala', fila: [] },
      { tipo: 'item', itemId: a.itens[0]!.id, status: 'pendente' },
    ]);

    avisos.length = 0;
    let n = c.eventos.length;
    await t.ok('assembleiaPresenca', 'marta', { params, corpo: { unidadeId: A102 } });
    expect(await c.esperar('presenca', n)).toEqual({
      tipo: 'presenca',
      presentes: 1,
      pesoPresente: '0.125000',
    });

    n = c.eventos.length;
    await t.ok('assembleiaFalaPedir', 'julia', { params });
    expect(await c.esperar('fala', n)).toMatchObject({ fila: [{ status: 'aguardando' }] });

    n = c.eventos.length;
    await t.ok('assembleiaChat', 'julia', { params, corpo: { texto: 'texto-do-chat' } });
    expect(await c.esperar('chat', n)).toMatchObject({ texto: 'texto-do-chat' });

    n = c.eventos.length;
    await t.abrirItem(a);
    expect(await c.esperar('item', n)).toMatchObject({ status: 'aberto' });
    await c.esperar('status', n);

    // Votar não gera evento nenhum: nem o voto, nem a hora dele.
    const antes = { eventos: c.eventos.length, avisos: avisos.length };
    expect((await t.votar(a, 'marta', A102, 'nao')).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 500));
    expect({ eventos: c.eventos.length, avisos: avisos.length }).toEqual(antes);

    n = c.eventos.length;
    await t.encerrarItem(a);
    expect(await c.esperar('resultado', n)).toMatchObject({
      itemId: a.itens[0]!.id,
      resultado: { aprovado: false, pesoTotalVotante: '0.125000' },
    });

    // O NOTIFY só leva ids e o tipo.
    expect(avisos.length).toBeGreaterThan(4);
    for (const x of avisos) {
      const { tipo, condominioId, assembleiaId, id, ...resto } = JSON.parse(x) as Record<
        string,
        string
      >;
      expect(resto).toEqual({});
      expect([condominioId, assembleiaId]).toEqual([ID.jardim, a.id]);
      expect(['status', 'presenca', 'fala', 'item', 'chat']).toContain(tipo);
      if (id) expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
    c.fechar();
    await semConexoes();
  });

  it('ninguém entra nem recebe nada de outro condomínio', async () => {
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    expect((await conectar(a.id, t.cookie('beatriz'))).status).toBe(403);
    expect((await conectar(a.id, t.cookie('beatriz'), ID.aurora)).status).toBe(404);
    // Lucas está nos dois condomínios, mas a assembleia não existe no Aurora.
    expect((await conectar(a.id, t.cookie('lucas'), ID.aurora)).status).toBe(404);
    expect((await conectar(a.id, 'kondify_sessao=invalida')).status).toBe(401);

    const [doAurora] = await t.amb.banco.db
      .insert(schema.assembleias)
      .values({
        condominioId: ID.aurora,
        tipo: 'AGE',
        titulo: 'Do Aurora',
        dataHora: t.amb.relogio.agora(),
        modalidade: 'virtual',
        status: 'aberta',
        requisitosConfirmadosEm: t.amb.relogio.agora(),
        criadoPor: ID.beatriz,
      })
      .returning();
    const [jardim, aurora] = [
      await conectar(a.id, t.cookie('julia')),
      await conectar(doAurora!.id, t.cookie('beatriz'), ID.aurora),
    ];
    await aurora.esperar('status');
    await jardim.esperar('status');
    const antes = aurora.eventos.length;
    await t.ok('assembleiaChat', 'julia', { params, corpo: { texto: 'só do Jardim' } });
    await jardim.esperar('chat');

    // Avisos forjados: condomínio trocado, tipo desconhecido e texto inválido.
    for (const x of [
      { condominioId: ID.jardim, assembleiaId: doAurora!.id, tipo: 'status' },
      { condominioId: ID.aurora, assembleiaId: doAurora!.id, tipo: 'constructor' },
      { condominioId: ID.aurora, assembleiaId: doAurora!.id, tipo: 'item', id: "' or 1=1" },
    ])
      await t.amb.banco.db.execute(
        sql`select pg_notify('kondify_assembleia', ${JSON.stringify(x)})`,
      );
    await t.amb.banco.db.execute(sql`select pg_notify('kondify_assembleia', 'lixo')`);
    await new Promise((r) => setTimeout(r, 500));
    expect(aurora.eventos).toHaveLength(antes);
    expect(aurora.texto).not.toContain('só do Jardim');
    jardim.fechar();
    aurora.fechar();
    await semConexoes();
  });

  it('até 3 conexões por usuário, mesmo simultâneas, e a vaga volta ao desconectar', async () => {
    const a = await t.sessaoAberta();
    const abrir = () => conectar(a.id, t.cookie('julia'));
    const lista = await Promise.all([abrir(), abrir(), abrir(), abrir(), abrir()]);
    expect(lista.map((c) => c.status).sort()).toEqual([200, 200, 200, 429, 429]);
    expect(central().total).toBe(3);
    const outro = await conectar(a.id, t.cookie('pedro'));
    expect(outro.status).toBe(200);
    for (const c of [...lista, outro]) c.fechar();
    await semConexoes();
    const nova = await abrir();
    expect(nova.status).toBe(200);
    nova.fechar();
    await semConexoes();
  });

  it('quem perde o acesso é desconectado antes de receber o próximo evento', async () => {
    const a = await t.sessaoAberta();
    const params = { id: a.id };
    const vinculo = (ativo: boolean) =>
      t.noJardim((tx) =>
        tx
          .update(schema.membros)
          .set({ ativo })
          .where(and(eq(schema.membros.usuarioId, ID.pedro))),
      );
    const c = await conectar(a.id, t.cookie('pedro'));
    const fica = await conectar(a.id, t.cookie('julia'));
    await c.esperar('item');
    await fica.esperar('item');
    await vinculo(false);
    await t.ok('assembleiaChat', 'julia', { params, corpo: { texto: 'depois da saída' } });
    await fica.esperar('chat');
    await vi.waitFor(() => expect(c.fim).toBe(true), { timeout: 2000 });
    expect(c.texto).not.toContain('depois da saída');
    await vinculo(true);

    // Sessão revogada: sai no heartbeat, e quem continua com acesso recebe o ping.
    const cookie = await sessaoDe(t.amb, ID.pedro);
    const d = await conectar(a.id, cookie);
    await d.esperar('item');
    await t.amb.banco.db
      .update(schema.sessoes)
      .set({ revogadaEm: t.amb.relogio.agora() })
      .where(eq(schema.sessoes.usuarioId, ID.pedro));
    await central().verificar();
    await vi.waitFor(() => expect(d.fim).toBe(true), { timeout: 2000 });
    await vi.waitFor(() => expect(fica.texto).toContain(': ping'), { timeout: 2000 });

    // Depois de 1 h, precisa reconectar e passar por toda a guarda.
    expect(fica.fim).toBe(false);
    t.amb.relogio.avancar(60 * 60_000);
    await central().verificar();
    await vi.waitFor(() => expect(fica.fim).toBe(true), { timeout: 2000 });
    await semConexoes();
  });

  it('desligar a API encerra as conexões abertas', async () => {
    const a = await t.sessaoAberta();
    const c = await conectar(a.id, t.cookie('julia'));
    await c.esperar('item');
    const app = t.amb.app;
    const inicio = Date.now();
    await t.amb.reiniciar();
    expect(Date.now() - inicio).toBeLessThan(4000);
    await vi.waitFor(() => expect(c.fim).toBe(true), { timeout: 2000 });
    expect(centralDeEventos(app.deps).total).toBe(0);
  });
});
