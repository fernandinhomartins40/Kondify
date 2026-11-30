/**
 * Expiração e retenção (PRD §13.4, §14.8, §14.12) em lotes pequenos, uma transação por lote
 * (VPS compartilhada, plano §10). Repetir ou rodar em dois workers dá o mesmo resultado.
 */
import { and, eq, inArray, isNotNull, isNull, like, lt, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { comPlataforma, dataSql, schema, type BancoDados, type Transacao } from '@kondify/db';

const {
  auditoria,
  codigosAssinatura,
  conciliacaoPendencias,
  convites,
  cotacaoConvites,
  eventosBancarios,
  jobs,
  registrosAcesso,
  sessoes,
  tentativasAcesso,
  tokensSenha,
  visitantes,
  webhookAsaasEventos,
} = schema;

export const TAMANHO_LOTE = 500;
const MS_DIA = 86_400_000;

/**
 * Dead-letter: e-mails e notificações (têm link e dados pessoais) guardam o payload por 24 h,
 * para dar tempo de reprocessar em /super/jobs. A linha sai depois de 180 dias.
 */
const RETENCAO_PAYLOAD_MORTO_MS = MS_DIA;
const RETENCAO_JOB_MORTO_MS = 180 * MS_DIA;

type TabelaComId = PgTable & { id: PgColumn };

/** Repete `lote` (que devolve quantas linhas mudou) até sobrar menos que um lote. */
export async function emLotes(
  db: BancoDados,
  lote: (tx: Transacao, limite: number) => Promise<unknown[]>,
  limite = TAMANHO_LOTE,
): Promise<number> {
  let total = 0;
  for (;;) {
    const n = (await comPlataforma(db, (tx) => lote(tx, limite))).length;
    total += n;
    if (n < limite) return total;
  }
}

const idsDoLote = (tx: Transacao, t: TabelaComId, filtro: SQL | undefined, limite: number) =>
  tx.select({ id: t.id }).from(t).where(filtro).limit(limite);

export function apagarEmLotes(
  db: BancoDados,
  t: TabelaComId,
  filtro: SQL | undefined,
  limite = TAMANHO_LOTE,
): Promise<number> {
  return emLotes(
    db,
    (tx, n) =>
      tx
        .delete(t)
        // O filtro se repete fora da subconsulta: uma linha renovada nesse meio tempo não sai.
        .where(and(inArray(t.id, idsDoLote(tx, t, filtro, n)), filtro))
        .returning({ id: t.id }),
    limite,
  );
}

export function limparPayloadsMortos(db: BancoDados, agora: Date): Promise<number> {
  const filtro = and(
    eq(jobs.status, 'morto'),
    or(eq(jobs.tipo, 'email.enviar'), like(jobs.tipo, 'notificacao.%')),
    lt(jobs.atualizadoEm, new Date(agora.getTime() - RETENCAO_PAYLOAD_MORTO_MS)),
    sql`${jobs.payload} <> '{}'::jsonb`,
  );
  return emLotes(db, (tx, limite) =>
    tx
      .update(jobs)
      // Mantém a data: é dela que conta a retenção da linha.
      .set({ payload: {}, atualizadoEm: sql`${jobs.atualizadoEm}` })
      .where(and(inArray(jobs.id, idsDoLote(tx, jobs, filtro, limite)), filtro))
      .returning({ id: jobs.id }),
  );
}

/** Todo dia às 03:00: expira convites, códigos e sessões. */
export async function expirarTokens(db: BancoDados, agora: Date) {
  const convitesVencidos = and(eq(convites.status, 'pendente'), lt(convites.expiraEm, agora));
  const cotacoesVencidas = and(
    inArray(cotacaoConvites.status, ['enviado', 'visualizado']),
    lt(cotacaoConvites.expiraEm, agora),
  );
  const visitasVencidas = and(
    eq(visitantes.status, 'pre_autorizado'),
    lt(visitantes.validoAte, agora),
  );
  return {
    convites: await emLotes(db, (tx, n) =>
      tx
        .update(convites)
        .set({ status: 'expirado' })
        .where(
          and(inArray(convites.id, idsDoLote(tx, convites, convitesVencidos, n)), convitesVencidos),
        )
        .returning({ id: convites.id }),
    ),
    convitesCotacao: await emLotes(db, (tx, n) =>
      tx
        .update(cotacaoConvites)
        .set({ status: 'expirado' })
        .where(
          and(
            inArray(cotacaoConvites.id, idsDoLote(tx, cotacaoConvites, cotacoesVencidas, n)),
            cotacoesVencidas,
          ),
        )
        .returning({ id: cotacaoConvites.id }),
    ),
    visitantes: await emLotes(db, (tx, n) =>
      tx
        .update(visitantes)
        .set({ status: 'expirado' })
        .where(
          and(
            inArray(visitantes.id, idsDoLote(tx, visitantes, visitasVencidas, n)),
            visitasVencidas,
          ),
        )
        .returning({ id: visitantes.id }),
    ),
    codigosAssinatura: await apagarEmLotes(
      db,
      codigosAssinatura,
      lt(codigosAssinatura.expiraEm, agora),
    ),
    tokensSenha: await apagarEmLotes(db, tokensSenha, lt(tokensSenha.expiraEm, agora)),
    // As mesmas regras de `limparSessoes` e `limparTentativas` da API.
    sessoes: await apagarEmLotes(
      db,
      sessoes,
      or(
        lt(sessoes.expiraEm, agora),
        lt(sessoes.revogadaEm, new Date(agora.getTime() - 30 * MS_DIA)),
      ),
    ),
    tentativas: await apagarEmLotes(
      db,
      tentativasAcesso,
      and(
        lt(tentativasAcesso.atualizadoEm, new Date(agora.getTime() - 2 * MS_DIA)),
        or(isNull(tentativasAcesso.bloqueadoAte), lt(tentativasAcesso.bloqueadoAte, agora)),
      ),
    ),
  };
}

/** Todo domingo às 04:00 (PRD §14.8 e §14.12). */
export async function aplicarRetencao(db: BancoDados, agora: Date) {
  // Meses e anos de calendário, pelo Postgres. 31/08 - 6 meses = 28/02: nunca apaga antes.
  const ate = (coluna: PgColumn, prazo: '6 months' | '1 year' | '5 years') =>
    sql`${coluna} < ${dataSql(agora)}::timestamptz - ${prazo}::interval`;
  const ha180Dias = new Date(agora.getTime() - 180 * MS_DIA);
  return {
    // Acesso (login e 2FA): 1 ano. Todo o resto, na dúvida, segue o prazo do financeiro: 5 anos.
    auditoriaAcesso: await apagarEmLotes(
      db,
      auditoria,
      and(
        or(like(auditoria.acao, 'auth.%'), like(auditoria.acao, '2fa.%')),
        ate(auditoria.em, '1 year'),
      ),
    ),
    auditoria: await apagarEmLotes(db, auditoria, ate(auditoria.em, '5 years')),
    registrosAcesso: await apagarEmLotes(db, registrosAcesso, ate(registrosAcesso.em, '6 months')),
    // Só os processados (um pagamento sem baixa não pode sumir) e sem pendência ligada (FK).
    eventosBancarios: await apagarEmLotes(
      db,
      eventosBancarios,
      and(
        isNotNull(eventosBancarios.processadoEm),
        lt(eventosBancarios.criadoEm, ha180Dias),
        sql`not exists (select 1 from ${conciliacaoPendencias}
             where ${conciliacaoPendencias.eventoBancarioId} = ${eventosBancarios.id})`,
      ),
    ),
    eventosAsaas: await apagarEmLotes(
      db,
      webhookAsaasEventos,
      and(isNotNull(webhookAsaasEventos.processadoEm), lt(webhookAsaasEventos.criadoEm, ha180Dias)),
    ),
    jobsMortos: await apagarEmLotes(
      db,
      jobs,
      and(
        eq(jobs.status, 'morto'),
        lt(jobs.atualizadoEm, new Date(agora.getTime() - RETENCAO_JOB_MORTO_MS)),
      ),
    ),
  };
}
