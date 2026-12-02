/**
 * Avisos do financeiro (PRD §7.4 a §7.8, §12): cobrança disponível, pagamento confirmado, acordo,
 * conta a pagar e prestação de contas. Rodam na transação da ação. O texto curto (push e WhatsApp)
 * é neutro; o e-mail mostra valores só da unidade de quem recebe.
 */
import { and, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  CONSELHO,
  GESTAO,
  formatarCompetencia,
  formatarDia,
  formatarReais,
  type Centavos,
} from '@kondify/shared';
import { avisar, comPapel } from './comunidadeAvisos.js';
import { enfileirarNotificacao } from './notificar.js';

const { cobrancas, contasAPagar, fornecedores, membros, unidades, usuarios } = schema;

interface Ctx {
  tx: Transacao;
  condominio: { id: string };
  usuario: { id: string };
  agora: Date;
}

/** Quem recebe a cobrança (mesma regra da régua): o responsável financeiro ativo; sem ele, os proprietários. */
async function destinatarios(tx: Transacao, unidadeIds: string[]) {
  if (!unidadeIds.length) return new Map<string, string[]>();
  const us = await tx
    .select({ id: unidades.id, responsavel: unidades.responsavelFinanceiroId })
    .from(unidades)
    .where(inArray(unidades.id, unidadeIds));
  const responsaveis = us.flatMap((u) => u.responsavel ?? []);
  const ativos = await tx
    .select({
      usuarioId: membros.usuarioId,
      unidadeId: membros.unidadeId,
      subtipo: membros.subtipo,
    })
    .from(membros)
    .innerJoin(usuarios, eq(usuarios.id, membros.usuarioId))
    .where(
      and(
        eq(membros.ativo, true),
        isNull(usuarios.anonimizadoEm),
        or(
          inArray(membros.unidadeId, unidadeIds),
          responsaveis.length ? inArray(membros.usuarioId, responsaveis) : undefined,
        ),
      ),
    );
  return new Map(
    us.map((u) => {
      const responsavel = ativos.some((m) => m.usuarioId === u.responsavel);
      const ids = responsavel
        ? [u.responsavel!]
        : ativos
            .filter((m) => m.unidadeId === u.id && m.subtipo === 'proprietario')
            .map((m) => m.usuarioId);
      return [u.id, [...new Set(ids)]];
    }),
  );
}

async function porCobranca(
  ctx: Ctx,
  ids: string[],
  evento: string,
  texto: (c: {
    unidade: string;
    competencia: string;
    vencimento: string;
    valorCentavos: Centavos;
    pagoEm: string | null;
    valorPagoCentavos: Centavos | null;
  }) => { titulo: string; corpo: string; corpoEmail: string },
) {
  if (!ids.length) return;
  const lista = await ctx.tx
    .select({
      id: cobrancas.id,
      unidadeId: cobrancas.unidadeId,
      unidade: unidades.numero,
      competencia: cobrancas.competencia,
      vencimento: cobrancas.vencimento,
      valorCentavos: cobrancas.valorCentavos,
      pagoEm: cobrancas.pagoEm,
      valorPagoCentavos: cobrancas.valorPagoCentavos,
    })
    .from(cobrancas)
    .innerJoin(unidades, eq(unidades.id, cobrancas.unidadeId))
    .where(inArray(cobrancas.id, ids));
  const quem = await destinatarios(ctx.tx, [...new Set(lista.map((c) => c.unidadeId))]);
  await enfileirarNotificacao(
    ctx.tx,
    lista.flatMap((c) =>
      (quem.get(c.unidadeId) ?? []).map((usuarioId) => ({
        condominioId: ctx.condominio.id,
        chave: `${evento}:${c.id}:${usuarioId}`,
        usuarioId,
        categoria: 'cobranca' as const,
        caminho: '/m/cobrancas' as const,
        ...texto({
          ...c,
          valorCentavos: Number(c.valorCentavos),
          valorPagoCentavos: c.valorPagoCentavos === null ? null : Number(c.valorPagoCentavos),
        }),
      })),
    ),
    ctx.agora,
  );
}

