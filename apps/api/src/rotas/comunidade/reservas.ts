/**
 * Áreas comuns e reservas (PRD §10.2). Pendentes e aprovadas ocupam o horário. Quem reserva trava a
 * linha da área, então duas reservas simultâneas são conferidas uma depois da outra.
 *
 * A reserva aprovada, com taxa e sem `cobranca_id`, entra na próxima geração de cobranças.
 */
import { and, asc, count, desc, eq, gt, gte, inArray, lt, ne, or, type SQL } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  LEITURA_FINANCEIRA,
  OPERACAO,
  competenciaDoDia,
  diaEmSaoPaulo,
  formatarDia,
  primeiroDiaDaCompetencia,
  somarDias,
  somarMeses,
} from '@kondify/shared';
import { AreaComumEntrada } from '@kondify/shared/api';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import { avisar, comPapel } from '../../servicos/comunidadeAvisos.js';
import { inicioDoDia } from '../../servicos/comunidadeDatas.js';
import { dividasEmAtraso } from '../../servicos/financeiroCobrancas.js';
import type { Aviso } from '../../servicos/notificar.js';
import { exigirUnidade, rotuloUnidade } from '../../servicos/unidades.js';
import { depoisDe, paginar, registrar, tem, type Quem } from '../financeiro/comum.js';

const { areasComuns, blocos, cobrancas, membros, reservas, unidades } = schema;

type Area = typeof areasComuns.$inferSelect;
type Reserva = typeof reservas.$inferSelect;
type RespostaArea = SaidaHandler<'areaCriar'>;
type Resposta = SaidaHandler<'reservaCriar'>;

const HORA = 3_600_000;
const OCUPAM = ['pendente', 'aprovada'];
/** O contrato exige um UUID: este (nulo) esconde a unidade na ocupação mostrada aos vizinhos. */
const UNIDADE_OCULTA = '00000000-0000-0000-0000-000000000000';

/* ------------------------------------------------------------------- áreas */

const Regras = AreaComumEntrada.pick({
  antecedenciaMinimaHoras: true,
  antecedenciaMaximaDias: true,
  duracaoMaximaHoras: true,
  limitePorUnidadeMes: true,
  aprovacaoManual: true,
  bloquearInadimplente: true,
  prazoCancelamentoHoras: true,
});

const comoArea = (a: Area): RespostaArea => ({
  id: a.id,
  nome: a.nome,
  descricao: a.descricao,
  taxaCentavos: a.taxaCentavos,
  termoUso: a.termoUso,
  ativa: a.ativa,
  ...Regras.parse(a.regras),
});

/* ---------------------------------------------------------------- reservas */

async function buscar(ctx: Quem, filtro: SQL | undefined, limite: number): Promise<Resposta[]> {
  const linhas = await ctx.tx
    .select({
      r: reservas,
      areaNome: areasComuns.nome,
      numero: unidades.numero,
      bloco: blocos.nome,
    })
    .from(reservas)
    .innerJoin(areasComuns, eq(areasComuns.id, reservas.areaId))
    .innerJoin(unidades, eq(unidades.id, reservas.unidadeId))
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .where(filtro)
    .orderBy(desc(reservas.inicio), desc(reservas.id))
    .limit(limite);
  const financeiro = tem(ctx, LEITURA_FINANCEIRA);
  const portaria = tem(ctx, ['porteiro']);
  return linhas.map(({ r, areaNome, numero, bloco }) => {
    const minha = ctx.condominio.unidadeIds.includes(r.unidadeId);
    const verUnidade = financeiro || portaria || minha;
    const verTaxa = financeiro || minha;
    return {
      id: r.id,
      areaId: r.areaId,
      areaNome,
      unidadeId: verUnidade ? r.unidadeId : UNIDADE_OCULTA,
      unidadeRotulo: verUnidade ? rotuloUnidade(bloco, numero) : 'Ocupado',
      inicio: r.inicio.toISOString(),
      fim: r.fim.toISOString(),
      status: r.status as Resposta['status'],
      taxaCentavos: verTaxa ? r.taxaCentavos : 0,
      cobrancaId: verTaxa ? r.cobrancaId : null,
    };
  });
}

