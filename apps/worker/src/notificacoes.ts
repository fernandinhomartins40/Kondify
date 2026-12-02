/**
 * Notificações por e-mail, Web Push e WhatsApp (PRD §12).
 *
 * Uma notificação = um job `notificacao.enviar` por pessoa e assunto, com `chave_unica`. Ele vira
 * um job por canal (no push, um por aparelho), para a falha de um não repetir os outros.
 *
 * O vínculo com o condomínio é conferido de novo na hora do envio, dentro do contexto do
 * condomínio do job: quem saiu, foi desativado ou é de outro condomínio não recebe.
 */
import { createHash } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { comCondominio, comPlataforma, schema, type BancoDados } from '@kondify/db';
import {
  CANAIS_NOTIFICACAO,
  CATEGORIAS_NOTIFICACAO,
  diaEmSaoPaulo,
  FUSO,
  type Dia,
} from '@kondify/shared';
import { PreferenciasNotificacao } from '@kondify/shared/api';
import { ehCaminhoAviso, emailAviso, type CaminhoAviso } from '@kondify/shared/emails';
import { enviarMarcado } from './envio.js';
import { bloqueadoNaDemo, type EnviadorEmail } from './email.js';
import {
  ErroJob,
  type ContextoJob,
  type HandlerJob,
  type HandlersFila,
  type JobFila,
  type Payload,
} from './fila.js';
import type { EnviadorPush } from './push.js';
import type { EnviadorWhatsapp } from './whatsapp.js';

const { condominios, inscricoesPush, jobs, membros, notificacoes, usuarios } = schema;

export type Canal = (typeof CANAIS_NOTIFICACAO)[number];
export type Categoria = (typeof CATEGORIAS_NOTIFICACAO)[number];

const MAX_APARELHOS = 10;
const MAX_POR_INSERT = 100;

/** Payload do job `notificacao.enviar` (o `condominio_id` vai na coluna do job). */
export interface Notificacao {
  usuarioId: string;
  categoria: Categoria;
  titulo: string;
  /** Aparece na tela bloqueada e no WhatsApp: sempre neutro. */
  corpo: string;
  /** Texto mais completo, só para o e-mail. */
  corpoEmail?: string;
  /** Canais permitidos para este aviso; sem isto, valem as preferências da pessoa. */
  canais?: Canal[];
  /** Ignora o horário de silêncio. */
  urgente?: boolean;
  /** Último dia (em São Paulo) em que o aviso ainda faz sentido. */
  validoAteDia?: Dia;
  /** Tela do botão do e-mail e do clique no push; sem ele (jobs antigos), o início. */
  caminho?: CaminhoAviso;
  /** O e-mail vai mesmo com a preferência desligada (ex.: convocação de assembleia). */
  obrigatorio?: boolean;
}

/** Enfileira sem repetir: a mesma `chave` nunca gera outra notificação. Devolve quantas entraram. */
export async function enfileirarNotificacoes(
  db: BancoDados,
  lista: { condominioId: string; chave: string; notificacao: Notificacao }[],
  agora: Date,
): Promise<number> {
  let n = 0;
  for (let i = 0; i < lista.length; i += MAX_POR_INSERT) {
    const lote = lista.slice(i, i + MAX_POR_INSERT).map((x) => ({
      tipo: 'notificacao.enviar',
      condominioId: x.condominioId,
      chaveUnica: x.chave,
      payload: x.notificacao,
      executarEm: agora,
    }));
    const r = await comPlataforma(db, (tx) =>
      tx
        .insert(jobs)
        .values(lote)
        .onConflictDoNothing({ target: jobs.chaveUnica })
        .returning({ id: jobs.id }),
    );
    n += r.length;
  }
  return n;
}

/* ------------------------------------------------------------ preferências */

type Preferencias = ReturnType<typeof PreferenciasNotificacao.parse>;
const SILENCIO_PADRAO = { inicio: '22:00', fim: '07:00' };

