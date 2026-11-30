/** Orçamento anual, plano de contas e rateios extras (PRD §5.2). */
import { useState, type FormEvent } from 'react';
import { GESTAO, formatarCompetencia, formatarReais, lerReais, somarMeses } from '@kondify/shared';
import { chamar, mensagemDeErro } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Aviso, Botao, Campo, Tabela, ValorEmReais, useToast } from '../../ui';
import {
  Acao,
  Consultar,
  Filtros,
  Pagina,
  Paginada,
  Resumo,
  gravar,
  mesAtual,
  useAtualizar,
  useDados,
  usePlanos,
  usePode,
} from './comum';
import s from './financeiro.module.css';

type Plano = RespostaDe<'planoContaCriar'>;
type Orcamento = RespostaDe<'orcamentoObter'>;

/* ------------------------------------------------------------------- orçamento */

function FormularioOrcamento({
  ano,
  planos,
  orcamento,
}: {
  ano: number;
  planos: Plano[];
  orcamento: Orcamento | undefined;
}) {
  const podeEditar = usePode()(GESTAO);
  const atualizar = useAtualizar();
  const avisar = useToast();
  // Conta desativada com valor continua na tela: salvar sem ela apagaria o valor em silêncio.
  const salvos = new Map(orcamento?.itens.map((i) => [i.planoContaId, i.valorMensalCentavos]));
  const visiveis = planos.filter((p) => p.ativo || salvos.has(p.id));
  const [valores, setValores] = useState<Record<string, string>>(() =>
    Object.fromEntries([...salvos].map(([id, v]) => [id, formatarReais(v).replace('R$ ', '')])),
  );
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    const itens = [];
    for (const p of visiveis) {
      const texto = valores[p.id]?.trim();
      if (!texto) continue;
      const valorMensalCentavos = lerReais(texto);
      if (valorMensalCentavos === null || valorMensalCentavos < 0) {
        setErro(`Valor inválido em ${p.codigo} ${p.nome}.`);
        return;
      }
      itens.push({ planoContaId: p.id, valorMensalCentavos });
    }
    setErro(null);
    setEnviando(true);
    try {
      await chamar('orcamentoSalvar', { corpo: { ano, itens } });
      await atualizar();
      avisar('Orçamento salvo.', 'sucesso');
    } catch (ex) {
      setErro(mensagemDeErro(ex));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className={s.formulario} onSubmit={(e) => void salvar(e)} noValidate>
      {orcamento ? (
        <Resumo
          itens={[
            ['Despesas no ano', formatarReais(orcamento.totalAnualCentavos)],
            [
              'Taxa ordinária sugerida (total por mês)',
              formatarReais(orcamento.taxaOrdinariaSugeridaCentavos),
            ],
          ]}
        />
      ) : null}
      {erro ? (
        <Aviso tipo="erro">
          <p>{erro}</p>
        </Aviso>
      ) : null}
      {visiveis.map((p) => (
        <Campo
          key={p.id}
          rotulo={`${p.codigo} ${p.nome} (por mês)`}
          valor={valores[p.id] ?? ''}
          onValor={(v) => setValores((a) => ({ ...a, [p.id]: v }))}
          inputMode="decimal"
          disabled={!podeEditar}
          opcional
        />
      ))}
      {podeEditar ? (
        <Botao type="submit" carregando={enviando}>
          Salvar orçamento
        </Botao>
      ) : null}
    </form>
  );
}

export function OrcamentoAnual() {
  const [ano, setAno] = useState(mesAtual().slice(0, 4));
  const planos = useDados('planoContasListar');
  const orcamentos = useDados('orcamentosListar');
  return (
    <Pagina titulo="Orçamento">
      <Filtros>
        <Campo rotulo="Ano" type="number" min={2020} max={2100} valor={ano} onValor={setAno} />
      </Filtros>
      <Consultar consulta={planos}>
        {({ itens }) => (
          <Consultar consulta={orcamentos}>
            {(o) => (
              // A chave recria o formulário com os valores do ano escolhido.
              <FormularioOrcamento
                key={ano}
                ano={Number(ano)}
                planos={itens}
                orcamento={o.itens.find((x) => x.ano === Number(ano))}
              />
            )}
          </Consultar>
        )}
      </Consultar>
    </Pagina>
  );
}

/* ------------------------------------------------------------- plano de contas */