/** Cobranças emitidas (as cedidas à garantidora ficam de fora). */
export async function avisarCobrancasEmitidas(ctx: Ctx, ids: string[]) {
  const emitidas = ids.length
    ? await ctx.tx
        .select({ id: cobrancas.id })
        .from(cobrancas)
        .where(and(inArray(cobrancas.id, ids), eq(cobrancas.cedida, false)))
    : [];
  await porCobranca(
    ctx,
    emitidas.map((c) => c.id),
    'cobranca-emitida',
    (c) => ({
      titulo: 'Nova cobrança disponível',
      corpo: 'Há uma nova cobrança do condomínio no Kondify.',
      corpoEmail: [
        `A cobrança de ${formatarCompetencia(c.competencia)} da unidade ${c.unidade} está disponível.`,
        `Valor: ${formatarReais(c.valorCentavos)}. Vencimento: ${formatarDia(c.vencimento)}.`,
        'O Pix e o boleto estão no Kondify.',
      ].join('\n'),
    }),
  );
}

export async function avisarPagamento(
  ctx: Ctx,
  cobrancaId: string,
  pago: { valorPagoCentavos: Centavos; pagoEm: string },
) {
  await porCobranca(ctx, [cobrancaId], 'cobranca-paga', (c) => ({
    titulo: 'Pagamento confirmado',
    corpo: 'Um pagamento ao condomínio foi confirmado.',
    corpoEmail: `Recebemos o pagamento da cobrança de ${formatarCompetencia(c.competencia)} da unidade ${c.unidade}: ${formatarReais(pago.valorPagoCentavos)}, em ${formatarDia(pago.pagoEm)}.`,
  }));
}

/**
 * Baixas em lote (retorno CNAB): o valor e a data vêm da própria cobrança. A chave é a mesma da
 * baixa manual e da do worker, então ninguém é avisado duas vezes. Cedidas ficam de fora.
 */
export async function avisarPagamentos(ctx: Ctx, ids: string[]) {
  const pagas = ids.length
    ? await ctx.tx
        .select({ id: cobrancas.id })
        .from(cobrancas)
        .where(
          and(
            inArray(cobrancas.id, ids),
            eq(cobrancas.cedida, false),
            isNotNull(cobrancas.pagoEm),
            isNotNull(cobrancas.valorPagoCentavos),
          ),
        )
    : [];
  await porCobranca(
    ctx,
    pagas.map((c) => c.id),
    'cobranca-paga',
    (c) => ({
      titulo: 'Pagamento confirmado',
      corpo: 'Um pagamento ao condomínio foi confirmado.',
      corpoEmail: `Recebemos o pagamento da cobrança de ${formatarCompetencia(c.competencia)} da unidade ${c.unidade}: ${formatarReais(c.valorPagoCentavos!)}, em ${formatarDia(c.pagoEm!)}.`,
    }),
  );
}

export async function avisarAcordo(
  ctx: Ctx,
  a: { id: string; unidadeId: string; totalCentavos: Centavos; parcelas: number; entrada: boolean },
) {
  const quem = (await destinatarios(ctx.tx, [a.unidadeId])).get(a.unidadeId) ?? [];
  const [u] = await ctx.tx
    .select({ numero: unidades.numero })
    .from(unidades)
    .where(eq(unidades.id, a.unidadeId));
  const partes = `${a.entrada ? 'entrada e ' : ''}${a.parcelas} ${a.parcelas === 1 ? 'parcela' : 'parcelas'}`;
  await enfileirarNotificacao(
    ctx.tx,
    quem.map((usuarioId) => ({
      condominioId: ctx.condominio.id,
      chave: `acordo:${a.id}:${usuarioId}`,
      usuarioId,
      categoria: 'cobranca' as const,
      caminho: '/m/cobrancas' as const,
      titulo: 'Acordo registrado',
      corpo: 'O condomínio registrou um acordo. Veja no Kondify.',
      corpoEmail: [
        `O condomínio registrou um acordo para a unidade ${u!.numero}: ${partes}, no total de ${formatarReais(a.totalCentavos)}.`,
        'As cobranças do acordo já estão no Kondify, com as datas de vencimento.',
      ].join('\n'),
    })),
    ctx.agora,
  );
}

