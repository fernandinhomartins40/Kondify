import { useState } from 'react';
import { formatarReais } from '@kondify/shared';
import s from '../Landing.module.css';

/** Premissas do visitante; não calcula preços, cobranças ou saldos reais. */
function centavos(valor: string): number | null {
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(valor)) return null;
  const [inteiro, decimal = ''] = valor.replace(',', '.').split('.');
  return Number(inteiro) * 100 + Number(decimal.padEnd(2, '0'));
}

export function CalculadoraEconomia() {
  const [atual, setAtual] = useState('10000');
  const [estimado, setEstimado] = useState('');
  const custoAtual = centavos(atual);
  const custoEstimado = centavos(estimado);
  const diferenca =
    custoAtual !== null && custoEstimado !== null ? custoAtual - custoEstimado : null;
  return (
    <details id="economia" className={s.calculadora}>
      <summary>
        Quanto pode voltar para o seu condomínio?<span>Simular economia</span>
      </summary>
      <div className={s.conteudoCalculadora}>
        <p>Compare o custo da administradora com a sua estimativa para a autogestão.</p>
        <div className={s.camposCalculadora}>
          <label htmlFor="custo-atual">
            Administradora por mês (R$)
            <input
              id="custo-atual"
              inputMode="decimal"
              type="text"
              maxLength={10}
              value={atual}
              onChange={(e) => setAtual(e.target.value)}
            />
          </label>
          <label htmlFor="custo-estimado">
            Autogestão estimada por mês (R$)
            <input
              id="custo-estimado"
              inputMode="decimal"
              type="text"
              maxLength={10}
              placeholder="Informe sua estimativa"
              value={estimado}
              onChange={(e) => setEstimado(e.target.value)}
              aria-describedby="premissas-economia"
            />
          </label>
        </div>
        <p id="premissas-economia" className={s.notaCalculadora}>
          Inclua plataforma, contador e os demais serviços na estimativa. Os valores são informados
          por você e não representam uma proposta do Kondify.
        </p>
        <div aria-live="polite" aria-atomic="true" className={s.resultadoCalculadora}>
          {diferenca === null ? (
            <p>
              Preencha os dois custos com valores positivos ou zero, usando até duas casas decimais.
            </p>
          ) : diferenca > 0 ? (
            <p>
              Economia estimada de <strong>{formatarReais(diferenca)}</strong> por mês.
              <span>{formatarReais(diferenca * 12)} em um ano, mantendo os mesmos custos.</span>
            </p>
          ) : (
            <p>
              Com os valores informados, não há economia estimada. Compare também o tempo de gestão
              e os serviços incluídos.
            </p>
          )}
        </div>
      </div>
    </details>
  );
}
