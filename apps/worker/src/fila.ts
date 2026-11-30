/**
 * Fila no Postgres (D3, plano §6.2): FOR UPDATE SKIP LOCKED, lease, backoff e dead-letter.
 *
 * - Cada job é pego logo antes de rodar (o lease não corre enquanto ele espera a vez) e a
 *   transação fecha antes do handler: nenhuma chamada externa roda com transação aberta.
 * - O par (`tentativas`, `bloqueado_ate`) identifica quem pegou o job. Toda gravação confere o
 *   par: quem perdeu o lease não conclui, não falha e não altera o job.
 * - Só são pegos os tipos que têm handler: os demais (ex.: e-mail sem provedor, bancos até a A7)
 *   ficam pendentes sem gastar tentativa.
 */
import { and, asc, eq, inArray, isNull, lt, lte, or } from 'drizzle-orm';
import { comPlataforma, schema, type BancoDados } from '@kondify/db';
import type { Log } from './log.js';

const { jobs } = schema;

/** Maior que o prazo de qualquer handler (as chamadas externas têm limite de segundos). */
export const LEASE_MS = 5 * 60_000;
const MAX_POR_RODADA = 20;

export type Payload = Record<string, unknown>;

export interface JobFila {
  id: string;
  tipo: string;
  payload: Payload;
  condominioId: string | null;
  tentativas: number;
  maxTentativas: number;
  bloqueadoAte: Date;
}

/** Erro com mensagem segura para log e `ultimo_erro` (sem conteúdo, destinatário ou segredo). */
export class ErroJob extends Error {
  constructor(
    message: string,
    readonly opcoes: { definitivo?: boolean; limparPayload?: boolean } = {},
  ) {
    super(message);
    this.name = 'ErroJob';
  }
}

export class ErroLeasePerdido extends Error {
  constructor() {
    super('lease perdido');
    this.name = 'ErroLeasePerdido';
  }
}

export interface ContextoJob {
  agora: Date;
  /** Grava o payload se o lease ainda é deste worker; senão lança `ErroLeasePerdido`. */
  gravarPayload: (payload: Payload) => Promise<void>;
}

/** `adiarPara` devolve o job à fila sem gastar tentativa (ex.: horário de silêncio). */
export type HandlerJob = (job: JobFila, ctx: ContextoJob) => Promise<{ adiarPara: Date } | void>;
export type HandlersFila = Record<string, HandlerJob>;

export interface DepsFila {
  db: BancoDados;
  log: Log;
  handlers: HandlersFila;
  agora?: () => Date;
  /** Falso durante o desligamento: termina o job atual e não pega outro. */
  continuar?: () => boolean;
}

/** 30 s, 1, 2, 4… min: as 8 tentativas cabem em cerca de 1 hora. */
export function esperaAposFalha(tentativas: number): number {
  return Math.min(30_000 * 2 ** (tentativas - 1), 60 * 60_000);
}

/** Mensagens de outras bibliotecas podem trazer parâmetros do SQL ou endereços: só tipo e código. */
export function descreverErro(e: unknown): string {
  if (e instanceof ErroJob) return e.message.slice(0, 300);
  const o = e as { name?: unknown; code?: unknown; cause?: { code?: unknown } } | null;
  const codigo = o?.cause?.code ?? o?.code;
  const nome = typeof o?.name === 'string' && /^\w{1,40}$/.test(o.name) ? o.name : 'Error';
  return typeof codigo === 'string' && /^\w{1,40}$/.test(codigo)
    ? `erro inesperado: ${nome} ${codigo}`
    : `erro inesperado: ${nome}`;
}

/** Pega o próximo job (novo, para repetir ou com lease vencido) e devolve o controle dele. */
export async function pegarJob(
  db: BancoDados,
  tipos: string[],
  agora: Date,
  log: Log,
): Promise<JobFila | null> {
  if (!tipos.length) return null;
  for (;;) {
    const r = await comPlataforma(db, async (tx) => {
      const [j] = await tx
        .select()
        .from(jobs)
        .where(
          and(
            inArray(jobs.tipo, tipos),
            or(
              and(inArray(jobs.status, ['pendente', 'falhou']), lte(jobs.executarEm, agora)),
              and(
                eq(jobs.status, 'executando'),
                or(isNull(jobs.bloqueadoAte), lt(jobs.bloqueadoAte, agora)),
              ),
            ),
          ),
        )
        .orderBy(asc(jobs.executarEm), asc(jobs.id))
        .limit(1)
        .for('update', { skipLocked: true });
      if (!j) return null;
      // O worker caiu na última tentativa: sem isto, um job que derruba o worker rodaria sempre.
      if (j.tentativas >= j.maxTentativas) {
        await tx
          .update(jobs)
          .set({
            status: 'morto',
            bloqueadoAte: null,
            ultimoErro: 'o worker parou durante a última tentativa',
            atualizadoEm: agora,
          })
          .where(eq(jobs.id, j.id));
        return { morto: j.id, tipo: j.tipo };
      }
      const bloqueadoAte = new Date(agora.getTime() + LEASE_MS);
      const tentativas = j.tentativas + 1;
      await tx
        .update(jobs)
        .set({ status: 'executando', tentativas, bloqueadoAte, atualizadoEm: agora })
        .where(eq(jobs.id, j.id));
      return {
        job: { ...j, payload: (j.payload ?? {}) as Payload, tentativas, bloqueadoAte },
      };
    });
    if (!r) return null;
    if (r.job) return r.job;
    log.error({ jobId: r.morto, tipo: r.tipo }, 'job foi para o dead-letter');
  }
}