/** A aplicação não lê `usuarios.preferencias` (migração 0001): só a plataforma, e só esta coluna. */
async function lerPreferencias(db: BancoDados, usuarioId: string): Promise<Preferencias> {
  const [u] = await comPlataforma(db, (tx) =>
    tx
      .select({ preferencias: usuarios.preferencias })
      .from(usuarios)
      .where(eq(usuarios.id, usuarioId)),
  );
  const r = PreferenciasNotificacao.safeParse(u?.preferencias);
  return r.success ? r.data : { categorias: {}, silencio: SILENCIO_PADRAO };
}

/** Sem escolha da pessoa: e-mail e push (WhatsApp só se o aviso pedir ou ela escolher). */
export function canaisPermitidos(p: Preferencias, categoria: Categoria, doAviso?: Canal[]) {
  const escolhidos = p.categorias[categoria];
  if (!escolhidos) return doAviso ?? (['email', 'push'] satisfies Canal[]);
  return doAviso ? escolhidos.filter((c) => doAviso.includes(c)) : escolhidos;
}

const minutos = (hhmm: string) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const horaSaoPaulo = new Intl.DateTimeFormat('en-GB', {
  timeZone: FUSO,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Fim do horário de silêncio em curso, ou null se não for hora de silêncio. */
export function fimDoSilencio(silencio: Preferencias['silencio'], agora: Date): Date | null {
  let inicio = minutos(silencio.inicio);
  let fim = minutos(silencio.fim);
  if (inicio === null || fim === null) {
    inicio = minutos(SILENCIO_PADRAO.inicio)!;
    fim = minutos(SILENCIO_PADRAO.fim)!;
  }
  const atual = minutos(horaSaoPaulo.format(agora))!;
  const emSilencio =
    inicio <= fim ? atual >= inicio && atual < fim : atual >= inicio || atual < fim;
  if (!emSilencio) return null;
  const espera = (fim - atual + 1440) % 1440;
  return new Date((Math.floor(agora.getTime() / 60_000) + espera) * 60_000);
}

/* ---------------------------------------------------------------- handlers */

const RE_UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ehUuid = (v: unknown): v is string => typeof v === 'string' && RE_UUID.test(v);
const ehTexto = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max;

function invalida(): never {
  throw new ErroJob('notificação inválida', { definitivo: true, limparPayload: true });
}

function condominioDoJob(job: JobFila): string {
  return job.condominioId ?? invalida();
}

function lerNotificacao(p: Payload): Notificacao {
  const n = p as unknown as Notificacao;
  if (
    !ehUuid(n.usuarioId) ||
    !CATEGORIAS_NOTIFICACAO.includes(n.categoria) ||
    !ehTexto(n.titulo, 200) ||
    !ehTexto(n.corpo, 1000) ||
    (n.corpoEmail !== undefined && !ehTexto(n.corpoEmail, 5000)) ||
    (n.canais !== undefined &&
      !(Array.isArray(n.canais) && n.canais.every((c) => CANAIS_NOTIFICACAO.includes(c)))) ||
    (n.caminho !== undefined && !ehCaminhoAviso(n.caminho)) ||
    (n.obrigatorio !== undefined && typeof n.obrigatorio !== 'boolean')
  )
    invalida();
  return n;
}

const venceu = (validoAteDia: unknown, agora: Date) =>
  typeof validoAteDia === 'string' && diaEmSaoPaulo(agora) > validoAteDia;

/** Mesmo job e canal = mesmo id: repetir o desdobramento não cria outra notificação. */
function idDerivado(jobId: string, canal: Canal): string {
  const h = createHash('sha256').update(`${jobId}:${canal}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

const membroAtivo = (condominioId: string) => sql`exists (
  select 1 from ${membros}
   where ${membros.usuarioId} = ${usuarios.id}
     and ${membros.condominioId} = ${condominioId}
     and ${membros.ativo})`;

export interface DepsNotificacoes {
  db: BancoDados;
  email: EnviadorEmail | null;
  push: EnviadorPush | null;
  whatsapp: EnviadorWhatsapp | null;
  appUrl: string;
}

export function criarHandlersNotificacoes(d: DepsNotificacoes): HandlersFila {
  const { db } = d;

  /** `notificacao.enviar` → um job por canal permitido (no push, um por aparelho). */
  const desdobrar: HandlerJob = async (job, ctx) => {
    const condominioId = condominioDoJob(job);
    const n = lerNotificacao(job.payload);
    if (venceu(n.validoAteDia, ctx.agora)) return;
    const preferencias = await lerPreferencias(db, n.usuarioId);
    const escolhidos = canaisPermitidos(preferencias, n.categoria, n.canais);
    // Obrigatório: o e-mail vai mesmo que a pessoa o tenha desligado; os outros canais, não.
    if (n.obrigatorio === true && !escolhidos.includes('email')) escolhidos.push('email');
    const canais = escolhidos.filter(
      // Sem provedor de e-mail, o job espera na fila; push e WhatsApp são opcionais.
      (c) => c === 'email' || (c === 'push' ? d.push : d.whatsapp),
    );
    const aparelhos = canais.includes('push')
      ? await comPlataforma(db, (tx) =>
          tx
            .select({ id: inscricoesPush.id })
            .from(inscricoesPush)
            .where(eq(inscricoesPush.usuarioId, n.usuarioId))
            .limit(MAX_APARELHOS),
        )
      : [];
    await comCondominio(db, { condominioId, usuarioId: null }, async (tx) => {
      const [destinatario] = await tx
        .select({ id: usuarios.id })
        .from(usuarios)
        .where(
          and(
            eq(usuarios.id, n.usuarioId),
            isNull(usuarios.anonimizadoEm),
            membroAtivo(condominioId),
          ),
        );
      if (!destinatario) return;
      for (const canal of new Set(canais)) {
        const alvos = canal === 'push' ? aparelhos.map((a) => a.id) : [null];
        if (!alvos.length) continue;
        const notificacaoId = idDerivado(job.id, canal);
        await tx
          .insert(notificacoes)
          .values({
            id: notificacaoId,
            condominioId,
            usuarioId: n.usuarioId,
            categoria: n.categoria,
            canal,
            titulo: n.titulo,
            corpo: canal === 'email' ? (n.corpoEmail ?? n.corpo) : n.corpo,
            criadoEm: ctx.agora,
          })
          .onConflictDoNothing();
        await tx
          .insert(jobs)
          .values(
            alvos.map((inscricaoId) => ({
              tipo: `notificacao.${canal}`,
              condominioId,
              chaveUnica: `notificacao:${notificacaoId}${inscricaoId ? `:${inscricaoId}` : ''}`,
              payload: {
                notificacaoId,
                ...(inscricaoId ? { inscricaoId } : {}),
                ...(n.urgente === true ? { urgente: true } : {}),
                ...(n.validoAteDia ? { validoAteDia: n.validoAteDia } : {}),
                ...(n.caminho ? { caminho: n.caminho } : {}),
                ...(n.obrigatorio === true && canal === 'email' ? { obrigatorio: true } : {}),
              },
              executarEm: ctx.agora,
            })),
          )
          .onConflictDoNothing({ target: jobs.chaveUnica });
      }
    });
  };

  type Destino = NonNullable<Awaited<ReturnType<typeof carregar>>>;

  /** A notificação com o contato, só se a pessoa ainda é membro ativo deste condomínio. */
  async function carregar(condominioId: string, notificacaoId: string, canal: Canal) {
    const [linha] = await comCondominio(db, { condominioId, usuarioId: null }, (tx) =>
      tx
        .select({
          id: notificacoes.id,
          categoria: notificacoes.categoria,
          titulo: notificacoes.titulo,
          corpo: notificacoes.corpo,
          enviadaEm: notificacoes.enviadaEm,
          usuarioId: usuarios.id,
          nome: usuarios.nome,
          email: usuarios.email,
          telefone: usuarios.telefone,
          condominio: condominios.nomeFantasia,
        })
        .from(notificacoes)
        .innerJoin(usuarios, eq(usuarios.id, notificacoes.usuarioId))
        .innerJoin(condominios, eq(condominios.id, notificacoes.condominioId))
        .where(
          and(
            eq(notificacoes.id, notificacaoId),
            eq(notificacoes.condominioId, condominioId),
            eq(notificacoes.canal, canal),
            isNull(usuarios.anonimizadoEm),
            membroAtivo(condominioId),
          ),
        ),
    );
    return linha ?? null;
  }

  /** Regras comuns dos canais; `enviar` devolve falso se não havia para onde enviar. */
  const porCanal =
    (
      canal: Canal,
      enviar: (n: Destino, job: JobFila, ctx: ContextoJob) => Promise<boolean>,
    ): HandlerJob =>
    async (job, ctx) => {
      const condominioId = condominioDoJob(job);
      const { notificacaoId, urgente, validoAteDia } = job.payload;
      if (!ehUuid(notificacaoId)) invalida();
      if (venceu(validoAteDia, ctx.agora)) return;
      const n = await carregar(condominioId, notificacaoId, canal);
      // No push, `enviada_em` é do primeiro aparelho; cada aparelho tem o próprio job.
      if (!n || (n.enviadaEm && canal !== 'push')) return;
      const preferencias = await lerPreferencias(db, n.usuarioId);
      const escolhidos = preferencias.categorias[n.categoria as Categoria];
      const obrigatorio = canal === 'email' && job.payload.obrigatorio === true;
      if (escolhidos && !escolhidos.includes(canal) && !obrigatorio) return;
      if (urgente !== true && n.categoria !== 'seguranca') {
        const fim = fimDoSilencio(preferencias.silencio, ctx.agora);
        if (fim) return { adiarPara: fim };
      }
      if (!(await enviar(n, job, ctx))) return;
      await comCondominio(db, { condominioId, usuarioId: null }, (tx) =>
        tx
          .update(notificacoes)
          .set({ enviadaEm: ctx.agora })
          .where(and(eq(notificacoes.id, n.id), isNull(notificacoes.enviadaEm))),
      );
    };

  const { email, push, whatsapp } = d;
  return {
    'notificacao.enviar': desdobrar,
    ...(email && {
      'notificacao.email': porCanal('email', async (n, job, ctx) => {
        if (bloqueadoNaDemo(job, n.email)) return false;
        const { caminho, obrigatorio } = job.payload;
        const m = emailAviso({
          appUrl: d.appUrl,
          nome: n.nome,
          condominio: n.condominio,
          titulo: n.titulo,
          texto: n.corpo,
          caminho: ehCaminhoAviso(caminho) ? caminho : undefined,
          obrigatorio: obrigatorio === true,
        });
        await enviarMarcado(job, ctx, email.nome, false, () =>
          email.enviar({ para: n.email, ...m }),
        );
        return true;
      }),
    }),
    ...(whatsapp && {
      'notificacao.whatsapp': porCanal('whatsapp', async (n, job, ctx) => {
        const { telefone } = n;
        if (!telefone) return false;
        const texto = `${n.titulo}\n\n${n.corpo}`;
        await enviarMarcado(job, ctx, 'whatsapp', false, () => whatsapp.enviar(telefone, texto));
        return true;
      }),
    }),
    ...(push && {
      'notificacao.push': porCanal('push', async (n, job, ctx) => {
        const { inscricaoId } = job.payload;
        if (!ehUuid(inscricaoId)) invalida();
        // O aparelho pode ter passado para outra conta: só vale se ainda for desta pessoa.
        const [i] = await comPlataforma(db, (tx) =>
          tx
            .select()
            .from(inscricoesPush)
            .where(
              and(eq(inscricoesPush.id, inscricaoId), eq(inscricoesPush.usuarioId, n.usuarioId)),
            ),
        );
        if (!i) return false;
        const { caminho } = job.payload;
        const url = ehCaminhoAviso(caminho) ? caminho : '/';
        const payload = JSON.stringify({ titulo: n.titulo, corpo: n.corpo, url, tag: n.id });
        let remover = false;
        await enviarMarcado(job, ctx, 'push', false, async () => {
          remover = (await push.enviar(i, payload, n.id.replaceAll('-', ''))) === 'remover';
        });
        if (!remover) return true;
        await comPlataforma(db, (tx) =>
          tx.delete(inscricoesPush).where(
            // Se a pessoa se inscreveu de novo enquanto isso, as chaves são outras.
            and(eq(inscricoesPush.id, i.id), eq(inscricoesPush.p256dh, i.p256dh)),
          ),
        );
        return false;
      }),
    }),
  };
}
