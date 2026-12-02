/**
 * Base da assembleia (PRD §9): travas, quem representa a unidade, respostas e avisos do SSE.
 *
 * Ordem das travas, para não haver deadlock: assembleia primeiro, item depois. `compartilhada`
 * (votar, presença, fala, chat) convive entre si e espera quem muda a situação (`exclusiva`).
 * Depois de travar, use o relógio de novo: `ctx.agora` é de antes da espera.
 */
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import { podeReceberProcuracao, type SubtipoMorador } from '@kondify/shared';
import { falha } from '../http/erros.js';
import type { SaidaHandler } from '../http/registrar.js';
import { refsDeArquivos } from './comunidadeArquivos.js';
import { lerConfiguracoes } from './financeiroBase.js';
import { enfileirarNotificacao, type Aviso } from './notificar.js';
import { rotuloUnidade } from './unidades.js';

const {
  assembleiaItens,
  assembleias,
  blocos,
  membros,
  pedidosFala,
  presencas,
  procuracoes,
  unidades,
  usuarios,
  votos,
} = schema;

export type Assembleia = typeof assembleias.$inferSelect;
export type ItemAssembleia = typeof assembleiaItens.$inferSelect;
export type AssembleiaResposta = SaidaHandler<'assembleiaObter'>;
export type ItemResposta = AssembleiaResposta['itens'][number];
export type Resultado = NonNullable<ItemResposta['resultado']>;
type Status = AssembleiaResposta['status'];

const DIA_MS = 86_400_000;
/** Sessão permanente: até 60 dias (Código Civil, art. 1.354-A). */
export const MAX_DIAS_SESSAO = 60;
/** Situações em que há sessão: presença, fala, chat e votação. */
export const EM_SESSAO: readonly string[] = ['aberta', 'em_votacao'] satisfies Status[];

export const fimMaximo = (dataHora: Date) =>
  new Date(dataHora.getTime() + MAX_DIAS_SESSAO * DIA_MS);

/** Fim da votação do item. No instante exato do prazo, o voto já não vale. */
export const prazoDoItem = (
  a: Pick<Assembleia, 'encerraEm' | 'dataHora'>,
  i: Pick<ItemAssembleia, 'encerraEm'>,
) => i.encerraEm ?? a.encerraEm ?? fimMaximo(a.dataHora);

/**
 * D12: o voto secreto fica desativado. No schema atual, a escolha poderia ser ligada à unidade pelo
 * peso (frações diferentes), pela ordem de gravação e pela mesma transação de `votos`.
 */
export const VOTO_SECRETO_DESATIVADO =
  'O voto secreto ainda está desativado: o sistema não consegue garantir que ninguém ligue o voto à unidade.';

/* ------------------------------------------------------------------ travas */

export async function travarAssembleia(
  tx: Transacao,
  id: string,
  modo: 'exclusiva' | 'compartilhada',
): Promise<Assembleia> {
  const [a] = await tx
    .select()
    .from(assembleias)
    .where(eq(assembleias.id, id))
    // "no key update" e não "update": as FKs de votos e presenças continuam lendo a linha.
    .for(modo === 'exclusiva' ? 'no key update' : 'share');
  if (!a) throw falha('nao_encontrado');
  return a;
}

export async function travarItem(
  tx: Transacao,
  assembleiaId: string,
  id: string,
): Promise<ItemAssembleia> {
  const [i] = await tx
    .select()
    .from(assembleiaItens)
    .where(and(eq(assembleiaItens.id, id), eq(assembleiaItens.assembleiaId, assembleiaId)))
    .for('no key update');
  if (!i) throw falha('nao_encontrado');
  return i;
}

export function exigirStatus(a: Assembleia, permitidos: readonly string[], mensagem: string) {
  if (!permitidos.includes(a.status)) throw falha('estado_invalido', mensagem);
}

export const exigirSessao = (a: Assembleia) =>
  exigirStatus(a, EM_SESSAO, 'A sessão desta assembleia não está aberta.');

export async function mudarStatus(tx: Transacao, a: Assembleia, status: Status, agora: Date) {
  await tx.update(assembleias).set({ status, atualizadoEm: agora }).where(eq(assembleias.id, a.id));
  await publicar(tx, a, 'status');
}

/* -------------------------------------------------------------------- SSE */

export const CANAL_EVENTOS = 'kondify_assembleia';
export type TipoAviso = 'status' | 'presenca' | 'fala' | 'item' | 'chat';

/**
 * Avisa as conexões SSE de todos os processos quando a transação for confirmada. Só leva ids: quem
 * recebe lê o dado de novo, dentro do condomínio (RLS).
 */
export async function publicar(
  tx: Transacao,
  a: Pick<Assembleia, 'id' | 'condominioId'>,
  tipo: TipoAviso,
  id?: string,
): Promise<void> {
  const aviso = JSON.stringify({ condominioId: a.condominioId, assembleiaId: a.id, tipo, id });
  await tx.execute(sql`select pg_notify(${CANAL_EVENTOS}, ${aviso})`);
}

/* ------------------------------------------------------- quem representa */

