/** Rateios extras e consumo de água e gás (PRD §5.2, §7.2). */
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  centavos,
  competenciaDoDia,
  diaEmSaoPaulo,
  dividirMeioPar,
  fracaoEmMilionesimos,
  fracoesSomamUm,
  parcelar,
  somarMeses,
} from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { comRegra, exigirPlano, travarFinanceiro } from '../../servicos/financeiroBase.js';
import { exigirMesNaoGerado } from '../../servicos/financeiroCobrancas.js';
import { depoisDe, paginar, registrar } from './comum.js';

const { leiturasConsumo, rateioParcelas, rateiosExtras, unidades } = schema;

type Rateio = SaidaHandler<'rateioObter'>;
type Leitura = SaidaHandler<'consumoListar'>['itens'][number];

async function buscarRateios(
  tx: Transacao,
  filtro: SQL | undefined,
  limite: number,
): Promise<Rateio[]> {
  const linhas = await tx
    .select()
    .from(rateiosExtras)
    .where(filtro)
    .orderBy(desc(rateiosExtras.id))
    .limit(limite);
  if (!linhas.length) return [];
  const parcelas = await tx
    .select()
    .from(rateioParcelas)
    .where(
      inArray(
        rateioParcelas.rateioId,
        linhas.map((r) => r.id),
      ),
    )
    .orderBy(asc(rateioParcelas.numero));
  return linhas.map((r) => ({
    ...r,
    status: r.status as Rateio['status'],
    cronograma: parcelas.filter((p) => p.rateioId === r.id),
  }));
}

async function obterRateio(tx: Transacao, id: string): Promise<Rateio> {
  const [r] = await buscarRateios(tx, eq(rateiosExtras.id, id), 1);
  if (!r) throw falha('nao_encontrado');
  return r;
}

/** "1234.5" em milionésimos, sem float. A coluna tem 9 dígitos inteiros e 3 casas. */
function lerMedidor(texto: string): bigint {
  const valor = fracaoEmMilionesimos(texto);
  if (valor >= 1_000_000_000n * 1_000_000n) throw falha('validacao', 'Leitura com dígitos demais.');
  return valor;
}

function comoLeitura(l: typeof leiturasConsumo.$inferSelect): Leitura {
  const milesimos = (lerMedidor(l.leituraAtual) - lerMedidor(l.leituraAnterior)) / 1000n;
  return {
    ...l,
    tipo: l.tipo as Leitura['tipo'],
    consumo: `${milesimos / 1000n}.${String(milesimos % 1000n).padStart(3, '0')}`,
  };
}

