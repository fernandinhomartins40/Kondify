/**
 * Avisos de cobrança disponível e de pagamento confirmado que nascem no worker (geração automática
 * do mês e baixa pelo banco). Mesma regra de destinatário da régua e da API: o responsável
 * financeiro ativo; sem ele, os proprietários. Grava na transação do condomínio que fez a mudança.
 */
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { formatarCompetencia, formatarDia, formatarReais } from '@kondify/shared';

const { cobrancas, jobs, membros, unidades, usuarios } = schema;

export async function avisarCobrancas(
  tx: Transacao,
  condominioId: string,
  ids: string[],
  evento: 'emitida' | 'paga',
  agora: Date,
): Promise<void> {
  if (!ids.length) return;
  const lista = await tx
    .select({
      id: cobrancas.id,
      unidadeId: cobrancas.unidadeId,
      unidade: unidades.numero,
      responsavel: unidades.responsavelFinanceiroId,
      competencia: cobrancas.competencia,
      vencimento: cobrancas.vencimento,
      valorCentavos: cobrancas.valorCentavos,
      pagoEm: cobrancas.pagoEm,
      valorPagoCentavos: cobrancas.valorPagoCentavos,
    })
    .from(cobrancas)
    .innerJoin(unidades, eq(unidades.id, cobrancas.unidadeId))
    .where(
      and(
        eq(cobrancas.condominioId, condominioId),
        inArray(cobrancas.id, ids),
        eq(cobrancas.cedida, false),
      ),
    );
  if (!lista.length) return;
  const responsaveis = lista.flatMap((c) => c.responsavel ?? []);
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
        eq(membros.condominioId, condominioId),
        eq(membros.ativo, true),
        isNull(usuarios.anonimizadoEm),
        or(
          inArray(
            membros.unidadeId,
            lista.map((c) => c.unidadeId),
          ),
          responsaveis.length ? inArray(membros.usuarioId, responsaveis) : undefined,
        ),
      ),
    );
  const linhas = lista.flatMap((c) => {
    const quem = ativos.some((m) => m.usuarioId === c.responsavel)
      ? [c.responsavel!]
      : ativos
          .filter((m) => m.unidadeId === c.unidadeId && m.subtipo === 'proprietario')
          .map((m) => m.usuarioId);
    const mes = formatarCompetencia(c.competencia);
    const paga = evento === 'paga' && c.pagoEm && c.valorPagoCentavos !== null;
    if (evento === 'paga' && !paga) return [];
    const texto = paga
      ? {
          titulo: 'Pagamento confirmado',
          corpo: 'Um pagamento ao condomínio foi confirmado.',
          corpoEmail: `Recebemos o pagamento da cobrança de ${mes} da unidade ${c.unidade}: ${formatarReais(Number(c.valorPagoCentavos))}, em ${formatarDia(c.pagoEm!)}.`,
        }
      : {
          titulo: 'Nova cobrança disponível',
          corpo: 'Há uma nova cobrança do condomínio no Kondify.',
          corpoEmail: [
            `A cobrança de ${mes} da unidade ${c.unidade} está disponível.`,
            `Valor: ${formatarReais(Number(c.valorCentavos))}. Vencimento: ${formatarDia(c.vencimento)}.`,
            'O Pix e o boleto estão no Kondify.',
          ].join('\n'),
        };
    return [...new Set(quem)].map((usuarioId) => ({
      tipo: 'notificacao.enviar',
      condominioId,
      // A mesma chave da API: a baixa manual e a do banco nunca avisam duas vezes.
      chaveUnica: `cobranca-${evento}:${c.id}:${usuarioId}`,
      payload: {
        usuarioId,
        categoria: 'cobranca',
        caminho: '/m/cobrancas',
        ...texto,
      },
      executarEm: agora,
    }));
  });
  if (linhas.length)
    await tx.insert(jobs).values(linhas).onConflictDoNothing({ target: jobs.chaveUnica });
}
