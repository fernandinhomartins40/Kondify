import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Marca } from '../../app/Marca';
import { AvisoOffline } from '../../offline/AvisoOffline';
import s from './Conta.module.css';

/** Moldura das telas de conta: marca e um cartão central. */
export function LayoutConta({
  titulo,
  subtitulo,
  largo = false,
  children,
}: {
  titulo: string;
  subtitulo?: ReactNode;
  largo?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <AvisoOffline />
      <div className={s.fundo}>
        <div className={s.marca}>
          <Marca />
        </div>
        <main id="conteudo" className={[s.cartao, largo ? s.largo : ''].join(' ')}>
          <h1>{titulo}</h1>
          {subtitulo ? <p className={s.subtitulo}>{subtitulo}</p> : null}
          {children}
        </main>
        <footer className={s.rodape}>
          <Link to="/privacidade">Privacidade</Link>
          <Link to="/termos">Termos de uso</Link>
        </footer>
      </div>
    </>
  );
}
