import { GESTAO } from '@kondify/shared';
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { BotaoLink, Tabela } from '../../ui';
import { Lista, formatarDataHora, usePaginada, usePode } from '../painel/comum';
import s from '../painel/Comum.module.css';
import { ROTULO_STATUS, type Assembleia } from './rotulos';

/** /gestao/assembleias */
export function Assembleias() {
  const podeEditar = usePode(GESTAO);
  const lista = usePaginada<Assembleia>(['assembleias'], (cursor, signal) =>
    chamar('assembleiasListar', { signal, query: { cursor, limite: 50 } }),
  );
  return (
    <div className={s.pilha}>
      <h1>Assembleias</h1>
      {podeEditar ? (
        <p>
          <BotaoLink to="/gestao/assembleias/nova">Nova assembleia</BotaoLink>
        </p>
      ) : null}
      <Lista consulta={lista}>
        {(itens) => (
          <Tabela
            legenda="Assembleias"
            legendaOculta
            linhas={itens}
            chaveLinha={(a) => a.id}
            vazio="Nenhuma assembleia ainda."
            colunas={[
              {
                chave: 'titulo',
                titulo: 'Assembleia',
                render: (a) => (
                  <Link to={`/gestao/assembleias/${a.id}`}>
                    {a.tipo}: {a.titulo}
                  </Link>
                ),
              },
              { chave: 'dataHora', titulo: 'Início', render: (a) => formatarDataHora(a.dataHora) },
              { chave: 'status', titulo: 'Situação', render: (a) => ROTULO_STATUS[a.status] },
            ]}
          />
        )}
      </Lista>
    </div>
  );
}
