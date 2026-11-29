/**
 * Encargos de atraso (PRD §7.3), no fuso America/Sao_Paulo (datas 'AAAA-MM-DD'):
 * - vencimento em fim de semana ou feriado: pagamento até o próximo dia útil sem encargos;
 * - multa única, limitada a 2% (o valor maior é recusado);
 * - juros simples pro rata die: (taxa mensal / 30) por dia corrido desde o vencimento;
 * - correção monetária opcional: percentual acumulado do índice informado pelo síndico
 *   (sem integração externa na 1.0), aplicado ao principal antes de multa e juros;
 * - desconto de pontualidade opcional: só para pagamento sem atraso;
 * - arredondamento half-even em centavos.
 */
import { MULTA_MAXIMA_PONTOS_BASE } from '../dominio.js';
import { centavos, dividirMeioPar, ErroDinheiro, type Centavos } from '../dinheiro.js';
import { diasEntre, type Dia } from '../datas.js';
import { proximoDiaUtil } from '../feriados/feriados.js';

export interface EntradaEncargos {
  valorCentavos: Centavos;
  vencimento: Dia;
  pagamento: Dia;
  /** Multa em pontos-base (2% = 200, máximo legal). */
  multaPontosBase: number;
  /** Juros de mora mensais em pontos-base (1% = 100). */
  jurosMensalPontosBase: number;
  /** Correção monetária acumulada no período, em pontos-base (pode ser negativa; padrão 0). */
  correcaoPontosBase?: number;
  /** Desconto de pontualidade em pontos-base (padrão 0). */
  descontoPontualidadePontosBase?: number;
}

export interface Encargos {
  emAtraso: boolean;
  diasAtraso: number;
  multaCentavos: Centavos;
  jurosCentavos: Centavos;
  correcaoCentavos: Centavos;
  descontoCentavos: Centavos;
  totalCentavos: Centavos;
}

function pontosBase(v: number | undefined, nome: string, min: number): number {
  const n = v ?? 0;
  if (!Number.isInteger(n) || n < min || n > 10_000) throw new ErroDinheiro(`${nome} inválido.`);
  return n;
}

export function calcularEncargos(e: EntradaEncargos): Encargos {
  centavos(e.valorCentavos);
  if (e.valorCentavos < 0) throw new ErroDinheiro('Valor da cobrança negativo.');
  if (
    !Number.isInteger(e.multaPontosBase) ||
    e.multaPontosBase < 0 ||
    e.multaPontosBase > MULTA_MAXIMA_PONTOS_BASE
  ) {
    throw new ErroDinheiro('A multa precisa estar entre 0% e 2%.');
  }
  if (!Number.isInteger(e.jurosMensalPontosBase) || e.jurosMensalPontosBase < 0) {
    throw new ErroDinheiro('Taxa de juros inválida.');
  }
  const correcaoPb = pontosBase(e.correcaoPontosBase, 'Índice de correção', -10_000);
  const descontoPb = pontosBase(e.descontoPontualidadePontosBase, 'Desconto de pontualidade', 0);
  const limiteSemEncargos = proximoDiaUtil(e.vencimento);
  if (diasEntre(limiteSemEncargos, e.pagamento) <= 0) {
    const desconto = Number(dividirMeioPar(BigInt(e.valorCentavos) * BigInt(descontoPb), 10_000n));
    return {
      emAtraso: false,
      diasAtraso: 0,
      multaCentavos: 0,
      jurosCentavos: 0,
      correcaoCentavos: 0,
      descontoCentavos: desconto,
      totalCentavos: e.valorCentavos - desconto,
    };
  }
  const dias = diasEntre(e.vencimento, e.pagamento);
  const correcao = Number(dividirMeioPar(BigInt(e.valorCentavos) * BigInt(correcaoPb), 10_000n));
  const valor = BigInt(e.valorCentavos + correcao);
  const multa = Number(dividirMeioPar(valor * BigInt(e.multaPontosBase), 10_000n));
  const juros = Number(
    dividirMeioPar(valor * BigInt(e.jurosMensalPontosBase) * BigInt(dias), 10_000n * 30n),
  );
  return {
    emAtraso: true,
    diasAtraso: dias,
    multaCentavos: multa,
    jurosCentavos: juros,
    correcaoCentavos: correcao,
    descontoCentavos: 0,
    totalCentavos: e.valorCentavos + correcao + multa + juros,
  };
}
