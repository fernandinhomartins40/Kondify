/**
 * Voto e quórum da assembleia (PRD §9.3). Pesos em BigInt: fração ideal em milionésimos ou
 * 1 por unidade. A apuração considera só o último voto de cada unidade (quem chama já filtra).
 */
import type { SubtipoMorador } from '../dominio.js';
import { fracaoEmMilionesimos } from '../financeiro/rateio.js';

export type TipoQuorum =
  | 'maioria_simples'
  | 'maioria_absoluta'
  | 'dois_tercos'
  | 'unanimidade'
  | 'personalizado';
export type PesoVoto = 'fracao' | 'unidade';

export interface Elegibilidade {
  subtipo: SubtipoMorador | null;
  /** Procuração válida para a unidade nesta assembleia. */
  temProcuracao: boolean;
  inadimplente: boolean;
  bloquearInadimplente: boolean;
}

export type MotivoBloqueio = 'inquilino_sem_procuracao' | 'inadimplente' | 'sem_vinculo';

/** Quem vota: proprietário ou procurador; inquilino só com procuração; inadimplente bloqueado se configurado. */
export function motivoBloqueioVoto(e: Elegibilidade): MotivoBloqueio | null {
  if (e.inadimplente && e.bloquearInadimplente) return 'inadimplente';
  if (e.temProcuracao || e.subtipo === 'proprietario') return null;
  return e.subtipo === 'inquilino' ? 'inquilino_sem_procuracao' : 'sem_vinculo';
}

/** O procurador ainda pode receber outra procuração? (limite configurável) */
export function podeReceberProcuracao(procuracoesAtuais: number, limite: number): boolean {
  return procuracoesAtuais < limite;
}

export function pesoDaUnidade(fracaoIdeal: string, base: PesoVoto): bigint {
  return base === 'unidade' ? 1n : fracaoEmMilionesimos(fracaoIdeal);
}

export interface VotoApurado {
  peso: bigint;
  /** 'abstencao' não conta como sim nem como não. */
  opcao: string;
}

export interface ResultadoQuorum {
  pesoPorOpcao: Record<string, bigint>;
  votos: number;
  abstencoes: number;
  quorumAtingido: boolean;
  aprovado: boolean;
}

/**
 * Apura um item de sim/não. `pesoTotal` é a soma dos pesos de todas as unidades do condomínio
 * (base das maiorias qualificadas). `pontosBase` só para `personalizado` (6667 = 66,67%).
 */
export function apurar(
  votos: readonly VotoApurado[],
  tipo: TipoQuorum,
  pesoTotal: bigint,
  pontosBase?: number,
): ResultadoQuorum {
  if (pesoTotal <= 0n) throw new RangeError('Peso total do condomínio inválido.');
  const pesoPorOpcao: Record<string, bigint> = {};
  let abstencoes = 0;
  for (const v of votos) {
    if (v.opcao === 'abstencao') abstencoes++;
    pesoPorOpcao[v.opcao] = (pesoPorOpcao[v.opcao] ?? 0n) + v.peso;
  }
  const sim = pesoPorOpcao.sim ?? 0n;
  const nao = pesoPorOpcao.nao ?? 0n;
  let quorumAtingido: boolean;
  switch (tipo) {
    case 'maioria_simples':
      quorumAtingido = votos.length > abstencoes;
      break;
    case 'maioria_absoluta':
      quorumAtingido = sim * 2n > pesoTotal;
      break;
    case 'dois_tercos':
      quorumAtingido = sim * 3n >= pesoTotal * 2n;
      break;
    case 'unanimidade':
      quorumAtingido = sim === pesoTotal;
      break;
    case 'personalizado':
      if (
        pontosBase === undefined ||
        !Number.isInteger(pontosBase) ||
        pontosBase < 1 ||
        pontosBase > 10_000
      ) {
        throw new RangeError('Quórum personalizado inválido.');
      }
      quorumAtingido = sim * 10_000n >= pesoTotal * BigInt(pontosBase);
      break;
  }
  // Nas maiorias sobre o total, sim > não já decorre do quórum; no personalizado baixo, não.
  const aprovado = quorumAtingido && sim > nao;
  return { pesoPorOpcao, votos: votos.length, abstencoes, quorumAtingido, aprovado };
}
