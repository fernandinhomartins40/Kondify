/**
 * Peso do voto e apuração dos itens (PRD §9.3), com `apurar` de @kondify/shared. O worker
 * (apps/worker/src/jobs/assembleias.ts) encerra os itens vencidos com a MESMA regra: mudou aqui,
 * mude lá.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { schema, type Transacao } from '@kondify/db';
import {
  OPCOES_VOTO,
  apurar,
  fracaoEmMilionesimos,
  fracoesSomamUm,
  pesoDaUnidade,
  type PesoVoto,
  type TipoQuorum,
  type VotoApurado,
} from '@kondify/shared';
import { ResultadoItem } from '@kondify/shared/api';
import { falha } from '../http/erros.js';
import {
  VOTO_SECRETO_DESATIVADO,
  prazoDoItem,
  publicar,
  type Assembleia,
  type ItemAssembleia,
  type Resultado,
} from './assembleias.js';
import { lerConfiguracoes } from './financeiroBase.js';

const { assembleiaItens, unidades, votos } = schema;

/** Uma unidade, em milionésimos: a mesma escala das frações e de `votos.peso`. */
const UM = 1_000_000n;
const decimal = (p: bigint) => `${p / UM}.${String(p % UM).padStart(6, '0')}`;

/** Peso gravado em `votos` e `presencas`: a fração da unidade ou 1. */
export const pesoGravado = (fracaoIdeal: string, base: PesoVoto) =>
  base === 'unidade' ? '1.000000' : fracaoIdeal;

const emMilionesimos = (fracaoIdeal: string, base: PesoVoto) =>
  pesoDaUnidade(fracaoIdeal, base) * (base === 'unidade' ? UM : 1n);

export const simOuNao = (opcoes: readonly string[]) =>
  opcoes.includes('sim') &&
  opcoes.includes('nao') &&
  opcoes.every((o) => (OPCOES_VOTO as readonly string[]).includes(o));

/**
 * Opções personalizadas: a mais votada vale como "sim" e as outras como "não". Ou seja, ela
 * precisa atingir o quórum do item sozinha. Empate no primeiro lugar não elege ninguém.
 */
export function apurarOpcoes(
  apurados: readonly VotoApurado[],
  opcoes: readonly string[],
  quorum: TipoQuorum,
  pesoTotal: bigint,
  pontosBase?: number,
): Resultado {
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

/** Pesos de todas as unidades do condomínio: a base das maiorias qualificadas. */
async function pesosDoCondominio(tx: Transacao, condominioId: string) {
  const { peso } = (await lerConfiguracoes(tx, condominioId)).voto;
  const linhas = await tx
    .select({ id: unidades.id, fracao: unidades.fracaoIdeal })
    .from(unidades)
    .where(eq(unidades.condominioId, condominioId));
  return { peso, linhas };
}

/** Sem unidades, ou com frações que não somam 1, o quórum sairia errado. */
export async function exigirPesosValidos(tx: Transacao, condominioId: string) {
  const { peso, linhas } = await pesosDoCondominio(tx, condominioId);
  if (!linhas.length) throw falha('quorum_invalido', 'Cadastre as unidades antes da assembleia.');
  if (peso === 'fracao' && !fracoesSomamUm(linhas.map((l) => l.fracao)))
    throw falha(
      'fracoes_invalidas',
      'A soma das frações ideais precisa ser 1,000000 para votar por fração.',
    );
  return { peso, linhas };
}

/** Apura e fecha o item, que já precisa estar travado e aberto. */
export async function encerrarItem(
  tx: Transacao,
  a: Assembleia,
  item: ItemAssembleia,
  agora: Date,
): Promise<Resultado> {
  if (item.secreto) throw falha('nao_implementado', VOTO_SECRETO_DESATIVADO);
  // O prazo foi divulgado: encerrar antes tiraria o voto de quem confiou nele.
  if ((item.encerraEm || a.encerraEm) && agora < prazoDoItem(a, item))
    throw falha(
      'estado_invalido',
      `A votação de "${item.titulo}" tem prazo divulgado e só pode ser encerrada depois dele.`,
    );
  const { peso, linhas } = await exigirPesosValidos(tx, a.condominioId);
  const pesos = new Map(linhas.map((l) => [l.id, emMilionesimos(l.fracao, peso)]));
  const opcoes = item.opcoes as string[];
  const vigentes = await tx
    .select({ unidadeId: votos.unidadeId, opcao: votos.opcao, peso: votos.peso })
    .from(votos)
    .where(and(eq(votos.itemId, item.id), isNull(votos.substituidoEm)));
  const apurados = vigentes.map((v) => {
    if (v.opcao === null || !opcoes.includes(v.opcao)) throw new Error('voto fora das opções');
    const gravado = fracaoEmMilionesimos(v.peso);
    if (gravado !== pesos.get(v.unidadeId))
      throw falha(
        'quorum_invalido',
        'As frações ou a regra de peso mudaram durante a votação. Volte aos valores anteriores para apurar.',
      );
    return { opcao: v.opcao, peso: gravado };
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
    .where(eq(assembleiaItens.id, item.id));
  await publicar(tx, a, 'item', item.id);
  return resultado;
}
