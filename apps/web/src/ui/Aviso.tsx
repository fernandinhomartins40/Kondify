import type { ReactNode } from 'react';
import { Icone, type NomeIcone } from './Icone';
import s from './Aviso.module.css';

export type TipoAviso = 'info' | 'sucesso' | 'alerta' | 'erro';

const ICONES: Record<TipoAviso, NomeIcone> = {
  info: 'info',
  sucesso: 'check',
  alerta: 'alerta',
  erro: 'erro',
};

/** Mensagem em bloco. Erro e alerta são anunciados na hora (role="alert"); o resto, status. */
export function Aviso({
  tipo = 'info',
  titulo,
  children,
}: {
  tipo?: TipoAviso;
  titulo?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      className={[s.aviso, s[tipo]].join(' ')}
      role={tipo === 'erro' || tipo === 'alerta' ? 'alert' : 'status'}
    >
      <span className={s.icone}>
        <Icone nome={ICONES[tipo]} />
      </span>
      <div className={s.conteudo}>
        {titulo ? <div className={s.titulo}>{titulo}</div> : null}
        {children}
      </div>
    </div>
  );
}