/** Atualiza o job só se quem chama ainda é o dono do lease. */
async function atualizarComLease(
  db: BancoDados,
  job: JobFila,
  mudancas: Partial<typeof jobs.$inferInsert>,
): Promise<boolean> {
  const r = await comPlataforma(db, (tx) =>
    tx
      .update(jobs)
      .set(mudancas)
      .where(
        and(
          eq(jobs.id, job.id),
          eq(jobs.status, 'executando'),
          eq(jobs.tentativas, job.tentativas),
          eq(jobs.bloqueadoAte, job.bloqueadoAte),
        ),
      )
      .returning({ id: jobs.id }),
  );
  return r.length === 1;
}

/** Conclui e apaga o payload (o do e-mail tem link de recuperação). */
export function concluirJob(db: BancoDados, job: JobFila, agora: Date): Promise<boolean> {
  return atualizarComLease(db, job, {
    status: 'concluido',
    payload: {},
    bloqueadoAte: null,
    ultimoErro: null,
    atualizadoEm: agora,
  });
}

export async function falharJob(
  db: BancoDados,
  job: JobFila,
  erro: unknown,
  agora: Date,
): Promise<{ gravou: boolean; morto: boolean }> {
  const opcoes = erro instanceof ErroJob ? erro.opcoes : {};
  const morto = !!opcoes.definitivo || job.tentativas >= job.maxTentativas;
  const gravou = await atualizarComLease(db, job, {
    status: morto ? 'morto' : 'falhou',
    ultimoErro: descreverErro(erro),
    bloqueadoAte: null,
    atualizadoEm: agora,
    ...(morto ? {} : { executarEm: new Date(agora.getTime() + esperaAposFalha(job.tentativas)) }),
    ...(morto && opcoes.limparPayload ? { payload: {} } : {}),
  });
  return { gravou, morto };
}

/** Uma rodada da fila (a cada 5 s). Devolve quantos jobs foram pegos. */
export async function processarFila(d: DepsFila): Promise<number> {
  const agora = d.agora ?? (() => new Date());
  const tipos = Object.keys(d.handlers);
  let n = 0;
  while (n < MAX_POR_RODADA && (d.continuar?.() ?? true)) {
    const job = await pegarJob(d.db, tipos, agora(), d.log);
    if (!job) break;
    n++;
    const dados = { jobId: job.id, tipo: job.tipo, tentativas: job.tentativas };
    try {
      const r = await d.handlers[job.tipo]!(job, {
        agora: agora(),
        gravarPayload: async (payload) => {
          if (!(await atualizarComLease(d.db, job, { payload }))) throw new ErroLeasePerdido();
        },
      });
      const gravou = r
        ? await atualizarComLease(d.db, job, {
            status: 'pendente',
            tentativas: job.tentativas - 1,
            executarEm: r.adiarPara,
            bloqueadoAte: null,
            atualizadoEm: agora(),
          })
        : await concluirJob(d.db, job, agora());
      if (!gravou) throw new ErroLeasePerdido();
    } catch (e) {
      if (e instanceof ErroLeasePerdido) {
        d.log.warn(dados, 'lease perdido: outro worker assumiu o job');
        continue;
      }
      const { gravou, morto } = await falharJob(d.db, job, e, agora());
      const erro = descreverErro(e);
      if (!gravou) d.log.warn({ ...dados, erro }, 'lease perdido: outro worker assumiu o job');
      else if (morto) d.log.error({ ...dados, erro }, 'job foi para o dead-letter');
      else d.log.warn({ ...dados, erro }, 'job falhou e será repetido');
    }
  }
  return n;
}