async function obter(ctx: Quem, id: string): Promise<Resposta> {
  const [r] = await buscar(ctx, eq(reservas.id, id), 1);
  if (!r) throw falha('nao_encontrado');
  return r;
}

/** Trava e devolve a reserva. A geração de cobranças também trava a linha antes de cobrar a taxa. */
async function travar(ctx: Quem, id: string): Promise<Reserva> {
  const [r] = await ctx.tx.select().from(reservas).where(eq(reservas.id, id)).for('update');
  // 404 também para a reserva de outra unidade.
  if (!r || (!tem(ctx, OPERACAO) && !ctx.condominio.unidadeIds.includes(r.unidadeId)))
    throw falha('nao_encontrado');
  return r;
}

async function mudar(ctx: Quem, r: Reserva, status: string, motivo?: string): Promise<Resposta> {
  await ctx.tx.update(reservas).set({ status, motivo }).where(eq(reservas.id, r.id));
  await registrar(
    ctx,
    `reserva.${status}`,
    'reserva',
    r.id,
    { status: r.status },
    { status, motivo, taxaJaCobrada: !!r.cobrancaId },
  );
  return obter(ctx, r.id);
}

const avisarSolicitante = (
  ctx: Quem,
  r: Reserva,
  chave: string,
  titulo: string,
  motivo?: string,
) => {
  const corpo = `${titulo}: ${formatarDia(diaEmSaoPaulo(r.inicio))}.`;
  const aviso: Aviso = { categoria: 'reserva', titulo, corpo, caminho: '/m/reservas' };
  if (motivo) aviso.corpoEmail = `${corpo}\n\nMotivo: ${motivo}`;
  return avisar(ctx, `${chave}:${r.id}`, eq(membros.usuarioId, r.usuarioId), aviso);
};

async function decidir(ctx: Quem, id: string, status: 'aprovada' | 'recusada', motivo?: string) {
  const r = await travar(ctx, id);
  if (r.status !== 'pendente') throw falha('estado_invalido', 'Esta reserva já foi decidida.');
  if (status === 'aprovada' && r.inicio <= ctx.agora)
    throw falha('estado_invalido', 'O horário desta reserva já começou.');
  await avisarSolicitante(
    ctx,
    r,
    'reserva-decisao',
    status === 'aprovada' ? 'Reserva aprovada' : 'Reserva recusada',
    motivo,
  );
  return mudar(ctx, r, status, motivo);
}

const recusar = (campo: string, mensagem: string) =>
  falha('validacao', mensagem, { [campo]: mensagem });

function conferirHorario(
  regras: ReturnType<typeof Regras.parse>,
  inicio: Date,
  fim: Date,
  agora: Date,
) {
  if (fim <= inicio) throw recusar('fim', 'O fim precisa ser depois do início.');
  if (inicio <= agora) throw recusar('inicio', 'Escolha um horário futuro.');
  if (fim.getTime() - inicio.getTime() > regras.duracaoMaximaHoras * HORA)
    throw recusar('fim', `A reserva pode durar até ${regras.duracaoMaximaHoras} h.`);
  if (inicio.getTime() - agora.getTime() < regras.antecedenciaMinimaHoras * HORA)
    throw recusar(
      'inicio',
      `Reserve com pelo menos ${regras.antecedenciaMinimaHoras} h de antecedência.`,
    );
  const ultimoDia = somarDias(diaEmSaoPaulo(agora), regras.antecedenciaMaximaDias);
  if (diaEmSaoPaulo(inicio) > ultimoDia)
    throw recusar(
      'inicio',
      `Reserve com no máximo ${regras.antecedenciaMaximaDias} dias de antecedência.`,
    );
}

