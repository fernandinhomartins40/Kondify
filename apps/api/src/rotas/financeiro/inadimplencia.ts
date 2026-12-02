/** Inadimplência, nada consta, acordos e garantidora (PRD §5.2, §7.7, §7.10). */
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  competenciaDoDia,
  diaEmSaoPaulo,
  diasEntre,
  formatarCompetencia,
  formatarDia,
  simularAcordo,
  somarCentavos,
} from '@kondify/shared';
import type { z } from 'zod';
import type { AcordoSimularEntrada } from '@kondify/shared/api';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import {
  conexaoAtiva,
  cancelarNoBanco,
  exigirBancoAlteravel,
  registrarNoBanco,
} from '../../servicos/financeiroBanco.js';
import {
  VIGENTE,
  comRegra,
  exigirConta,
  lancar,
  lerConfiguracoes,
  planosPadrao,
} from '../../servicos/financeiroBase.js';
import {
  STATUS_ABERTOS,
  baseDaDivida,
  detalhar,
  dividaEmAtraso,
  dividasEmAtraso,
  estaAberta,
  limiteEmAtraso,
  regrasAtraso,
  travarCobrancas,
  valorDevido,
} from '../../servicos/financeiroCobrancas.js';
import { criarDocumentoPdf, gerarPdf } from '../../servicos/financeiroPdf.js';
import { avisarAcordo } from '../../servicos/avisosFinanceiro.js';
import { rotuloUnidade } from '../../servicos/unidades.js';
import { depoisDe, paginar, registrar, type Quem } from './comum.js';
import { obterLancamento } from './lancamentos.js';

const {
  acordos,
  blocos,
  cobrancaItens,
  cobrancas,
  condominios,
  documentos,
  garantidoras,
  lancamentos,
  unidades,
} = schema;

type Acordo = SaidaHandler<'acordoObter'>;
type Garantidora = SaidaHandler<'garantidoraCriar'>;

/** A unidade (travada, para serializar o que depende dela). O id alheio não existe aqui (RLS). */
async function travarUnidade(tx: Transacao, id: string): Promise<string> {
  const [u] = await tx
    .select({ numero: unidades.numero, bloco: blocos.nome })
    .from(unidades)
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(eq(unidades.id, id))
    .for('no key update', { of: unidades });
  if (!u) throw falha('validacao', 'Unidade não encontrada.', { unidadeId: 'Unidade inválida.' });
  return rotuloUnidade(u.bloco, u.numero);
}

/* ------------------------------------------------------------------- acordos */

async function buscarAcordos(
  tx: Transacao,
  filtro: SQL | undefined,
  limite: number,
): Promise<Acordo[]> {
  const linhas = await tx
    .select()
    .from(acordos)
    .where(filtro)
    .orderBy(desc(acordos.id))
    .limit(limite);
  if (!linhas.length) return [];
  const ids = linhas.map((a) => a.id);
  const ligadas = await tx
    .select({ id: cobrancas.id, de: cobrancas.acordoId, por: cobrancas.origemAcordoId })
    .from(cobrancas)
    .where(
      and(
        or(inArray(cobrancas.acordoId, ids), inArray(cobrancas.origemAcordoId, ids)),
        ne(cobrancas.status, 'cancelada'),
      ),
    )
    .orderBy(asc(cobrancas.vencimento), asc(cobrancas.id));
  return linhas.map((a) => ({
    ...a,
    status: a.status as Acordo['status'],
    cobrancasOriginais: ligadas.filter((c) => c.de === a.id).map((c) => c.id),
    cobrancasAcordo: ligadas.filter((c) => c.por === a.id).map((c) => c.id),
    criadoEm: a.criadoEm.toISOString(),
  }));
}

async function obterAcordo(tx: Transacao, id: string): Promise<Acordo> {
  const [a] = await buscarAcordos(tx, eq(acordos.id, id), 1);
  if (!a) throw falha('nao_encontrado');
  return a;
}

