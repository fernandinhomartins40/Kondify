import { chamar } from '../../api/cliente';
import { Conteudo, useConsulta } from '../../gestao/painel/comum';
import { Botao } from '../../ui';
import { Cabecalho, Selo, formatarDataHora } from './comum';
import s from './Super.module.css';

/** Saúde por parte: situação, hora da leitura e o que fazer. Sem comandos, logs brutos ou Docker. */
export function Saude() {
  const d = useConsulta(['superSaude'], (signal) => chamar('superSaude', { signal }));
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Saúde do sistema">
        <Botao
          tamanho="pequeno"
          variante="secundario"
          carregando={d.isFetching}
          onClick={() => void d.refetch()}
        >
          Atualizar
        </Botao>
      </Cabecalho>
      <Conteudo consulta={d}>
        {(x) => (
          <ul className={s.lista}>
            {x.itens.map((i) => (
              <li key={i.chave} className={s.item}>
                <div>
                  <strong>{i.nome}</strong> <Selo valor={i.situacao} />
                  <p>{i.detalhe}</p>
                  {i.acao ? <p className={s.suave}>O que fazer: {i.acao}</p> : null}
                </div>
                <span className={s.suave}>Lido em {formatarDataHora(i.lidoEm)}</span>
              </li>
            ))}
          </ul>
        )}
      </Conteudo>
    </div>
  );
}
