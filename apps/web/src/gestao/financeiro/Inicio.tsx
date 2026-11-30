/** Início do financeiro: atalhos e saldos das contas. */
import { Link } from 'react-router-dom';
import { GESTAO } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Cartao, Tabela, ValorEmReais } from '../../ui';
import { Acao, Consultar, gravar, useDados, usePode, type CampoForm } from './comum';
import s from './financeiro.module.css';

type Conta = RespostaDe<'contasFinanceirasListar'>['itens'][number];

export const SECOES: readonly [caminho: string, rotulo: string][] = [
  ['cobrancas', 'Cobranças'],
  ['rateios', 'Rateios'],
  ['receitas', 'Receitas'],
  ['despesas', 'Despesas'],
  ['contas-a-pagar', 'Contas a pagar'],
  ['inadimplencia', 'Inadimplência'],
  ['conciliacao', 'Conciliação'],
  ['fechamento', 'Fechamento'],
  ['prestacao-de-contas', 'Prestação de contas'],
  ['orcamento', 'Orçamento'],
  ['plano-de-contas', 'Plano de contas'],
  ['consumo', 'Consumo'],
  ['garantidora', 'Garantidora'],
];

const TIPOS = [
  { valor: 'bancaria', rotulo: 'Conta bancária' },
  { valor: 'caixa', rotulo: 'Caixa' },
  { valor: 'fundo_reserva', rotulo: 'Fundo de reserva' },
  { valor: 'fundo_especial', rotulo: 'Fundo especial' },
];

const campos = (c?: Conta): CampoForm[] => [
  { nome: 'nome', rotulo: 'Nome', inicial: c?.nome },
  { nome: 'tipo', rotulo: 'Tipo', tipo: 'selecao', opcoes: TIPOS, inicial: c?.tipo },
  { nome: 'banco', rotulo: 'Banco', opcional: true, inicial: c?.banco ?? '' },
  { nome: 'agencia', rotulo: 'Agência', opcional: true, inicial: c?.agencia ?? '' },
  { nome: 'conta', rotulo: 'Número da conta', opcional: true, inicial: c?.conta ?? '' },
];

export function InicioFinanceiro() {
  const contas = useDados('contasFinanceirasListar');
  const podeEditar = usePode()(GESTAO);
  return (
    <>
      <h1>Financeiro</h1>
      <div className={s.pagina}>
        <nav aria-label="Seções do financeiro">
          <ul className={s.menu}>
            {SECOES.map(([caminho, rotulo]) => (
              <li key={caminho}>
                <Link to={`/gestao/financeiro/${caminho}`}>{rotulo}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <Cartao
          titulo="Contas e saldos"
          acoes={
            podeEditar ? (
              <Acao
                rotulo="Nova conta"
                campos={campos()}
                enviar={gravar('contaFinanceiraCriar')}
                sucesso="Conta criada."
              />
            ) : null
          }
        >
          <Consultar consulta={contas}>
            {({ itens }) => (
              <Tabela
                legenda="Contas financeiras"
                legendaOculta
                linhas={itens}
                chaveLinha={(c) => c.id}
                colunas={[
                  {
                    chave: 'nome',
                    titulo: 'Conta',
                    render: (c) => `${c.nome}${c.ativa ? '' : ' (inativa)'}`,
                  },
                  {
                    chave: 'tipo',
                    titulo: 'Tipo',
                    render: (c) => TIPOS.find((t) => t.valor === c.tipo)?.rotulo,
                  },
                  {
                    chave: 'saldo',
                    titulo: 'Saldo',
                    alinhamento: 'direita',
                    render: (c) => <ValorEmReais centavos={c.saldoCentavos} colorir />,
                  },
                  {
                    chave: 'acoes',
                    titulo: 'Ações',
                    render: (c) =>
                      podeEditar ? (
                        <Acao
                          rotulo="Editar"
                          titulo={`Editar ${c.nome}`}
                          campos={[
                            ...campos(c),
                            {
                              nome: 'ativa',
                              rotulo: 'Conta ativa',
                              tipo: 'marcacao',
                              inicial: c.ativa ? 'sim' : '',
                            },
                          ]}
                          enviar={gravar('contaFinanceiraAtualizar', { id: c.id })}
                          sucesso="Conta atualizada."
                        />
                      ) : null,
                  },
                ]}
              />
            )}
          </Consultar>
        </Cartao>
      </div>
    </>
  );
}