/** Confere as dívidas e calcula o acordo. As cobranças ficam travadas até o fim da transação. */
async function prepararAcordo(ctx: Quem, e: z.output<typeof AcordoSimularEntrada>) {
  const hoje = diaEmSaoPaulo(ctx.agora);
  const ids = [...new Set(e.cobrancaIds)];
  const lista = await travarCobrancas(ctx.tx, ids);
  if (lista.length !== ids.length || lista.some((c) => c.unidadeId !== e.unidadeId))
    throw falha('validacao', 'Há cobrança que não é desta unidade.', {
      cobrancaIds: 'Escolha cobranças desta unidade.',
    });
  const detalhes = await detalhar(ctx.tx, lista);
  if (detalhes.some((d) => !estaAberta(d.cobranca) || !dividaEmAtraso(d, hoje)))
    throw falha('estado_invalido', 'Só cobrança vencida e em aberto entra num acordo.');
  const deAcordos = lista.flatMap((c) => c.origemAcordoId ?? []);
  if (deAcordos.length) {
    const vigentes = await ctx.tx
      .select({ id: acordos.id })
      .from(acordos)
      .where(and(inArray(acordos.id, deAcordos), eq(acordos.status, 'vigente')));
    if (vigentes.length)
      throw falha('estado_invalido', 'Parcela de um acordo vigente não entra em outro acordo.');
  }
  const cfg = await lerConfiguracoes(ctx.tx, ctx.condominio.id);
  const simulacao = comRegra(() =>
    simularAcordo({
      cobrancas: detalhes.map((d) => ({
        ...baseDaDivida(d),
        ...regrasAtraso(d.cobranca, cfg.cobranca),
      })),
      dataBase: hoje,
      entradaCentavos: e.entradaCentavos,
      parcelas: e.parcelas,
      parcelasMaximas: cfg.acordos.parcelasMaximas,
      primeiroVencimento: e.primeiroVencimento,
      multaPontosBase: cfg.cobranca.multaPontosBase,
      jurosMensalPontosBase: cfg.cobranca.jurosMensalPontosBase,
    }),
  );
  if (simulacao.parcelas.some((p) => p.valorCentavos <= 0))
    throw falha('validacao', 'O saldo é pequeno demais para esse número de parcelas.');
  return { lista, simulacao };
}

/* --------------------------------------------------------------- garantidora */

async function buscarGarantidoras(tx: Transacao, filtro?: SQL): Promise<Garantidora[]> {
  const linhas = await tx
    .select({ g: garantidoras, numero: unidades.numero, bloco: blocos.nome })
    .from(garantidoras)
    .innerJoin(unidades, eq(unidades.id, garantidoras.unidadeId))
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(filtro)
    .orderBy(desc(garantidoras.inicio), desc(garantidoras.id));
  return linhas.map(({ g, numero, bloco }) => ({
    ...g,
    unidadeRotulo: rotuloUnidade(bloco, numero),
  }));
}

