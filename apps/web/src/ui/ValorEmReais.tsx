import { formatarReais } from '@kondify/shared';
import s from './ValorEmReais.module.css';

/**
 * Valor em reais a partir de centavos inteiros (PRD §2.3), sempre por `formatarReais`.
 * `colorir`: verde para entrada, vermelho para saída (extrato e transparência).
 */
export function ValorEmReais({
  centavos,
  colorir = false,
  sinal = false,
}: {
  centavos: number;
  colorir?: boolean;
  /** Mostra "+" nos positivos. */
  sinal?: boolean;
}) {
  const texto = formatarReais(centavos);
  const classe = [
    s.valor,
    colorir && centavos > 0 ? s.positivo : '',
    colorir && centavos < 0 ? s.negativo : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={classe} data-valor={centavos}>
      {sinal && centavos > 0 ? '+' : ''}
      {texto}
    </span>
  );
}
