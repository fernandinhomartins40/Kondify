import { SUBTIPOS_MORADOR, type PapelCondominio, type SubtipoMorador } from '@kondify/shared';
import { ROTULO_PAPEL } from '../../app/rotulos';
import { Seletor } from '../../ui';

/** O papel de síndico só muda pela troca de síndico. */
export const PAPEIS_EDITAVEIS = (Object.keys(ROTULO_PAPEL) as PapelCondominio[]).filter(
  (p) => p !== 'sindico',
);

export const ROTULO_SUBTIPO: Record<SubtipoMorador, string> = {
  proprietario: 'Proprietário',
  inquilino: 'Inquilino',
};

export function SeletorSubtipo({
  valor,
  onValor,
  erro,
}: {
  valor: string;
  onValor: (v: string) => void;
  erro?: string;
}) {
  return (
    <Seletor
      rotulo="Tipo de morador"
      valor={valor}
      onValor={onValor}
      erro={erro}
      opcoes={SUBTIPOS_MORADOR.map((t) => ({ valor: t, rotulo: ROTULO_SUBTIPO[t] }))}
    />
  );
}
