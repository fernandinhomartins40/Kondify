/** Reservas e áreas comuns da gestão (PRD §5.2, §10.2). */
import { useState } from 'react';
import { GESTAO, OPERACAO, formatarReais } from '@kondify/shared';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { CaixaMarcacao, Campo, Cartao, Seletor, Tabela, ValorEmReais } from '../../ui';
import {
  Acao,
  Acoes,
  Consultar,
  Filtros,
  gravar,
  useDados,
  usePode,
  type CampoForm,
} from '../financeiro/comum';
import { Lista, formatarDataHora } from '../painel/comum';
import { SeletorUnidade } from '../unidades/SeletorUnidade';
import {
  Abrir,
  Formulario,
  Pagina,
  Texto,
  TextoLongo,
  deSaoPaulo,
  opcoesDe,
  usePaginas,
} from '../comunicados/comum';

type Area = RespostaDe<'areaCriar'>;
type Reserva = RespostaDe<'reservaCriar'>;

export const STATUS: Record<Reserva['status'], string> = {
  pendente: 'Esperando aprovação',
  aprovada: 'Aprovada',
  recusada: 'Recusada',
  cancelada: 'Cancelada',
};

function NovaReserva({ areas, fechar }: { areas: Area[]; fechar: () => void }) {
  const [areaId, setAreaId] = useState('');
  const [unidadeId, setUnidadeId] = useState('');
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [observacao, setObservacao] = useState('');
  const [aceite, setAceite] = useState(false);
  const area = areas.find((a) => a.id === areaId);
  return (
    <Formulario
      titulo="Nova reserva"
      descricao="Valem as mesmas regras do morador: antecedência, duração, limite e atraso."
      sucesso="Reserva registrada."
      enviar={() =>
        chamar('reservaCriar', {
          corpo: {
            areaId,
            unidadeId,
            inicio: deSaoPaulo(inicio),
            fim: deSaoPaulo(fim),
            // A API recusa se não for verdadeiro.
            aceiteTermo: aceite as true,
            observacao,
          },
        })
      }
      fechar={fechar}
    >
      {(erros) => (
        <>
          <Seletor
            rotulo="Área"
            vazio="Selecione"
            valor={areaId}
            onValor={(v) => {
              setAreaId(v);
              setAceite(false);
            }}
            erro={erros.areaId}
            opcoes={areas.filter((a) => a.ativa).map((a) => ({ valor: a.id, rotulo: a.nome }))}
            ajuda={area ? `Taxa: ${formatarReais(area.taxaCentavos)}` : undefined}
          />
          <SeletorUnidade valor={unidadeId} onValor={setUnidadeId} erro={erros.unidadeId} />
          <Campo
            rotulo="Início"
            type="datetime-local"
            valor={inicio}
            onValor={setInicio}
            erro={erros.inicio}
            ajuda="Horário de São Paulo."
          />
          <Campo rotulo="Fim" type="datetime-local" valor={fim} onValor={setFim} erro={erros.fim} />
          <Campo
            rotulo="Observação"
            opcional
            maxLength={500}
            valor={observacao}
            onValor={setObservacao}
            erro={erros.observacao}
          />
          {area?.termoUso ? <Texto>{area.termoUso}</Texto> : null}
          <CaixaMarcacao marcado={aceite} onMarcado={setAceite} erro={erros.aceiteTermo}>
            O morador aceitou o termo de uso da área
          </CaixaMarcacao>
        </>
      )}
    </Formulario>
  );
}

