import { useLocation } from 'react-router-dom';
import { Aviso, Cartao } from '../ui';
import type { Area } from './areas';
import { ConteudoNaoEncontrado } from '../telas/publicas';

/**
 * Página provisória de cada seção das áreas (o conteúdo é das tarefas da Onda 2, que
 * registram as rotas próprias antes desta).
 */
export function Secao({ area }: { area: Area }) {
  const { pathname } = useLocation();
  const caminho = pathname.replace(/\/+$/, '') || '/';
  const item = area.itens.find((i) => i.para === caminho);
  if (!item) return <ConteudoNaoEncontrado />;
  return (
    <>
      <h1>{item.rotulo}</h1>
      <Aviso tipo="info">
        <p>Esta parte do Kondify está em construção e chega nas próximas atualizações.</p>
      </Aviso>
      {item.secoes ? (
        <Cartao titulo="O que vai estar aqui">
          <ul>
            {item.secoes.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </Cartao>
      ) : null}
    </>
  );
}
