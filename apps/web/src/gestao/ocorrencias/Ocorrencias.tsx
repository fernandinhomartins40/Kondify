/** Ocorrências da gestão (PRD §5.2, §10.3): ler, responder e mudar a situação. */
import { useState } from 'react';
import { GESTAO } from '@kondify/shared';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Modal, Seletor, Tabela } from '../../ui';
import { Acoes, Baixar, Filtros, usePode } from '../financeiro/comum';
import { Lista, formatarDataHora } from '../painel/comum';
import {
  Abrir,
  Formulario,
  Pagina,
  Texto,
  TextoLongo,
  opcoesDe,
  usePaginas,
} from '../comunicados/comum';

type Ocorrencia = RespostaDe<'ocorrenciaObter'>;
type Status = Ocorrencia['status'];

export const STATUS: Record<Status, string> = {
  aberta: 'Aberta',
  em_andamento: 'Em andamento',
  resolvida: 'Resolvida',
  arquivada: 'Arquivada',
};
/** As mudanças que a API aceita. */
const PROXIMOS: Record<Status, Status[]> = {
  aberta: ['em_andamento'],
  em_andamento: ['resolvida', 'arquivada'],
  resolvida: [],
  arquivada: [],
};

export function Detalhe({ ocorrencia: o, fechar }: { ocorrencia: Ocorrencia; fechar: () => void }) {
  return (
    <Modal aberto titulo={o.categoria} onFechar={fechar}>
      <p>
        {o.autorNome}, {formatarDataHora(o.criadoEm)}. {o.privada ? 'Privada' : 'Pública'}.
      </p>
      <Texto>{o.descricao}</Texto>
      <Acoes>
        {o.fotos.map((f, i) => (
          <Baixar key={f.id} rota="arquivoBaixar" params={{ id: f.id }} nome={f.nome}>
            Foto {i + 1}
          </Baixar>
        ))}
      </Acoes>
      <h3>Histórico</h3>
      {o.mensagens.length ? (
        o.mensagens.map((m) => (
          <div key={m.id}>
            <p>
              {m.autorNome}, {formatarDataHora(m.em)}
            </p>
            <Texto>{m.texto}</Texto>
          </div>
        ))
      ) : (
        <p>Nenhuma resposta ainda.</p>
      )}
    </Modal>
  );
}

function Responder({ ocorrencia: o, fechar }: { ocorrencia: Ocorrencia; fechar: () => void }) {
  const [texto, setTexto] = useState('');
  const [status, setStatus] = useState('');
  return (
    <Formulario
      titulo={`Responder: ${o.categoria}`}
      sucesso="Resposta enviada."
      enviar={() =>
        chamar('ocorrenciaMensagem', {
          params: { id: o.id },
          corpo: { texto, ...(status ? { novoStatus: status as Status } : {}) },
        })
      }
      fechar={fechar}
    >
      {(erros) => (
        <>
          <TextoLongo
            rotulo="Resposta"
            maxLength={5000}
            valor={texto}
            onValor={setTexto}
            erro={erros.texto}
          />
          <Seletor
            rotulo="Mudar a situação"
            opcional
            vazio={`Manter: ${STATUS[o.status]}`}
            valor={status}
            onValor={setStatus}
            erro={erros.novoStatus}
            opcoes={PROXIMOS[o.status].map((p) => ({ valor: p, rotulo: STATUS[p] }))}
          />
        </>
      )}
    </Formulario>
  );
}

export function Ocorrencias() {
  const gestao = usePode()(GESTAO);
  const [status, setStatus] = useState('');
  const consulta = usePaginas('ocorrenciasListar', {
    status: (status || undefined) as Status | undefined,
  });
  return (
    <Pagina titulo="Ocorrências">
      {gestao ? null : <p>As privadas aparecem só para quem abriu e para o síndico.</p>}
      <Filtros>
        <Seletor
          rotulo="Situação"
          vazio="Todas"
          valor={status}
          onValor={setStatus}
          opcoes={opcoesDe(STATUS)}
        />
      </Filtros>
      <Lista consulta={consulta}>
        {(itens) => (
          <Tabela
            legenda="Ocorrências"
            legendaOculta
            linhas={itens}
            chaveLinha={(o) => o.id}
            vazio="Nenhuma ocorrência com esse filtro."
            colunas={[
              {
                chave: 'criadoEm',
                titulo: 'Aberta em',
                render: (o) => formatarDataHora(o.criadoEm),
              },
              { chave: 'categoria', titulo: 'Categoria' },
              { chave: 'autorNome', titulo: 'Quem abriu' },
              {
                chave: 'privada',
                titulo: 'Tipo',
                render: (o) => (o.privada ? 'Privada' : 'Pública'),
              },
              { chave: 'status', titulo: 'Situação', render: (o) => STATUS[o.status] },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (o) => (
                  <Acoes>
                    <Abrir rotulo="Abrir">
                      {(fechar) => <Detalhe ocorrencia={o} fechar={fechar} />}
                    </Abrir>
                    {gestao && PROXIMOS[o.status].length ? (
                      <Abrir rotulo="Responder">
                        {(fechar) => <Responder ocorrencia={o} fechar={fechar} />}
                      </Abrir>
                    ) : null}
                  </Acoes>
                ),
              },
            ]}
          />
        )}
      </Lista>
    </Pagina>
  );
}
