/**
 * Área do morador (PRD §5.3, §7.9). Cobranças: só das unidades do próprio usuário. Transparência:
 * entradas somadas por categoria e dia, sem histórico, unidade, morador ou devedor.
 */
import { and, asc, between, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { schema } from '@kondify/db';
import {
  COMUNIDADE,
  competenciaDoDia,
  diaEmSaoPaulo,
  formatarCompetencia,
  formatarDia,
  formatarReais,
  primeiroDiaDaCompetencia,
  somarCentavos,
  somarDias,
  ultimoDiaDaCompetencia,
  type Dia,
} from '@kondify/shared';
import type { ConfiguracoesCondominio } from '@kondify/shared/api';
import type { VerificadorArquivo } from '../../contexto.js';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import {
  VALOR_COM_SINAL,
  gruposDoPlano,
  orcadoRealizado,
  saldosEm,
} from '../../servicos/financeiroBalancete.js';
import { lerConfiguracoes } from '../../servicos/financeiroBase.js';
import {
  STATUS_ABERTOS,
  buscarCobrancas,
  emitirSegundaVia,
  estaAberta,
  valorDevido,
  type Detalhe,
} from '../../servicos/financeiroCobrancas.js';
import { pdfEmCache } from '../../servicos/financeiroPdf.js';
import { rotuloUnidade } from '../../servicos/unidades.js';
import { respostaCobranca } from './cobrancas.js';
import { depoisDe, registrar, type Quem } from './comum.js';

const {
  acordos,
  blocos,
  cobrancas,
  fornecedores,
  lancamentos,
  membros,
  pets,
  planoContas,
  prestacoesContas,
  unidades,
  usuarios,
  veiculos,
} = schema;

type MinhaCobranca = SaidaHandler<'mCobranca'>;

/** O morador não pode adiar a própria dívida por muito tempo. */
const DIAS_SEGUNDA_VIA_MORADOR = 10;

/** Rascunho ainda não foi aprovado: o morador não vê. */
export const minhas = (ctx: Pick<Quem, 'condominio'>) =>
  and(inArray(cobrancas.unidadeId, ctx.condominio.unidadeIds), ne(cobrancas.status, 'rascunho'));

export async function minha(ctx: Pick<Quem, 'tx' | 'condominio'>, id: string): Promise<Detalhe> {
  const [d] = await buscarCobrancas(ctx.tx, and(eq(cobrancas.id, id), minhas(ctx)));
  // 404 também para a cobrança de outra unidade: não revela que ela existe.
  if (!d) throw falha('nao_encontrado');
  return d;
}

export function comoMinha(
  d: Detalhe,
  hoje: Dia,
  cfg: ConfiguracoesCondominio['cobranca'],
): MinhaCobranca {
  const c = d.cobranca;
  const aberta = estaAberta(c);
  return {
    ...respostaCobranca(d, hoje),
    // Cobrança fechada não mostra meio de pagamento: evita pagar duas vezes.
    ...(aberta ? {} : { linhaDigitavel: null, pixCopiaECola: null }),
    valorAtualizadoCentavos: aberta
      ? valorDevido(d, hoje, cfg).totalCentavos
      : (c.valorPagoCentavos ?? c.valorCentavos),
    pixQrBase64: null,
    urlPdf: aberta && c.linhaDigitavel ? `/api/m/cobrancas/${c.id}/pdf` : null,
  };
}

/** Anexo de lançamento marcado como público (PRD §7.9): qualquer condômino pode abrir. */
export const verificadorAnexoPublico: VerificadorArquivo = async (tx, arquivo, quem) => {
  if (!quem.papeis.some((p) => COMUNIDADE.includes(p))) return false;
  const [l] = await tx
    .select({ id: lancamentos.id })
    .from(lancamentos)
    .innerJoin(planoContas, eq(planoContas.id, lancamentos.planoContaId))
    .where(
      and(
        eq(lancamentos.documentoId, arquivo.id),
        eq(lancamentos.anexoPublico, true),
        eq(planoContas.natureza, 'despesa'),
      ),
    )
    .limit(1);
  return !!l;
};

export const handlersMorador: Handlers = {
  async mCobrancas(ctx) {
    const { cursor, limite } = ctx.query;
    if (cursor) await minha(ctx, cursor);
    const lista = await buscarCobrancas(
      ctx.tx,
      and(minhas(ctx), await depoisDe(ctx.tx, cobrancas, cobrancas.vencimento, cursor)),
      limite + 1,
    );
    const hoje = diaEmSaoPaulo(ctx.agora);
    const { cobranca: cfg } = await lerConfiguracoes(ctx.tx, ctx.condominio.id);
    const itens = lista.slice(0, limite).map((d) => comoMinha(d, hoje, cfg));
    return { itens, proximoCursor: lista.length > limite ? itens.at(-1)!.id : null };
  },

  async mCobranca(ctx) {
    const { cobranca: cfg } = await lerConfiguracoes(ctx.tx, ctx.condominio.id);
    return comoMinha(await minha(ctx, ctx.params.id), diaEmSaoPaulo(ctx.agora), cfg);
  },

  async mCobrancaSegundaVia(ctx) {
    const { id } = await minha(ctx, ctx.params.id).then((d) => d.cobranca);
    const hoje = diaEmSaoPaulo(ctx.agora);
    const { novoVencimento } = ctx.corpo;
    if (novoVencimento > somarDias(hoje, DIAS_SEGUNDA_VIA_MORADOR)) {
      const erro = `Escolha uma data em até ${DIAS_SEGUNDA_VIA_MORADOR} dias.`;
      throw falha('validacao', erro, { novoVencimento: erro });
    }
    const nova = await emitirSegundaVia(
      ctx.tx,
      ctx.condominio.id,
      id,
      novoVencimento,
      ctx.agora,
      ctx.deps.config.ambiente,
    );
    if (nova !== id)
      await registrar(ctx, 'cobranca.segunda_via', 'cobranca', id, null, {
        novaCobrancaId: nova,
        novoVencimento,
      });
    const { cobranca: cfg } = await lerConfiguracoes(ctx.tx, ctx.condominio.id);
    return comoMinha(await minha(ctx, nova), hoje, cfg);
  },

  async mCobrancaPdf(ctx) {
    const d = await minha(ctx, ctx.params.id);
    const c = d.cobranca;
    if (!estaAberta(c) || !c.linhaDigitavel)
      throw falha('estado_invalido', 'Esta cobrança não tem boleto disponível para pagamento.');
    const titulo = `Cobrança ${formatarCompetencia(c.competencia)} · ${d.unidadeRotulo}`;
    const caminho = await pdfEmCache(ctx.deps.config.arquivosDir, ctx.condominio.id, titulo, [
      { texto: 'Vencimento', valor: formatarDia(c.vencimento), destaque: true },
      ...d.itens.map((i) => ({ texto: i.descricao, valor: formatarReais(i.valorCentavos) })),
      { texto: 'Total', valor: formatarReais(c.valorCentavos), destaque: true },
      { texto: '' },
      { texto: 'Linha digitável', destaque: true },
      { texto: c.linhaDigitavel },
      ...(c.pixCopiaCola
        ? [{ texto: '' }, { texto: 'Pix copia e cola', destaque: true }, { texto: c.pixCopiaCola }]
        : []),
      { texto: '' },
      { texto: 'Depois do vencimento, peça a segunda via no Kondify para atualizar o valor.' },
    ]);
    return { caminho, nome: `cobranca-${c.competencia}.pdf`, tipo: 'application/pdf' };
  },

  async mTransparencia(ctx) {
    const { tx } = ctx;
    const condominioId = ctx.condominio.id;
    const hoje = diaEmSaoPaulo(ctx.agora);
    const mes = ctx.query.competencia ?? competenciaDoDia(hoje);
    const noMes = between(
      lancamentos.data,
      primeiroDiaDaCompetencia(mes),
      ultimoDiaDaCompetencia(mes),
    );
    const grupos = await gruposDoPlano(tx, condominioId);
    const entradas = new Map<string, { dia: string; categoria: string; valorCentavos: number }>();
    const receitas = await tx
      .select({
        dia: lancamentos.data,
        plano: lancamentos.planoContaId,
        total: sql<string>`sum(${VALOR_COM_SINAL})`,
      })
      .from(lancamentos)
      .innerJoin(planoContas, eq(planoContas.id, lancamentos.planoContaId))
      .where(and(noMes, eq(planoContas.natureza, 'receita')))
      .groupBy(lancamentos.data, lancamentos.planoContaId)
      .orderBy(desc(lancamentos.data), asc(lancamentos.planoContaId));
    for (const r of receitas) {
      const g = grupos.get(r.plano)!;
      const chave = `${r.dia} ${g.id}`;
      const antes = entradas.get(chave)?.valorCentavos ?? 0;
      entradas.set(chave, {
        dia: r.dia,
        categoria: g.nome,
        valorCentavos: antes + Number(r.total),
      });
    }
    const despesas = await tx
      .select({ l: lancamentos, fornecedor: fornecedores.nome })
      .from(lancamentos)
      .innerJoin(planoContas, eq(planoContas.id, lancamentos.planoContaId))
      .leftJoin(fornecedores, eq(fornecedores.id, lancamentos.fornecedorId))
      .where(and(noMes, eq(planoContas.natureza, 'despesa')))
      .orderBy(desc(lancamentos.data), desc(lancamentos.id));
    const prestacoes = await tx
      .select()
      .from(prestacoesContas)
      .where(eq(prestacoesContas.status, 'publicada'))
      .orderBy(desc(prestacoesContas.competencia));
    const saldos = await saldosEm(tx, condominioId, hoje);
    return {
      saldoAtualCentavos: somarCentavos(saldos.map((s) => s.saldoCentavos)),
      entradas: [...entradas.values()].filter((e) => e.valorCentavos),
      despesas: despesas.map(({ l, fornecedor }) => ({
        dia: l.data,
        categoria: grupos.get(l.planoContaId)!.nome,
        fornecedor,
        // O estorno de uma despesa aparece negativo.
        valorCentavos: l.tipo === 'despesa' ? l.valorCentavos : -l.valorCentavos,
        anexoPublicoId: l.anexoPublico ? l.documentoId : null,
      })),
      prestacoesPublicadas: prestacoes,
      orcadoRealizado: await orcadoRealizado(tx, condominioId, mes),
    };
  },

  async mUnidade(ctx) {
    const { tx } = ctx;
    // shortcut: o contrato tem uma unidade só; com várias, vem a primeira por bloco e número.
    const [u] = await tx
      .select({ id: unidades.id, numero: unidades.numero, bloco: blocos.nome })
      .from(unidades)
      .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
      .where(inArray(unidades.id, ctx.condominio.unidadeIds))
      .orderBy(asc(blocos.ordem), asc(unidades.numero), asc(unidades.id))
      .limit(1);
    if (!u) throw falha('nao_encontrado');
    const moradores = await tx
      .select({ nome: usuarios.nome, subtipo: membros.subtipo })
      .from(membros)
      .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
      .where(
        and(eq(membros.unidadeId, u.id), eq(membros.papel, 'morador'), eq(membros.ativo, true)),
      )
      .orderBy(asc(usuarios.nome));
    const [acordo] = await tx
      .select({
        id: acordos.id,
        parcelasRestantes: tx.$count(
          cobrancas,
          and(eq(cobrancas.origemAcordoId, acordos.id), inArray(cobrancas.status, STATUS_ABERTOS)),
        ),
      })
      .from(acordos)
      .where(and(eq(acordos.unidadeId, u.id), eq(acordos.status, 'vigente')))
      .orderBy(desc(acordos.id))
      .limit(1);
    return {
      unidadeId: u.id,
      rotulo: rotuloUnidade(u.bloco, u.numero),
      moradores,
      veiculos: await tx
        .select()
        .from(veiculos)
        .where(eq(veiculos.unidadeId, u.id))
        .orderBy(asc(veiculos.placa)),
      pets: await tx.select().from(pets).where(eq(pets.unidadeId, u.id)).orderBy(asc(pets.nome)),
      acordoVigente: acordo ?? null,
    };
  },
};