export async function subtipoNaUnidade(
  tx: Transacao,
  usuarioId: string,
  unidadeId: string,
): Promise<SubtipoMorador | null> {
  const [m] = await tx
    .select({ subtipo: membros.subtipo })
    .from(membros)
    .where(
      and(
        eq(membros.usuarioId, usuarioId),
        eq(membros.unidadeId, unidadeId),
        eq(membros.papel, 'morador'),
        eq(membros.ativo, true),
      ),
    );
  return (m?.subtipo ?? null) as SubtipoMorador | null;
}

/** Proprietários ativos da unidade. */
export function proprietarios(tx: Transacao, unidadeId: string) {
  return tx
    .select({ id: membros.usuarioId })
    .from(membros)
    .where(
      and(
        eq(membros.unidadeId, unidadeId),
        eq(membros.papel, 'morador'),
        eq(membros.subtipo, 'proprietario'),
        eq(membros.ativo, true),
      ),
    );
}

/** Procuração válida da unidade para o usuário. Deixa de valer se quem outorgou não é mais dono. */
export async function procuracaoValida(
  tx: Transacao,
  assembleiaId: string,
  unidadeId: string,
  usuarioId: string,
): Promise<string | null> {
  const [p] = await tx
    .select({ id: procuracoes.id })
    .from(procuracoes)
    .where(
      and(
        eq(procuracoes.assembleiaId, assembleiaId),
        eq(procuracoes.unidadeId, unidadeId),
        eq(procuracoes.procuradorUsuarioId, usuarioId),
        eq(procuracoes.status, 'valida'),
        inArray(procuracoes.outorganteUsuarioId, proprietarios(tx, unidadeId)),
      ),
    )
    .limit(1);
  return p?.id ?? null;
}

/**
 * Limite de unidades por procurador nesta assembleia. Precisa da trava exclusiva dela: sem isso,
 * duas validações simultâneas passariam do limite.
 */
export async function exigirLimiteProcuracoes(tx: Transacao, a: Assembleia, procuradorId: string) {
  const { limiteProcuracoesPorProcurador: limite } = (await lerConfiguracoes(tx, a.condominioId))
    .voto;
  const atuais = await tx.$count(
    procuracoes,
    and(
      eq(procuracoes.assembleiaId, a.id),
      eq(procuracoes.procuradorUsuarioId, procuradorId),
      eq(procuracoes.status, 'valida'),
    ),
  );
  if (!podeReceberProcuracao(atuais, limite))
    throw falha('conflito', `Esta pessoa já atingiu o limite de ${limite} procurações.`);
}

/* --------------------------------------------------------------- respostas */

export async function responderAssembleias(
  tx: Transacao,
  usuarioId: string,
  lista: Assembleia[],
): Promise<AssembleiaResposta[]> {
  if (!lista.length) return [];
  const itens = await tx
    .select()
    .from(assembleiaItens)
    .where(
      inArray(
        assembleiaItens.assembleiaId,
        lista.map((a) => a.id),
      ),
    )
    .orderBy(asc(assembleiaItens.ordem));
  const meus = await meusVotos(
    tx,
    usuarioId,
    itens.map((i) => i.id),
  );
  const anexos = await refsDeArquivos(
    tx,
    lista.flatMap((a) => a.anexos as string[]),
  );
  return lista.map((a) => ({
    id: a.id,
    tipo: a.tipo as AssembleiaResposta['tipo'],
    titulo: a.titulo,
    dataHora: a.dataHora.toISOString(),
    modalidade: a.modalidade as AssembleiaResposta['modalidade'],
    status: a.status as Status,
    instrucoes: a.instrucoes,
    linkVideo: a.linkVideo,
    convocadaEm: a.convocadaEm?.toISOString() ?? null,
    encerraEm: a.encerraEm?.toISOString() ?? null,
    itens: itens
      .filter((i) => i.assembleiaId === a.id)
      .map((i) => responderItem(i, meus.get(i.id) ?? null)),
    anexos: anexos(a.anexos),
    // Em redação, o documento anterior (se houver) não vale mais.
    ataDocumentoId: a.status === 'ata_em_redacao' ? null : a.ataDocumentoId,
  }));
}

export async function responderAssembleia(tx: Transacao, usuarioId: string, id: string) {
  const linhas = await tx.select().from(assembleias).where(eq(assembleias.id, id));
  const [r] = await responderAssembleias(tx, usuarioId, linhas);
  if (!r) throw falha('nao_encontrado');
  return r;
}

export async function responderItemPorId(
  tx: Transacao,
  usuarioId: string,
  id: string,
): Promise<ItemResposta> {
  const [i] = await tx.select().from(assembleiaItens).where(eq(assembleiaItens.id, id));
  if (!i) throw falha('nao_encontrado');
  return responderItem(i, (await meusVotos(tx, usuarioId, [id])).get(id) ?? null);
}

