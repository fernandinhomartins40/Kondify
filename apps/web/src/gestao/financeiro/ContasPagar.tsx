/** Contas a pagar com aprovação (PRD §7.6) e cadastro de fornecedores. */
import { useState } from 'react';
import { CONSELHO, GESTAO, OPERACAO, formatarDia, formatarReais } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Cartao, Seletor, Tabela, ValorEmReais } from '../../ui';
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

type Conta = RespostaDe<'contaPagarObter'>;
type Fornecedor = RespostaDe<'fornecedorCriar'>;

const STATUS: Record<Conta['status'], string> = {
  rascunho: 'Rascunho',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovada: 'Aprovada',
  reprovada: 'Reprovada',
  paga: 'Paga',
  cancelada: 'Cancelada',
};

function situacao(c: Conta): string {
  if (c.status !== 'aguardando_aprovacao') return STATUS[c.status];
  if (!c.aprovacoesNecessarias) return 'Aguardando o síndico';
  return `Aguardando o conselho (${c.aprovacoes.length} de ${c.aprovacoesNecessarias})`;
}

function AcoesDaConta({ conta: c }: { conta: Conta }) {
  const pode = usePode();
  const contas = useContas();
  const params = { id: c.id };
  const decide =
    c.status === 'aguardando_aprovacao' && pode(c.aprovacoesNecessarias ? CONSELHO : GESTAO);
  return (
    <Acoes>
      {c.anexo ? (
        <Baixar rota="arquivoBaixar" params={{ id: c.anexo.id }} nome={c.anexo.nome}>
          Anexo
        </Baixar>
      ) : null}
      {c.status === 'rascunho' && pode(OPERACAO) ? (
        <Acao
          rotulo="Enviar para aprovação"
          enviar={gravar('contaPagarEnviar', params)}
          sucesso="Conta enviada."
        />
      ) : null}
      {decide ? (
        <>
          <Acao
            rotulo="Aprovar"
            titulo={`Aprovar ${formatarReais(c.valorCentavos)} para ${c.fornecedorNome}`}
            campos={[{ nome: 'comentario', rotulo: 'Comentário', opcional: true }]}
            enviar={gravar('contaPagarAprovar', params)}
            sucesso="Aprovação registrada."
          />
          <Acao
            rotulo="Reprovar"
            variante="perigo"
            campos={[{ nome: 'comentario', rotulo: 'Motivo' }]}
            enviar={gravar('contaPagarReprovar', params)}
            sucesso="Conta reprovada."
          />
        </>
      ) : null}
      {c.status === 'aprovada' && pode(OPERACAO) ? (
        <Acao
          rotulo="Registrar pagamento"
          titulo={`Registrar pagamento de ${formatarReais(c.valorCentavos)}`}
          descricao="Registra um pagamento já feito no seu banco. O Kondify não movimenta dinheiro."
          campos={[
            { nome: 'pagoEm', rotulo: 'Pago em', tipo: 'dia', inicial: hoje() },
            { nome: 'contaFinanceiraId', rotulo: 'Conta', tipo: 'selecao', opcoes: contas },
            {
              nome: 'comprovanteArquivoId',
              rotulo: 'Comprovante',
              tipo: 'arquivo',
              opcional: true,
            },
          ]}
          enviar={gravar('contaPagarRegistrarPagamento', params)}
          sucesso="Pagamento registrado."
        />
      ) : null}
      {['rascunho', 'aguardando_aprovacao', 'aprovada'].includes(c.status) && pode(GESTAO) ? (
        <Acao
          rotulo="Cancelar"
          titulo="Cancelar esta conta?"
          variante="perigo"
          enviar={gravar('contaPagarCancelar', params)}
          sucesso="Conta cancelada."
        />
      ) : null}
    </Acoes>
  );
}

const camposFornecedor = (x?: Fornecedor): CampoForm[] => [
  { nome: 'nome', rotulo: 'Nome', inicial: x?.nome },
  { nome: 'documento', rotulo: 'CPF ou CNPJ', inicial: x?.documento },
  { nome: 'email', rotulo: 'E-mail', opcional: true, inicial: x?.email ?? '' },
  { nome: 'telefone', rotulo: 'Telefone', opcional: true, inicial: x?.telefone ?? '' },
];

