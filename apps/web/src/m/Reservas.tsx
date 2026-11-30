/** /m/reservas (PRD §10.2). As regras são conferidas pela API. */
import { useState } from 'react';
import { formatarReais } from '@kondify/shared';
import { chamar } from '../api/cliente';
import type { RespostaDe } from '../api/tipos';
import { Abrir, Formulario, Pagina, Texto, deSaoPaulo } from '../gestao/comunicados/comum';
import { Acao, gravar, hoje, useDados } from '../gestao/financeiro/comum';
import { formatarDataHora } from '../gestao/painel/comum';
import { STATUS } from '../gestao/reservas/Reservas';
import { CaixaMarcacao, Campo, Cartao, Seletor, ValorEmReais } from '../ui';
import { Cartoes, Itens, SeletorMinhaUnidade, Ver, useConferir, useMinhasUnidades } from './comum';

type Area = RespostaDe<'areaCriar'>;
type Reserva = RespostaDe<'reservaCriar'>;

const OCUPAM: Reserva['status'][] = ['pendente', 'aprovada'];

function regras(a: Area): string {
  return [
    a.taxaCentavos ? `Taxa de ${formatarReais(a.taxaCentavos)}, na próxima cobrança.` : 'Sem taxa.',
    `Até ${a.duracaoMaximaHoras} h por reserva.`,
    `Reserve de ${a.antecedenciaMinimaHoras} h a ${a.antecedenciaMaximaDias} dias antes.`,
    a.limitePorUnidadeMes ? `Até ${a.limitePorUnidadeMes} por unidade no mês.` : '',
    `Cancele até ${a.prazoCancelamentoHoras} h antes.`,
    a.aprovacaoManual ? 'Depende de aprovação.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function NovaReserva({ areas, fechar }: { areas: Area[]; fechar: () => void }) {
  const unidades = useMinhasUnidades();
  const [areaId, setAreaId] = useState('');
  const [unidadeId, setUnidadeId] = useState(unidades[0]?.id ?? '');
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [observacao, setObservacao] = useState('');
  const [aceite, setAceite] = useState(false);
  const conferir = useConferir();
  const area = areas.find((a) => a.id === areaId);
  return (
    <Formulario
      titulo="Nova reserva"
      sucesso="Reserva registrada. Veja a situação na lista."
      enviar={() =>
        conferir(
          chamar('reservaCriar', {
            corpo: {
              areaId,
              unidadeId,
              inicio: deSaoPaulo(inicio),
              fim: deSaoPaulo(fim),
              // A API recusa se não for verdadeiro.
              aceiteTermo: aceite as true,
              observacao: observacao || undefined,
            },
          }),
        )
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
              // O aceite vale para o termo da área escolhida.
              setAceite(false);
            }}
            erro={erros.areaId ? 'Escolha uma área disponível.' : undefined}
            opcoes={areas.filter((a) => a.ativa).map((a) => ({ valor: a.id, rotulo: a.nome }))}
          />
          {area ? <p>{regras(area)}</p> : null}
          <SeletorMinhaUnidade
            unidades={unidades}
            valor={unidadeId}
            onValor={setUnidadeId}
            erro={erros.unidadeId}
          />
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
            Li e aceito as regras e o termo de uso da área
          </CaixaMarcacao>
        </>
      )}
    </Formulario>
  );
}

const periodo = (r: Reserva) =>
  `${r.areaNome}: ${formatarDataHora(r.inicio)} até ${formatarDataHora(r.fim)}`;

export function Reservas() {
  const areas = useDados('areasListar');
  const minhas = useMinhasUnidades().map((u) => u.id);
  return (
    <Pagina titulo="Reservas">
      <Ver consulta={areas}>
        {({ itens }) =>
          itens.length ? (
            <div>
              <Abrir rotulo="Nova reserva" variante="primario">
                {(fechar) => <NovaReserva areas={itens} fechar={fechar} />}
              </Abrir>
            </div>
          ) : (
            <p>O condomínio ainda não tem áreas para reservar.</p>
          )
        }
      </Ver>
      <Cartao titulo="Minhas reservas">
        <Itens
          rota="reservasListar"
          filtro={(r) => minhas.includes(r.unidadeId)}
          vazio="Nenhuma reserva."
        >
          {(itens) => (
            <Cartoes rotulo="Minhas reservas">
              {itens.map((r) => (
                <li key={r.id}>
                  <p>{periodo(r)}</p>
                  <p>
                    {STATUS[r.status]}. {r.unidadeRotulo}.
                    {r.taxaCentavos ? (
                      <>
                        {' '}
                        Taxa: <ValorEmReais centavos={r.taxaCentavos} />
                      </>
                    ) : null}
                  </p>
                  {OCUPAM.includes(r.status) && new Date(r.inicio) > new Date() ? (
                    <Acao
                      rotulo="Cancelar reserva"
                      titulo="Cancelar esta reserva?"
                      descricao={periodo(r)}
                      variante="perigo"
                      enviar={gravar('reservaCancelar', { id: r.id })}
                      sucesso="Reserva cancelada."
                    />
                  ) : null}
                </li>
              ))}
            </Cartoes>
          )}
        </Itens>
      </Cartao>
      <Cartao titulo="Horários ocupados">
        {/* Das outras unidades, só o horário: nunca o rótulo, a taxa ou a situação. */}
        <Itens
          rota="reservasListar"
          query={{ de: hoje() }}
          filtro={(r) => !minhas.includes(r.unidadeId) && OCUPAM.includes(r.status)}
          vazio="Nenhum horário ocupado por outras unidades."
        >
          {(itens) => (
            <Cartoes rotulo="Horários ocupados">
              {itens.map((r) => (
                <li key={r.id}>{periodo(r)}. Ocupado</li>
              ))}
            </Cartoes>
          )}
        </Itens>
      </Cartao>
    </Pagina>
  );
}
