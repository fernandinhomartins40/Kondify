/** Edital, convocação, abertura e cancelamento da assembleia (PRD §9.1 e §9.2). */
import { and, asc, desc, eq, isNotNull, not, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { dataSql, schema, type Transacao } from '@kondify/db';
import { COMUNIDADE, GESTAO, diaEmSaoPaulo, diasEntre } from '@kondify/shared';
import { DataHora, Uuid, type ROTAS } from '@kondify/shared/api';
import { apagar } from '../../http/banco.js';
import { falha } from '../../http/erros.js';
import type { VerificadorArquivo } from '../../contexto.js';
import type { Handlers } from '../../http/registrar.js';
import {
  EM_SESSAO,
  MAX_DIAS_SESSAO,
  VOTO_SECRETO_DESATIVADO,
  avisarMoradores,
  exigirStatus,
  fimMaximo,
  mudarStatus,
  prazoDoItem,
  responderAssembleia,
  responderAssembleias,
  travarAssembleia,
  type Assembleia,
} from '../../servicos/assembleias.js';
import { exigirPesosValidos } from '../../servicos/assembleiasApuracao.js';
import { formatarDataHora } from '../../servicos/assembleiasDocumentos.js';
import { criarCursor, lerCursor, registrar, tem, type Quem } from '../../servicos/condominio.js';
import { exigirMeusArquivos } from '../../servicos/comunidadeArquivos.js';
import { lerConfiguracoes } from '../../servicos/financeiroBase.js';
import { rotuloUnidade } from '../../servicos/unidades.js';

const { assembleiaItens, assembleias, blocos, membros, unidades } = schema;

type ItemEntrada = z.output<typeof ROTAS.assembleiaCriar.corpo>['pauta'][number];

const invalida = (campo: string, mensagem: string) =>
  falha('validacao', mensagem, { [campo]: mensagem });

/** Rascunho (e rascunho cancelado) só a gestão vê. */
const VISIVEL = and(
  not(eq(assembleias.status, 'rascunho')),
  sql`(${assembleias.status} <> 'cancelada' or ${isNotNull(assembleias.convocadaEm)})`,
)!;

/** Anexo do edital: quem vê a assembleia (PRD §9.2) pode baixá-lo. */
export const verificadorAnexoAssembleia: VerificadorArquivo = async (tx, arquivo, quem) => {
  if (!quem.papeis.some((p) => COMUNIDADE.includes(p))) return false;
  const [a] = await tx
    .select({ id: assembleias.id })
    .from(assembleias)
    .where(and(sql`${assembleias.anexos} @> ${JSON.stringify([arquivo.id])}::jsonb`, VISIVEL))
    .limit(1);
  return !!a;
};

/** 404 para quem não pode ver: não confirma que a assembleia existe. */
export async function exigirVisivel(
  ctx: Pick<Quem, 'tx' | 'condominio'>,
  id: string,
): Promise<Assembleia> {
  const [a] = await ctx.tx
    .select()
    .from(assembleias)
    .where(and(eq(assembleias.id, id), tem(ctx, GESTAO) ? undefined : VISIVEL));
  if (!a) throw falha('nao_encontrado');
  return a;
}

/* ------------------------------------------------------------------ pauta */

const semAcento = (t: string) =>
  t
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
const CHAVES_PADRAO = ['sim', 'nao', 'abstencao'];

/**
 * "Sim", "Não" e "Abstenção" viram as chaves do sistema. A abstenção sempre existe, e duas opções
 * iguais dividiriam os votos.
 */
function normalizarOpcoes(opcoes: string[] | undefined, campo: string): string[] {
  if (!opcoes) return CHAVES_PADRAO;
  const lista = opcoes.map((o) => (CHAVES_PADRAO.includes(semAcento(o)) ? semAcento(o) : o));
  if (new Set(lista.map(semAcento)).size !== lista.length)
    throw invalida(campo, 'Há opções repetidas.');
  const semAbstencao = lista.filter((o) => o !== 'abstencao');
  if (semAbstencao.length < 2)
    throw invalida(campo, 'Informe pelo menos duas opções além da abstenção.');
  return [...semAbstencao, 'abstencao'];
}

async function gravarPauta(tx: Transacao, a: Assembleia, pauta: ItemEntrada[]) {
  await apagar(tx, assembleiaItens).where(eq(assembleiaItens.assembleiaId, a.id));
  await tx.insert(assembleiaItens).values(
    pauta.map((i, n) => {
      if (i.secreto)
        throw falha('nao_implementado', VOTO_SECRETO_DESATIVADO, {
          [`pauta.${n}.secreto`]: VOTO_SECRETO_DESATIVADO,
        });
      return {
        condominioId: a.condominioId,
        assembleiaId: a.id,
        ordem: n + 1,
        titulo: i.titulo,
        descricao: i.descricao || null,
        quorum: i.quorum,
        quorumPersonalizadoPontosBase:
          i.quorum === 'personalizado' ? i.quorumPersonalizadoPontosBase : null,
        opcoes: normalizarOpcoes(i.opcoes, `pauta.${n}.opcoes`),
        encerraEm: i.encerraEm ? new Date(i.encerraEm) : null,
      };
    }),
  );
}

const listarItens = (tx: Transacao, assembleiaId: string) =>
  tx
    .select()
    .from(assembleiaItens)
    .where(eq(assembleiaItens.assembleiaId, assembleiaId))
    .orderBy(asc(assembleiaItens.ordem));

/** Datas do edital, conferidas no que ficou gravado (vale para criar, editar e convocar). */
async function conferirDatas(tx: Transacao, id: string, agora: Date): Promise<Assembleia> {
  const [a] = await tx.select().from(assembleias).where(eq(assembleias.id, id));
  if (a!.dataHora <= agora) throw invalida('dataHora', 'A data da assembleia precisa ser futura.');
  const maximo = fimMaximo(a!.dataHora);
  if (a!.encerraEm && (a!.encerraEm <= a!.dataHora || a!.encerraEm > maximo))
    throw invalida(
      'encerraEm',
      `O encerramento precisa ser depois do início e em até ${MAX_DIAS_SESSAO} dias.`,
    );
  const limite = a!.encerraEm ?? maximo;
  for (const [n, i] of (await listarItens(tx, id)).entries())
    if (i.encerraEm && (i.encerraEm <= a!.dataHora || i.encerraEm > limite))
      throw invalida(
        `pauta.${n}.encerraEm`,
        'O prazo do item precisa ficar entre o início e o encerramento da assembleia.',
      );
  return a!;
}

/** O edital abre os anexos para a comunidade: só os que a pessoa enviou ou que já estavam nele. */
async function conferirAnexos(ctx: Quem, ids: string[], jaAnexados: unknown = []) {
  return (await exigirMeusArquivos(ctx, ids, 'anexoIds', jaAnexados as string[])).map((a) => a.id);
}

/** Dados do edital para a auditoria. */
async function resumo(tx: Transacao, a: Assembleia) {
  const itens = await listarItens(tx, a.id);
  return {
    tipo: a.tipo,
    titulo: a.titulo,
    dataHora: a.dataHora,
    modalidade: a.modalidade,
    encerraEm: a.encerraEm,
    anexos: a.anexos,
    pauta: itens.map((i) => ({
      titulo: i.titulo,
      quorum: i.quorum,
      quorumPersonalizadoPontosBase: i.quorumPersonalizadoPontosBase,
      opcoes: i.opcoes,
      encerraEm: i.encerraEm,
    })),
  };
}

const PALAVRA_MODALIDADE: Record<string, string> = {
  virtual: 'virtual',
  hibrida: 'híbrida',
  presencial: 'presencial, com votação no app',
};

/** Posição da última assembleia da página: [data e hora, id]. */
const Cursor = z.tuple([DataHora, Uuid]);

export const handlersEdital: Handlers = {
  async assembleiasListar(ctx) {
    const { cursor, limite } = ctx.query;
    let depois: SQL | undefined;
    if (cursor) {
      const [em, id] = lerCursor(Cursor, cursor);
      depois = sql`(${assembleias.dataHora}, ${assembleias.id}) < (${dataSql(new Date(em))}::timestamptz, ${id}::uuid)`;
    }
    const linhas = await ctx.tx
      .select()
      .from(assembleias)
      .where(and(tem(ctx, GESTAO) ? undefined : VISIVEL, depois))
      .orderBy(desc(assembleias.dataHora), desc(assembleias.id))
      .limit(limite + 1);
    const pagina = linhas.slice(0, limite);
    const ultima = pagina.at(-1);
    return {
      itens: await responderAssembleias(ctx.tx, ctx.usuario.id, pagina),
      proximoCursor:
        linhas.length > limite && ultima
          ? criarCursor([ultima.dataHora.toISOString(), ultima.id])
          : null,
    };
  },

  async assembleiaObter(ctx) {
    const a = await exigirVisivel(ctx, ctx.params.id);
    const [r] = await responderAssembleias(ctx.tx, ctx.usuario.id, [a]);
    return r!;
  },

  async assembleiaCriar(ctx) {
    const { pauta, anexoIds, dataHora, encerraEm, confirmouRequisitosLegais: _, ...e } = ctx.corpo;
    const [a] = await ctx.tx
      .insert(assembleias)
      .values({
        ...e,
        condominioId: ctx.condominio.id,
        dataHora: new Date(dataHora),
        encerraEm: encerraEm ? new Date(encerraEm) : null,
        anexos: await conferirAnexos(ctx, anexoIds),
        requisitosConfirmadosEm: ctx.agora,
        criadoPor: ctx.usuario.id,
        criadoEm: ctx.agora,
        atualizadoEm: ctx.agora,
      })
      .returning();
    await gravarPauta(ctx.tx, a!, pauta);
    await conferirDatas(ctx.tx, a!.id, ctx.agora);
    await registrar(ctx, 'assembleia.criada', 'assembleia', a!.id, null, {
      ...(await resumo(ctx.tx, a!)),
      confirmouRequisitosLegais: true,
    });
    return responderAssembleia(ctx.tx, ctx.usuario.id, a!.id);
  },

  async assembleiaAtualizar(ctx) {
    const a = await travarAssembleia(ctx.tx, ctx.params.id, 'exclusiva');
    exigirStatus(
      a,
      ['rascunho'],
      'Depois da convocação, o edital não muda. Cancele e convoque de novo.',
    );
    const antes = await resumo(ctx.tx, a);
    const { pauta, anexoIds, dataHora, encerraEm, confirmouRequisitosLegais, ...e } = ctx.corpo;
    await ctx.tx
      .update(assembleias)
      .set({
        ...e,
        ...(dataHora && { dataHora: new Date(dataHora) }),
        ...(encerraEm && { encerraEm: new Date(encerraEm) }),
        ...(anexoIds && { anexos: await conferirAnexos(ctx, anexoIds, a.anexos) }),
        ...(confirmouRequisitosLegais && { requisitosConfirmadosEm: ctx.agora }),
        atualizadoEm: ctx.agora,
      })
      .where(eq(assembleias.id, a.id));
    if (pauta) await gravarPauta(ctx.tx, a, pauta);
    const depois = await conferirDatas(ctx.tx, a.id, ctx.agora);
    await registrar(
      ctx,
      'assembleia.atualizada',
      'assembleia',
      a.id,
      antes,
      await resumo(ctx.tx, depois),
    );
    return responderAssembleia(ctx.tx, ctx.usuario.id, a.id);
  },

  async assembleiaConvocar(ctx) {
    const { tx } = ctx;
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirStatus(a, ['rascunho'], 'Esta assembleia já foi convocada ou cancelada.');
    await conferirDatas(tx, a.id, ctx.agora);
    const { antecedenciaEditalDias } = (await lerConfiguracoes(tx, a.condominioId)).voto;
    if (diasEntre(diaEmSaoPaulo(ctx.agora), diaEmSaoPaulo(a.dataHora)) < antecedenciaEditalDias)
      throw falha(
        'estado_invalido',
        `O edital precisa sair com pelo menos ${antecedenciaEditalDias} dias corridos de antecedência.`,
      );
    await exigirPesosValidos(tx, a.condominioId);
    const itens = await listarItens(tx, a.id);
    if (itens.some((i) => i.secreto)) throw falha('nao_implementado', VOTO_SECRETO_DESATIVADO);

    await tx.update(assembleias).set({ convocadaEm: ctx.agora }).where(eq(assembleias.id, a.id));
    await mudarStatus(tx, a, 'convocada', ctx.agora);
    const destinatarios = await avisarMoradores(
      tx,
      a,
      'convocada',
      {
        titulo: 'Convocação de assembleia',
        corpo: 'Há uma convocação de assembleia do seu condomínio. Veja o edital no Kondify.',
        corpoEmail: [
          `${a.titulo} (${a.tipo})`,
          `Início: ${formatarDataHora(a.dataHora)}, modalidade ${PALAVRA_MODALIDADE[a.modalidade]}.`,
          ...(a.encerraEm ? [`A votação vai até ${formatarDataHora(a.encerraEm)}.`] : []),
          'O edital completo, com o link de acesso, está no Kondify. Pauta:',
          ...itens.map((i) => `${i.ordem}. ${i.titulo}`),
        ]
          .join('\n')
          .slice(0, 4900),
        // O e-mail da convocação chega aos proprietários mesmo com o aviso desligado.
        paraConvocar: true,
      },
      ctx.agora,
    );
    // O app só alcança quem tem conta: estas unidades precisam ser convocadas por outro meio.
    const semDono = await tx
      .select({ bloco: blocos.nome, numero: unidades.numero })
      .from(unidades)
      .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
      .where(
        sql`not exists (
          select 1 from ${membros}
           where ${membros.unidadeId} = ${unidades.id}
             and ${membros.papel} = 'morador'
             and ${membros.subtipo} = 'proprietario'
             and ${membros.ativo})`,
      )
      .orderBy(asc(blocos.nome), asc(unidades.numero));
    await registrar(
      ctx,
      'assembleia.convocada',
      'assembleia',
      a.id,
      { status: a.status },
      {
        status: 'convocada',
        antecedenciaEditalDias,
        destinatarios,
        unidadesSemProprietario: semDono.map((u) => rotuloUnidade(u.bloco, u.numero)),
      },
    );
    return responderAssembleia(tx, ctx.usuario.id, a.id);
  },

  async assembleiaAbrir(ctx) {
    const a = await travarAssembleia(ctx.tx, ctx.params.id, 'exclusiva');
    exigirStatus(a, ['convocada'], 'Só uma assembleia convocada pode ser aberta.');
    const agora = ctx.deps.relogio.agora();
    if (agora < a.dataHora)
      throw falha(
        'estado_invalido',
        `A sessão só pode ser aberta a partir de ${formatarDataHora(a.dataHora)}.`,
      );
    if (agora >= prazoDoItem(a, { encerraEm: null }))
      throw falha(
        'estado_invalido',
        'O prazo desta assembleia já terminou. Cancele e convoque outra.',
      );
    await mudarStatus(ctx.tx, a, 'aberta', agora);
    await avisarMoradores(
      ctx.tx,
      a,
      'aberta',
      {
        titulo: 'Assembleia aberta',
        corpo: 'A sessão da assembleia do seu condomínio começou. Participe pelo Kondify.',
      },
      agora,
    );
    await registrar(
      ctx,
      'assembleia.aberta',
      'assembleia',
      a.id,
      { status: a.status },
      { status: 'aberta' },
    );
    return responderAssembleia(ctx.tx, ctx.usuario.id, a.id);
  },

  async assembleiaCancelar(ctx) {
    const { tx } = ctx;
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirStatus(
      a,
      ['rascunho', 'convocada', ...EM_SESSAO],
      'Esta assembleia já foi encerrada ou cancelada.',
    );
    // Travar os itens espera uma apuração em curso (a do worker, por exemplo).
    const itens = await listarItens(tx, a.id).for('no key update');
    if (itens.some((i) => i.status === 'encerrado'))
      throw falha(
        'estado_invalido',
        'Já há item apurado: a assembleia não pode mais ser cancelada.',
      );
    await mudarStatus(tx, a, 'cancelada', ctx.agora);
    if (a.convocadaEm)
      await avisarMoradores(
        tx,
        a,
        'cancelada',
        {
          titulo: 'Assembleia cancelada',
          corpo: 'Uma assembleia do seu condomínio foi cancelada. Veja no Kondify.',
        },
        ctx.agora,
      );
    await registrar(
      ctx,
      'assembleia.cancelada',
      'assembleia',
      a.id,
      { status: a.status },
      { status: 'cancelada' },
    );
    return responderAssembleia(tx, ctx.usuario.id, a.id);
  },
};
