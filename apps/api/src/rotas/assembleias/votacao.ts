/**
 * Votação e apuração (PRD §9.3). Votar e encerrar travam a mesma linha do item e conferem situação
 * e prazo DEPOIS da trava, com a hora de agora: um voto que esperou a trava e passou do prazo, ou
 * que chegou durante o encerramento, é recusado.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { schema } from '@kondify/db';
import { diaEmSaoPaulo, motivoBloqueioVoto } from '@kondify/shared';
import { falha } from '../../http/erros.js';
import type { Handlers, SaidaHandler } from '../../http/registrar.js';
import {
  EM_SESSAO,
  VOTO_SECRETO_DESATIVADO,
  avisarMoradores,
  exigirSessao,
  exigirStatus,
  mudarStatus,
  prazoDoItem,
  procuracaoValida,
  publicar,
  responderAssembleia,
  responderItemPorId,
  subtipoNaUnidade,
  travarAssembleia,
  travarItem,
} from '../../servicos/assembleias.js';
import {
  encerrarItem,
  exigirPesosValidos,
  pesoGravado,
} from '../../servicos/assembleiasApuracao.js';
import { registrar } from '../../servicos/condominio.js';
import { gerarToken } from '../../servicos/cripto.js';
import { lerConfiguracoes } from '../../servicos/financeiroBase.js';
import { dividasEmAtraso } from '../../servicos/financeiroCobrancas.js';

const { assembleiaItens, unidades, votos } = schema;

const responderVoto = (v: typeof votos.$inferSelect): SaidaHandler<'assembleiaVotar'> => ({
  itemId: v.itemId,
  unidadeId: v.unidadeId,
  opcao: v.opcao,
  comprovante: v.comprovante,
  em: v.criadoEm.toISOString(),
});

export const handlersVotacao: Handlers = {
  async assembleiaItemAbrir(ctx) {
    const { tx } = ctx;
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirSessao(a);
    const item = await travarItem(tx, a.id, ctx.params.itemId);
    if (item.status !== 'pendente')
      throw falha('estado_invalido', 'A votação deste item já foi aberta.');
    if (item.secreto) throw falha('nao_implementado', VOTO_SECRETO_DESATIVADO);
    const agora = ctx.deps.relogio.agora();
    if (agora >= prazoDoItem(a, item))
      throw falha('estado_invalido', 'O prazo deste item já terminou.');
    await exigirPesosValidos(tx, a.condominioId);
    await tx
      .update(assembleiaItens)
      .set({ status: 'aberto', abertoEm: agora })
      .where(eq(assembleiaItens.id, item.id));
    if (a.status !== 'em_votacao') await mudarStatus(tx, a, 'em_votacao', agora);
    await publicar(tx, a, 'item', item.id);
    await registrar(
      ctx,
      'assembleia.item_aberto',
      'assembleia_item',
      item.id,
      { status: item.status },
      { status: 'aberto' },
    );
    return responderItemPorId(tx, ctx.usuario.id, item.id);
  },

  async assembleiaItemEncerrar(ctx) {
    const { tx } = ctx;
    const a = await travarAssembleia(tx, ctx.params.id, 'compartilhada');
    exigirSessao(a);
    const item = await travarItem(tx, a.id, ctx.params.itemId);
    if (item.status !== 'aberto')
      throw falha('estado_invalido', 'A votação deste item não está aberta.');
    const resultado = await encerrarItem(tx, a, item, ctx.deps.relogio.agora());
    await registrar(
      ctx,
      'assembleia.item_encerrado',
      'assembleia_item',
      item.id,
      { status: item.status },
      { status: 'encerrado', automatico: false, resultado },
    );
    return responderItemPorId(tx, ctx.usuario.id, item.id);
  },

  async assembleiaEncerrar(ctx) {
    const { tx } = ctx;
    const a = await travarAssembleia(tx, ctx.params.id, 'exclusiva');
    exigirStatus(a, EM_SESSAO, 'Só uma assembleia aberta pode ser encerrada.');
    const itens = await tx
      .select()
      .from(assembleiaItens)
      .where(eq(assembleiaItens.assembleiaId, a.id))
      .orderBy(asc(assembleiaItens.ordem))
      .for('no key update');
    const agora = ctx.deps.relogio.agora();
    const apurados: Record<string, unknown> = {};
    for (const item of itens)
      if (item.status === 'aberto') apurados[item.id] = await encerrarItem(tx, a, item, agora);
    await mudarStatus(tx, a, 'encerrada', agora);
    await avisarMoradores(
      tx,
      a,
      'encerrada',
      {
        titulo: 'Assembleia encerrada',
        corpo: 'A votação da assembleia do seu condomínio terminou. Veja o resultado no Kondify.',
      },
      agora,
    );
    await registrar(
      ctx,
      'assembleia.encerrada',
      'assembleia',
      a.id,
      { status: a.status },
      { status: 'encerrada', apurados },
    );
    return responderAssembleia(tx, ctx.usuario.id, a.id);
  },

  async assembleiaVotar(ctx) {
    const { tx } = ctx;
    const { unidadeId, opcao } = ctx.corpo;
    const eu = ctx.usuario.id;
    const a = await travarAssembleia(tx, ctx.params.id, 'compartilhada');
    const item = await travarItem(tx, a.id, ctx.params.itemId);
    const agora = ctx.deps.relogio.agora();
    exigirSessao(a);
    if (item.status !== 'aberto' || agora >= prazoDoItem(a, item))
      throw falha('estado_invalido', 'A votação deste item não está aberta.');
    if (item.secreto) throw falha('nao_implementado', VOTO_SECRETO_DESATIVADO);
    if (!(item.opcoes as string[]).includes(opcao))
      throw falha('validacao', 'Escolha uma das opções do item.', { opcao: 'Opção inválida.' });

    const [u] = await tx
      .select({ fracao: unidades.fracaoIdeal })
      .from(unidades)
      .where(eq(unidades.id, unidadeId));
    if (!u) throw falha('nao_encontrado');
    const { voto: regra } = await lerConfiguracoes(tx, a.condominioId);
    const subtipo = await subtipoNaUnidade(tx, eu, unidadeId);
    const procuracaoId =
      subtipo === 'proprietario' ? null : await procuracaoValida(tx, a.id, unidadeId, eu);
    const elegivel = {
      subtipo,
      temProcuracao: procuracaoId !== null,
      bloquearInadimplente: regra.bloquearInadimplente,
    };
    // O vínculo vem antes da dívida: sem ele, qualquer um descobriria quem está em atraso.
    const semVinculo = motivoBloqueioVoto({ ...elegivel, inadimplente: false });
    if (semVinculo)
      throw falha(
        'proibido',
        semVinculo === 'inquilino_sem_procuracao'
          ? 'O inquilino só vota com uma procuração válida do proprietário.'
          : 'Só o proprietário ou o procurador vota pela unidade.',
      );
    const dividas = regra.bloquearInadimplente
      ? await dividasEmAtraso(tx, a.condominioId, diaEmSaoPaulo(agora), unidadeId)
      : [];
    if (motivoBloqueioVoto({ ...elegivel, inadimplente: dividas.length > 0 }))
      // O procurador de fora da unidade não fica sabendo da dívida.
      throw subtipo
        ? falha('voto_bloqueado')
        : falha('proibido', 'O voto desta unidade está bloqueado. Fale com quem deu a procuração.');

    const [atual] = await tx
      .select()
      .from(votos)
      .where(
        and(eq(votos.itemId, item.id), eq(votos.unidadeId, unidadeId), isNull(votos.substituidoEm)),
      );
    const peso = pesoGravado(u.fracao, regra.peso);
    // Repetir o mesmo voto (toque duplo, rede instável) não cria outro.
    if (
      atual &&
      atual.opcao === opcao &&
      atual.votanteUsuarioId === eu &&
      atual.procuracaoId === procuracaoId &&
      atual.peso === peso
    )
      return responderVoto(atual);
    if (atual) await tx.update(votos).set({ substituidoEm: agora }).where(eq(votos.id, atual.id));
    const [novo] = await tx
      .insert(votos)
      .values({
        condominioId: a.condominioId,
        itemId: item.id,
        unidadeId,
        opcao,
        peso,
        votanteUsuarioId: eu,
        procuracaoId,
        comprovante: gerarToken(16),
        criadoEm: agora,
      })
      .returning();
    // Sem a opção: a gestão e o conselho leem a auditoria durante a votação e veriam a parcial.
    // O histórico completo, com as trocas, fica em `votos`.
    await registrar(
      ctx,
      atual ? 'assembleia.voto_trocado' : 'assembleia.voto',
      'voto',
      novo!.id,
      atual ? { votoId: atual.id } : null,
      { itemId: item.id, unidadeId, peso, procuracaoId },
    );
    return responderVoto(novo!);
  },
};