/** Conta enviada para aprovação: avisa quem decide (o conselho acima do limite; senão, a gestão). */
export async function avisarContaParaAprovar(ctx: Ctx, contaId: string) {
  const [c] = await ctx.tx
    .select({
      valorCentavos: contasAPagar.valorCentavos,
      vencimento: contasAPagar.vencimento,
      aprovacoes: contasAPagar.aprovacoesNecessarias,
      fornecedor: fornecedores.nome,
    })
    .from(contasAPagar)
    .innerJoin(fornecedores, eq(fornecedores.id, contasAPagar.fornecedorId))
    .where(eq(contasAPagar.id, contaId));
  const doConselho = c!.aprovacoes > 0;
  await avisar(ctx, `conta-pagar:${contaId}:aprovar`, comPapel(doConselho ? CONSELHO : GESTAO), {
    categoria: 'aprovacao',
    titulo: 'Despesa aguardando sua aprovação',
    corpo: 'Há uma despesa do condomínio esperando aprovação.',
    corpoEmail: [
      `Uma conta a pagar precisa da aprovação ${doConselho ? 'do conselho' : 'da gestão'}.`,
      `Fornecedor: ${c!.fornecedor}. Valor: ${formatarReais(Number(c!.valorCentavos))}. Vencimento: ${formatarDia(c!.vencimento)}.`,
    ].join('\n'),
    caminho: '/gestao/financeiro/contas-a-pagar',
  });
}

/** Conta aprovada ou reprovada: avisa quem a lançou. */
export async function avisarContaDecidida(
  ctx: Ctx,
  contaId: string,
  criadoPor: string | null,
  status: 'aprovada' | 'reprovada',
) {
  if (!criadoPor) return;
  const [c] = await ctx.tx
    .select({ valorCentavos: contasAPagar.valorCentavos, fornecedor: fornecedores.nome })
    .from(contasAPagar)
    .innerJoin(fornecedores, eq(fornecedores.id, contasAPagar.fornecedorId))
    .where(eq(contasAPagar.id, contaId));
  const aprovada = status === 'aprovada';
  await avisar(ctx, `conta-pagar:${contaId}:${status}`, eq(membros.usuarioId, criadoPor), {
    categoria: 'aprovacao',
    titulo: aprovada ? 'Despesa aprovada' : 'Despesa reprovada',
    corpo: aprovada
      ? 'Uma despesa do condomínio foi aprovada.'
      : 'Uma despesa do condomínio foi reprovada.',
    corpoEmail: aprovada
      ? `A conta a pagar de ${c!.fornecedor} (${formatarReais(Number(c!.valorCentavos))}) foi aprovada e pode ser paga.`
      : `A conta a pagar de ${c!.fornecedor} (${formatarReais(Number(c!.valorCentavos))}) foi reprovada. O motivo está no Kondify.`,
    caminho: '/gestao/financeiro/contas-a-pagar',
  });
}

/** Prestação enviada ao conselho, ou publicada para os moradores. */
export async function avisarPrestacao(
  ctx: Ctx,
  p: { id: string; competencia: string },
  evento: 'enviada' | 'publicada',
) {
  const mes = formatarCompetencia(p.competencia);
  await avisar(
    ctx,
    `prestacao:${p.id}:${evento}`,
    evento === 'enviada' ? comPapel(CONSELHO) : eq(membros.papel, 'morador'),
    evento === 'enviada'
      ? {
          categoria: 'aprovacao',
          titulo: 'Prestação de contas para aprovar',
          corpo: 'Há uma prestação de contas esperando o conselho.',
          corpoEmail: `A prestação de contas de ${mes} foi enviada ao conselho. Confira o balancete e aprove ou devolva com comentários.`,
          caminho: '/gestao/financeiro/prestacao-de-contas',
        }
      : {
          categoria: 'comunicado',
          titulo: 'Prestação de contas publicada',
          corpo: 'A prestação de contas do condomínio foi publicada.',
          corpoEmail: `A prestação de contas de ${mes} foi aprovada pelo conselho e já está publicada no Kondify.`,
          caminho: '/m/transparencia',
        },
  );
}
