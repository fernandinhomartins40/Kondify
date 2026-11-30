/** Contratos com vencimento (PRD §5.2). */
import { OPERACAO, formatarDia, formatarReais } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Tabela, ValorEmReais, type OpcaoSeletor } from '../../ui';
import {
  Acao,
  Acoes,
  Baixar,
  Consultar,
  gravar,
  useDados,
  useFornecedores,
  usePode,
  type CampoForm,
} from '../financeiro/comum';
import { Pagina } from '../comunicados/comum';

type Contrato = RespostaDe<'contratoCriar'>;

const STATUS: Record<Contrato['status'], string> = {
  aguardando_assinatura: 'Aguardando assinatura',
  vigente: 'Vigente',
  encerrado: 'Encerrado',
  cancelado: 'Cancelado',
};

const camposContrato = (fornecedores: OpcaoSeletor[], c?: Contrato): CampoForm[] => [
  { nome: 'titulo', rotulo: 'Título', inicial: c?.titulo },
  {
    nome: 'fornecedorId',
    rotulo: 'Fornecedor',
    tipo: 'selecao',
    opcional: true,
    opcoes: fornecedores,
    inicial: c?.fornecedorId ?? '',
  },
  { nome: 'inicio', rotulo: 'Início', tipo: 'dia', inicial: c?.inicio },
  { nome: 'fim', rotulo: 'Fim', tipo: 'dia', opcional: true, inicial: c?.fim ?? '' },
  {
    nome: 'valorMensalCentavos',
    rotulo: 'Valor mensal',
    tipo: 'dinheiro',
    opcional: true,
    inicial: typeof c?.valorMensalCentavos === 'number' ? formatarReais(c.valorMensalCentavos) : '',
  },
  {
    nome: 'alertaDiasAntes',
    rotulo: 'Avisar quantos dias antes do fim',
    tipo: 'inteiro',
    opcional: true,
    inicial: c ? '' : '30',
    ajuda: c ? 'Em branco, mantém o atual.' : undefined,
  },
  {
    nome: 'arquivoId',
    rotulo: c?.documentoId ? 'Novo arquivo do contrato' : 'Arquivo do contrato',
    tipo: 'arquivo',
    opcional: true,
  },
];

export function Contratos() {
  const opera = usePode()(OPERACAO);
  const fornecedores = useFornecedores();
  const consulta = useDados('contratosListar');
  return (
    <Pagina
      titulo="Contratos"
      acoes={
        opera ? (
          <Acao
            rotulo="Novo contrato"
            variante="primario"
            campos={camposContrato(fornecedores)}
            enviar={gravar('contratoCriar')}
            sucesso="Contrato cadastrado."
          />
        ) : null
      }
    >
      <Consultar consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda="Contratos"
            legendaOculta
            linhas={itens}
            chaveLinha={(c) => c.id}
            vazio="Nenhum contrato cadastrado."
            colunas={[
              { chave: 'titulo', titulo: 'Contrato' },
              {
                chave: 'fornecedor',
                titulo: 'Fornecedor',
                render: (c) => fornecedores.find((f) => f.valor === c.fornecedorId)?.rotulo ?? '',
              },
              { chave: 'inicio', titulo: 'Início', render: (c) => formatarDia(c.inicio) },
              {
                chave: 'fim',
                titulo: 'Fim',
                render: (c) => (c.fim ? formatarDia(c.fim) : 'Sem fim definido'),
              },
              {
                chave: 'valor',
                titulo: 'Valor mensal',
                alinhamento: 'direita',
                render: (c) =>
                  c.valorMensalCentavos === null ? (
                    'Não informado'
                  ) : (
                    <ValorEmReais centavos={c.valorMensalCentavos} />
                  ),
              },
              { chave: 'status', titulo: 'Situação', render: (c) => STATUS[c.status] },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (c) => (
                  <Acoes>
                    {c.documentoId ? (
                      <Baixar
                        rota="documentoBaixar"
                        params={{ id: c.documentoId }}
                        nome={`${c.titulo}.pdf`}
                      >
                        Baixar
                      </Baixar>
                    ) : null}
                    {opera ? (
                      <Acao
                        rotulo="Editar"
                        titulo={`Editar ${c.titulo}`}
                        campos={camposContrato(fornecedores, c)}
                        // Vazio, o fim e o fornecedor são limpos.
                        enviar={(v) =>
                          gravar('contratoAtualizar', { id: c.id })({
                            fim: null,
                            fornecedorId: null,
                            ...v,
                          })
                        }
                        sucesso="Contrato atualizado."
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
