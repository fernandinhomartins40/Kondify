/** Unidades com crédito cedido e repasses da garantidora (PRD §7.10). */
import { GESTAO, OPERACAO, formatarDia } from '@kondify/shared';
import { Tabela } from '../../ui';
import {
  Acao,
  Acoes,
  Consultar,
  Pagina,
  gravar,
  hoje,
  mesAtual,
  useContas,
  useDados,
  usePode,
  useUnidades,
} from './comum';

export function Garantidora() {
  const pode = usePode();
  const consulta = useDados('garantidoraListar');
  const unidades = useUnidades();
  const contas = useContas();
  const fim = { nome: 'fim', rotulo: 'Fim', tipo: 'dia' as const };
  return (
    <Pagina
      titulo="Garantidora"
      acoes={
        pode(GESTAO) ? (
          <Acao
            rotulo="Marcar unidade cedida"
            variante="primario"
            descricao="As cobranças emitidas com vencimento no período ficam com a garantidora. As que já foram emitidas não mudam."
            campos={[
              { nome: 'unidadeId', rotulo: 'Unidade', tipo: 'selecao', opcoes: unidades },
              { nome: 'garantidora', rotulo: 'Nome da garantidora' },
              { nome: 'inicio', rotulo: 'Início', tipo: 'dia', inicial: hoje() },
              { ...fim, opcional: true },
            ]}
            enviar={gravar('garantidoraCriar')}
            sucesso="Unidade marcada como cedida."
          />
        ) : null
      }
    >
      <Consultar consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda="Unidades cedidas"
            linhas={itens}
            chaveLinha={(g) => g.id}
            vazio="Nenhuma unidade cedida."
            colunas={[
              { chave: 'unidadeRotulo', titulo: 'Unidade' },
              { chave: 'garantidora', titulo: 'Garantidora' },
              { chave: 'inicio', titulo: 'Início', render: (g) => formatarDia(g.inicio) },
              {
                chave: 'fim',
                titulo: 'Fim',
                render: (g) => (g.fim ? formatarDia(g.fim) : 'Sem data'),
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (g) => (
                  <Acoes>
                    {pode(OPERACAO) ? (
                      <Acao
                        rotulo="Lançar repasse"
                        titulo={`Repasse: ${g.unidadeRotulo}`}
                        descricao="Registra como receita um valor que já caiu na conta do condomínio."
                        campos={[
                          {
                            nome: 'competencia',
                            rotulo: 'Competência',
                            tipo: 'mes',
                            inicial: mesAtual(),
                          },
                          { nome: 'valorCentavos', rotulo: 'Valor', tipo: 'dinheiro' },
                          {
                            nome: 'contaFinanceiraId',
                            rotulo: 'Conta',
                            tipo: 'selecao',
                            opcoes: contas,
                          },
                          { nome: 'data', rotulo: 'Data', tipo: 'dia', inicial: hoje() },
                        ]}
                        enviar={gravar('garantidoraRepasse', undefined, { garantidoraId: g.id })}
                        sucesso="Repasse lançado."
                      />
                    ) : null}
                    {pode(GESTAO) && (!g.fim || g.fim > hoje()) ? (
                      <Acao
                        rotulo="Encerrar"
                        campos={[{ ...fim, inicial: hoje() }]}
                        enviar={gravar('garantidoraEncerrar', { id: g.id })}
                        sucesso="Cessão encerrada."
                      />
                    ) : null}
                  </Acoes>
                ),
              },
            ]}
          />
        )}
      </Consultar>
    </Pagina>
  );
}
