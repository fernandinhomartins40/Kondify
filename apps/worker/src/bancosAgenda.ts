/** Jobs agendados do financeiro e dos bancos (PRD §7.4, §7.7, §8.4, §13.4). */
import { and, asc, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from 'drizzle-orm';
import { comCondominio, dataSql, schema, type BancoDados, type Transacao } from '@kondify/db';
import { ErroHttp } from '@kondify/financeiro/erros';
import {
  enfileirarBanco,
  registrarPendentes,
  type Ambiente,
} from '@kondify/financeiro/financeiroBanco';
import {
  gerarCobrancasMensais,
  quebrarAcordos,
  STATUS_ABERTOS,
} from '@kondify/financeiro/financeiroCobrancas';
import { diaEmSaoPaulo } from '@kondify/shared';
import { avisarCobrancas } from './avisosCobranca.js';
import { paraCadaCondominio } from './jobs/condominios.js';
import type { Log } from './log.js';

const { cobrancas, conciliacaoPendencias, conexoesBancarias, eventosBancarios, jobs } = schema;

const SEM_API = ['simulado', 'cnab240', 'cnab400'];
const DUAS_HORAS_MS = 2 * 60 * 60_000;
const CONSULTAS_POR_RODADA = 1000;

/** Rascunhos do mês e quebra dos acordos atrasados, cada um na própria transação. */
export function gerarCobrancas(
  db: BancoDados,
  log: Log,
  agora: Date,
  ambiente: Ambiente,
): Promise<boolean> {
  return paraCadaCondominio(db, log, 'gerar-cobrancas', async (condominioId) => {
    const rodar = <T>(fn: (tx: Transacao) => Promise<T>) =>
      comCondominio(db, { condominioId, usuarioId: null }, fn);
    const quebrados = await rodar((tx) => quebrarAcordos(tx, condominioId, agora));
    if (quebrados.length)
      log.info({ condominioId, acordos: quebrados.length }, 'acordos quebrados por atraso');
    try {
      const r = await rodar(async (tx) => {
        const r = await gerarCobrancasMensais(tx, condominioId, agora, ambiente);
        if (r?.emitidas) {
          const emitidas = await tx
            .select({ id: schema.cobrancas.id })
            .from(schema.cobrancas)
            .where(
              and(
                eq(schema.cobrancas.competencia, r.competencia),
                eq(schema.cobrancas.emitidaEm, agora),
              ),
            );
          await avisarCobrancas(
            tx,
            condominioId,
            emitidas.map((c) => c.id),
            'emitida',
            agora,
          );
        }
        return r;
      });
      if (r) log.info({ condominioId, ...r }, 'cobranças do mês geradas');
    } catch (e) {
      // Falta configurar algo (taxa, frações): quem resolve é o síndico, e não é falha do job.
      if (!(e instanceof ErroHttp)) throw e;
      log.warn({ condominioId, motivo: e.message }, 'cobranças do mês não geradas');
    }
  });
}

/**
 * A cada 2 h: refaz o que pode ter se perdido (registro, evento, cancelamento, remessa) e consulta
 * os boletos vencidos ou sem notícia. Aqui só se enfileira; quem fala com o banco são os jobs.
 */
export function consultarCobrancas(
  db: BancoDados,
  log: Log,
  agora: Date,
  ambiente: Ambiente,
): Promise<boolean> {
  return paraCadaCondominio(db, log, 'consultar-cobrancas', (condominioId) =>
    comCondominio(db, { condominioId, usuarioId: null }, async (tx) => {
      const enfileirar = (
        tipo: Parameters<typeof enfileirarBanco>[2],
        ids: string[],
        intervaloMs = 0,
      ) => enfileirarBanco(tx, condominioId, tipo, ids, agora, intervaloMs);

      await registrarPendentes(tx, condominioId, agora, ambiente);
      // Registro sem resposta: o PJBank pode ser consultado sempre. Nos outros, uma vez basta para
      // criar a pendência, que falta se a resposta se perdeu na última tentativa do job.
      const semResposta = await tx
        .select({ id: cobrancas.id })
        .from(cobrancas)
        .where(
          and(
            eq(cobrancas.condominioId, condominioId),
            isNotNull(cobrancas.provedor),
            notInArray(cobrancas.provedor, SEM_API),
            isNull(cobrancas.nossoNumero),
            sql`(${cobrancas.provedor} = 'pjbank' or not exists (
              select 1 from ${conciliacaoPendencias} p where p.cobranca_id = ${cobrancas.id}))`,
          ),
        );
      await enfileirar(
        'banco.registrar',
        semResposta.map((c) => c.id),
      );

      const parados = await tx
        .select({
          id: eventosBancarios.id,
          idEvento: eventosBancarios.idEvento,
          provedor: eventosBancarios.provedor,
          conexaoId: eventosBancarios.conexaoId,
          cobrancaId: eventosBancarios.cobrancaId,
        })
        .from(eventosBancarios)
        .where(
          and(
            eq(eventosBancarios.condominioId, condominioId),
            isNull(eventosBancarios.processadoEm),
            sql`${eventosBancarios.idEvento} not like 'registro:%'`,
          ),
        )
        .orderBy(asc(eventosBancarios.criadoEm))
        .limit(CONSULTAS_POR_RODADA);
      const marcas = parados.filter((e) => e.idEvento.startsWith('cancelar:'));
      const cnab = marcas.filter((m) => SEM_API.includes(m.provedor));
      await enfileirar(
        'banco.evento',
        parados.filter((e) => !marcas.includes(e)).map((e) => e.id),
      );
      await enfileirar('banco.remessa', [...new Set(cnab.map((m) => m.conexaoId))]);
      await enfileirar('banco.cancelar', [
        ...new Set(marcas.filter((m) => !cnab.includes(m)).map((m) => m.cobrancaId!)),
      ]);

      const limite = dataSql(new Date(agora.getTime() - DUAS_HORAS_MS));
      const consultas = await tx
        .select({ id: cobrancas.id })
        .from(cobrancas)
        .innerJoin(
          conexoesBancarias,
          and(
            eq(conexoesBancarias.id, cobrancas.conexaoId),
            ne(conexoesBancarias.status, 'desativada'),
          ),
        )
        // Quem foi consultado há mais tempo vai primeiro: ninguém fica para trás.
        .leftJoin(jobs, eq(jobs.chaveUnica, sql`'banco.consultar:' || ${cobrancas.id}::text`))
        .where(
          and(
            eq(cobrancas.condominioId, condominioId),
            inArray(cobrancas.status, STATUS_ABERTOS),
            isNotNull(cobrancas.provedor),
            isNotNull(cobrancas.nossoNumero),
            notInArray(cobrancas.provedor, SEM_API),
            sql`(${cobrancas.vencimento} < ${diaEmSaoPaulo(agora)}
              or (coalesce(${cobrancas.registradaEm}, ${cobrancas.criadoEm}) < ${limite}::timestamptz
                and not exists (select 1 from ${eventosBancarios} e
                     where e.cobranca_id = ${cobrancas.id}
                       and e.processado_em >= ${limite}::timestamptz)))`,
          ),
        )
        .orderBy(sql`${jobs.atualizadoEm} asc nulls first`, asc(cobrancas.id))
        .limit(CONSULTAS_POR_RODADA);
      // Espalhadas pelas 2 h: não atrasam os e-mails nem pesam no banco e na VPS.
      await enfileirar(
        'banco.consultar',
        consultas.map((c) => c.id),
        Math.min(60_000, Math.floor(DUAS_HORAS_MS / Math.max(consultas.length, 1))),
      );
    }),
  );
}
