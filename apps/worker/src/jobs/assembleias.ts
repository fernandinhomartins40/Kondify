/**
 * Encerra e apura os itens de assembleia vencidos (PRD §9.3, §13.4), a cada 5 min, com `apurar`
 * de @kondify/shared. Trava a assembleia e depois o item, na mesma ordem da API: dois workers não
 * apuram duas vezes, e nenhum voto entra durante a apuração.
 *
 * A regra é a MESMA de apps/api/src/servicos/assembleiasApuracao.ts: mudou aqui, mude lá. Item
 * secreto não é apurado (D12: o voto secreto está desativado). O status da assembleia não muda
 * aqui: quem a encerra é o síndico, com reautenticação.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { comCondominio, comPlataforma, dataSql, schema, type BancoDados } from '@kondify/db';
import {
  apurar,
  fracaoEmMilionesimos,
  fracoesSomamUm,
  OPCOES_VOTO,
  pesoDaUnidade,
  type TipoQuorum,
  type VotoApurado,
} from '@kondify/shared';
import { ConfiguracoesCondominio, ResultadoItem } from '@kondify/shared/api';
import { descreverErro, ErroJob } from '../fila.js';
import type { Log } from '../log.js';

const { assembleiaItens, assembleias, auditoria, condominios, unidades, votos } = schema;

/** Mesmo canal de apps/api/src/servicos/assembleias.ts (SSE). */
const CANAL_EVENTOS = 'kondify_assembleia';
/** Sessão permanente: até 60 dias (Código Civil, art. 1.354-A). */
const MAX_DIAS_SESSAO = 60;

/** Uma unidade, em milionésimos: a mesma escala das frações e de `votos.peso`. */
const UM = 1_000_000n;
const decimal = (p: bigint) => `${p / UM}.${String(p % UM).padStart(6, '0')}`;

const simOuNao = (opcoes: readonly string[]) =>
  opcoes.includes('sim') &&
  opcoes.includes('nao') &&
  opcoes.every((o) => (OPCOES_VOTO as readonly string[]).includes(o));

/**
 * Opções personalizadas: a mais votada vale como "sim" e as outras como "não". Ou seja, ela
 * precisa atingir o quórum do item sozinha. Empate no primeiro lugar não elege ninguém.
 */
function apurarOpcoes(
  apurados: readonly VotoApurado[],
  opcoes: readonly string[],
  quorum: TipoQuorum,
  pesoTotal: bigint,
  pontosBase?: number,
) {
  const totais = opcoes.map((opcao) => {
    const dela = apurados.filter((v) => v.opcao === opcao);
    return { opcao, peso: dela.reduce((s, v) => s + v.peso, 0n), votos: dela.length };
  });
  let lista = apurados;
  let empate = false;
  if (!simOuNao(opcoes)) {
    const candidatas = totais.filter((t) => t.opcao !== 'abstencao');
    const maior = candidatas.reduce((m, t) => (t.peso > m ? t.peso : m), 0n);
    const lideres = candidatas.filter((t) => t.peso === maior);
    empate = lideres.length > 1;
    lista = apurados.map((v) => ({
      peso: v.peso,
      opcao: v.opcao === 'abstencao' ? v.opcao : v.opcao === lideres[0]?.opcao ? 'sim' : 'nao',
    }));
  }
  const r = apurar(lista, quorum, pesoTotal, pontosBase);
  return ResultadoItem.parse({
    pesoTotalVotante: decimal(apurados.reduce((s, v) => s + v.peso, 0n)),
    porOpcao: totais.map((t) => ({ ...t, peso: decimal(t.peso) })),
    abstencoes: r.abstencoes,
    quorumAtingido: r.quorumAtingido,
    aprovado: r.aprovado && !empate,
  });
}

