/**
 * Eventos da assembleia por SSE (D4, plano §6.3).
 *
 * - Uma conexão LISTEN por processo, aberta na primeira conexão SSE. O NOTIFY só leva ids
 *   (`publicar`): o dado é lido de novo, dentro do condomínio (RLS), com o estado atual.
 * - Antes de CADA envio, e a cada 25 s, o servidor confere de novo a sessão, o 2FA e o vínculo de
 *   quem está conectado. Quem perdeu o acesso é desconectado sem receber o evento.
 * - A conexão dura até 1 h. Ao reconectar, o cliente passa por toda a guarda outra vez e recebe o
 *   estado completo. O mesmo estado é reenviado quando o LISTEN reconecta, para cobrir avisos
 *   perdidos.
 */
import type { ServerResponse } from 'node:http';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { comCondominio, comPlataforma, escutar, schema, type Transacao } from '@kondify/db';
import { PAPEIS_COM_2FA, type PapelCondominio } from '@kondify/shared';
import { EventoAssembleia, ROTAS } from '@kondify/shared/api';
import type { z } from 'zod';
import type { Deps } from '../contexto.js';
import { falha } from '../http/erros.js';
import { CANAL_EVENTOS, filaDeFala, type TipoAviso } from './assembleias.js';

const { assembleiaItens, assembleias, membros, mensagensAssembleia, presencas, sessoes, usuarios } =
  schema;

const HEARTBEAT_MS = 25_000;
/** Junta avisos seguidos do mesmo assunto (o limite é 2 s). */
const ESPERA_MS = 150;
const DURACAO_MAXIMA_MS = 60 * 60_000;
const MAX_POR_USUARIO = 3;
const MAX_POR_ASSEMBLEIA = 500;
/** Cliente que não lê: melhor desconectar do que acumular memória. */
const MAX_PENDENTE_BYTES = 256 * 1024;

type Evento = z.input<typeof EventoAssembleia>;

interface Conexao {
  usuarioId: string;
  sessaoId: string;
  abertaEm: number;
  saida: ServerResponse;
}

interface Sala {
  condominioId: string;
  assembleiaId: string;
  conexoes: Set<Conexao>;
  /** Um envio por vez: um estado antigo nunca sai depois de um mais novo. */
  cadeia: Promise<void>;
  agendados: Set<string>;
}

interface Aviso {
  condominioId: string;
  assembleiaId: string;
  tipo: TipoAviso;
  id?: string;
}

/* ---------------------------------------------------------------- leitura */

async function lerStatus(tx: Transacao, id: string): Promise<Evento[]> {
  const [a] = await tx
    .select({ status: assembleias.status })
    .from(assembleias)
    .where(eq(assembleias.id, id));
  return a ? [{ tipo: 'status', status: a.status as 'aberta' }] : [];
}

async function lerPresenca(tx: Transacao, id: string): Promise<Evento[]> {
  const [p] = await tx
    .select({
      presentes: sql<number>`count(*)::int`,
      pesoPresente: sql<string>`coalesce(sum(${presencas.peso}), 0)::numeric(12, 6)::text`,
    })
    .from(presencas)
    .where(eq(presencas.assembleiaId, id));
  return [{ tipo: 'presenca', ...p! }];
}

/** O resultado só sai com o item encerrado: não há parcial. */
async function lerItens(tx: Transacao, id: string, itemId?: string): Promise<Evento[]> {
  const itens = await tx
    .select()
    .from(assembleiaItens)
    .where(
      and(
        eq(assembleiaItens.assembleiaId, id),
        itemId ? eq(assembleiaItens.id, itemId) : undefined,
      ),
    )
    .orderBy(asc(assembleiaItens.ordem));
  return itens.flatMap((i): Evento[] => [
    { tipo: 'item', itemId: i.id, status: i.status as 'aberto' },
    ...(i.status === 'encerrado' && i.resultado
      ? [{ tipo: 'resultado', itemId: i.id, resultado: i.resultado } as Evento]
      : []),
  ]);
}

async function lerMensagem(tx: Transacao, id: string, mensagemId?: string): Promise<Evento[]> {
  if (!mensagemId) return [];
  const [m] = await tx
    .select({
      id: mensagensAssembleia.id,
      autor: usuarios.nome,
      texto: mensagensAssembleia.texto,
      em: mensagensAssembleia.criadoEm,
    })
    .from(mensagensAssembleia)
    .innerJoin(usuarios, eq(usuarios.id, mensagensAssembleia.usuarioId))
    .where(
      and(
        eq(mensagensAssembleia.id, mensagemId),
        eq(mensagensAssembleia.assembleiaId, id),
        eq(mensagensAssembleia.oculta, false),
      ),
    );
  return m ? [{ tipo: 'chat', ...m, em: m.em.toISOString() }] : [];
}

