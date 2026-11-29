/**
 * Encargos de atraso (PRD §7.3), no fuso America/Sao_Paulo (datas 'AAAA-MM-DD'):
 * - vencimento em fim de semana ou feriado: pagamento até o próximo dia útil sem encargos;
 * - multa única, limitada a 2% (o valor maior é recusado);
 * - juros simples pro rata die: (taxa mensal / 30) por dia corrido desde o vencimento;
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
}

export interface Encargos {
  emAtraso: boolean;
  diasAtraso: number;
  multaCentavos: Centavos;
  jurosCentavos: Centavos;
  totalCentavos: Centavos;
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
  const limiteSemEncargos = proximoDiaUtil(e.vencimento);
  if (diasEntre(limiteSemEncargos, e.pagamento) <= 0) {
    return {
      emAtraso: false,
      diasAtraso: 0,
      multaCentavos: 0,
      jurosCentavos: 0,
      totalCentavos: e.valorCentavos,
    };
  }
  const dias = diasEntre(e.vencimento, e.pagamento);
  const valor = BigInt(e.valorCentavos);
  const multa = Number(dividirMeioPar(valor * BigInt(e.multaPontosBase), 10_000n));
  const juros = Number(
    dividirMeioPar(valor * BigInt(e.jurosMensalPontosBase) * BigInt(dias), 10_000n * 30n),
  );
  return {
    emAtraso: true,
    diasAtraso: dias,
    multaCentavos: multa,
    jurosCentavos: juros,
    totalCentavos: e.valorCentavos + multa + juros,
  };
}
