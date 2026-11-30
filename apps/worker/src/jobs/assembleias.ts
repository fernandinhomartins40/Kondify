/**
 * Encerra e apura os itens de assembleia vencidos (PRD §9.3, §13.4), a cada 5 min, com `apurar`
 * de @kondify/shared. A linha do item fica bloqueada durante a apuração: dois workers não
 * apuram duas vezes, e o voto (A8) precisa bloquear a mesma linha e conferir se está aberta.
 *
 * Só itens sim/não/abstenção: a regra de quórum para opções personalizadas é da A8, então eles
 * continuam abertos, com aviso no log. O status da assembleia também é da A8.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { comCondominio, comPlataforma, dataSql, schema, type BancoDados } from '@kondify/db';
import { apurar, fracaoEmMilionesimos, OPCOES_VOTO, type TipoQuorum } from '@kondify/shared';
import { ConfiguracoesCondominio, ResultadoItem } from '@kondify/shared/api';
import { descreverErro } from '../fila.js';
import type { Log } from '../log.js';

const { assembleiaItens, assembleias, auditoria, condominios, unidades, votos, votosSecretos } =
  schema;

/** Uma unidade, em milionésimos: a mesma escala das frações e de `votos.peso`. */
const UM = 1_000_000n;
const decimal = (p: bigint) => `${p / UM}.${String(p % UM).padStart(6, '0')}`;

const simOuNao = (opcoes: unknown): opcoes is string[] =>
  Array.isArray(opcoes) &&
  opcoes.includes('sim') &&
  opcoes.includes('nao') &&
  opcoes.every((o) => (OPCOES_VOTO as readonly unknown[]).includes(o));

async function encerrarItem(
  db: BancoDados,
  condominioId: string,
  itemId: string,
  agora: Date,
): Promise<void> {
  await comCondominio(db, { condominioId, usuarioId: null }, async (tx) => {
    const doItem = and(
      eq(assembleiaItens.id, itemId),
      eq(assembleiaItens.condominioId, condominioId),
    );
    const [item] = await tx
      .select()
      .from(assembleiaItens)
      .where(and(doItem, eq(assembleiaItens.status, 'aberto')))
      .for('update');
    if (!item) return;
    // Relido depois do bloqueio: o prazo pode ter sido prorrogado entre a varredura e aqui.
    const [a] = await tx
      .select({ encerraEm: assembleias.encerraEm, config: condominios.configuracoes })
      .from(assembleias)
      .innerJoin(condominios, eq(condominios.id, assembleias.condominioId))
      .where(
        and(
          eq(assembleias.id, item.assembleiaId),
          eq(assembleias.condominioId, condominioId),
          inArray(assembleias.status, ['aberta', 'em_votacao']),
        ),
      );
    const prazo = item.encerraEm ?? a?.encerraEm;
    if (!a || !prazo || prazo > agora) return;

    const linhas = item.secreto
      ? await tx
          .select({ opcao: votosSecretos.opcao, peso: votosSecretos.peso })
          .from(votosSecretos)
          .where(
            and(eq(votosSecretos.itemId, itemId), eq(votosSecretos.condominioId, condominioId)),
          )
      : await tx
          .select({ opcao: votos.opcao, peso: votos.peso })
          .from(votos)
          .where(
            and(
              eq(votos.itemId, itemId),
              eq(votos.condominioId, condominioId),
              isNull(votos.substituidoEm),
            ),
          );
    const opcoes = item.opcoes as string[];
    const apurados = linhas.map((v) => {
      if (v.opcao === null || !opcoes.includes(v.opcao)) throw new Error('voto fora das opções');
      return { opcao: v.opcao, peso: fracaoEmMilionesimos(v.peso) };
    });
    const fracoes = await tx
      .select({ fracao: unidades.fracaoIdeal })
      .from(unidades)
      .where(eq(unidades.condominioId, condominioId));
    const { peso } = ConfiguracoesCondominio.parse(a.config).voto;
    const pesoTotal =
      peso === 'unidade'
        ? BigInt(fracoes.length) * UM
        : fracoes.reduce((s, f) => s + fracaoEmMilionesimos(f.fracao), 0n);
    const r = apurar(
      apurados,
      item.quorum as TipoQuorum,
      pesoTotal,
      item.quorumPersonalizadoPontosBase ?? undefined,
    );
    const resultado = ResultadoItem.parse({
      pesoTotalVotante: decimal(apurados.reduce((s, v) => s + v.peso, 0n)),
      porOpcao: opcoes.map((opcao) => ({
        opcao,
        peso: decimal(r.pesoPorOpcao[opcao] ?? 0n),
        votos: apurados.filter((v) => v.opcao === opcao).length,
      })),
      abstencoes: r.abstencoes,
      quorumAtingido: r.quorumAtingido,
      aprovado: r.aprovado,
    });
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
        opcoes: assembleiaItens.opcoes,
      })
      .from(assembleiaItens)
      .innerJoin(assembleias, eq(assembleias.id, assembleiaItens.assembleiaId))
      .where(
        and(
          eq(assembleiaItens.status, 'aberto'),
          inArray(assembleias.status, ['aberta', 'em_votacao']),
          sql`coalesce(${assembleiaItens.encerraEm}, ${assembleias.encerraEm}) <= ${dataSql(agora)}::timestamptz`,
        ),
      )
      .orderBy(asc(assembleiaItens.id)),
  );
  let ok = true;
  for (const { id, condominioId, opcoes } of vencidos) {
    const dados = { job: 'encerrar-assembleias', condominioId, itemId: id };
    if (!simOuNao(opcoes)) {
      ok = false;
      log.warn(dados, 'item com opções personalizadas não foi encerrado (depende da tarefa A8)');
      continue;
    }
    try {
      await encerrarItem(db, condominioId, id, agora);
    } catch (e) {
      ok = false;
      log.error({ ...dados, erro: descreverErro(e) }, 'falha ao encerrar o item');
    }
  }
  return ok;
}