function AcoesDaReserva({ reserva: r }: { reserva: Reserva }) {
  const params = { id: r.id };
  if (!usePode()(OPERACAO) || new Date(r.fim) < new Date()) return null;
  return (
    <Acoes>
      {r.status === 'pendente' ? (
        <>
          <Acao
            rotulo="Aprovar"
            titulo={`Aprovar a reserva de ${r.unidadeRotulo}?`}
            enviar={gravar('reservaAprovar', params)}
            sucesso="Reserva aprovada."
          />
          <Acao
            rotulo="Recusar"
            variante="perigo"
            campos={[{ nome: 'motivo', rotulo: 'Motivo', opcional: true }]}
            enviar={gravar('reservaRecusar', params)}
            sucesso="Reserva recusada."
          />
        </>
      ) : null}
      {r.status === 'aprovada' ? (
        <Acao
          rotulo="Cancelar"
          titulo="Cancelar esta reserva?"
          descricao={
            r.cobrancaId
              ? 'A taxa já está em uma cobrança e continua nela. Se for o caso, ajuste a cobrança no financeiro.'
              : 'A taxa não será cobrada e o horário fica livre.'
          }
          variante="perigo"
          enviar={gravar('reservaCancelar', params)}
          sucesso="Reserva cancelada."
        />
      ) : null}
    </Acoes>
  );
}

const inteiro = (nome: keyof Area, rotulo: string, inicial: number, ajuda?: string): CampoForm => ({
  nome,
  rotulo,
  tipo: 'inteiro',
  inicial: String(inicial),
  ajuda,
});
const marcacao = (nome: keyof Area, rotulo: string, inicial: boolean): CampoForm => ({
  nome,
  rotulo,
  tipo: 'marcacao',
  inicial: inicial ? 'sim' : '',
});

/** Sem a área, os padrões do contrato. */
const camposArea = (a?: Area): CampoForm[] => [
  { nome: 'nome', rotulo: 'Nome', inicial: a?.nome },
  { nome: 'descricao', rotulo: 'Descrição', opcional: true, inicial: a?.descricao ?? '' },
  {
    nome: 'taxaCentavos',
    rotulo: 'Taxa',
    tipo: 'dinheiro',
    inicial: formatarReais(a?.taxaCentavos ?? 0),
    ajuda: 'Entra na próxima cobrança da unidade.',
  },
  inteiro(
    'antecedenciaMinimaHoras',
    'Antecedência mínima (horas)',
    a?.antecedenciaMinimaHoras ?? 24,
  ),
  inteiro('antecedenciaMaximaDias', 'Antecedência máxima (dias)', a?.antecedenciaMaximaDias ?? 60),
  inteiro('duracaoMaximaHoras', 'Duração máxima (horas)', a?.duracaoMaximaHoras ?? 6),
  inteiro(
    'limitePorUnidadeMes',
    'Limite por unidade no mês',
    a?.limitePorUnidadeMes ?? 2,
    '0 = sem limite.',
  ),
  inteiro(
    'prazoCancelamentoHoras',
    'Prazo para o morador cancelar (horas antes)',
    a?.prazoCancelamentoHoras ?? 48,
  ),
  marcacao('aprovacaoManual', 'A gestão aprova cada reserva', a?.aprovacaoManual ?? false),
  marcacao(
    'bloquearInadimplente',
    'Bloquear unidade com cobrança em atraso',
    a?.bloquearInadimplente ?? false,
  ),
  marcacao('ativa', 'Aceita reservas', a?.ativa ?? true),
];

function TermoDeUso({ area, fechar }: { area: Area; fechar: () => void }) {
  const [termoUso, setTermoUso] = useState(area.termoUso ?? '');
  return (
    <Formulario
      titulo={`Termo de uso: ${area.nome}`}
      sucesso="Termo atualizado."
      enviar={() => chamar('areaAtualizar', { params: { id: area.id }, corpo: { termoUso } })}
      fechar={fechar}
    >
      {(erros) => (
        <TextoLongo
          rotulo="Termo"
          opcional
          maxLength={10_000}
          valor={termoUso}
          onValor={setTermoUso}
          erro={erros.termoUso}
        />
      )}
    </Formulario>
  );
}

