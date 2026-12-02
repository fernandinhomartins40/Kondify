/** Cobranças: geração, emissão, segunda via, vencimento, cancelamento e baixa (PRD §7.2 a §7.4). */
import { and, eq, inArray } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo, somarCentavos, type Dia } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import {
  cancelarNoBanco,
  conexaoAtiva,
  exigirBancoAlteravel,
  registrarNoBanco,
} from '../../servicos/financeiroBanco.js';
import { exigirArquivo, exigirConta, travarFinanceiro } from '../../servicos/financeiroBase.js';
import {
  baixarCobranca,
  buscarCobrancas,
  cobrancasDoMes,
  detalhar,
  dividaEmAtraso,
  emitirCobrancas,
  emitirSegundaVia,
  estaAberta,
  filtroStatus,
  gerarCompetencia,
  statusAtual,
  substituirCobranca,
  travarCobranca,
  type Detalhe,
} from '../../servicos/financeiroCobrancas.js';
import { avisarCobrancasEmitidas, avisarPagamento } from '../../servicos/avisosFinanceiro.js';
import { exigirUnidade } from '../../servicos/unidades.js';
import { depoisDe, registrar, type Quem } from './comum.js';

const { cobrancaItens, cobrancas, multas, reservas } = schema;

type Resposta = SaidaHandler<'cobrancaObter'>;

export function respostaCobranca(d: Detalhe, hoje: Dia): Resposta {
  const c = d.cobranca;
  return {
    ...c,
    unidadeRotulo: d.unidadeRotulo,
    status: statusAtual(c, hoje) as Resposta['status'],
    provedor: c.provedor as Resposta['provedor'],
    pixCopiaECola: c.pixCopiaCola,
    acordoId: c.acordoId ?? c.origemAcordoId,
    itens: d.itens as Resposta['itens'],
  };
}

async function obter(ctx: { tx: Transacao; agora: Date }, id: string): Promise<Resposta> {
  const [d] = await buscarCobrancas(ctx.tx, eq(cobrancas.id, id));
  if (!d) throw falha('nao_encontrado');
  return respostaCobranca(d, diaEmSaoPaulo(ctx.agora));
}

async function respostaLote(ctx: Quem, competencia: string, ids: string[]) {
  const lista = ids.length ? await buscarCobrancas(ctx.tx, inArray(cobrancas.id, ids)) : [];
  const hoje = diaEmSaoPaulo(ctx.agora);
  return {
    competencia,
    quantidade: lista.length,
    totalCentavos: somarCentavos(lista.map((d) => d.cobranca.valorCentavos)),
    cobrancas: lista
      .map((d) => respostaCobranca(d, hoje))
      .sort((a, b) => a.unidadeRotulo.localeCompare(b.unidadeRotulo, 'pt-BR', { numeric: true })),
  };
}

const autor = (ctx: Quem) => ({ usuarioId: ctx.usuario.id, origem: ctx.origem });

