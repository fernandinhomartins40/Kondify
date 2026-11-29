import s from './Carregando.module.css';

/** Indicador de carregamento anunciado a leitores de tela. */
export function Carregando({
  texto = 'Carregando…',
  telaCheia = false,
}: {
  texto?: string;
  telaCheia?: boolean;
}) {
  return (
    <div className={[s.carregando, telaCheia ? s.telaCheia : ''].join(' ')} role="status">
      <span className={s.giro} aria-hidden="true" />
      <span>{texto}</span>
    </div>
  );
}
