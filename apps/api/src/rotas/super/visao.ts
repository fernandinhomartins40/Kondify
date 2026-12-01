/**
 * Visão geral do /super (A14). Tudo calculado aqui, em centavos e no fuso de São Paulo.
 *
 * Receita recorrente mensal = soma de `assinaturas_saas.valor_centavos` das assinaturas
 * VINCULADAS ao Asaas de clientes `ativa` ou `inadimplente`, sem liberação manual vigente. Ficam
 * fora: teste (piloto), suspensa, cancelada, cortesia e pedido ainda sem vínculo.
 */
import { and, count, eq, gte, inArray, isNotNull, lt, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { competenciaDoDia, diaEmSaoPaulo, somarDias, somarMeses } from '@kondify/shared';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { lerPlanoVigente } from '../../servicos/plataforma.js';
import { situacaoBackup } from '../../servicos/super.js';

const { assinaturasSaas, auditoria, condominios, estadoPlataforma, faturasSaas, jobs } = schema;
type Alerta = SaidaHandler<'superVisaoGeral'>['alertas'][number];

/** Instante em que começa o dia (São Paulo). */
const inicioDia = (dia: string) => sql`(${dia}::date::timestamp at time zone 'America/Sao_Paulo')`;

/** Liberação manual vigente hoje (mesma regra de `decidirAcesso`). */
export const liberadoHoje = (hoje: string): SQL =>
  sql`coalesce(${condominios.acessoManual} = 'liberado' and (${condominios.acessoManualAte} is null or ${condominios.acessoManualAte} >= ${hoje}::date), false)`;

/** Worker sem sinal há mais disto: aviso no painel. */
export const WORKER_PARADO_MS = 5 * 60_000;

export async function sinalDoWorker(tx: Transacao) {
  const [w] = await tx
    .select()
    .from(estadoPlataforma)
    .where(eq(estadoPlataforma.chave, 'worker:vida'));
  return w ?? null;
}

export const handlersSuperVisao: Handlers = {
  async superVisaoGeral(ctx) {
    const { tx, agora } = ctx;
    const hoje = diaEmSaoPaulo(agora);
    const competencia = competenciaDoDia(hoje);
    const mesInicio = inicioDia(`${competencia}-01`);
    const mesFim = inicioDia(`${somarMeses(competencia, 1)}-01`);
    const liberado = liberadoHoje(hoje);

    const [receita] = await tx
      .select({
        total: sql<string>`coalesce(sum(${assinaturasSaas.valorCentavos}), 0)::text`,
        n: count(),
      })
      .from(assinaturasSaas)
      .innerJoin(condominios, eq(condominios.id, assinaturasSaas.condominioId))
      .where(
        and(
          isNotNull(assinaturasSaas.asaasAssinaturaId),
          inArray(condominios.statusAssinatura, ['ativa', 'inadimplente']),
          sql`not ${liberado}`,
        ),
      );
    const [f] = await tx
      .select({
        recebido: sql<string>`coalesce(sum(${faturasSaas.valorCentavos}) filter (where
          ${faturasSaas.status} = 'paga' and ${faturasSaas.pagoEm} >= ${mesInicio}
          and ${faturasSaas.pagoEm} < ${mesFim}), 0)::text`,
        aberto: sql<string>`coalesce(sum(${faturasSaas.valorCentavos}) filter (where
          ${faturasSaas.status} = 'pendente' and ${faturasSaas.vencimento} >= ${hoje}::date), 0)::text`,
        vencido: sql<string>`coalesce(sum(${faturasSaas.valorCentavos}) filter (where
          ${faturasSaas.status} = 'vencida' or (${faturasSaas.status} = 'pendente'
          and ${faturasSaas.vencimento} < ${hoje}::date)), 0)::text`,
      })
      .from(faturasSaas);
    const situacoes = await tx
      .select({ status: condominios.statusAssinatura, n: count() })
      .from(condominios)
      .groupBy(condominios.statusAssinatura);
    const [c] = await tx
      .select({
        testes: sql<number>`count(*) filter (where ${condominios.statusAssinatura} = 'piloto'
          and ${condominios.pilotoAte} between ${hoje}::date and ${somarDias(hoje, 7)}::date)::int`,
        cortesias: sql<number>`count(*) filter (where ${liberado})::int`,
        novos: sql<number>`count(*) filter (where ${condominios.criadoEm} >= ${mesInicio}
          and ${condominios.criadoEm} < ${mesFim})::int`,
      })
      .from(condominios);
    const [cancel] = await tx
      .select({ n: sql<number>`count(distinct ${auditoria.condominioId})::int` })
      .from(auditoria)
      .where(
        and(
          inArray(auditoria.acao, ['super.situacao', 'saas.situacao']),
          sql`${auditoria.depois} ->> 'status' = 'cancelada'`,
          sql`${auditoria.em} >= ${mesInicio}`,
          sql`${auditoria.em} < ${mesFim}`,
        ),
      );
    const mortos = await tx
      .select({ saas: sql<boolean>`${jobs.tipo} like 'saas.%'`, n: count() })
      .from(jobs)
      .where(eq(jobs.status, 'morto'))
      .groupBy(sql`${jobs.tipo} like 'saas.%'`);
    const [emailsParados] = await tx
      .select({ n: count() })
      .from(jobs)
      .where(
        and(
          inArray(jobs.tipo, ['email.enviar', 'plataforma.email']),
          inArray(jobs.status, ['pendente', 'falhou']),
          lt(jobs.criadoEm, new Date(agora.getTime() - 60 * 60_000)),
        ),
      );
    const [recentes] = await tx
      .select({ n: count() })
      .from(condominios)
      .where(gte(condominios.criadoEm, new Date(agora.getTime() - 24 * 60 * 60_000)));

    const porSituacao = Object.fromEntries(situacoes.map((s) => [s.status, s.n]));
    const plano = await lerPlanoVigente(tx, ctx.deps.config, agora);
    const worker = await sinalDoWorker(tx);
    const backup = await situacaoBackup(ctx.deps.config.backupDir, agora);
    const n = (k: string) => (porSituacao[k] as number | undefined) ?? 0;
    const morto = (saas: boolean) => mortos.find((m) => m.saas === saas)?.n ?? 0;

    const alertas: Alerta[] = [];
    const alerta = (a: Alerta, se: boolean) => se && alertas.push(a);
    alerta(
      {
        tipo: 'worker',
        gravidade: 'falha',
        texto: worker
          ? 'O worker parou de dar sinal: a fila, os e-mails e o Asaas não andam.'
          : 'O worker ainda não deu sinal de vida.',
        link: '/super/saude',
      },
      !worker || agora.getTime() - worker.atualizadoEm.getTime() > WORKER_PARADO_MS,
    );
    alerta(
      {
        tipo: 'asaas_pendencias',
        gravidade: 'falha',
        texto: `${morto(true)} operação(ões) do Asaas pararam e precisam de decisão.`,
        link: '/super/assinaturas?aba=pendencias',
      },
      morto(true) > 0,
    );
    alerta(
      {
        tipo: 'jobs_mortos',
        gravidade: 'atencao',
        texto: `${morto(false)} job(s) com falha definitiva.`,
        link: '/super/jobs?status=morto',
      },
      morto(false) > 0,
    );
    alerta(
      {
        tipo: 'backup',
        gravidade: 'falha',
        texto: 'O backup está atrasado: não há cópia das últimas 26 horas.',
        link: '/super/saude',
      },
      backup.backupAtrasado,
    );
    alerta(
      {
        tipo: 'inadimplentes',
        gravidade: 'atencao',
        texto: `${n('inadimplente') + n('suspensa')} cliente(s) inadimplentes ou suspensos.`,
        link: '/super/clientes?status=inadimplente',
      },
      n('inadimplente') + n('suspensa') > 0,
    );
    alerta(
      {
        tipo: 'testes',
        gravidade: 'atencao',
        texto: `${c!.testes} teste(s) terminam nos próximos 7 dias.`,
        link: '/super/clientes?status=piloto',
      },
      c!.testes > 0,
    );
    alerta(
      {
        tipo: 'preco',
        gravidade: 'falha',
        texto: 'Não há preço definido: ninguém consegue contratar.',
        link: '/super/planos',
      },
      plano.origem === 'nenhuma',
    );
    alerta(
      {
        tipo: 'asaas',
        gravidade: 'atencao',
        texto: 'O Asaas não está configurado: as assinaturas não são criadas.',
        link: '/super/asaas',
      },
      !ctx.deps.config.asaasConfigurado,
    );
    alerta(
      {
        tipo: 'emails',
        gravidade: 'atencao',
        texto: `${emailsParados!.n} e-mail(s) esperam há mais de 1 hora.`,
        link: '/super/saude',
      },
      emailsParados!.n > 0,
    );
    alerta(
      {
        tipo: 'novos',
        gravidade: 'atencao',
        texto: `${recentes!.n} cliente(s) novo(s) nas últimas 24 horas.`,
        link: '/super/clientes',
      },
      recentes!.n > 0,
    );

    return {
      calculadoEm: agora.toISOString(),
      competencia,
      receitaRecorrenteCentavos: Number(receita!.total),
      clientesPagantes: receita!.n,
      recebidoMesCentavos: Number(f!.recebido),
      emAbertoCentavos: Number(f!.aberto),
      vencidoCentavos: Number(f!.vencido),
      testesVencendo: c!.testes,
      cortesias: c!.cortesias,
      porSituacao,
      novosMes: c!.novos,
      canceladosMes: cancel!.n,
      alertas,
    };
  },
};
