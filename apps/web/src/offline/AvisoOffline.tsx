import { Icone } from '../ui';
import { useOnline } from './useOnline';
import s from './AvisoOffline.module.css';

export const TEXTO_OFFLINE =
  'Você está sem internet. O que aparece pode estar desatualizado e as ações voltam quando a conexão voltar.';

/** Faixa no topo enquanto o aparelho está sem rede. Nada é gravado offline (o servidor decide). */
export function AvisoOffline() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className={s.faixa} role="status">
      <Icone nome="offline" tamanho={18} />
      <span>{TEXTO_OFFLINE}</span>
    </div>
  );
}
