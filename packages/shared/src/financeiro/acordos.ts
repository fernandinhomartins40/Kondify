/**
 * Segunda via (PRD §7.4) e acordos de parcelamento (PRD §7.7). Funções puras, em centavos,
 * com datas 'AAAA-MM-DD' no fuso America/Sao_Paulo.
 */
import { ErroDinheiro, centavos, somarCentavos, type Centavos } from '../dinheiro.js';
import {
  competenciaDoDia,
  diasEntre,
  somarMeses,
  vencimentoNaCompetencia,
  type Dia,
} from '../datas.js';
import { calcularEncargos, type Encargos } from './encargos.js';
import { parcelar } from './rateio.js';

export interface RegrasAtraso {
  multaPontosBase: number;
  jurosMensalPontosBase: number;
}

/** Segunda via: valor original + encargos calculados até a nova data de vencimento. */
export function segundaVia(
  cobranca: { valorCentavos: Centavos; vencimento: Dia },
  novoVencimento: Dia,
  regras: RegrasAtraso,
): Encargos {
  if (diasEntre(cobranca.vencimento, novoVencimento) < 0) {
    throw new ErroDinheiro('O novo vencimento não pode ser anterior ao original.');
  }
  return calcularEncargos({ ...cobranca, ...regras, pagamento: novoVencimento });
}

export interface EntradaAcordo extends RegrasAtraso {
  /** Cada cobrança pode trazer as próprias regras (gravadas na emissão); sem elas, valem as gerais. */
  cobrancas: readonly ({ valorCentavos: Centavos; vencimento: Dia } & Partial<RegrasAtraso>)[];
  /** Data em que o acordo é feito (encargos calculados até ela). */
  dataBase: Dia;
  entradaCentavos: Centavos;
  parcelas: number;
  /** Máximo configurado no condomínio (padrão 12). */
  parcelasMaximas: number;
  primeiroVencimento: Dia;
}

export interface ParcelaAcordo {
  numero: number;
  vencimento: Dia;
  valorCentavos: Centavos;
}

export interface SimulacaoAcordo {
  totalAtualizadoCentavos: Centavos;
  entradaCentavos: Centavos;
  parcelas: ParcelaAcordo[];
}

/**
 * Entrada + N parcelas mensais que somam o total atualizado exato (maior resto). A entrada,
 * quando houver, vence no `primeiroVencimento` e as parcelas nos meses seguintes, no mesmo dia.
 */
export function simularAcordo(e: EntradaAcordo): SimulacaoAcordo {
  if (e.cobrancas.length === 0) throw new ErroDinheiro('Selecione ao menos uma cobrança vencida.');
  if (!Number.isInteger(e.parcelas) || e.parcelas < 1 || e.parcelas > e.parcelasMaximas) {
    throw new ErroDinheiro(`O acordo pode ter de 1 a ${e.parcelasMaximas} parcelas.`);
  }
  if (diasEntre(e.dataBase, e.primeiroVencimento) < 0) {
    throw new ErroDinheiro('O primeiro vencimento não pode ser anterior à data do acordo.');
  }
  const total = somarCentavos(
    e.cobrancas.map(
      (c) =>
        calcularEncargos({
          valorCentavos: c.valorCentavos,
          vencimento: c.vencimento,
          multaPontosBase: c.multaPontosBase ?? e.multaPontosBase,
          jurosMensalPontosBase: c.jurosMensalPontosBase ?? e.jurosMensalPontosBase,
          pagamento: e.dataBase,
        }).totalCentavos,
    ),
  );
  centavos(e.entradaCentavos);
  if (e.entradaCentavos < 0 || e.entradaCentavos >= total) {
    throw new ErroDinheiro('A entrada precisa ser menor que o total atualizado.');
  }
  const dia = Number(e.primeiroVencimento.slice(8, 10));
  const competencia = competenciaDoDia(e.primeiroVencimento);
  const deslocamento = e.entradaCentavos > 0 ? 1 : 0;
  const valores = parcelar(total - e.entradaCentavos, e.parcelas);
  return {
    totalAtualizadoCentavos: total,
    entradaCentavos: e.entradaCentavos,
    parcelas: valores.map((valorCentavos, i) => ({
      numero: i + 1,
      vencimento: vencimentoNaCompetencia(somarMeses(competencia, i + deslocamento), dia),
      valorCentavos,
    })),
  };
}

/** Quebra do acordo: alguma parcela em aberto vencida há mais de 30 dias (PRD §7.7). */
export function acordoQuebrado(
  parcelas: readonly { vencimento: Dia; paga: boolean }[],
  hoje: Dia,
): boolean {
  return parcelas.some((p) => !p.paga && diasEntre(p.vencimento, hoje) > 30);
}

/** Saldo que volta a vencido na quebra: soma das parcelas em aberto. */
export function saldoRemanescente(
  parcelas: readonly { valorCentavos: Centavos; paga: boolean }[],
): Centavos {
  return somarCentavos(parcelas.filter((p) => !p.paga).map((p) => p.valorCentavos));
}
