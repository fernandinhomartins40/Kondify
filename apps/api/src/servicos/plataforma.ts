/**
 * Plataforma (A14): preço e prazos vigentes, regra de acesso e e-mails da plataforma na fila.
 * O worker tem as mesmas funções de e-mail em apps/worker/src/plataformaEmail.ts (ele não importa
 * a API): os dois gravam `emails_plataforma` + job `plataforma.email` na transação da mudança.
 */
import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { dataSql, schema, type Transacao } from '@kondify/db';
import {
  diaEmSaoPaulo,
  decidirAcesso,
  TOLERANCIA_MAXIMA_DIAS,
  type EntradaAcesso,
} from '@kondify/shared';
import {
  CATEGORIAS_ALERTA,
  emailAlerta,
  type CategoriaAlerta,
  type EmailMontado,
} from '@kondify/shared/emails';
import type { Config } from '../config.js';

const { configuracoesPlataforma, emailsPlataforma, estadoPlataforma, jobs, membros, usuarios } =
  schema;

/** "ana@exemplo.com" → "a***@exemplo.com". O histórico nunca guarda o endereço inteiro. */
export function mascararEmail(email: string): string {
  const [u = '', d = ''] = email.split('@');
  return `${u.slice(0, 1)}***@${d}`;
}

export interface PlanoVigente {
  origem: 'banco' | 'ambiente' | 'nenhuma';
  precoBaseCentavos: number | null;
  precoPorUnidadeCentavos: number | null;
  /** Nulo: sem configuração no banco, o teste nasce sem prazo (comportamento anterior). */
  diasTeste: number | null;
  diasTolerancia: number;
}

/** A configuração do banco vale assim que existir; antes, as variáveis de ambiente. */
export async function lerPlanoVigente(
  tx: Transacao,
  config: Config,
  agora: Date,
): Promise<PlanoVigente> {
  const [c] = await tx
    .select()
    .from(configuracoesPlataforma)
    .where(lte(configuracoesPlataforma.vigenteDesde, agora))
    .orderBy(desc(configuracoesPlataforma.vigenteDesde), desc(configuracoesPlataforma.id))
    .limit(1);
  if (c)
    return {
      origem: 'banco',
      precoBaseCentavos: c.precoBaseCentavos,
      precoPorUnidadeCentavos: c.precoPorUnidadeCentavos,
      diasTeste: c.diasTeste,
      diasTolerancia: c.diasTolerancia,
    };
  const { precoBaseCentavos: base, precoPorUnidadeCentavos: unidade } = config;
  const temPreco = base !== null && unidade !== null && base + unidade > 0;
  return {
    origem: temPreco ? 'ambiente' : 'nenhuma',
    precoBaseCentavos: temPreco ? base : null,
    precoPorUnidadeCentavos: temPreco ? unidade : null,
    diasTeste: null,
    diasTolerancia: TOLERANCIA_MAXIMA_DIAS,
  };
}

/** Só a tolerância: o que a guarda precisa em cada mutação. */
export async function lerTolerancia(tx: Transacao, agora: Date): Promise<number> {
  const [c] = await tx
    .select({ dias: configuracoesPlataforma.diasTolerancia })
    .from(configuracoesPlataforma)
    .where(lte(configuracoesPlataforma.vigenteDesde, agora))
    .orderBy(desc(configuracoesPlataforma.vigenteDesde), desc(configuracoesPlataforma.id))
    .limit(1);
  return c?.dias ?? TOLERANCIA_MAXIMA_DIAS;
}

export const acessoDe = (e: EntradaAcesso, agora: Date, tolerancia: number) =>
  decidirAcesso(e, diaEmSaoPaulo(agora), tolerancia);

export interface EmailPlataforma {
  tipo: string;
  para: string;
  usuarioId?: string | null;
  condominioId?: string | null;
  /** Idempotência: a mesma chave nunca gera outro envio. */
  chave: string;
  email: EmailMontado;
}

/** Grava o histórico e o job na transação de quem chama. Devolve se era novo. */
export async function enfileirarEmailPlataforma(
  tx: Transacao,
  e: EmailPlataforma,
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

/** Síndicos ativos do condomínio (quem responde pela assinatura). */
export function sindicosDe(tx: Transacao, condominioId: string) {
  return tx
    .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .where(
      and(
        eq(membros.condominioId, condominioId),
        eq(membros.papel, 'sindico'),
        eq(membros.ativo, true),
        isNull(usuarios.anonimizadoEm),
      ),
    );
}

/** Um e-mail por síndico; a chave recebe o id de cada um. */
export async function avisarSindicos(
  tx: Transacao,
  config: Config,
  d: {
    condominioId: string;
    condominio: string;
    tipo: string;
    chave: string;
    montar: (b: { appUrl: string; nome: string; condominio: string }) => EmailMontado;
  },
  agora: Date,
): Promise<void> {
  for (const s of await sindicosDe(tx, d.condominioId))
    await enfileirarEmailPlataforma(
      tx,
      {
        tipo: d.tipo,
        para: s.email,
        usuarioId: s.id,
        condominioId: d.condominioId,
        chave: `${d.chave}:${s.id}`,
        email: d.montar({ appUrl: config.appUrl, nome: s.nome, condominio: d.condominio }),
      },
      agora,
    );
}

export const chavePreferenciaAlertas = (usuarioId: string) => `alertas:${usuarioId}`;

/** Categorias não críticas desligadas pelo superadmin. */
export async function alertasDesligados(tx: Transacao, ids: string[]) {
  if (!ids.length) return new Map<string, string[]>();
  const linhas = await tx
    .select()
    .from(estadoPlataforma)
    .where(inArray(estadoPlataforma.chave, ids.map(chavePreferenciaAlertas)));
  return new Map(
    linhas.map((l) => [
      l.chave.slice('alertas:'.length),
      ((l.valor as { desligadas?: string[] }).desligadas ?? []).filter((c) =>
        CATEGORIAS_ALERTA.some((x) => x.id === c && !x.critica),
      ),
    ]),
  );
}

/**
 * Alerta para os superadmins ativos. Agrupado: um por dia para a mesma categoria e `chave`.
 * Críticos não podem ser desligados.
 */
export async function alertarSuperadmins(
  tx: Transacao,
  config: Config,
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
  const desligadas = await alertasDesligados(
    tx,
    admins.map((u) => u.id),
  );
  const dia = diaEmSaoPaulo(agora);
  for (const u of admins) {
    if (desligadas.get(u.id)?.includes(a.categoria)) continue;
    await enfileirarEmailPlataforma(
      tx,
      {
        tipo: `alerta_${a.categoria}`,
        para: u.email,
        usuarioId: u.id,
        chave: `alerta:${a.categoria}:${a.chave}:${dia}:${u.id}`,
        email: emailAlerta({ appUrl: config.appUrl, nome: u.nome, ...a }),
      },
      agora,
    );
  }
}
