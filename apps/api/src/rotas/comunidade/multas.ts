/**
 * Advertências e multas (PRD §10.4): notificada → em_defesa → mantida | cancelada. A multa
 * `mantida` e sem `cobranca_id` entra na próxima geração de cobranças, que a marca como `lancada`.
 */
import { and, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { diaEmSaoPaulo, formatarDia, somarDias } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { exigirMeusArquivos, refsDeArquivos } from '../../servicos/comunidadeArquivos.js';
import { avisar, moradoresDe } from '../../servicos/comunidadeAvisos.js';
import { exigirUnidade } from '../../servicos/unidades.js';
import { depoisDe, paginar, registrar, tem, type Quem } from '../financeiro/comum.js';

const { multas } = schema;

type Multa = typeof multas.$inferSelect;
type Resposta = SaidaHandler<'multaCriar'>;

async function comoRespostas(tx: Transacao, lista: Multa[]): Promise<Resposta[]> {
  const refs = await refsDeArquivos(
    tx,
    lista.flatMap((m) => m.defesaAnexos as string[]),
  );
  return lista.map((m) => ({
    ...m,
    tipo: m.tipo as Resposta['tipo'],
    status: m.status as Resposta['status'],
    defesaAnexos: refs(m.defesaAnexos),
    criadoEm: m.criadoEm.toISOString(),
  }));
}
const comoResposta = async (tx: Transacao, m: Multa) => (await comoRespostas(tx, [m]))[0]!;

async function travar(ctx: Quem, filtro: SQL | undefined): Promise<Multa> {
  const [m] = await ctx.tx.select().from(multas).where(filtro).for('update');
  if (!m) throw falha('nao_encontrado');
  return m;
}

async function mudar(ctx: Quem, id: string, dados: Partial<Multa>): Promise<Resposta> {
  const [m] = await ctx.tx
    .update(multas)
    .set({ ...dados, atualizadoEm: ctx.agora })
    .where(eq(multas.id, id))
    .returning();
  return comoResposta(ctx.tx, m!);
}

export const handlersMultas: Handlers = {
  async multasListar(ctx) {
    const { cursor, limite } = ctx.query;
    const todas = tem(ctx, ['sindico', 'subsindico', 'administrativo', 'conselheiro']);
    const linhas = await ctx.tx
      .select()
      .from(multas)
      .where(
        and(
          todas ? undefined : inArray(multas.unidadeId, ctx.condominio.unidadeIds),
          await depoisDe(ctx.tx, multas, multas.id, cursor),
        ),
      )
      .orderBy(desc(multas.id))
      .limit(limite + 1);
    return paginar(await comoRespostas(ctx.tx, linhas), limite);
  },

  async multaCriar(ctx) {
    // `modelo` só diz de qual texto a tela partiu: vai para a auditoria.
    const { modelo, prazoDefesaDias, ...dados } = ctx.corpo;
    await exigirUnidade(ctx.tx, dados.unidadeId);
    if ((dados.tipo === 'multa') !== dados.valorCentavos > 0) {
      const erro =
        dados.tipo === 'multa' ? 'Informe o valor da multa.' : 'Advertência não tem valor.';
      throw falha('validacao', erro, { valorCentavos: erro });
    }
    const prazoDefesa = somarDias(diaEmSaoPaulo(ctx.agora), prazoDefesaDias);
    const [m] = await ctx.tx
      .insert(multas)
      .values({
        ...dados,
        prazoDefesa,
        condominioId: ctx.condominio.id,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
      })
      .returning();
    await avisar(ctx, `multa:${m!.id}`, moradoresDe(dados.unidadeId), {
      categoria: 'ocorrencia',
      titulo: 'Notificação do condomínio',
      corpo: 'A sua unidade recebeu uma notificação com prazo de defesa. Abra o Kondify para ler.',
      corpoEmail: [
        `A sua unidade recebeu ${dados.tipo === 'multa' ? 'uma multa' : 'uma advertência'} do condomínio.`,
        `Você pode apresentar defesa até ${formatarDia(prazoDefesa)}, pelo Kondify.`,
      ].join('\n'),
      caminho: '/m/multas',
    });
    await registrar(ctx, 'multa.criada', 'multa', m!.id, null, {
      unidadeId: dados.unidadeId,
      tipo: dados.tipo,
      valorCentavos: dados.valorCentavos,
      prazoDefesa,
      modelo,
    });
    return comoResposta(ctx.tx, m!);
  },

  async multaDefesa(ctx) {
    // 404 também para a multa de outra unidade: não revela que ela existe.
    const m = await travar(
      ctx,
      and(eq(multas.id, ctx.params.id), inArray(multas.unidadeId, ctx.condominio.unidadeIds)),
    );
    if (m.status !== 'notificada')
      throw falha('estado_invalido', 'Esta notificação já teve defesa ou decisão.');
    if (diaEmSaoPaulo(ctx.agora) > m.prazoDefesa)
      throw falha('estado_invalido', 'O prazo de defesa terminou.');
    // Só arquivos enviados pela própria pessoa (anexar o de outro abriria o acesso a ele).
    await exigirMeusArquivos(ctx, ctx.corpo.anexoIds, 'anexoIds');
    const depois = await mudar(ctx, m.id, {
      status: 'em_defesa',
      defesa: ctx.corpo.texto,
      defesaAnexos: [...new Set(ctx.corpo.anexoIds)],
    });
    await avisar(ctx, `multa-defesa:${m.id}`, eq(schema.membros.usuarioId, m.criadoPor), {
      categoria: 'ocorrencia',
      titulo: 'Defesa recebida',
      corpo: 'Uma unidade enviou a defesa de uma notificação. Abra o Kondify para decidir.',
      caminho: '/gestao/multas',
    });
    await registrar(
      ctx,
      'multa.defesa',
      'multa',
      m.id,
      { status: m.status },
      { status: 'em_defesa' },
    );
    return depois;
  },

  async multaDecidir(ctx) {
    const { manter, justificativa } = ctx.corpo;
    const m = await travar(ctx, eq(multas.id, ctx.params.id));
    if (m.status !== 'notificada' && m.status !== 'em_defesa')
      throw falha('estado_invalido', 'Esta notificação já foi decidida.');
    if (manter && m.status === 'notificada' && diaEmSaoPaulo(ctx.agora) <= m.prazoDefesa)
      throw falha('estado_invalido', 'Espere a defesa ou o fim do prazo para manter.');
    const status = manter ? 'mantida' : 'cancelada';
    const depois = await mudar(ctx, m.id, { status, decisao: justificativa });
    await avisar(ctx, `multa-decisao:${m.id}`, moradoresDe(m.unidadeId), {
      categoria: 'ocorrencia',
      titulo: 'Decisão sobre uma notificação',
      corpo: 'O síndico decidiu sobre a notificação da sua unidade. Abra o Kondify para ler.',
      corpoEmail: manter
        ? 'O síndico manteve a notificação da sua unidade. A justificativa está no Kondify.'
        : 'O síndico cancelou a notificação da sua unidade. A justificativa está no Kondify.',
      caminho: '/m/multas',
    });
    await registrar(ctx, 'multa.decidida', 'multa', m.id, { status: m.status }, { status });
    return depois;
  },
};
