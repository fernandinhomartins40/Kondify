import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Lista, usePaginada } from '../../gestao/painel/comum';
import { Campo, Seletor, Tabela } from '../../ui';
import { AcaoCritica, Cabecalho, Selo, formatarDataHora, useFiltros } from './comum';
import s from './Super.module.css';

type Job = RespostaDe<'superJobs'>['itens'][number];
const SITUACOES = ['morto', 'falhou', 'pendente', 'executando', 'concluido'].map((v) => ({
  valor: v,
  rotulo: {
    morto: 'Falha definitiva',
    falhou: 'Falhou (vai repetir)',
    pendente: 'Pendente',
    executando: 'Executando',
    concluido: 'Concluído',
  }[v]!,
}));

/** Fila sem payload. Reprocessar mantém a marca de envio (D45): nada sai duas vezes. */
export function Jobs() {
  const { valores, definir, query } = useFiltros(['status', 'tipo'] as const);
  const jobs = usePaginada<Job>(['superJobs', query], (cursor, signal) =>
    chamar('superJobs', { signal, query: { ...query, cursor } as never }),
  );
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Jobs" />
      <div className={s.filtros} role="search">
        <Seletor
          rotulo="Situação"
          valor={valores.status || 'morto'}
          opcoes={SITUACOES}
          onValor={(v) => definir({ status: v === 'morto' ? '' : v })}
        />
        <Campo
          rotulo="Tipo (ex.: email.enviar)"
          opcional
          maxLength={60}
          valor={valores.tipo}
          onValor={(v) => definir({ tipo: v.trim() })}
        />
      </div>
      <Lista consulta={jobs}>
        {(itens) => (
          <Tabela
            legenda="Jobs"
            legendaOculta
            linhas={itens}
            chaveLinha={(j) => j.id}
            vazio="Nenhum job com estes filtros."
            colunas={[
              { chave: 'tipo', titulo: 'Tipo', render: (j) => j.tipo },
              { chave: 'st', titulo: 'Situação', render: (j) => <Selo valor={j.status} /> },
              {
                chave: 'tent',
                titulo: 'Tentativas',
                alinhamento: 'direita',
                render: (j) => j.tentativas,
              },
              { chave: 'erro', titulo: 'Último erro', render: (j) => j.ultimoErro ?? '' },
              {
                chave: 'quando',
                titulo: 'Executar em',
                render: (j) => formatarDataHora(j.executarEm),
              },
              {
                chave: 'acao',
                titulo: 'Ação',
                render: (j) =>
                  j.status === 'morto' ? (
                    <AcaoCritica
                      rotulo="Reprocessar"
                      titulo={`Reprocessar ${j.tipo}`}
                      descricao="Volta para a fila com as tentativas zeradas. Envio já iniciado não se repete; operações do Asaas consultam o estado antes."
                      atualizar={['superJobs']}
                      sucesso="Job devolvido à fila."
                      acao={() => chamar('superJobReprocessar', { params: { id: j.id } })}
                    />
                  ) : null,
              },
            ]}
          />
        )}
      </Lista>
    </div>
  );
}
