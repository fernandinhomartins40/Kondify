/** Contas financeiras, plano de contas e fornecedores (PRD §7.1). */
import { and, asc, eq, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { comErroDoBanco, falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { depoisDe, paginar, registrar } from './comum.js';

const { contasFinanceiras, fornecedores, lancamentos, planoContas } = schema;

type Conta = SaidaHandler<'contaFinanceiraCriar'>;
type Plano = SaidaHandler<'planoContaCriar'>;

async function buscarContas(tx: Transacao, filtro?: SQL): Promise<Conta[]> {
  const linhas = await tx
    .select({
      conta: contasFinanceiras,
      saldo: sql<string>`coalesce(sum(case when ${lancamentos.tipo} = 'receita' then ${lancamentos.valorCentavos} else -${lancamentos.valorCentavos} end), 0)`,
    })
    .from(contasFinanceiras)
    .leftJoin(lancamentos, eq(lancamentos.contaFinanceiraId, contasFinanceiras.id))
    .where(filtro)
    .groupBy(contasFinanceiras.id)
    .orderBy(asc(contasFinanceiras.nome), asc(contasFinanceiras.id));
  return linhas.map(({ conta, saldo }) => ({
    ...conta,
    tipo: conta.tipo as Conta['tipo'],
    saldoCentavos: Number(saldo),
  }));
}

async function obterConta(tx: Transacao, id: string): Promise<Conta> {
  const [c] = await buscarContas(tx, eq(contasFinanceiras.id, id));
  if (!c) throw falha('nao_encontrado');
  return c;
}

const CODIGO_REPETIDO = { '23505': 'Já existe uma conta com esse código no plano.' };
const comoPlano = (p: typeof planoContas.$inferSelect) => p as Plano;

const DOCUMENTO_REPETIDO = { '23505': 'Já existe um fornecedor com esse CPF ou CNPJ.' };

export const handlersCadastros: Handlers = {
  async contasFinanceirasListar(ctx) {
    return { itens: await buscarContas(ctx.tx) };
  },

  async contaFinanceiraCriar(ctx) {
    const [c] = await ctx.tx
      .insert(contasFinanceiras)
      .values({ ...ctx.corpo, condominioId: ctx.condominio.id })
      .returning({ id: contasFinanceiras.id });
    await registrar(ctx, 'conta_financeira.criada', 'conta_financeira', c!.id, null, ctx.corpo);
    return obterConta(ctx.tx, c!.id);
  },

  async contaFinanceiraAtualizar(ctx) {
    const antes = await obterConta(ctx.tx, ctx.params.id);
    if (!Object.keys(ctx.corpo).length) return antes;
    await ctx.tx.update(contasFinanceiras).set(ctx.corpo).where(eq(contasFinanceiras.id, antes.id));
    await registrar(
      ctx,
      'conta_financeira.atualizada',
      'conta_financeira',
      antes.id,
      antes,
      ctx.corpo,
    );
    return obterConta(ctx.tx, antes.id);
  },

  async planoContasListar(ctx) {
    const linhas = await ctx.tx
      .select()
      .from(planoContas)
      // Ordem natural: 2.2 vem antes de 2.10.
      .orderBy(sql`string_to_array(${planoContas.codigo}, '.')::numeric[]`);
    return { itens: linhas.map(comoPlano) };
  },

  async planoContaCriar(ctx) {
    const { paiId, natureza, codigo } = ctx.corpo;
    if (paiId) {
      const [pai] = await ctx.tx.select().from(planoContas).where(eq(planoContas.id, paiId));
      if (!pai || pai.natureza !== natureza || !codigo.startsWith(`${pai.codigo}.`)) {
        const erro =
          'A conta superior precisa existir, ter a mesma natureza e iniciar o código desta.';
        throw falha('validacao', erro, { paiId: erro });
      }
    }
    const [p] = await comErroDoBanco(
      ctx.tx
        .insert(planoContas)
        .values({ ...ctx.corpo, condominioId: ctx.condominio.id })
        .returning(),
      CODIGO_REPETIDO,
    );
    await registrar(ctx, 'plano_conta.criada', 'plano_conta', p!.id, null, ctx.corpo);
    return comoPlano(p!);
  },

  async planoContaAtualizar(ctx) {
    const [antes] = await ctx.tx
      .select()
      .from(planoContas)
      .where(eq(planoContas.id, ctx.params.id));
    if (!antes) throw falha('nao_encontrado');
    const { nome, ativo, codigo, natureza, paiId } = ctx.corpo;
    // Mudar a natureza ou o grupo alteraria balancetes já publicados.
    if (
      (natureza !== undefined && natureza !== antes.natureza) ||
      (paiId !== undefined && paiId !== antes.paiId) ||
      (antes.padrao && codigo !== undefined && codigo !== antes.codigo)
    )
      throw falha(
        'conflito',
        'Só o nome e a situação podem mudar. Para outro código, tipo ou grupo, crie uma conta.',
      );
    const mudanca = { nome, ativo, codigo };
    if (Object.values(mudanca).every((v) => v === undefined)) return comoPlano(antes);
    const [p] = await comErroDoBanco(
      ctx.tx.update(planoContas).set(mudanca).where(eq(planoContas.id, antes.id)).returning(),
      CODIGO_REPETIDO,
    );
    await registrar(ctx, 'plano_conta.atualizada', 'plano_conta', antes.id, antes, mudanca);
    return comoPlano(p!);
  },

  async fornecedoresListar(ctx) {
    const { busca, cursor, limite } = ctx.query;
    const termo = busca?.trim().toLowerCase();
    const digitos = termo?.replace(/[.\-/\s]/g, '');
    const linhas = await ctx.tx
      .select()
      .from(fornecedores)
      .where(
        and(
          termo
            ? or(
                sql`strpos(lower(${fornecedores.nome}), ${termo}) > 0`,
                digitos ? eq(fornecedores.documento, digitos) : undefined,
              )
            : undefined,
          await depoisDe(ctx.tx, fornecedores, fornecedores.nome, cursor, true),
        ),
      )
      .orderBy(asc(fornecedores.nome), asc(fornecedores.id))
      .limit(limite + 1);
    return paginar(linhas, limite);
  },

  async fornecedorCriar(ctx) {
    const [f] = await comErroDoBanco(
      ctx.tx
        .insert(fornecedores)
        .values({ ...ctx.corpo, condominioId: ctx.condominio.id })
        .returning(),
      DOCUMENTO_REPETIDO,
    );
    // O documento pode ser um CPF: nunca vai para a auditoria.
    await registrar(ctx, 'fornecedor.criado', 'fornecedor', f!.id, null, { nome: f!.nome });
    return f!;
  },

  async fornecedorAtualizar(ctx) {
    const [antes] = await ctx.tx
      .select()
      .from(fornecedores)
      .where(eq(fornecedores.id, ctx.params.id));
    if (!antes) throw falha('nao_encontrado');
    if (!Object.keys(ctx.corpo).length) return antes;
    const [f] = await comErroDoBanco(
      ctx.tx.update(fornecedores).set(ctx.corpo).where(eq(fornecedores.id, antes.id)).returning(),
      DOCUMENTO_REPETIDO,
    );
    await registrar(
      ctx,
      'fornecedor.atualizado',
      'fornecedor',
      antes.id,
      { nome: antes.nome },
      { nome: f!.nome, documentoAlterado: f!.documento !== antes.documento },
    );
    return f!;
  },
};
