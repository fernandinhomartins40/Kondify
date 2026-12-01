/**
 * E-mails da plataforma no worker (A14). Mesmas regras de apps/api/src/servicos/plataforma.ts:
 * histórico `emails_plataforma` (destinatário mascarado, sem conteúdo) e job `plataforma.email`
 * gravados na transação da mudança, com chave única. O handler envia uma vez só: resultado
 * incerto não é repetido (D36), e o histórico fica como `falhou`.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { comPlataforma, dataSql, schema, type BancoDados, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo } from '@kondify/shared';
import {
  CATEGORIAS_ALERTA,
  emailAlerta,
  type CategoriaAlerta,
  type EmailMontado,
} from '@kondify/shared/emails';
import type { EnviadorEmail } from './email.js';
import { enviarMarcado } from './envio.js';
import { ErroJob, type HandlerJob } from './fila.js';

const { emailsPlataforma, estadoPlataforma, jobs, membros, usuarios } = schema;

export const mascararEmail = (email: string) => {
  const [u = '', d = ''] = email.split('@');
  return `${u.slice(0, 1)}***@${d}`;
};

export async function enfileirarEmailPlataforma(
  tx: Transacao,
  e: {
    tipo: string;
    para: string;
    usuarioId?: string | null;
    condominioId?: string | null;
    chave: string;
    email: EmailMontado;
  },
  agora: Date,
): Promise<boolean> {
  const [r] = await tx
    .insert(emailsPlataforma)
    .values({
      tipo: e.tipo,
      usuarioId: e.usuarioId ?? null,
      condominioId: e.condominioId ?? null,
      destinatarioMascarado: mascararEmail(e.para),
      chaveUnica: e.chave,
      criadoEm: agora,
    })
    .onConflictDoNothing({ target: emailsPlataforma.chaveUnica })
    .returning({ id: emailsPlataforma.id });
  if (!r) return false;
  await tx.insert(jobs).values({
    tipo: 'plataforma.email',
    condominioId: e.condominioId ?? null,
    chaveUnica: `plataforma.email:${r.id}`,
    payload: { registroId: r.id, para: e.para, ...e.email },
    executarEm: agora,
  });
  return true;
}

export type MontarSindico = (b: {
  appUrl: string;
  nome: string;
  condominio: string;
}) => EmailMontado;

/** Um e-mail por síndico ativo; a chave recebe o id de cada um. */
export async function avisarSindicos(
  tx: Transacao,
  appUrl: string,
  d: { condominioId: string; tipo: string; chave: string; montar: MontarSindico },
  agora: Date,
): Promise<void> {
  const linhas = await tx
    .select({
      id: usuarios.id,
      nome: usuarios.nome,
      email: usuarios.email,
      condominio: sql<string>`(select c.nome_fantasia from condominios c where c.id = ${d.condominioId}::uuid)`,
    })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .where(
      and(
        eq(membros.condominioId, d.condominioId),
        eq(membros.papel, 'sindico'),
        eq(membros.ativo, true),
        isNull(usuarios.anonimizadoEm),
      ),
    );
  for (const s of linhas)
    await enfileirarEmailPlataforma(
      tx,
      {
        tipo: d.tipo,
        para: s.email,
        usuarioId: s.id,
        condominioId: d.condominioId,
        chave: `${d.chave}:${s.id}`,
        email: d.montar({ appUrl, nome: s.nome, condominio: s.condominio }),
      },
      agora,
    );
}

/** Alerta aos superadmins ativos, agrupado por dia; categorias críticas não desligam. */
export async function alertarSuperadmins(
  tx: Transacao,
  appUrl: string,
  a: { categoria: CategoriaAlerta; chave: string; titulo: string; texto: string; caminho: string },
  agora: Date,
): Promise<void> {
  const admins = await tx
    .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email })
    .from(usuarios)
    .where(
      and(
        eq(usuarios.papelPlataforma, 'superadmin'),
        isNull(usuarios.anonimizadoEm),
        sql`(${usuarios.bloqueadoAte} is null or ${usuarios.bloqueadoAte} <= ${dataSql(agora)}::timestamptz)`,
      ),
    );
  if (!admins.length) return;
  const critica = CATEGORIAS_ALERTA.find((c) => c.id === a.categoria)?.critica ?? true;
  const prefs = critica
    ? []
    : await tx
        .select()
        .from(estadoPlataforma)
        .where(
          inArray(
            estadoPlataforma.chave,
            admins.map((u) => `alertas:${u.id}`),
          ),
        );
  const dia = diaEmSaoPaulo(agora);
  for (const u of admins) {
    const p = prefs.find((x) => x.chave === `alertas:${u.id}`);
    if ((p?.valor as { desligadas?: string[] } | undefined)?.desligadas?.includes(a.categoria))
      continue;
    await enfileirarEmailPlataforma(
      tx,
      {
        tipo: `alerta_${a.categoria}`,
        para: u.email,
        usuarioId: u.id,
        chave: `alerta:${a.categoria}:${a.chave}:${dia}:${u.id}`,
        email: emailAlerta({ appUrl, nome: u.nome, ...a }),
      },
      agora,
    );
  }
}

/** Handler de `plataforma.email`: envia e atualiza o histórico (sem conteúdo nem link). */
export function handlerEmailPlataforma(db: BancoDados, enviador: EnviadorEmail): HandlerJob {
  return async (job, ctx) => {
    const { registroId, para, assunto, html, texto } = job.payload;
    const marcar = (status: 'enviado' | 'falhou') =>
      typeof registroId === 'string'
        ? comPlataforma(db, (tx) =>
            tx
              .update(emailsPlataforma)
              .set({ status, ...(status === 'enviado' && { enviadoEm: ctx.agora }) })
              .where(eq(emailsPlataforma.id, registroId)),
          )
        : Promise.resolve();
    if (
      typeof para !== 'string' ||
      !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(para) ||
      typeof assunto !== 'string' ||
      typeof html !== 'string' ||
      typeof texto !== 'string'
    ) {
      await marcar('falhou');
      throw new ErroJob('mensagem de e-mail inválida', { definitivo: true, limparPayload: true });
    }
    try {
      await enviarMarcado(job, ctx, enviador.nome, false, () =>
        enviador.enviar({ para, assunto, html, texto }),
      );
    } catch (e) {
      const definitivo = e instanceof ErroJob && e.opcoes.definitivo;
      if (definitivo || job.tentativas >= job.maxTentativas) await marcar('falhou');
      throw e;
    }
    await marcar('enviado');
  };
}