export function PlanoDeContas() {
  const consulta = useDados('planoContasListar');
  const podeEditar = usePode()(GESTAO);
  const planos = consulta.data?.itens ?? [];
  return (
    <Pagina
      titulo="Plano de contas"
      acoes={
        podeEditar ? (
          <Acao
            rotulo="Nova conta"
            variante="primario"
            campos={[
              {
                nome: 'paiId',
                rotulo: 'Conta superior',
                tipo: 'selecao',
                opcoes: planos.map((p) => ({ valor: p.id, rotulo: `${p.codigo} ${p.nome}` })),
              },
              {
                nome: 'codigo',
                rotulo: 'Código',
                ajuda: 'Começa com o código da conta superior. Exemplo: 2.8.1.',
              },
              { nome: 'nome', rotulo: 'Nome' },
            ]}
            enviar={(v) =>
              gravar('planoContaCriar')({
                ...v,
                natureza: planos.find((p) => p.id === v.paiId)?.natureza,
              })
            }
            sucesso="Conta criada."
          />
        ) : null
      }
    >
      <Consultar consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda="Contas do plano"
            linhas={itens}
            chaveLinha={(p) => p.id}
            colunas={[
              { chave: 'codigo', titulo: 'Código' },
              { chave: 'nome', titulo: 'Nome' },
              {
                chave: 'natureza',
                titulo: 'Tipo',
                render: (p) => (p.natureza === 'receita' ? 'Receita' : 'Despesa'),
              },
              {
                chave: 'ativo',
                titulo: 'Situação',
                render: (p) => (p.ativo ? 'Ativa' : 'Inativa'),
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (p) =>
                  podeEditar ? (
                    <Acao
                      rotulo="Editar"
                      titulo={`Editar ${p.codigo}`}
                      campos={[
                        { nome: 'nome', rotulo: 'Nome', inicial: p.nome },
                        {
                          nome: 'ativo',
                          rotulo: 'Conta ativa',
                          tipo: 'marcacao',
                          inicial: p.ativo ? 'sim' : '',
                        },
                      ]}
                      enviar={gravar('planoContaAtualizar', { id: p.id })}
                      sucesso="Conta atualizada."
                    />
                  ) : null,
              },
            ]}
          />
        )}
      </Consultar>
    </Pagina>
  );
}

/* --------------------------------------------------------------------- rateios */

const STATUS_RATEIO: Record<RespostaDe<'rateioObter'>['status'], string> = {
  rascunho: 'Rascunho',
  ativo: 'Ativo',
  concluido: 'Concluído',
  cancelado: 'Cancelado',
};

export function Rateios() {
  const podeEditar = usePode()(GESTAO);
  const planos = usePlanos('receita');
  return (
    <Pagina
      titulo="Rateios"
      acoes={
        podeEditar ? (
          <Acao
            rotulo="Novo rateio"
            variante="primario"
            descricao="O total é dividido entre todas as unidades, sem sobrar nem faltar centavo, e entra nas cobranças dos meses escolhidos."
            campos={[
              { nome: 'descricao', rotulo: 'Descrição', ajuda: 'Exemplo: reforma da fachada.' },
              { nome: 'totalCentavos', rotulo: 'Total', tipo: 'dinheiro' },
              { nome: 'parcelas', rotulo: 'Número de parcelas', tipo: 'inteiro', inicial: '1' },
              {
                nome: 'criterio',
                rotulo: 'Divisão',
                tipo: 'selecao',
                inicial: 'fracao',
                opcoes: [
                  { valor: 'fracao', rotulo: 'Por fração ideal' },
                  { valor: 'igual', rotulo: 'Igual para todas as unidades' },
                ],
              },
              {
                nome: 'primeiraCompetencia',
                rotulo: 'Mês da primeira parcela',
                tipo: 'mes',
                inicial: somarMeses(mesAtual(), 1),
              },
              {
                nome: 'planoContaId',
                rotulo: 'Conta do plano',
                tipo: 'selecao',
                opcoes: planos,
              },
            ]}
            enviar={gravar('rateioCriar')}
            sucesso="Rateio criado."
          />
        ) : null
      }
    >
      <Paginada rota="rateiosListar">
        {(itens) => (
          <Tabela
            legenda="Rateios extras"
            linhas={itens}
            chaveLinha={(r) => r.id}
            vazio="Nenhum rateio."
            colunas={[
              { chave: 'descricao', titulo: 'Descrição' },
              {
                chave: 'total',
                titulo: 'Total',
                alinhamento: 'direita',
                render: (r) => <ValorEmReais centavos={r.totalCentavos} />,
              },
              {
                chave: 'parcelas',
                titulo: 'Parcelas',
                render: (r) =>
                  r.cronograma
                    .map(
                      (p) =>
                        `${formatarCompetencia(p.competencia)}: ${formatarReais(p.valorCentavos)}`,
                    )
                    .join('; '),
              },
              { chave: 'status', titulo: 'Situação', render: (r) => STATUS_RATEIO[r.status] },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (r) =>
                  r.status === 'ativo' && podeEditar ? (
                    <Acao
                      rotulo="Cancelar"
                      titulo="Cancelar este rateio?"
                      descricao="As próximas parcelas deixam de ser cobradas. As que já estão nas cobranças continuam valendo."
                      variante="perigo"
                      enviar={gravar('rateioCancelar', { id: r.id })}
                      sucesso="Rateio cancelado."
                    />
                  ) : null,
              },
            ]}
          />
        )}
      </Paginada>
    </Pagina>
  );
}