const lerFala = async (tx: Transacao, id: string): Promise<Evento[]> => [
  { tipo: 'fala', fila: await filaDeFala(tx, id) },
];

const LEITORES: Record<TipoAviso, (tx: Transacao, id: string, alvo?: string) => Promise<Evento[]>> =
  {
    status: lerStatus,
    presenca: lerPresenca,
    fala: lerFala,
    item: lerItens,
    chat: lerMensagem,
  };

async function lerTudo(tx: Transacao, id: string): Promise<Evento[]> {
  return [
    ...(await lerStatus(tx, id)),
    ...(await lerPresenca(tx, id)),
    ...(await lerFala(tx, id)),
    ...(await lerItens(tx, id)),
  ];
}

const RE_UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Qualquer papel do banco pode dar NOTIFY: o aviso é conferido como entrada externa. */
function lerAviso(texto: string): Aviso | null {
  try {
    const a = JSON.parse(texto) as Aviso;
    const ids = [a.condominioId, a.assembleiaId, ...(a.id === undefined ? [] : [a.id])];
    return Object.hasOwn(LEITORES, a.tipo) && ids.every((id) => RE_UUID.test(id)) ? a : null;
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- central */

export class CentralEventos {
  private readonly salas = new Map<string, Sala>();
  private escuta: Promise<() => Promise<void>> | null = null;
  private relogio: NodeJS.Timeout | null = null;
  private fechada = false;

  constructor(private readonly deps: Deps) {}

  get total(): number {
    return this.conexoes().length;
  }

  private conexoes(): Conexao[] {
    return [...this.salas.values()].flatMap((s) => [...s.conexoes]);
  }

  /** Abre o LISTEN do processo, se ainda não houver. Se falhar, a próxima conexão tenta de novo. */
  async iniciar(): Promise<void> {
    if (this.fechada) throw falha('banco_indisponivel');
    this.escuta ??= escutar(
      this.deps.db,
      CANAL_EVENTOS,
      (texto) => this.receber(texto),
      () => this.sincronizar(),
    );
    const atual = this.escuta;
    try {
      await atual;
    } catch {
      if (this.escuta === atual) this.escuta = null;
      throw falha('banco_indisponivel');
    }
    this.relogio ??= setInterval(() => void this.verificar(), HEARTBEAT_MS).unref();
  }

  /** Confere os limites e guarda a vaga sem `await` no meio: pedidos simultâneos não passam. */
  entrar(
    alvo: { condominioId: string; assembleiaId: string },
    quem: { usuarioId: string; sessaoId: string },
    abrir: () => ServerResponse,
  ): void {
    if (this.fechada) throw falha('banco_indisponivel');
    let sala = this.salas.get(alvo.assembleiaId);
    const doUsuario = this.conexoes().filter((c) => c.usuarioId === quem.usuarioId);
    if (doUsuario.length >= MAX_POR_USUARIO || (sala?.conexoes.size ?? 0) >= MAX_POR_ASSEMBLEIA)
      throw falha('limite_requisicoes', 'Há muitas conexões abertas nesta assembleia.');
    if (!sala) {
      sala = { ...alvo, conexoes: new Set(), cadeia: Promise.resolve(), agendados: new Set() };
      this.salas.set(alvo.assembleiaId, sala);
    }
    const daSala = sala;
    const conexao: Conexao = {
      ...quem,
      abertaEm: this.deps.relogio.agora().getTime(),
      saida: abrir(),
    };
    daSala.conexoes.add(conexao);
    conexao.saida.on('error', () => conexao.saida.destroy());
    conexao.saida.on('close', () => {
      daSala.conexoes.delete(conexao);
      if (!daSala.conexoes.size && this.salas.get(daSala.assembleiaId) === daSala)
        this.salas.delete(daSala.assembleiaId);
    });
    this.enfileirar(daSala, lerTudo, () => [conexao]);
  }

  private receber(texto: string): void {
    const aviso = lerAviso(texto);
    const sala = aviso && this.salas.get(aviso.assembleiaId);
    if (!sala || sala.condominioId !== aviso.condominioId) return;
    this.agendar(sala, `${aviso.tipo}:${aviso.id ?? ''}`, (tx, id) =>
      LEITORES[aviso.tipo](tx, id, aviso.id),
    );
  }

  /** O LISTEN (re)conectou: avisos podem ter se perdido, então todos recebem o estado completo. */
  private sincronizar(): void {
    for (const sala of this.salas.values()) this.agendar(sala, 'tudo', lerTudo);
  }

  private agendar(sala: Sala, chave: string, ler: typeof lerTudo): void {
    if (sala.agendados.has(chave)) return;
    sala.agendados.add(chave);
    setTimeout(() => {
      // Sai da lista antes de ler: um aviso que chegar durante a leitura gera outra.
      sala.agendados.delete(chave);
      this.enfileirar(sala, ler, () => [...sala.conexoes]);
    }, ESPERA_MS).unref();
  }

  private enfileirar(sala: Sala, ler: typeof lerTudo, destinos: () => Conexao[]): void {
    sala.cadeia = sala.cadeia
      .then(async () => {
        if (!destinos().length) return;
        const eventos = await comCondominio(
          this.deps.db,
          { condominioId: sala.condominioId, usuarioId: null },
          (tx) => ler(tx, sala.assembleiaId),
        );
        const texto = eventos
          .map((e) => `data: ${JSON.stringify(EventoAssembleia.parse(e))}\n\n`)
          .join('');
        if (texto) await this.enviar(sala, destinos(), texto);
      })
      .catch((e: Error) => {
        // Sem o evento, a tela ficaria desatualizada: ao reconectar, ela recebe o estado completo.
        this.deps.log.error({ erro: e.name }, 'falha ao enviar eventos da assembleia');
        for (const c of sala.conexoes) c.saida.destroy();
      });
  }

  private async enviar(sala: Sala, destinos: Conexao[], texto: string): Promise<void> {
    const permitidas = await this.autorizadas(sala.condominioId, destinos);
    for (const c of destinos) {
      if (c.saida.destroyed || c.saida.writableEnded) continue;
      if (!permitidas.has(c)) c.saida.end();
      else if (c.saida.writableLength > MAX_PENDENTE_BYTES) c.saida.destroy();
      else c.saida.write(texto);
    }
  }

  /** As mesmas regras da guarda `membro` desta rota, para várias conexões de uma vez. */
  private async autorizadas(condominioId: string, lista: Conexao[]): Promise<Set<Conexao>> {
    const agora = this.deps.relogio.agora();
    if (!lista.length) return new Set();
    const linhas = await comPlataforma(this.deps.db, (tx) =>
      tx
        .select({
          sessaoId: sessoes.id,
          usuarioId: usuarios.id,
          totpAtivo: usuarios.totpAtivo,
          doisFatoresEm: sessoes.doisFatoresEm,
          papel: membros.papel,
        })
        .from(sessoes)
        .innerJoin(usuarios, eq(usuarios.id, sessoes.usuarioId))
        .innerJoin(membros, eq(membros.usuarioId, usuarios.id))
        .where(
          and(
            inArray(sessoes.id, [...new Set(lista.map((c) => c.sessaoId))]),
            isNull(sessoes.revogadaEm),
            gt(sessoes.expiraEm, agora),
            isNull(usuarios.anonimizadoEm),
            eq(membros.condominioId, condominioId),
            eq(membros.ativo, true),
          ),
        ),
    );
    const permitidos: readonly PapelCondominio[] = ROTAS.assembleiaEventos.guarda.papeis;
    return new Set(
      lista.filter((c) => {
        const dela = linhas.filter((l) => l.sessaoId === c.sessaoId && l.usuarioId === c.usuarioId);
        const papeis = dela.map((l) => l.papel as PapelCondominio);
        const s = dela[0];
        if (!s || agora.getTime() - c.abertaEm >= DURACAO_MAXIMA_MS) return false;
        if (s.totpAtivo ? !s.doisFatoresEm : papeis.some((p) => PAPEIS_COM_2FA.includes(p)))
          return false;
        return papeis.some((p) => permitidos.includes(p));
      }),
    );
  }

  /** Heartbeat: mantém a conexão viva e desconecta quem perdeu o acesso. */
  async verificar(): Promise<void> {
    try {
      for (const sala of this.salas.values())
        await this.enviar(sala, [...sala.conexoes], ': ping\n\n');
    } catch (e) {
      // Sem conseguir conferir a permissão, ninguém continua conectado.
      this.deps.log.error({ erro: (e as Error).name }, 'falha ao conferir as conexões SSE');
      for (const c of this.conexoes()) c.saida.destroy();
    }
  }

  /** Encerra tudo: sem isto, as conexões abertas segurariam o desligamento da API. */
  async fechar(): Promise<void> {
    this.fechada = true;
    if (this.relogio) clearInterval(this.relogio);
    for (const c of this.conexoes()) c.saida.end();
    const parar = await this.escuta?.catch(() => null);
    await parar?.().catch(() => undefined);
    await Promise.all([...this.salas.values()].map((s) => s.cadeia));
  }
}

const centrais = new WeakMap<Deps, CentralEventos>();

/** Uma central por app (um app por processo). */
export function centralDeEventos(deps: Deps): CentralEventos {
  let c = centrais.get(deps);
  if (!c) {
    c = new CentralEventos(deps);
    centrais.set(deps, c);
  }
  return c;
}
