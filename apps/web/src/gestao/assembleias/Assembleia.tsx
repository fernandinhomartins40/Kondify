import { GESTAO } from '@kondify/shared';
import type { EventoAssembleia } from '@kondify/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { EH_APP } from '../../nativo/plataforma';
import { Aviso, Botao, BotaoLink, Campo, Cartao, Tabela } from '../../ui';
import {
  BotaoConfirmar,
  Conteudo,
  formatarDataHora,
  useAcao,
  useConsulta,
  usePode,
} from '../painel/comum';
import s from '../painel/Comum.module.css';
import { Ata } from './Ata';
import { useEventos, type Mensagem } from './eventos';
import { Procuracoes } from './Procuracoes';
import {
  ROTULO_ITEM,
  ROTULO_MODALIDADE,
  ROTULO_QUORUM,
  ROTULO_STATUS,
  ROTULO_TIPO,
  decisao,
  formatarPeso,
  rotuloOpcao,
  type Assembleia as Dados,
  type Item,
} from './rotulos';
import css from './assembleias.module.css';

export const EM_SESSAO = ['aberta', 'em_votacao'];
const COM_ATA = ['encerrada', 'ata_em_redacao', 'ata_em_assinatura', 'concluida'];
const ATUALIZAR = ['assembleia', 'assembleias', 'ata'];

/** Que consulta cada evento desatualiza. */
export const CONSULTAS: Record<EventoAssembleia['tipo'] | 'tudo', string[]> = {
  status: ['assembleia', 'ata'],
  item: ['assembleia'],
  resultado: ['assembleia'],
  presenca: ['presencas'],
  fala: ['fala'],
  chat: [],
  tudo: ['assembleia', 'presencas', 'fala'],
};

/** /gestao/assembleias/:id */
export function Assembleia() {
  const { id = '' } = useParams();
  const cliente = useQueryClient();
  const consulta = useConsulta(['assembleia', id], (signal) =>
    chamar('assembleiaObter', { signal, params: { id } }),
  );
  const emSessao = EM_SESSAO.includes(consulta.data?.status ?? '');
  const { conectado, mensagens } = useEventos(id, emSessao, (tipo) => {
    for (const nome of CONSULTAS[tipo]) void cliente.invalidateQueries({ queryKey: [nome] });
  });
  return (
    <div className={s.pilha}>
      <Link to="/gestao/assembleias">Voltar às assembleias</Link>
      <Conteudo consulta={consulta}>
        {(a) => (
          <div className={s.pilha}>
            <h1>{a.titulo}</h1>
            <Resumo a={a} />
            {emSessao ? (
              <p role="status" className={s.suave}>
                {conectado
                  ? 'Atualização em tempo real.'
                  : 'Sem tempo real no momento: a tela se atualiza a cada 5 segundos.'}
              </p>
            ) : null}
            {a.itens.map((i) => (
              <CartaoItem key={i.id} a={a} item={i} />
            ))}
            {a.status !== 'rascunho' && a.convocadaEm ? (
              <>
                <Presencas id={a.id} />
                {emSessao ? <Fala id={a.id} /> : null}
                {emSessao ? <Chat id={a.id} mensagens={mensagens} /> : null}
                <Procuracoes id={a.id} podeMudar={a.status === 'convocada' || emSessao} />
              </>
            ) : null}
            {COM_ATA.includes(a.status) ? <Ata id={a.id} status={a.status} /> : null}
          </div>
        )}
      </Conteudo>
    </div>
  );
}

