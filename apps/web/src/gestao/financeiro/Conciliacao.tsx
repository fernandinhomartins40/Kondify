/** Conciliação: importação do extrato OFX e pendências (PRD §7.8, §8.5). */
import { useState } from 'react';
import { OPERACAO, formatarDia, formatarReais } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Campo, Modal, Botao, Seletor, Tabela, ValorEmReais } from '../../ui';
import {
  Acao,
  Acoes,
  Consultar,
  Filtros,
  Pagina,
  Paginada,
  gravar,
  hoje,
  useContas,
  usePode,
  useTodos,
} from './comum';

type Pendencia = RespostaDe<'conciliacaoResolver'>;

const TIPOS: Record<Pendencia['tipo'], string> = {
  valor_divergente: 'Valor diferente do devido',
  evento_sem_cobranca: 'Aviso do banco sem cobrança em aberto',
  extrato_sem_lancamento: 'No extrato, sem lançamento',
  lancamento_sem_extrato: 'Lançado, fora do extrato',
  despesa_sem_anexo: 'Despesa sem anexo',
};
const STATUS: Record<Pendencia['status'], string> = {
  aberta: 'Aberta',
  resolvida: 'Resolvida',
  justificada: 'Justificada',
};

/** Escolhe um lançamento pela data. A API confere a conta e o valor exato. */
function Vincular({ pendencia }: { pendencia: Pendencia }) {
  const [aberto, setAberto] = useState(false);
  const [dia, setDia] = useState(hoje());
  const entrada = (pendencia.valorCentavos ?? 0) > 0;
  const lancamentos = useTodos(
    'lancamentosListar',
    { tipo: entrada ? 'receita' : 'despesa', de: dia, ate: dia },
    aberto && !!dia,
  );
  return (
    <>
      <Botao tamanho="pequeno" variante="secundario" onClick={() => setAberto(true)}>
        Vincular
      </Botao>
      <Modal
        aberto={aberto}
        titulo="Vincular a um lançamento"
        descricao={`${pendencia.descricao}. Se o lançamento não existe, crie antes em ${entrada ? 'Receitas' : 'Despesas'}. Na baixa de uma cobrança, escolha qualquer um dos lançamentos dela.`}
        onFechar={() => setAberto(false)}
      >
        <Campo rotulo="Data do lançamento" type="date" valor={dia} onValor={setDia} />
        <Consultar consulta={lancamentos}>
          {(itens) => (
            <Tabela
              legenda="Lançamentos do dia"
              linhas={itens.filter((l) => !l.estornoDe && !l.estornadoPor)}
              chaveLinha={(l) => l.id}
              vazio="Nenhum lançamento nesse dia."
              colunas={[
                { chave: 'historico', titulo: 'Histórico' },
                {
                  chave: 'valor',
                  titulo: 'Valor',
                  alinhamento: 'direita',
                  render: (l) => <ValorEmReais centavos={l.valorCentavos} />,
                },
                {
                  chave: 'acao',
                  titulo: 'Ação',
                  render: (l) => (
                    <Acao
                      rotulo="Escolher"
                      titulo={`Vincular ${formatarReais(l.valorCentavos)} de ${formatarDia(l.data)}?`}
                      enviar={gravar(
                        'conciliacaoResolver',
                        { id: pendencia.id },
                        { acao: 'vincular_lancamento', lancamentoId: l.id },
                      )}
                      sucesso="Pendência resolvida."
                    />
                  ),
                },
              ]}
            />
          )}
        </Consultar>
      </Modal>
    </>
  );
}

export function Conciliacao() {
  const podeResolver = usePode()(OPERACAO);
  const contas = useContas();
  const [status, setStatus] = useState<string>('aberta');

  return (
    <Pagina
      titulo="Conciliação"
      acoes={
        podeResolver ? (
          <Acao
            rotulo="Importar extrato OFX"
            variante="primario"
            descricao="Baixe o extrato em OFX no site do seu banco. Importar o mesmo período de novo não duplica nada."
            campos={[
              { nome: 'contaFinanceiraId', rotulo: 'Conta', tipo: 'selecao', opcoes: contas },
              { nome: 'arquivoId', rotulo: 'Arquivo OFX', tipo: 'arquivo', aceita: '.ofx' },
            ]}
            enviar={(v) => gravar('conciliacaoOfx')(v)}
            sucesso={(r) =>
              `${r.transacoes} transações novas: ${r.conciliadas} conciliadas. ${r.pendencias} pendências criadas.`
            }
          />
        ) : null
      }
    >
      <Filtros>
        <Seletor
          rotulo="Situação"
          valor={status}
          onValor={setStatus}
          vazio="Todas"
          opcoes={Object.entries(STATUS).map(([valor, rotulo]) => ({ valor, rotulo }))}
        />
      </Filtros>
      <Paginada
        rota="conciliacaoListar"
        query={{ status: (status || undefined) as Pendencia['status'] | undefined }}
      >
        {(itens) => (
          <Tabela
            legenda="Pendências"
            linhas={itens}
            chaveLinha={(p) => p.id}
            vazio="Nenhuma pendência."
            colunas={[
              { chave: 'tipo', titulo: 'Tipo', render: (p) => TIPOS[p.tipo] },
              { chave: 'descricao', titulo: 'Descrição' },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhamento: 'direita',
                render: (p) =>
                  p.valorCentavos === null ? null : (
                    <ValorEmReais centavos={p.valorCentavos} colorir />
                  ),
              },
              {
                chave: 'status',
                titulo: 'Situação',
                render: (p) =>
                  `${STATUS[p.status]}${p.criticidade === 'critica' ? ' (crítica)' : ''}`,
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (p) =>
                  podeResolver && p.status === 'aberta' ? (
                    <Acoes>
                      {p.tipo === 'extrato_sem_lancamento' ? <Vincular pendencia={p} /> : null}
                      <Acao
                        rotulo="Justificar"
                        descricao={
                          p.tipo === 'valor_divergente'
                            ? 'Depois de justificar, a baixa com esta mesma data e este mesmo valor passa a ser aceita.'
                            : p.descricao
                        }
                        campos={[{ nome: 'justificativa', rotulo: 'Justificativa' }]}
                        enviar={gravar('conciliacaoResolver', { id: p.id }, { acao: 'justificar' })}
                        sucesso="Pendência justificada."
                      />
                    </Acoes>
                  ) : null,
              },
            ]}
          />
        )}
      </Paginada>
    </Pagina>
  );
}
