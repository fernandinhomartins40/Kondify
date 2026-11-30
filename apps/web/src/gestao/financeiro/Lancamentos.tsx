/** Receitas e despesas: lançamentos, anexos e estornos (PRD §2.4, §5.2). */
import { useState } from 'react';
import { OPERACAO, formatarDia } from '@kondify/shared';
import { Campo, Tabela, ValorEmReais } from '../../ui';
import {
  Acao,
  Acoes,
  Baixar,
  Filtros,
  Pagina,
  Paginada,
  gravar,
  hoje,
  useContas,
  useFornecedores,
  usePlanos,
  usePode,
  type CampoForm,
} from './comum';

export function Lancamentos({ tipo }: { tipo: 'receita' | 'despesa' }) {
  const podeLancar = usePode()(OPERACAO);
  const contas = useContas();
  const planos = usePlanos(tipo);
  const fornecedores = useFornecedores();
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const despesa = tipo === 'despesa';
  const soDespesa: CampoForm[] = [
    {
      nome: 'fornecedorId',
      rotulo: 'Fornecedor',
      tipo: 'selecao',
      opcoes: fornecedores,
      opcional: true,
    },
    {
      nome: 'anexoPublico',
      rotulo: 'Mostrar o anexo aos moradores na transparência',
      tipo: 'marcacao',
    },
  ];
  return (
    <Pagina
      titulo={despesa ? 'Despesas' : 'Receitas'}
      acoes={
        podeLancar ? (
          <Acao
            rotulo={despesa ? 'Lançar despesa' : 'Lançar receita'}
            variante="primario"
            descricao="O lançamento não pode ser editado nem apagado. Para corrigir, faça um estorno e lance de novo."
            campos={[
              { nome: 'data', rotulo: 'Data', tipo: 'dia', inicial: hoje() },
              { nome: 'valorCentavos', rotulo: 'Valor', tipo: 'dinheiro' },
              { nome: 'contaFinanceiraId', rotulo: 'Conta', tipo: 'selecao', opcoes: contas },
              {
                nome: 'planoContaId',
                rotulo: 'Conta do plano',
                tipo: 'selecao',
                opcoes: planos,
              },
              { nome: 'historico', rotulo: 'Histórico' },
              {
                nome: 'documentoArquivoId',
                rotulo: 'Nota ou comprovante',
                tipo: 'arquivo',
                opcional: true,
              },
              ...(despesa ? soDespesa : []),
            ]}
            enviar={gravar('lancamentoCriar', undefined, { tipo })}
            sucesso="Lançamento feito."
          />
        ) : null
      }
    >
      <Filtros>
        <Campo rotulo="De" type="date" valor={de} onValor={setDe} opcional />
        <Campo rotulo="Até" type="date" valor={ate} onValor={setAte} opcional />
      </Filtros>
      <Paginada
        rota="lancamentosListar"
        query={{ tipo, de: de || undefined, ate: ate || undefined }}
      >
        {(itens) => (
          <Tabela
            legenda={despesa ? 'Despesas' : 'Receitas'}
            linhas={itens}
            chaveLinha={(l) => l.id}
            vazio="Nenhum lançamento no período."
            colunas={[
              { chave: 'data', titulo: 'Data', render: (l) => formatarDia(l.data) },
              { chave: 'planoContaNome', titulo: 'Conta do plano' },
              { chave: 'historico', titulo: 'Histórico' },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhamento: 'direita',
                render: (l) => <ValorEmReais centavos={l.valorCentavos} />,
              },
              {
                chave: 'situacao',
                titulo: 'Situação',
                render: (l) => (l.estornoDe ? 'Estorno' : l.estornadoPor ? 'Estornado' : 'Ativo'),
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (l) => (
                  <Acoes>
                    {l.documento ? (
                      <Baixar
                        rota="arquivoBaixar"
                        params={{ id: l.documento.id }}
                        nome={l.documento.nome}
                      >
                        Anexo
                      </Baixar>
                    ) : null}
                    {podeLancar && !l.estornoDe && !l.estornadoPor ? (
                      <Acao
                        rotulo="Estornar"
                        variante="perigo"
                        descricao="Cria um lançamento oposto com a data de hoje. Se for a baixa de uma cobrança, todos os lançamentos dela são estornados e a cobrança volta a ficar em aberto."
                        campos={[{ nome: 'justificativa', rotulo: 'Justificativa' }]}
                        enviar={gravar('lancamentoEstornar', { id: l.id })}
                        sucesso="Lançamento estornado."
                      />
                    ) : null}
                  </Acoes>
                ),
              },
            ]}
          />
        )}
      </Paginada>
    </Pagina>
  );
}