function Resumo({ a }: { a: Dados }) {
  const podeEditar = usePode(GESTAO);
  const { enviando, executar, aviso } = useAcao(...ATUALIZAR);
  const params = { id: a.id };
  const emSessao = EM_SESSAO.includes(a.status);
  return (
    <Cartao titulo={ROTULO_STATUS[a.status]}>
      <p>
        {ROTULO_TIPO[a.tipo]}. {ROTULO_MODALIDADE[a.modalidade]}.
      </p>
      <p>Início: {formatarDataHora(a.dataHora)}</p>
      {a.encerraEm ? <p>Votação até: {formatarDataHora(a.encerraEm)}</p> : null}
      {a.convocadaEm ? <p>Edital enviado em {formatarDataHora(a.convocadaEm)}</p> : null}
      {a.linkVideo ? (
        <p>
          <a href={a.linkVideo} target="_blank" rel="noopener noreferrer">
            Abrir o vídeo
          </a>
        </p>
      ) : null}
      {a.instrucoes ? <pre className={s.texto}>{a.instrucoes}</pre> : null}
      {aviso}
      {podeEditar ? (
        <div className={s.linha}>
          {a.status === 'rascunho' ? (
            <>
              <BotaoLink
                variante="secundario"
                tamanho="pequeno"
                to={`/gestao/assembleias/${a.id}/editar`}
              >
                Editar
              </BotaoLink>
              <BotaoConfirmar
                rotulo="Convocar"
                titulo="Convocar a assembleia?"
                texto="O edital vai para todos os moradores com conta e não poderá mais ser editado. Unidades sem proprietário cadastrado precisam ser convocadas por outro meio: a lista delas fica na auditoria."
                acao={() => chamar('assembleiaConvocar', { params })}
                sucesso="Assembleia convocada."
                atualizar={ATUALIZAR}
              />
            </>
          ) : null}
          {a.status === 'convocada' ? (
            <Botao
              tamanho="pequeno"
              carregando={enviando}
              onClick={() =>
                void executar(() => chamar('assembleiaAbrir', { params }), 'Sessão aberta.')
              }
            >
              Abrir sessão
            </Botao>
          ) : null}
          {emSessao ? (
            <BotaoConfirmar
              rotulo="Encerrar assembleia"
              titulo="Encerrar a assembleia?"
              texto="As votações abertas serão encerradas e apuradas. Isso não pode ser desfeito."
              acao={() => chamar('assembleiaEncerrar', { params })}
              sucesso="Assembleia encerrada."
              atualizar={ATUALIZAR}
            />
          ) : null}
          {['rascunho', 'convocada'].includes(a.status) || emSessao ? (
            <BotaoConfirmar
              rotulo="Cancelar assembleia"
              titulo="Cancelar a assembleia?"
              texto="Se ela já foi convocada, todos os moradores serão avisados. Isso não pode ser desfeito."
              acao={() => chamar('assembleiaCancelar', { params })}
              sucesso="Assembleia cancelada."
              atualizar={ATUALIZAR}
            />
          ) : null}
        </div>
      ) : null}
    </Cartao>
  );
}

export function Resultado({ item }: { item: Item }) {
  const r = item.resultado;
  if (!r) return null;
  return (
    <>
      <Tabela
        legenda={`Resultado: ${decisao(item)}`}
        linhas={r.porOpcao}
        chaveLinha={(o) => o.opcao}
        colunas={[
          { chave: 'opcao', titulo: 'Opção', render: (o) => rotuloOpcao(o.opcao) },
          { chave: 'votos', titulo: 'Unidades', alinhamento: 'direita' },
          {
            chave: 'peso',
            titulo: 'Peso',
            alinhamento: 'direita',
            render: (o) => formatarPeso(o.peso),
          },
        ]}
      />
      <p>Peso votante: {formatarPeso(r.pesoTotalVotante)}</p>
    </>
  );
}

function CartaoItem({ a, item }: { a: Dados; item: Item }) {
  const podeEditar = usePode(GESTAO) && EM_SESSAO.includes(a.status);
  const { enviando, executar, aviso } = useAcao(...ATUALIZAR);
  const params = { id: a.id, itemId: item.id };
  return (
    <Cartao titulo={`${item.ordem}. ${item.titulo}`}>
      {item.descricao ? <p>{item.descricao}</p> : null}
      <p>
        {ROTULO_ITEM[item.status]}. Quórum: {ROTULO_QUORUM[item.quorum]}. Opções:{' '}
        {item.opcoes.map(rotuloOpcao).join(', ')}.
      </p>
      {item.encerraEm ? <p>Prazo: {formatarDataHora(item.encerraEm)}</p> : null}
      {item.secreto ? (
        <Aviso tipo="alerta">
          <p>O voto secreto está desativado. Este item não pode ser votado.</p>
        </Aviso>
      ) : null}
      <Resultado item={item} />
      {aviso}
      {podeEditar && item.status === 'pendente' && !item.secreto ? (
        <Botao
          tamanho="pequeno"
          carregando={enviando}
          onClick={() =>
            void executar(() => chamar('assembleiaItemAbrir', { params }), 'Votação aberta.')
          }
        >
          Abrir votação
        </Botao>
      ) : null}
      {podeEditar && item.status === 'aberto' ? (
        <BotaoConfirmar
          rotulo="Encerrar votação"
          titulo={`Encerrar a votação do item ${item.ordem}?`}
          texto="O resultado é apurado na hora e não pode ser desfeito. Se houver prazo, só dá para encerrar depois dele."
          acao={() => chamar('assembleiaItemEncerrar', { params })}
          sucesso="Votação encerrada."
          atualizar={ATUALIZAR}
        />
      ) : null}
    </Cartao>
  );
}

