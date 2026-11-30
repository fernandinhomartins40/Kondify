/** Orçamento anual e taxa ordinária sugerida (PRD §5.2). */
import { desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { somarCentavos } from '@kondify/shared';
import { apagar } from '../../http/banco.js';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { registrar } from './comum.js';

const { orcamentoItens, orcamentos, planoContas } = schema;

type Orcamento = SaidaHandler<'orcamentoObter'>;

/** Taxa ordinária e fundo de reserva: é o valor delas que o orçamento calcula. */
const CALCULADAS = ['1.1', '1.2'];

async function buscar(tx: Transacao, filtro?: SQL): Promise<Orcamento[]> {
  const linhas = await tx.select().from(orcamentos).where(filtro).orderBy(desc(orcamentos.ano));
  if (!linhas.length) return [];
  const itens = await tx
    .select({ i: orcamentoItens, plano: planoContas })
    .from(orcamentoItens)
    .innerJoin(planoContas, eq(planoContas.id, orcamentoItens.planoContaId))
    .where(
      inArray(
        orcamentoItens.orcamentoId,
        linhas.map((o) => o.id),
      ),
    )
    .orderBy(sql`string_to_array(${planoContas.codigo}, '.')::numeric[]`);
  return linhas.map((o) => {
    const meus = itens.filter(({ i }) => i.orcamentoId === o.id);
    const mensal = (natureza: string) =>
      somarCentavos(
        meus
          .filter(({ plano }) => plano.natureza === natureza && !CALCULADAS.includes(plano.codigo))
          .map(({ i }) => i.valorMensalCentavos),
      );
    const despesas = mensal('despesa');
    return {
      id: o.id,
      ano: o.ano,
      itens: meus.map(({ i, plano }) => ({
        planoContaId: i.planoContaId,
        planoContaNome: plano.nome,
        valorMensalCentavos: i.valorMensalCentavos,
      })),
      totalAnualCentavos: somarCentavos(Array.from({ length: 12 }, () => despesas)),
      // Total mensal a ratear: as despesas menos as outras receitas previstas.
      taxaOrdinariaSugeridaCentavos: Math.max(0, despesas - mensal('receita')),
    };
  });
}

export const handlersOrcamento: Handlers = {
  async orcamentosListar(ctx) {
    return { itens: await buscar(ctx.tx) };
  },

  async orcamentoObter(ctx) {
    const [o] = await buscar(ctx.tx, eq(orcamentos.id, ctx.params.id));
    if (!o) throw falha('nao_encontrado');
    return o;
  },

  async orcamentoSalvar(ctx) {
    const { ano, itens } = ctx.corpo;
    const condominioId = ctx.condominio.id;
    const ids = itens.map((i) => i.planoContaId);
    if (new Set(ids).size !== ids.length)
      throw falha('validacao', 'Há uma conta repetida no orçamento.');
    const existentes = ids.length
      ? await ctx.tx
          .select({ id: planoContas.id })
          .from(planoContas)
          .where(inArray(planoContas.id, ids))
      : [];
    if (existentes.length !== ids.length)
      throw falha('validacao', 'Há uma conta que não existe no plano deste condomínio.');
    // O upsert trava a linha do ano: duas gravações ao mesmo tempo não misturam os itens.
    const [o] = await ctx.tx
      .insert(orcamentos)
      .values({ condominioId, ano })
      .onConflictDoUpdate({
        target: [orcamentos.condominioId, orcamentos.ano],
        set: { atualizadoEm: ctx.agora },
      })
      .returning({ id: orcamentos.id });
    const daqui = eq(orcamentos.id, o!.id);
    const [antes] = await buscar(ctx.tx, daqui);
    await apagar(ctx.tx, orcamentoItens).where(eq(orcamentoItens.orcamentoId, o!.id));
    if (itens.length)
      await ctx.tx
        .insert(orcamentoItens)
        .values(itens.map((i) => ({ ...i, condominioId, orcamentoId: o!.id })));
    await registrar(ctx, 'orcamento.salvo', 'orcamento', o!.id, { itens: antes!.itens }, ctx.corpo);
    return (await buscar(ctx.tx, daqui))[0]!;
  },
};
