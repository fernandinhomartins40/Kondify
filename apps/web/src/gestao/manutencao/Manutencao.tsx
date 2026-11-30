/** Manutenção preventiva (PRD §5.2, §10.7). A cotação é de outro módulo: aqui há só o atalho. */
import { OPERACAO, formatarDia } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { BotaoLink, Tabela, type OpcaoSeletor } from '../../ui';
import {
  Acao,
  Acoes,
  Consultar,
  gravar,
  hoje,
  useDados,
  useFornecedores,
  usePode,
  type CampoForm,
  type Valores,
} from '../financeiro/comum';
import { Pagina, opcoesDe } from '../comunicados/comum';

type Item = RespostaDe<'manutencaoCriar'>;

const CATEGORIA: Record<Item['categoria'], string> = {
  avcb: 'AVCB',
  elevador: 'Elevador',
  caixa_dagua: "Caixa d'água",
  dedetizacao: 'Dedetização',
  para_raios: 'Para-raios',
  extintores: 'Extintores',
  laudo: 'Laudo',
  outro: 'Outro',
};
const RECORRENCIA: Record<Item['recorrencia'], string> = {
  unica: 'Uma vez',
  mensal: 'Mensal',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
  bienal: 'A cada 2 anos',
  quinquenal: 'A cada 5 anos',
};

/** Vazio, o campo é limpo (sem isto, a edição manteria o valor antigo). */
const limpar = (v: Valores): Valores => ({ responsavel: '', fornecedorId: null, ...v });

function situacao(i: Item): string {
  // O item único some dos alertas depois de executado.
  if (i.recorrencia === 'unica' && i.ultimaExecucao) return 'Executado';
  return i.proximoVencimento < hoje() ? 'Vencida' : 'Em dia';
}

const camposItem = (fornecedores: OpcaoSeletor[], i?: Item): CampoForm[] => [
  { nome: 'titulo', rotulo: 'Título', inicial: i?.titulo },
  {
    nome: 'categoria',
    rotulo: 'Categoria',
    tipo: 'selecao',
    opcoes: opcoesDe(CATEGORIA),
    inicial: i?.categoria,
  },
  {
    nome: 'recorrencia',
    rotulo: 'Recorrência',
    tipo: 'selecao',
    opcoes: opcoesDe(RECORRENCIA),
    inicial: i?.recorrencia,
  },
  {
    nome: 'proximoVencimento',
    rotulo: 'Próximo vencimento',
    tipo: 'dia',
    inicial: i?.proximoVencimento,
    ajuda: 'Os avisos saem 30, 15 e 7 dias antes.',
  },
  { nome: 'responsavel', rotulo: 'Responsável', opcional: true, inicial: i?.responsavel ?? '' },
  {
    nome: 'fornecedorId',
    rotulo: 'Fornecedor',
    tipo: 'selecao',
    opcional: true,
    opcoes: fornecedores,
    inicial: i?.fornecedorId ?? '',
  },
];

export function Manutencao() {
  const opera = usePode()(OPERACAO);
  const fornecedores = useFornecedores();
  const consulta = useDados('manutencaoListar');
  return (
    <Pagina
      titulo="Manutenção"
      acoes={
        opera ? (
          <Acao
            rotulo="Novo item"
            variante="primario"
            campos={[
              ...camposItem(fornecedores),
              { nome: 'observacao', rotulo: 'Observação', opcional: true },
            ]}
            enviar={gravar('manutencaoCriar')}
            sucesso="Item criado."
          />
        ) : null
      }
    >
      <p>Os laudos enviados ficam em Documentos, na pasta Laudos.</p>
      <Consultar consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda="Manutenção preventiva"
            legendaOculta
            linhas={itens}
            chaveLinha={(i) => i.id}
            vazio="Nenhum item cadastrado."
            colunas={[
              { chave: 'titulo', titulo: 'Item' },
              { chave: 'categoria', titulo: 'Categoria', render: (i) => CATEGORIA[i.categoria] },
              {
                chave: 'recorrencia',
                titulo: 'Recorrência',
                render: (i) => RECORRENCIA[i.recorrencia],
              },
              {
                chave: 'vencimento',
                titulo: 'Vencimento',
                render: (i) => formatarDia(i.proximoVencimento),
              },
              { chave: 'situacao', titulo: 'Situação', render: situacao },
              {
                chave: 'ultima',
                titulo: 'Última execução',
                render: (i) => (i.ultimaExecucao ? formatarDia(i.ultimaExecucao) : 'Nenhuma'),
              },
              { chave: 'responsavel', titulo: 'Responsável' },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (i) =>
                  opera ? (
                    <Acoes>
                      <Acao
                        rotulo="Registrar execução"
                        titulo={`Execução: ${i.titulo}`}
                        descricao="O custo é só um registro: lance a despesa no financeiro."
                        campos={[
                          {
                            nome: 'executadoEm',
                            rotulo: 'Executado em',
                            tipo: 'dia',
                            inicial: hoje(),
                          },
                          {
                            nome: 'laudoArquivoId',
                            rotulo: 'Laudo',
                            tipo: 'arquivo',
                            opcional: true,
                          },
                          {
                            nome: 'custoCentavos',
                            rotulo: 'Custo',
                            tipo: 'dinheiro',
                            opcional: true,
                          },
                          { nome: 'observacao', rotulo: 'Observação', opcional: true },
                        ]}
                        enviar={(v) => gravar('manutencaoExecucao', { id: i.id })(v)}
                        sucesso={(r) =>
                          r.recorrencia === 'unica'
                            ? 'Execução registrada.'
                            : `Execução registrada. Próximo vencimento: ${formatarDia(r.proximoVencimento)}.`
                        }
                      />
                      <Acao
                        rotulo="Editar"
                        titulo={`Editar ${i.titulo}`}
                        campos={camposItem(fornecedores, i)}
                        enviar={(v) => gravar('manutencaoAtualizar', { id: i.id })(limpar(v))}
                        sucesso="Item atualizado."
                      />
                      <BotaoLink
                        tamanho="pequeno"
                        variante="fantasma"
                        to={`/gestao/cotacoes?manutencao=${i.id}`}
                      >
                        Pedir cotação
                      </BotaoLink>
                    </Acoes>
                  ) : null,
              },
            ]}
          />
        )}
      </Consultar>
    </Pagina>
  );
}