export const handlersInadimplencia: Handlers = {
  async inadimplencia(ctx) {
    const hoje = diaEmSaoPaulo(ctx.agora);
    const { cobranca: cfg } = await lerConfiguracoes(ctx.tx, ctx.condominio.id);
    const dividas = await dividasEmAtraso(ctx.tx, ctx.condominio.id, hoje);
    const aging = { ate30: 0, de31a60: 0, de61a90: 0, acima90: 0 };
    const porUnidade = new Map<
      string,
      { rotulo: string; cobrancasVencidas: number; totalAtualizadoCentavos: number }
    >();
    for (const d of dividas) {
      const valor = valorDevido(d, hoje, cfg).totalCentavos;
      const dias = diasEntre(baseDaDivida(d).vencimento, hoje);
      const faixa =
        dias <= 30 ? 'ate30' : dias <= 60 ? 'de31a60' : dias <= 90 ? 'de61a90' : 'acima90';
      aging[faixa] = somarCentavos([aging[faixa], valor]);
      const u = porUnidade.get(d.cobranca.unidadeId) ?? {
        rotulo: d.unidadeRotulo,
        cobrancasVencidas: 0,
        totalAtualizadoCentavos: 0,
      };
      u.cobrancasVencidas += 1;
      u.totalAtualizadoCentavos = somarCentavos([u.totalAtualizadoCentavos, valor]);
      porUnidade.set(d.cobranca.unidadeId, u);
    }
    const comAcordo = await ctx.tx
      .select({ unidadeId: acordos.unidadeId })
      .from(acordos)
      .where(eq(acordos.status, 'vigente'));
    // Percentual: principal vencido ÷ principal que já venceu (pago ou não), com 2 casas.
    const [pagas] = await ctx.tx
      .select({ total: sql<string>`coalesce(sum(${cobrancas.valorCentavos}), 0)` })
      .from(cobrancas)
      .where(
        and(
          inArray(cobrancas.status, ['paga', 'paga_em_atraso']),
          sql`${cobrancas.vencimento} <= ${limiteEmAtraso(hoje)}`,
        ),
      );
    const vencido = BigInt(somarCentavos(dividas.map((d) => baseDaDivida(d).valorCentavos)));
    const total = vencido + BigInt(pagas!.total);
    return {
      totalCentavos: somarCentavos(Object.values(aging)),
      percentual: total ? Number((vencido * 10_000n) / total) / 100 : 0,
      aging,
      unidades: [...porUnidade]
        .map(([unidadeId, u]) => ({
          unidadeId,
          ...u,
          emAcordo: comAcordo.some((a) => a.unidadeId === unidadeId),
        }))
        .sort((a, b) => b.totalAtualizadoCentavos - a.totalAtualizadoCentavos),
    };
  },

  async nadaConsta(ctx) {
    const unidadeId = ctx.params.id;
    const hoje = diaEmSaoPaulo(ctx.agora);
    const [existe] = await ctx.tx
      .select({ id: unidades.id })
      .from(unidades)
      .where(eq(unidades.id, unidadeId));
    if (!existe) throw falha('nao_encontrado');
    const rotulo = await travarUnidade(ctx.tx, unidadeId);
    const dividas = await dividasEmAtraso(ctx.tx, ctx.condominio.id, hoje, unidadeId);
    const [acordo] = await ctx.tx
      .select({ id: acordos.id })
      .from(acordos)
      .where(and(eq(acordos.unidadeId, unidadeId), eq(acordos.status, 'vigente')))
      .limit(1);
    const nadaConsta = !dividas.length && !acordo;
    let documentoId: string | null = null;
    const titulo = `Declaração de nada consta: ${rotulo}`;
    // A unidade está travada: consultar de novo no mesmo dia reaproveita a declaração do dia.
    const [doDia] = nadaConsta
      ? await ctx.tx
          .select({ id: documentos.id })
          .from(documentos)
          .where(
            and(
              eq(documentos.condominioId, ctx.condominio.id),
              eq(documentos.titulo, titulo),
              eq(documentos.pasta, 'outros'),
              sql`(${documentos.criadoEm} at time zone 'America/Sao_Paulo')::date = ${hoje}::date`,
            ),
          )
          .orderBy(desc(documentos.criadoEm))
          .limit(1)
      : [];
    if (doDia) documentoId = doDia.id;
    else if (nadaConsta) {
      const [c] = await ctx.tx
        .select({ nome: condominios.razaoSocial, cnpj: condominios.cnpj })
        .from(condominios)
        .where(eq(condominios.id, ctx.condominio.id));
      const pdf = await gerarPdf(titulo, [
        { texto: `${c!.nome}, CNPJ ${c!.cnpj}`, destaque: true },
        { texto: '' },
        {
          texto: `Declaramos que, em ${formatarDia(hoje)}, não constam cobranças condominiais vencidas e em aberto da unidade ${rotulo} neste condomínio, nem acordo de parcelamento em andamento.`,
        },
        { texto: '' },
        { texto: 'Esta declaração não quita valores a vencer ou apurados depois desta data.' },
        { texto: `Emitida por ${ctx.usuario.nome} no Kondify.` },
      ]);
      documentoId = await criarDocumentoPdf(
        ctx.tx,
        ctx.deps.config.arquivosDir,
        ctx.condominio.id,
        { titulo, pasta: 'outros', visibilidade: 'gestao', criadoPor: ctx.usuario.id },
        pdf,
        ctx.agora,
      );
    }
    await registrar(ctx, 'nada_consta.consultado', 'unidade', unidadeId, null, {
      nadaConsta,
      documentoId,
    });
    return { unidadeId, nadaConsta, emitidoEm: ctx.agora.toISOString(), documentoId };
  },

  async acordosListar(ctx) {
    const { cursor, limite } = ctx.query;
    const depois = await depoisDe(ctx.tx, acordos, acordos.id, cursor);
    return paginar(await buscarAcordos(ctx.tx, depois, limite + 1), limite);
  },

  async acordoObter(ctx) {
    return obterAcordo(ctx.tx, ctx.params.id);
  },

  async acordoSimular(ctx) {
    return (await prepararAcordo(ctx, ctx.corpo)).simulacao;
  },

  async acordoCriar(ctx) {
    const condominioId = ctx.condominio.id;
    const { ambiente } = ctx.deps.config;
    const { lista, simulacao } = await prepararAcordo(ctx, ctx.corpo);
    const { cobranca: cfg } = await lerConfiguracoes(ctx.tx, condominioId);
    for (const c of lista) exigirBancoAlteravel(c, ambiente);
    const [a] = await ctx.tx
      .insert(acordos)
      .values({
        condominioId,
        unidadeId: ctx.corpo.unidadeId,
        totalCentavos: simulacao.totalAtualizadoCentavos,
        entradaCentavos: simulacao.entradaCentavos,
        parcelas: simulacao.parcelas.length,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning({ id: acordos.id });
    const acordoId = a!.id;
    await ctx.tx
      .update(cobrancas)
      .set({ status: 'em_acordo', acordoId })
      .where(
        inArray(
          cobrancas.id,
          lista.map((c) => c.id),
        ),
      );

    const partes = simulacao.parcelas.map((p) => ({
      ...p,
      descricao: `Acordo: parcela ${p.numero}/${simulacao.parcelas.length}`,
    }));
    if (simulacao.entradaCentavos > 0)
      partes.unshift({
        numero: 0,
        vencimento: ctx.corpo.primeiroVencimento,
        valorCentavos: simulacao.entradaCentavos,
        descricao: 'Acordo: entrada',
      });
    const novas = await ctx.tx
      .insert(cobrancas)
      .values(
        partes.map((p) => ({
          condominioId,
          unidadeId: ctx.corpo.unidadeId,
          competencia: competenciaDoDia(p.vencimento),
          vencimento: p.vencimento,
          valorCentavos: p.valorCentavos,
          status: 'emitida',
          origemAcordoId: acordoId,
          // Regras do dia do acordo; a parcela já negociada não tem desconto de pontualidade.
          multaPontosBase: cfg.multaPontosBase,
          jurosMensalPontosBase: cfg.jurosMensalPontosBase,
          descontoPontualidadePontosBase: 0,
          emitidaEm: ctx.agora,
          criadoEm: ctx.agora,
        })),
      )
      .returning();
    await ctx.tx.insert(cobrancaItens).values(
      novas.map((c, i) => ({
        condominioId,
        cobrancaId: c.id,
        tipo: 'parcela_acordo',
        descricao: partes[i]!.descricao,
        valorCentavos: c.valorCentavos,
        referenciaId: acordoId,
      })),
    );
    await cancelarNoBanco(ctx.tx, lista, novas, ctx.agora);
    const simulado = lista.find((c) => c.provedor === 'simulado');
    const conexao =
      (await conexaoAtiva(ctx.tx, condominioId)) ??
      (simulado ? { id: simulado.conexaoId, provedor: 'simulado' } : null);
    await registrarNoBanco(ctx.tx, novas, conexao, ctx.agora, ambiente);
    await avisarAcordo(ctx, {
      id: acordoId,
      unidadeId: ctx.corpo.unidadeId,
      totalCentavos: simulacao.totalAtualizadoCentavos,
      parcelas: simulacao.parcelas.length,
      entrada: simulacao.entradaCentavos > 0,
    });
    await registrar(ctx, 'acordo.criado', 'acordo', acordoId, null, {
      ...ctx.corpo,
      totalCentavos: simulacao.totalAtualizadoCentavos,
    });
    return obterAcordo(ctx.tx, acordoId);
  },

  async acordoCancelar(ctx) {
    const { id } = ctx.params;
    const ligadas = await ctx.tx
      .select({ id: cobrancas.id })
      .from(cobrancas)
      .where(or(eq(cobrancas.acordoId, id), eq(cobrancas.origemAcordoId, id)));
    // Mesma ordem da baixa: primeiro as cobranças, depois o acordo.
    const lista = await travarCobrancas(
      ctx.tx,
      ligadas.map((c) => c.id),
    );
    const [a] = await ctx.tx.select().from(acordos).where(eq(acordos.id, id)).for('update');
    if (!a) throw falha('nao_encontrado');
    if (a.status !== 'vigente')
      throw falha('estado_invalido', 'Só um acordo vigente pode ser cancelado.');
    const parcelas = lista.filter((c) => c.origemAcordoId === id && c.status !== 'cancelada');
    // Reabrir as originais cobraria de novo o que já foi pago.
    if (parcelas.some((c) => !estaAberta(c)))
      throw falha(
        'estado_invalido',
        'Este acordo já tem parcela paga e não pode ser cancelado. As parcelas em aberto continuam valendo.',
      );
    for (const c of parcelas) exigirBancoAlteravel(c, ctx.deps.config.ambiente);
    // As originais voltam: a segunda via delas espera o cancelamento dos boletos das parcelas.
    const originais = lista.filter((c) => c.acordoId === id);
    await cancelarNoBanco(ctx.tx, parcelas, originais, ctx.agora);
    await ctx.tx
      .update(cobrancas)
      .set({ status: 'cancelada', canceladaEm: ctx.agora })
      .where(and(eq(cobrancas.origemAcordoId, id), inArray(cobrancas.status, STATUS_ABERTOS)));
    await ctx.tx
      .update(cobrancas)
      .set({ status: 'vencida', acordoId: null })
      .where(and(eq(cobrancas.acordoId, id), eq(cobrancas.status, 'em_acordo')));
    await ctx.tx.update(acordos).set({ status: 'cancelado' }).where(eq(acordos.id, id));
    await registrar(
      ctx,
      'acordo.cancelado',
      'acordo',
      id,
      { status: a.status },
      {
        status: 'cancelado',
        originais: originais.map((c) => c.id),
      },
    );
    return obterAcordo(ctx.tx, id);
  },

  async garantidoraListar(ctx) {
    return { itens: await buscarGarantidoras(ctx.tx) };
  },

  async garantidoraCriar(ctx) {
    const { unidadeId, inicio, fim } = ctx.corpo;
    await travarUnidade(ctx.tx, unidadeId);
    if (fim && fim < inicio) throw falha('validacao', 'O fim não pode ser antes do início.');
    const [sobreposta] = await ctx.tx
      .select({ id: garantidoras.id })
      .from(garantidoras)
      .where(
        and(
          eq(garantidoras.unidadeId, unidadeId),
          sql`(${garantidoras.fim} is null or ${garantidoras.fim} >= ${inicio})`,
          fim ? sql`${garantidoras.inicio} <= ${fim}` : undefined,
        ),
      )
      .limit(1);
    if (sobreposta) throw falha('conflito', 'Esta unidade já tem uma garantidora nesse período.');
    const [g] = await ctx.tx
      .insert(garantidoras)
      .values({ ...ctx.corpo, condominioId: ctx.condominio.id })
      .returning({ id: garantidoras.id });
    await registrar(ctx, 'garantidora.criada', 'garantidora', g!.id, null, ctx.corpo);
    return (await buscarGarantidoras(ctx.tx, eq(garantidoras.id, g!.id)))[0]!;
  },

  async garantidoraEncerrar(ctx) {
    const { id } = ctx.params;
    const { fim } = ctx.corpo;
    const [antes] = await buscarGarantidoras(ctx.tx, eq(garantidoras.id, id));
    if (!antes) throw falha('nao_encontrado');
    if (fim < antes.inicio) throw falha('validacao', 'O fim não pode ser antes do início.');
    const [mudou] = await ctx.tx
      .update(garantidoras)
      .set({ fim })
      .where(and(eq(garantidoras.id, id), or(isNull(garantidoras.fim), gt(garantidoras.fim, fim))))
      .returning({ id: garantidoras.id });
    if (!mudou) throw falha('estado_invalido', 'Esta cessão já foi encerrada.');
    await registrar(ctx, 'garantidora.encerrada', 'garantidora', id, { fim: antes.fim }, { fim });
    return { ...antes, fim };
  },

  async garantidoraRepasse(ctx) {
    const { garantidoraId, competencia, valorCentavos, contaFinanceiraId, data } = ctx.corpo;
    // A trava faz o clique duplo encontrar o primeiro repasse já gravado.
    const [travada] = await ctx.tx
      .select({ id: garantidoras.id })
      .from(garantidoras)
      .where(eq(garantidoras.id, garantidoraId))
      .for('update');
    if (!travada) throw falha('nao_encontrado');
    const [g] = await buscarGarantidoras(ctx.tx, eq(garantidoras.id, garantidoraId));
    await exigirConta(ctx.tx, contaFinanceiraId);
    const historico =
      `Repasse da garantidora ${g!.garantidora} · ${g!.unidadeRotulo} · ${formatarCompetencia(competencia)}`.slice(
        0,
        300,
      );
    const repasse = {
      contaFinanceiraId,
      tipo: 'receita',
      valorCentavos,
      data,
      competencia,
      historico,
    };
    const [repetido] = await ctx.tx
      .select({ id: lancamentos.id })
      .from(lancamentos)
      .where(
        and(
          eq(lancamentos.contaFinanceiraId, contaFinanceiraId),
          eq(lancamentos.valorCentavos, valorCentavos),
          eq(lancamentos.data, data),
          eq(lancamentos.competencia, competencia),
          eq(lancamentos.historico, historico),
          VIGENTE,
        ),
      )
      .limit(1);
    if (repetido) throw falha('conflito', 'Este repasse já foi lançado.');
    const planos = await planosPadrao(ctx.tx, ctx.condominio.id, ['1.1']);
    const [l] = await lancar(
      ctx.tx,
      ctx.condominio.id,
      [{ ...repasse, planoContaId: planos.get('1.1')!, criadoPor: ctx.usuario.id }],
      ctx.agora,
    );
    await registrar(ctx, 'garantidora.repasse', 'lancamento', l!.id, null, ctx.corpo);
    return obterLancamento(ctx.tx, l!.id);
  },
};