async function encerrarItem(
  db: BancoDados,
  condominioId: string,
  assembleiaId: string,
  itemId: string,
  agora: Date,
): Promise<void> {
  await comCondominio(db, { condominioId, usuarioId: null }, async (tx) => {
    const [a] = await tx
      .select()
      .from(assembleias)
      .where(
        and(
          eq(assembleias.id, assembleiaId),
          eq(assembleias.condominioId, condominioId),
          inArray(assembleias.status, ['aberta', 'em_votacao']),
        ),
      )
      .for('share');
    const doItem = and(
      eq(assembleiaItens.id, itemId),
      eq(assembleiaItens.condominioId, condominioId),
    );
    const [item] = a
      ? await tx
          .select()
          .from(assembleiaItens)
          .where(and(doItem, eq(assembleiaItens.status, 'aberto')))
          .for('no key update')
      : [];
    if (!a || !item) return;
    // Conferido de novo depois das travas. Mesmo prazo de `prazoDoItem` na API.
    const prazo =
      item.encerraEm ??
      a.encerraEm ??
      new Date(a.dataHora.getTime() + MAX_DIAS_SESSAO * 86_400_000);
    if (prazo > agora) return;
    if (item.secreto) throw new ErroJob('o voto secreto está desativado (D12)');

    const [c] = await tx
      .select({ config: condominios.configuracoes })
      .from(condominios)
      .where(eq(condominios.id, condominioId));
    const base = ConfiguracoesCondominio.parse(c!.config).voto.peso;
    const fracoes = await tx
      .select({ id: unidades.id, fracao: unidades.fracaoIdeal })
      .from(unidades)
      .where(eq(unidades.condominioId, condominioId));
    if (base === 'fracao' && !fracoesSomamUm(fracoes.map((f) => f.fracao)))
      throw new ErroJob('as frações não somam 1');
    const pesos = new Map(
      fracoes.map((f) => [f.id, pesoDaUnidade(f.fracao, base) * (base === 'unidade' ? UM : 1n)]),
    );
    const vigentes = await tx
      .select({ unidadeId: votos.unidadeId, opcao: votos.opcao, peso: votos.peso })
      .from(votos)
      .where(
        and(
          eq(votos.itemId, itemId),
          eq(votos.condominioId, condominioId),
          isNull(votos.substituidoEm),
        ),
      );
    const opcoes = item.opcoes as string[];
    const apurados = vigentes.map((v) => {
      if (v.opcao === null || !opcoes.includes(v.opcao)) throw new ErroJob('voto fora das opções');
      const peso = fracaoEmMilionesimos(v.peso);
      if (peso !== pesos.get(v.unidadeId))
        throw new ErroJob('as frações ou a regra de peso mudaram durante a votação');
      return { opcao: v.opcao, peso };
    });
    const resultado = apurarOpcoes(
      apurados,
      opcoes,
      item.quorum as TipoQuorum,
      [...pesos.values()].reduce((s, p) => s + p, 0n),
      item.quorumPersonalizadoPontosBase ?? undefined,
    );
    await tx
      .update(assembleiaItens)
      .set({ status: 'encerrado', encerradoEm: agora, resultado })
      .where(doItem);
    await tx.insert(auditoria).values({
      condominioId,
      usuarioId: null,
      acao: 'assembleia.item_encerrado',
      entidade: 'assembleia_item',
      entidadeId: itemId,
      antes: { status: 'aberto' },
      depois: { status: 'encerrado', automatico: true, resultado },
      em: agora,
    });
    const aviso = JSON.stringify({ condominioId, assembleiaId, tipo: 'item', id: itemId });
    await tx.execute(sql`select pg_notify(${CANAL_EVENTOS}, ${aviso})`);
  });
}

export async function encerrarItensVencidos(
  db: BancoDados,
  log: Log,
  agora: Date,
): Promise<boolean> {
  const vencidos = await comPlataforma(db, (tx) =>
    tx
      .select({
        id: assembleiaItens.id,
        condominioId: assembleiaItens.condominioId,
        assembleiaId: assembleiaItens.assembleiaId,
      })
      .from(assembleiaItens)
      .innerJoin(assembleias, eq(assembleias.id, assembleiaItens.assembleiaId))
      .where(
        and(
          eq(assembleiaItens.status, 'aberto'),
          inArray(assembleias.status, ['aberta', 'em_votacao']),
          sql`coalesce(${assembleiaItens.encerraEm}, ${assembleias.encerraEm},
            ${assembleias.dataHora} + make_interval(days => ${MAX_DIAS_SESSAO}::int)) <= ${dataSql(agora)}::timestamptz`,
        ),
      )
      .orderBy(asc(assembleiaItens.id)),
  );
  let ok = true;
  for (const { id, condominioId, assembleiaId } of vencidos) {
    const dados = { job: 'encerrar-assembleias', condominioId, itemId: id };
    try {
      await encerrarItem(db, condominioId, assembleiaId, id, agora);
    } catch (e) {
      ok = false;
      log.error({ ...dados, erro: descreverErro(e) }, 'falha ao encerrar o item');
    }
  }
  return ok;
}