export function ContasPagar() {
  const pode = usePode();
  const fornecedores = useFornecedores();
  const planos = usePlanos('despesa');
  const [status, setStatus] = useState('');
  return (
    <Pagina
      titulo="Contas a pagar"
      acoes={
        pode(OPERACAO) ? (
          <Acao
            rotulo="Nova conta a pagar"
            variante="primario"
            campos={[
              {
                nome: 'fornecedorId',
                rotulo: 'Fornecedor',
                tipo: 'selecao',
                opcoes: fornecedores,
              },
              { nome: 'descricao', rotulo: 'Descrição' },
              { nome: 'valorCentavos', rotulo: 'Valor', tipo: 'dinheiro' },
              { nome: 'vencimento', rotulo: 'Vencimento', tipo: 'dia' },
              {
                nome: 'planoContaId',
                rotulo: 'Conta do plano',
                tipo: 'selecao',
                opcoes: planos,
              },
              {
                nome: 'anexoArquivoId',
                rotulo: 'Nota ou boleto',
                tipo: 'arquivo',
                opcional: true,
              },
              { nome: 'linhaDigitavel', rotulo: 'Linha digitável', opcional: true },
              {
                nome: 'enviarParaAprovacao',
                rotulo: 'Enviar agora para aprovação',
                tipo: 'marcacao',
                inicial: 'sim',
              },
            ]}
            enviar={gravar('contaPagarCriar')}
            sucesso="Conta criada."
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
        rota="contasPagarListar"
        query={{ status: (status || undefined) as Conta['status'] | undefined }}
      >
        {(itens) => (
          <Tabela
            legenda="Contas a pagar"
            linhas={itens}
            chaveLinha={(c) => c.id}
            vazio="Nenhuma conta com esse filtro."
            colunas={[
              {
                chave: 'vencimento',
                titulo: 'Vencimento',
                render: (c) => formatarDia(c.vencimento),
              },
              { chave: 'fornecedorNome', titulo: 'Fornecedor' },
              { chave: 'descricao', titulo: 'Descrição' },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhamento: 'direita',
                render: (c) => <ValorEmReais centavos={c.valorCentavos} />,
              },
              { chave: 'status', titulo: 'Situação', render: situacao },
              {
                chave: 'decisoes',
                titulo: 'Decisões',
                render: (c) =>
                  c.aprovacoes
                    .map(
                      (a) =>
                        `${a.membroNome}: ${a.decisao}${a.comentario ? ` (${a.comentario})` : ''}`,
                    )
                    .join('; '),
              },
              { chave: 'acoes', titulo: 'Ações', render: (c) => <AcoesDaConta conta={c} /> },
            ]}
          />
        )}
      </Paginada>
      <Cartao
        titulo="Fornecedores"
        acoes={
          pode(OPERACAO) ? (
            <Acao
              rotulo="Novo fornecedor"
              campos={camposFornecedor()}
              enviar={gravar('fornecedorCriar')}
              sucesso="Fornecedor cadastrado."
            />
          ) : null
        }
      >
        <Paginada rota="fornecedoresListar">
          {(itens) => (
            <Tabela
              legenda="Fornecedores"
              legendaOculta
              linhas={itens}
              chaveLinha={(x) => x.id}
              colunas={[
                { chave: 'nome', titulo: 'Nome' },
                { chave: 'documento', titulo: 'CPF ou CNPJ' },
                {
                  chave: 'acoes',
                  titulo: 'Ações',
                  render: (x) =>
                    pode(OPERACAO) ? (
                      <Acao
                        rotulo="Editar"
                        titulo={`Editar ${x.nome}`}
                        campos={camposFornecedor(x)}
                        enviar={gravar('fornecedorAtualizar', { id: x.id })}
                        sucesso="Fornecedor atualizado."
                      />
                    ) : null,
                },
              ]}
            />
          )}
        </Paginada>
      </Cartao>
    </Pagina>
  );
}