export function Reservas() {
  const pode = usePode();
  const areas = useDados('areasListar');
  const [areaId, setAreaId] = useState('');
  const [status, setStatus] = useState('');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const consulta = usePaginas('reservasListar', {
    areaId: areaId || undefined,
    status: (status || undefined) as Reserva['status'] | undefined,
    de: de || undefined,
    ate: ate || undefined,
  });
  const opcoesArea = (areas.data?.itens ?? []).map((a) => ({ valor: a.id, rotulo: a.nome }));
  return (
    <Pagina
      titulo="Reservas"
      acoes={
        pode(OPERACAO) ? (
          <Abrir rotulo="Nova reserva" variante="primario">
            {(fechar) => <NovaReserva areas={areas.data?.itens ?? []} fechar={fechar} />}
          </Abrir>
        ) : null
      }
    >
      <Filtros>
        <Seletor
          rotulo="Área"
          vazio="Todas"
          valor={areaId}
          onValor={setAreaId}
          opcoes={opcoesArea}
        />
        <Seletor
          rotulo="Situação"
          vazio="Todas"
          valor={status}
          onValor={setStatus}
          opcoes={opcoesDe(STATUS)}
        />
        <Campo rotulo="De" type="date" valor={de} onValor={setDe} />
        <Campo rotulo="Até" type="date" valor={ate} onValor={setAte} />
      </Filtros>
      <Lista consulta={consulta}>
        {(itens) => (
          <Tabela
            legenda="Reservas"
            legendaOculta
            linhas={itens}
            chaveLinha={(r) => r.id}
            vazio="Nenhuma reserva com esse filtro."
            colunas={[
              { chave: 'areaNome', titulo: 'Área' },
              { chave: 'unidadeRotulo', titulo: 'Unidade' },
              { chave: 'inicio', titulo: 'Início', render: (r) => formatarDataHora(r.inicio) },
              { chave: 'fim', titulo: 'Fim', render: (r) => formatarDataHora(r.fim) },
              {
                chave: 'taxa',
                titulo: 'Taxa',
                alinhamento: 'direita',
                render: (r) => <ValorEmReais centavos={r.taxaCentavos} />,
              },
              {
                chave: 'cobranca',
                titulo: 'Já cobrada',
                render: (r) => (r.cobrancaId ? 'Sim' : 'Não'),
              },
              { chave: 'status', titulo: 'Situação', render: (r) => STATUS[r.status] },
              { chave: 'acoes', titulo: 'Ações', render: (r) => <AcoesDaReserva reserva={r} /> },
            ]}
          />
        )}
      </Lista>
      <Cartao
        titulo="Áreas comuns"
        acoes={
          pode(GESTAO) ? (
            <Acao
              rotulo="Nova área"
              campos={camposArea()}
              enviar={gravar('areaCriar')}
              sucesso="Área criada."
            />
          ) : null
        }
      >
        <Consultar consulta={areas}>
          {({ itens }) => (
            <Tabela
              legenda="Áreas comuns"
              legendaOculta
              linhas={itens}
              chaveLinha={(a) => a.id}
              vazio="Nenhuma área cadastrada."
              colunas={[
                { chave: 'nome', titulo: 'Nome' },
                {
                  chave: 'taxa',
                  titulo: 'Taxa',
                  alinhamento: 'direita',
                  render: (a) => <ValorEmReais centavos={a.taxaCentavos} />,
                },
                {
                  chave: 'aprovacao',
                  titulo: 'Aprovação',
                  render: (a) => (a.aprovacaoManual ? 'Pela gestão' : 'Automática'),
                },
                {
                  chave: 'ativa',
                  titulo: 'Aceita reservas',
                  render: (a) => (a.ativa ? 'Sim' : 'Não'),
                },
                {
                  chave: 'acoes',
                  titulo: 'Ações',
                  render: (a) =>
                    pode(GESTAO) ? (
                      <Acoes>
                        <Acao
                          rotulo="Editar"
                          titulo={`Editar ${a.nome}`}
                          descricao="As reservas já feitas continuam com a taxa combinada."
                          campos={camposArea(a)}
                          enviar={(v) =>
                            gravar('areaAtualizar', { id: a.id })({ descricao: '', ...v })
                          }
                          sucesso="Área atualizada."
                        />
                        <Abrir rotulo="Termo de uso">
                          {(fechar) => <TermoDeUso area={a} fechar={fechar} />}
                        </Abrir>
                      </Acoes>
                    ) : null,
                },
              ]}
            />
          )}
        </Consultar>
      </Cartao>
    </Pagina>
  );
}