export const handlersRateios: Handlers = {
  async rateiosListar(ctx) {
    const { cursor, limite } = ctx.query;
    const depois = await depoisDe(ctx.tx, rateiosExtras, rateiosExtras.id, cursor);
    return paginar(await buscarRateios(ctx.tx, depois, limite + 1), limite);
  },

  async rateioObter(ctx) {
    return obterRateio(ctx.tx, ctx.params.id);
  },

  async rateioCriar(ctx) {
    const { corpo } = ctx;
    const condominioId = ctx.condominio.id;
    await travarFinanceiro(ctx.tx, condominioId, 'exclusiva');
    await exigirPlano(ctx.tx, corpo.planoContaId, 'receita');
    if (corpo.totalCentavos < corpo.parcelas)
      throw falha('validacao', 'O total é pequeno demais para esse número de parcelas.');
    if (corpo.primeiraCompetencia < competenciaDoDia(diaEmSaoPaulo(ctx.agora)))
      throw falha('validacao', 'A primeira parcela não pode ser de um mês passado.');
    if (corpo.criterio === 'fracao') {
      const fracoes = await ctx.tx.select({ f: unidades.fracaoIdeal }).from(unidades);
      if (!fracoesSomamUm(fracoes.map((u) => u.f))) throw falha('fracoes_invalidas');
    }
    const parcelas = parcelar(corpo.totalCentavos, corpo.parcelas).map((valorCentavos, i) => ({
      numero: i + 1,
      competencia: somarMeses(corpo.primeiraCompetencia, i),
      valorCentavos,
    }));
    // Num mês já gerado, a parcela nunca seria cobrada.
    for (const p of parcelas) await exigirMesNaoGerado(ctx.tx, condominioId, p.competencia);

    const [r] = await ctx.tx
      .insert(rateiosExtras)
      .values({ ...corpo, condominioId, criadoPor: ctx.usuario.id })
      .returning({ id: rateiosExtras.id });
    await ctx.tx
      .insert(rateioParcelas)
      .values(parcelas.map((p) => ({ ...p, condominioId, rateioId: r!.id })));
    await registrar(ctx, 'rateio.criado', 'rateio', r!.id, null, corpo);
    return obterRateio(ctx.tx, r!.id);
  },

  async rateioCancelar(ctx) {
    const { id } = ctx.params;
    await travarFinanceiro(ctx.tx, ctx.condominio.id, 'exclusiva');
    const antes = await obterRateio(ctx.tx, id);
    if (antes.status !== 'ativo')
      throw falha('estado_invalido', 'Só um rateio ativo pode ser cancelado.');
    // A geração ignora rateio cancelado; o que já foi cobrado continua valendo.
    await ctx.tx.update(rateiosExtras).set({ status: 'cancelado' }).where(eq(rateiosExtras.id, id));
    await registrar(
      ctx,
      'rateio.cancelado',
      'rateio',
      id,
      { status: antes.status },
      {
        status: 'cancelado',
      },
    );
    return obterRateio(ctx.tx, id);
  },

  async consumoListar(ctx) {
    const { competencia, tipo } = ctx.query;
    const linhas = await ctx.tx
      .select()
      .from(leiturasConsumo)
      .where(
        and(
          competencia ? eq(leiturasConsumo.competencia, competencia) : undefined,
          tipo && eq(leiturasConsumo.tipo, tipo),
        ),
      )
      .orderBy(desc(leiturasConsumo.competencia), asc(leiturasConsumo.id))
      // shortcut: o contrato não tem paginação; sem filtro, só as 5.000 mais novas.
      .limit(5000);
    return { itens: linhas.map(comoLeitura) };
  },

  async consumoRegistrar(ctx) {
    const { tipo, competencia, leituras, tarifaCentavosPorUnidadeMedida: tarifa } = ctx.corpo;
    const condominioId = ctx.condominio.id;
    await travarFinanceiro(ctx.tx, condominioId, 'exclusiva');
    // Depois de gerado o mês, a leitura não entraria em nenhuma cobrança.
    await exigirMesNaoGerado(ctx.tx, condominioId, competencia);

    const ids = leituras.map((l) => l.unidadeId);
    if (new Set(ids).size !== ids.length)
      throw falha('validacao', 'Há mais de uma leitura para a mesma unidade.');
    const existentes = await ctx.tx
      .select({ id: unidades.id })
      .from(unidades)
      .where(inArray(unidades.id, ids));
    if (existentes.length !== ids.length)
      throw falha('validacao', 'Há leitura de uma unidade que não existe neste condomínio.');

    const linhas = leituras.map((l) => {
      const consumo = lerMedidor(l.leituraAtual) - lerMedidor(l.leituraAnterior);
      if (consumo < 0n)
        throw falha('validacao', 'A leitura atual não pode ser menor que a anterior.');
      const valorCentavos = comRegra(() =>
        centavos(Number(dividirMeioPar(consumo * BigInt(tarifa), 1_000_000n))),
      );
      return { ...l, condominioId, tipo, competencia, tarifaCentavos: tarifa, valorCentavos };
    });
    const gravadas: Leitura[] = [];
    for (let i = 0; i < linhas.length; i += 1000) {
      const lote = await ctx.tx
        .insert(leiturasConsumo)
        .values(linhas.slice(i, i + 1000))
        .onConflictDoUpdate({
          target: [leiturasConsumo.unidadeId, leiturasConsumo.tipo, leiturasConsumo.competencia],
          set: {
            leituraAnterior: sql`excluded.leitura_anterior`,
            leituraAtual: sql`excluded.leitura_atual`,
            tarifaCentavos: sql`excluded.tarifa_centavos`,
            valorCentavos: sql`excluded.valor_centavos`,
          },
        })
        .returning();
      gravadas.push(...lote.map(comoLeitura));
    }
    await registrar(ctx, 'consumo.registrado', 'consumo', null, null, {
      tipo,
      competencia,
      tarifaCentavos: tarifa,
      leituras: linhas.map((l) => [l.unidadeId, l.leituraAnterior, l.leituraAtual].join(' ')),
    });
    return { itens: gravadas };
  },
};