export const handlersCobrancas: Handlers = {
  async cobrancasListar(ctx) {
    const { competencia, status, unidadeId, cursor, limite } = ctx.query;
    const hoje = diaEmSaoPaulo(ctx.agora);
    const lista = await buscarCobrancas(
      ctx.tx,
      and(
        competencia ? eq(cobrancas.competencia, competencia) : undefined,
        status && filtroStatus(status, hoje),
        unidadeId ? eq(cobrancas.unidadeId, unidadeId) : undefined,
        await depoisDe(ctx.tx, cobrancas, cobrancas.vencimento, cursor),
      ),
      limite + 1,
    );
    const itens = lista.slice(0, limite).map((d) => respostaCobranca(d, hoje));
    return { itens, proximoCursor: lista.length > limite ? itens.at(-1)!.id : null };
  },

  async cobrancaObter(ctx) {
    return obter(ctx, ctx.params.id);
  },

  async cobrancaAvulsa(ctx) {
    const { itens, ...dados } = ctx.corpo;
    const ordinaria = itens.some((i) => i.tipo === 'ordinaria');
    // Antes de qualquer leitura: não pode correr com a geração do mês.
    if (ordinaria) await travarFinanceiro(ctx.tx, ctx.condominio.id, 'exclusiva');
    await exigirUnidade(ctx.tx, dados.unidadeId);
    if (dados.vencimento < diaEmSaoPaulo(ctx.agora))
      throw falha('validacao', 'O vencimento não pode estar no passado.', {
        vencimento: 'Informe uma data a partir de hoje.',
      });
    if (itens.some((i) => i.tipo === 'parcela_acordo'))
      throw falha('validacao', 'Parcela de acordo só nasce de um acordo.');
    if (itens.some((i) => (i.tipo === 'desconto' ? i.valorCentavos >= 0 : i.valorCentavos <= 0)))
      throw falha('validacao', 'Desconto precisa ser negativo, e os outros itens, positivos.');
    const valorCentavos = somarCentavos(itens.map((i) => i.valorCentavos));
    if (valorCentavos <= 0)
      throw falha('validacao', 'O total da cobrança precisa ser maior que zero.');
    if (ordinaria) {
      const doMes = await cobrancasDoMes(ctx.tx, ctx.condominio.id, dados.competencia);
      if (!doMes.length)
        throw falha(
          'conflito',
          'Gere as cobranças do mês antes de cobrar a taxa ordinária avulsa.',
        );
      if (doMes.some((c) => c.unidadeId === dados.unidadeId))
        throw falha('conflito', 'Esta unidade já tem a taxa ordinária deste mês.');
    }
    const [c] = await ctx.tx
      .insert(cobrancas)
      .values({ ...dados, valorCentavos, condominioId: ctx.condominio.id, criadoEm: ctx.agora })
      .returning({ id: cobrancas.id });
    await ctx.tx
      .insert(cobrancaItens)
      .values(itens.map((i) => ({ ...i, condominioId: ctx.condominio.id, cobrancaId: c!.id })));
    await registrar(ctx, 'cobranca.criada', 'cobranca', c!.id, null, ctx.corpo);
    return obter(ctx, c!.id);
  },

  async cobrancasLote(ctx) {
    const { ids } = await gerarCompetencia(
      ctx.tx,
      ctx.condominio.id,
      ctx.corpo,
      ctx.agora,
      autor(ctx),
    );
    return respostaLote(ctx, ctx.corpo.competencia, ids);
  },

  async cobrancasAprovarLote(ctx) {
    const { competencia, ids } = ctx.corpo;
    const unicos = ids && [...new Set(ids)];
    const doMes = eq(cobrancas.competencia, competencia);
    const alvo = await ctx.tx
      .select({ id: cobrancas.id })
      .from(cobrancas)
      .where(
        unicos
          ? and(doMes, inArray(cobrancas.id, unicos))
          : and(doMes, eq(cobrancas.status, 'rascunho')),
      );
    if (unicos && alvo.length !== unicos.length) throw falha('nao_encontrado');
    const emitidas = await emitirCobrancas(
      ctx.tx,
      ctx.condominio.id,
      alvo.map((c) => c.id),
      ctx.agora,
      ctx.deps.config.ambiente,
      autor(ctx),
    );
    await avisarCobrancasEmitidas(ctx, emitidas);
    return respostaLote(ctx, competencia, emitidas);
  },

  async cobrancaSegundaVia(ctx) {
    const { id } = ctx.params;
    const { novoVencimento } = ctx.corpo;
    const nova = await emitirSegundaVia(
      ctx.tx,
      ctx.condominio.id,
      id,
      novoVencimento,
      ctx.agora,
      ctx.deps.config.ambiente,
    );
    const depois = { novaCobrancaId: nova, novoVencimento };
    if (nova !== id) await registrar(ctx, 'cobranca.segunda_via', 'cobranca', id, null, depois);
    return obter(ctx, nova);
  },

  async cobrancaVencimento(ctx) {
    const { novoVencimento, motivo } = ctx.corpo;
    const hoje = diaEmSaoPaulo(ctx.agora);
    const c = await travarCobranca(ctx.tx, ctx.params.id);
    if (novoVencimento < hoje)
      throw falha('validacao', 'A nova data não pode estar no passado.', {
        novoVencimento: 'Informe uma data a partir de hoje.',
      });
    const [d] = await detalhar(ctx.tx, [c]);
    const emDia = estaAberta(c) && !d!.original && !dividaEmAtraso(d!, hoje);
    if (c.status !== 'rascunho' && !emDia)
      throw falha(
        'estado_invalido',
        'Só cobrança em dia muda de vencimento. Se já venceu, use a segunda via, que calcula os encargos.',
      );
    const { ambiente } = ctx.deps.config;
    exigirBancoAlteravel(c, ambiente);
    const auditarTroca = (novaId: string) =>
      registrar(
        ctx,
        'cobranca.vencimento_alterado',
        'cobranca',
        c.id,
        { vencimento: c.vencimento },
        {
          vencimento: novoVencimento,
          motivo,
          ...(novaId !== c.id && { novaCobrancaId: novaId }),
        },
      );
    if (c.nossoNumero && c.provedor !== 'simulado') {
      // Cada boleto real tem a própria cobrança: cancela o atual e emite outro pelo mesmo valor.
      const novaId = await substituirCobranca(
        ctx.tx,
        d!,
        { vencimento: novoVencimento, totalCentavos: c.valorCentavos },
        ctx.agora,
        ambiente,
      );
      await auditarTroca(novaId);
      return obter(ctx, novaId);
    }
    const [nova] = await ctx.tx
      .update(cobrancas)
      .set({ vencimento: novoVencimento })
      .where(eq(cobrancas.id, c.id))
      .returning();
    if (c.status !== 'rascunho') {
      const conexao =
        c.provedor === 'simulado'
          ? { id: c.conexaoId, provedor: c.provedor }
          : await conexaoAtiva(ctx.tx, ctx.condominio.id);
      await registrarNoBanco(ctx.tx, [nova!], conexao, ctx.agora, ambiente);
    }
    await auditarTroca(c.id);
    return obter(ctx, c.id);
  },

  async cobrancaCancelar(ctx) {
    const c = await travarCobranca(ctx.tx, ctx.params.id);
    if (c.status !== 'rascunho' && !estaAberta(c))
      throw falha('estado_invalido', 'Só cobrança em aberto ou rascunho pode ser cancelada.');
    if (c.origemAcordoId)
      throw falha(
        'estado_invalido',
        'Parcela de acordo não é cancelada sozinha: cancele o acordo.',
      );
    exigirBancoAlteravel(c, ctx.deps.config.ambiente);
    await ctx.tx
      .update(cobrancas)
      .set({ status: 'cancelada', canceladaEm: ctx.agora })
      .where(eq(cobrancas.id, c.id));
    await cancelarNoBanco(ctx.tx, [c], [], ctx.agora);
    // O que estava nela volta para a próxima geração: taxas de reserva e multas aqui; rateio e
    // consumo de cobrança emitida, pela própria geração (`gerarCompetencia`).
    await ctx.tx.update(reservas).set({ cobrancaId: null }).where(eq(reservas.cobrancaId, c.id));
    await ctx.tx
      .update(multas)
      .set({ cobrancaId: null, status: 'mantida' })
      .where(and(eq(multas.cobrancaId, c.id), eq(multas.status, 'lancada')));
    await registrar(
      ctx,
      'cobranca.cancelada',
      'cobranca',
      c.id,
      { status: c.status, valorCentavos: c.valorCentavos },
      { status: 'cancelada', motivo: ctx.corpo.motivo },
    );
    return obter(ctx, c.id);
  },

  async cobrancaBaixaManual(ctx) {
    const { comprovanteArquivoId, observacao, ...pagamento } = ctx.corpo;
    await exigirConta(ctx.tx, pagamento.contaFinanceiraId);
    await exigirArquivo(ctx.tx, comprovanteArquivoId, 'comprovanteArquivoId');
    const resultado = await baixarCobranca(
      ctx.tx,
      ctx.condominio.id,
      {
        ...pagamento,
        cobrancaId: ctx.params.id,
        origem: 'manual',
        comprovanteId: comprovanteArquivoId,
        usuarioId: ctx.usuario.id,
      },
      ctx.agora,
    );
    if (resultado === 'baixada') await avisarPagamento(ctx, ctx.params.id, pagamento);
    await registrar(ctx, 'cobranca.baixa_manual', 'cobranca', ctx.params.id, null, {
      ...ctx.corpo,
      resultado,
      observacao,
    });
    // Com pendência, a cobrança volta ainda em aberto (a resposta mostra a situação real).
    return obter(ctx, ctx.params.id);
  },
};
