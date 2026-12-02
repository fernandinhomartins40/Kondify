import { useState } from 'react';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Lista, usePaginada } from '../../gestao/painel/comum';
import { Botao, Campo, Tabela } from '../../ui';
import { Cabecalho, baixarCsv, formatarDataHora, rotuloAcao, useFiltros } from './comum';
import s from './Super.module.css';

type Registro = RespostaDe<'superAuditoria'>['itens'][number];

/** Só o que é da plataforma: a auditoria de um condomínio exige o acesso de suporte. */
export function Auditoria() {
  const { valores, definir, query } = useFiltros(['entidade', 'de', 'ate'] as const);
  const [baixando, setBaixando] = useState(false);
  const lista = usePaginada<Registro>(['superAuditoria', query], (cursor, signal) =>
    chamar('superAuditoria', { signal, query: { ...query, cursor } as never }),
  );
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Auditoria da plataforma">
        <Botao
          variante="secundario"
          tamanho="pequeno"
          carregando={baixando}
          onClick={async () => {
            setBaixando(true);
            try {
              baixarCsv(await chamar('superAuditoriaCsv', { query: query as never }));
            } finally {
              setBaixando(false);
            }
          }}
        >
          Exportar CSV
        </Botao>
      </Cabecalho>
      <div className={s.filtros} role="search">
        <Campo
          rotulo="Entidade (ex.: condominio)"
          opcional
          maxLength={60}
          valor={valores.entidade}
          onValor={(v) => definir({ entidade: v.trim() })}
        />
        <Campo
          rotulo="De"
          type="date"
          opcional
          valor={valores.de}
          onValor={(v) => definir({ de: v })}
        />
        <Campo
          rotulo="Até"
          type="date"
          opcional
          valor={valores.ate}
          onValor={(v) => definir({ ate: v })}
        />
      </div>
      <Lista consulta={lista}>
        {(itens) => (
          <Tabela
            legenda="Auditoria"
            legendaOculta
            linhas={itens}
            chaveLinha={(r) => r.id}
            vazio="Nenhum registro."
            colunas={[
              { chave: 'em', titulo: 'Quando', render: (r) => formatarDataHora(r.em) },
              { chave: 'quem', titulo: 'Quem', render: (r) => r.usuarioNome ?? 'Sistema' },
              { chave: 'acao', titulo: 'Ação', render: (r) => rotuloAcao(r.acao) },
              { chave: 'ent', titulo: 'Entidade', render: (r) => r.entidade },
              {
                chave: 'det',
                titulo: 'Detalhe',
                render: (r) =>
                  r.depois ? <span className={s.codigo}>{JSON.stringify(r.depois)}</span> : '',
              },
            ]}
          />
        )}
      </Lista>
    </div>
  );
}
