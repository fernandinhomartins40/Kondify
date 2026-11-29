import { useId, type ReactNode } from 'react';
import s from './Cartao.module.css';

/** Superfície de conteúdo. Com título vira uma `section` rotulada pelo próprio título. */
export function Cartao({
  titulo,
  acoes,
  children,
  className,
}: {
  titulo?: ReactNode;
  acoes?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section
      className={[s.cartao, className ?? ''].join(' ').trim()}
      aria-labelledby={titulo ? id : undefined}
    >
      {titulo || acoes ? (
        <div className={s.cabeca}>
          {titulo ? (
            <h2 id={id} className={s.titulo}>
              {titulo}
            </h2>
          ) : (
            <span />
          )}
          {acoes ? <div className={s.acoes}>{acoes}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