export function Presencas({ id }: { id: string }) {
  const consulta = useConsulta(['presencas', id], (signal) =>
    chamar('assembleiaPresencas', { signal, params: { id } }),
  );
  return (
    <Cartao titulo="Presenças">
      <Conteudo consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda={`${itens.length} unidade(s) presente(s)`}
            linhas={itens}
            chaveLinha={(p) => p.unidadeId}
            vazio="Nenhuma presença registrada."
            colunas={[
              { chave: 'unidadeRotulo', titulo: 'Unidade' },
              { chave: 'nome', titulo: 'Quem registrou' },
              {
                chave: 'peso',
                titulo: 'Peso',
                alinhamento: 'direita',
                render: (p) => formatarPeso(p.peso),
              },
            ]}
          />
        )}
      </Conteudo>
    </Cartao>
  );
}

function Fala({ id }: { id: string }) {
  const podeEditar = usePode(GESTAO);
  const { enviando, executar, aviso } = useAcao('fala');
  const consulta = useConsulta(['fala', id], (signal) =>
    chamar('assembleiaFalaListar', { signal, params: { id } }),
  );
  const mudar = (itemId: string, status: 'falando' | 'concluido' | 'cancelado') => () =>
    void executar(() =>
      chamar('assembleiaFalaAtualizar', { params: { id, itemId }, corpo: { status } }),
    );
  return (
    <Cartao titulo="Pedidos de fala">
      {aviso}
      <Conteudo consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda="Fila de fala"
            legendaOculta
            linhas={itens}
            chaveLinha={(p) => p.id}
            vazio="Ninguém pediu a palavra."
            colunas={[
              { chave: 'nome', titulo: 'Nome' },
              {
                chave: 'status',
                titulo: 'Situação',
                render: (p) => (p.status === 'falando' ? 'Com a palavra' : 'Aguardando'),
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (p) =>
                  !podeEditar ? null : p.status === 'falando' ? (
                    <Botao
                      tamanho="pequeno"
                      variante="secundario"
                      disabled={enviando}
                      onClick={mudar(p.id, 'concluido')}
                    >
                      Encerrar fala
                    </Botao>
                  ) : (
                    <span className={s.linha}>
                      <Botao tamanho="pequeno" disabled={enviando} onClick={mudar(p.id, 'falando')}>
                        Dar a palavra
                      </Botao>
                      <Botao
                        tamanho="pequeno"
                        variante="fantasma"
                        disabled={enviando}
                        onClick={mudar(p.id, 'cancelado')}
                      >
                        Retirar
                      </Botao>
                    </span>
                  ),
              },
            ]}
          />
        )}
      </Conteudo>
    </Cartao>
  );
}

export function Chat({ id, mensagens }: { id: string; mensagens: Mensagem[] }) {
  const [texto, setTexto] = useState('');
  const { enviando, executar, aviso } = useAcao();
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!texto.trim()) return;
    if (await executar(() => chamar('assembleiaChat', { params: { id }, corpo: { texto } })))
      setTexto('');
  }
  return (
    <Cartao titulo="Chat">
      <p className={s.suave}>
        {EH_APP
          ? 'No aplicativo, dá para enviar mensagens, mas elas só aparecem na versão web.'
          : 'Aparecem só as mensagens enviadas enquanto esta tela está aberta.'}
      </p>
      <div className={css.chat} role="log" aria-label="Mensagens" tabIndex={0}>
        {mensagens.map((m) => (
          <p key={m.id}>
            <strong>{m.autor}</strong> {formatarDataHora(m.em)}
            <br />
            {m.texto}
          </p>
        ))}
      </div>
      {aviso}
      <form onSubmit={(e) => void enviar(e)}>
        <Campo
          rotulo="Mensagem"
          valor={texto}
          onValor={setTexto}
          maxLength={1000}
          autoComplete="off"
        />
        <Botao type="submit" tamanho="pequeno" carregando={enviando}>
          Enviar
        </Botao>
      </form>
    </Cartao>
  );
}