/** O resultado só existe depois do encerramento: não há parcial. */
function responderItem(i: ItemAssembleia, meuVoto: string | null): ItemResposta {
  return {
    id: i.id,
    ordem: i.ordem,
    titulo: i.titulo,
    descricao: i.descricao,
    quorum: i.quorum as ItemResposta['quorum'],
    secreto: i.secreto,
    opcoes: i.opcoes as string[],
    status: i.status as ItemResposta['status'],
    encerraEm: i.encerraEm?.toISOString() ?? null,
    resultado: i.status === 'encerrado' ? (i.resultado as ItemResposta['resultado']) : null,
    meuVoto,
  };
}

/**
 * Voto vigente que o usuário deu ou das unidades de que é dono (o inquilino não vê o voto do
 * proprietário). Se as unidades dele votaram diferente, não há uma resposta única.
 */
async function meusVotos(tx: Transacao, usuarioId: string, itemIds: string[]) {
  const saida = new Map<string, string | null>();
  if (!itemIds.length) return saida;
  const minhas = tx
    .select({ id: membros.unidadeId })
    .from(membros)
    .where(
      and(
        eq(membros.usuarioId, usuarioId),
        eq(membros.subtipo, 'proprietario'),
        eq(membros.ativo, true),
      ),
    );
  const linhas = await tx
    .select({ itemId: votos.itemId, opcao: votos.opcao })
    .from(votos)
    .where(
      and(
        inArray(votos.itemId, itemIds),
        isNull(votos.substituidoEm),
        isNotNull(votos.opcao),
        or(eq(votos.votanteUsuarioId, usuarioId), inArray(votos.unidadeId, minhas)),
      ),
    );
  for (const { itemId, opcao } of linhas)
    saida.set(itemId, saida.has(itemId) && saida.get(itemId) !== opcao ? null : opcao);
  return saida;
}

export async function listarPresencas(tx: Transacao, assembleiaId: string, unidadeId?: string) {
  const linhas = await tx
    .select({
      unidadeId: presencas.unidadeId,
      bloco: blocos.nome,
      numero: unidades.numero,
      nome: usuarios.nome,
      peso: presencas.peso,
      em: presencas.em,
    })
    .from(presencas)
    .innerJoin(unidades, eq(unidades.id, presencas.unidadeId))
    .leftJoin(blocos, eq(blocos.id, unidades.blocoId))
    .innerJoin(usuarios, eq(usuarios.id, presencas.usuarioId))
    .where(
      and(
        eq(presencas.assembleiaId, assembleiaId),
        unidadeId ? eq(presencas.unidadeId, unidadeId) : undefined,
      ),
    )
    .orderBy(asc(presencas.em), asc(presencas.id));
  return linhas.map(({ bloco, numero, em, ...p }) => ({
    ...p,
    unidadeRotulo: rotuloUnidade(bloco, numero),
    em: em.toISOString(),
  }));
}

export async function filaDeFala(tx: Transacao, assembleiaId: string, pedidoId?: string) {
  const linhas = await tx
    .select({
      id: pedidosFala.id,
      nome: usuarios.nome,
      status: pedidosFala.status,
      em: pedidosFala.criadoEm,
    })
    .from(pedidosFala)
    .innerJoin(usuarios, eq(usuarios.id, pedidosFala.usuarioId))
    .where(
      and(
        eq(pedidosFala.assembleiaId, assembleiaId),
        pedidoId
          ? eq(pedidosFala.id, pedidoId)
          : inArray(pedidosFala.status, ['aguardando', 'falando']),
      ),
    )
    .orderBy(asc(pedidosFala.criadoEm), asc(pedidosFala.id));
  return linhas.map((p) => ({
    ...p,
    status: p.status as SaidaHandler<'assembleiaFalaPedir'>['status'],
    em: p.em.toISOString(),
  }));
}

/* ------------------------------------------------------------------ avisos */

/**
 * Avisa todos os moradores ativos, proprietários e inquilinos. Devolve quantas pessoas. Com
 * `paraConvocar`, o e-mail é obrigatório para os proprietários (os condôminos a convocar); os
 * inquilinos recebem conforme as preferências.
 */
export async function avisarMoradores(
  tx: Transacao,
  a: Assembleia,
  evento: string,
  texto: Pick<Aviso, 'titulo' | 'corpo' | 'corpoEmail'> & { paraConvocar?: boolean },
  agora: Date,
): Promise<number> {
  const { paraConvocar, ...aviso } = texto;
  const pessoas = await tx
    .select({
      usuarioId: membros.usuarioId,
      proprietario: sql<boolean>`bool_or(${membros.subtipo} = 'proprietario')`,
    })
    .from(membros)
    .where(
      and(
        eq(membros.condominioId, a.condominioId),
        eq(membros.papel, 'morador'),
        eq(membros.ativo, true),
      ),
    )
    .groupBy(membros.usuarioId);
  await enfileirarNotificacao(
    tx,
    pessoas.map(({ usuarioId, proprietario }) => ({
      condominioId: a.condominioId,
      chave: `assembleia:${a.id}:${evento}:${usuarioId}`,
      usuarioId,
      categoria: 'assembleia',
      caminho: '/m/assembleias',
      ...aviso,
      ...(paraConvocar && proprietario ? { obrigatorio: true } : {}),
    })),
    agora,
  );
  return pessoas.length;
}