async function conferirLimite(
  tx: Transacao,
  limite: number,
  areaId: string,
  unidadeId: string,
  inicio: Date,
) {
  if (!limite) return;
  const mes = competenciaDoDia(diaEmSaoPaulo(inicio));
  const [usadas] = await tx
    .select({ total: count() })
    .from(reservas)
    .where(
      and(
        eq(reservas.areaId, areaId),
        eq(reservas.unidadeId, unidadeId),
        inArray(reservas.status, OCUPAM),
        gte(reservas.inicio, inicioDoDia(primeiroDiaDaCompetencia(mes))),
        lt(reservas.inicio, inicioDoDia(primeiroDiaDaCompetencia(somarMeses(mes, 1)))),
      ),
    );
  if (usadas!.total >= limite)
    throw falha('conflito', `Esta unidade já usou o limite de ${limite} reserva(s) no mês.`);
}

export const handlersReservas: Handlers = {
  async areasListar(ctx) {
    const linhas = await ctx.tx
      .select()
      .from(areasComuns)
      .where(tem(ctx, OPERACAO) ? undefined : eq(areasComuns.ativa, true))
      .orderBy(asc(areasComuns.nome), asc(areasComuns.id));
    return { itens: linhas.map(comoArea) };
  },

  async areaCriar(ctx) {
    const { nome, descricao, taxaCentavos, termoUso, ativa } = ctx.corpo;
    const [a] = await ctx.tx
      .insert(areasComuns)
      .values({
        nome,
        descricao,
        taxaCentavos,
        termoUso,
        ativa,
        regras: Regras.parse(ctx.corpo),
        condominioId: ctx.condominio.id,
        criadoEm: ctx.agora,
      })
      .returning();
    const depois = comoArea(a!);
    await registrar(ctx, 'area.criada', 'area_comum', a!.id, null, depois);
    return depois;
  },

  async areaAtualizar(ctx) {
    const [linha] = await ctx.tx
      .select()
      .from(areasComuns)
      .where(eq(areasComuns.id, ctx.params.id))
      .for('no key update');
    if (!linha) throw falha('nao_encontrado');
    const antes = comoArea(linha);
    const { nome, descricao, taxaCentavos, termoUso, ativa } = { ...antes, ...ctx.corpo };
    const [a] = await ctx.tx
      .update(areasComuns)
      .set({
        nome,
        descricao,
        taxaCentavos,
        termoUso,
        ativa,
        regras: Regras.parse({ ...antes, ...ctx.corpo }),
      })
      .where(eq(areasComuns.id, linha.id))
      .returning();
    const depois = comoArea(a!);
    await registrar(ctx, 'area.atualizada', 'area_comum', linha.id, antes, depois);
    return depois;
  },

  async reservasListar(ctx) {
    const { areaId, de, ate, status, cursor, limite } = ctx.query;
    const todas = tem(ctx, LEITURA_FINANCEIRA) || tem(ctx, ['porteiro']);
    const itens = await buscar(
      ctx,
      and(
        // O morador vê as dele e, das outras unidades, só o que ainda ocupa a agenda.
        todas
          ? undefined
          : or(
              inArray(reservas.unidadeId, ctx.condominio.unidadeIds),
              and(inArray(reservas.status, OCUPAM), gt(reservas.fim, ctx.agora)),
            ),
        areaId ? eq(reservas.areaId, areaId) : undefined,
        status && eq(reservas.status, status),
        de ? gt(reservas.fim, inicioDoDia(de)) : undefined,
        ate ? lt(reservas.inicio, inicioDoDia(somarDias(ate, 1))) : undefined,
        await depoisDe(ctx.tx, reservas, reservas.inicio, cursor),
      ),
      limite + 1,
    );
    return paginar(itens, limite);
  },

  async reservaCriar(ctx) {
    const { tx, agora } = ctx;
    const { areaId, unidadeId, observacao } = ctx.corpo;
    if (!tem(ctx, OPERACAO) && !ctx.condominio.unidadeIds.includes(unidadeId))
      throw falha('proibido');
    await exigirUnidade(tx, unidadeId);
    const [area] = await tx
      .select()
      .from(areasComuns)
      .where(and(eq(areasComuns.id, areaId), eq(areasComuns.ativa, true)))
      .for('no key update');
    if (!area) throw recusar('areaId', 'Área não encontrada ou inativa.');
    const regras = Regras.parse(area.regras);
    const inicio = new Date(ctx.corpo.inicio);
    const fim = new Date(ctx.corpo.fim);
    conferirHorario(regras, inicio, fim, agora);
    if (regras.bloquearInadimplente) {
      const hoje = diaEmSaoPaulo(agora);
      if ((await dividasEmAtraso(tx, ctx.condominio.id, hoje, unidadeId)).length)
        throw falha(
          'conflito',
          'A unidade tem cobranças em atraso. Esta área é liberada depois da regularização.',
        );
    }
    await conferirLimite(tx, regras.limitePorUnidadeMes, areaId, unidadeId, inicio);
    const [ocupada] = await tx
      .select({ id: reservas.id })
      .from(reservas)
      .where(
        and(
          eq(reservas.areaId, areaId),
          inArray(reservas.status, OCUPAM),
          lt(reservas.inicio, fim),
          gt(reservas.fim, inicio),
        ),
      )
      .limit(1);
    if (ocupada) throw falha('conflito', 'Este horário já está reservado.');

    const status = regras.aprovacaoManual ? 'pendente' : 'aprovada';
    const [r] = await tx
      .insert(reservas)
      .values({
        condominioId: ctx.condominio.id,
        areaId,
        unidadeId,
        usuarioId: ctx.usuario.id,
        inicio,
        fim,
        status,
        // A taxa é a do momento da reserva: mudar a área depois não altera o combinado.
        taxaCentavos: area.taxaCentavos,
        observacao,
        criadoEm: agora,
      })
      .returning({ id: reservas.id });
    if (regras.aprovacaoManual)
      await avisar(ctx, `reserva:${r!.id}`, comPapel(OPERACAO), {
        categoria: 'reserva',
        titulo: 'Reserva esperando aprovação',
        corpo: 'Abra o Kondify para aprovar ou recusar.',
        caminho: '/gestao/reservas',
      });
    const depois = await obter(ctx, r!.id);
    await registrar(ctx, 'reserva.criada', 'reserva', r!.id, null, depois);
    return depois;
  },

  async reservaAprovar(ctx) {
    return decidir(ctx, ctx.params.id, 'aprovada', ctx.corpo.motivo);
  },

  async reservaRecusar(ctx) {
    return decidir(ctx, ctx.params.id, 'recusada', ctx.corpo.motivo);
  },

  async reservaCancelar(ctx) {
    const r = await travar(ctx, ctx.params.id);
    if (!OCUPAM.includes(r.status))
      throw falha('estado_invalido', 'Esta reserva já foi recusada ou cancelada.');
    if (r.inicio <= ctx.agora)
      throw falha('estado_invalido', 'O horário desta reserva já começou.');
    if (!tem(ctx, OPERACAO)) {
      const [area] = await ctx.tx
        .select({ regras: areasComuns.regras })
        .from(areasComuns)
        .where(eq(areasComuns.id, r.areaId));
      const { prazoCancelamentoHoras } = Regras.parse(area!.regras);
      const faltam = r.inicio.getTime() - ctx.agora.getTime();
      if (r.status === 'aprovada' && faltam < prazoCancelamentoHoras * HORA)
        throw falha(
          'estado_invalido',
          `O cancelamento é aceito até ${prazoCancelamentoHoras} h antes. Fale com o síndico.`,
        );
      const [cobrada] = r.cobrancaId
        ? await ctx.tx
            .select({ id: cobrancas.id })
            .from(cobrancas)
            .where(and(eq(cobrancas.id, r.cobrancaId), ne(cobrancas.status, 'cancelada')))
        : [];
      if (cobrada)
        throw falha(
          'estado_invalido',
          'A taxa desta reserva já está em uma cobrança. Fale com o síndico para cancelar.',
        );
    }
    // Sem efeito para quem cancela a própria reserva. A taxa já cobrada não muda.
    await avisarSolicitante(ctx, r, 'reserva-cancelada', 'Reserva cancelada');
    return mudar(ctx, r, 'cancelada');
  },
};
