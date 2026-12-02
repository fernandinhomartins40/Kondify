/** /m/assembleias: edital, presença, procuração, voto, fala, ata e assinatura (PRD §9). */
import { useQueryClient } from '@tanstack/react-query';
import { MENSAGENS_ERRO } from '@kondify/shared/api';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErroApi, chamar } from '../api/cliente';
import { useMe } from '../api/consultas';
import { Chat, CONSULTAS, EM_SESSAO, Presencas, Resultado } from '../gestao/assembleias/Assembleia';
import { Documento } from '../gestao/assembleias/Ata';
import { useEventos } from '../gestao/assembleias/eventos';
import {
  ROTULO_ITEM,
  ROTULO_MODALIDADE,
  ROTULO_QUORUM,
  ROTULO_STATUS,
  ROTULO_TIPO,
  rotuloOpcao,
  type Assembleia as Dados,
  type Item,
} from '../gestao/assembleias/rotulos';
import { Pagina, Texto } from '../gestao/comunicados/comum';
import { Acao, Baixar, gravar, useDados } from '../gestao/financeiro/comum';
import { formatarDataHora, useAcao, useConsulta } from '../gestao/painel/comum';
import { EH_APP } from '../nativo/plataforma';
import { Aviso, Botao, Cartao, Seletor, useToast } from '../ui';
import { Cartoes, Itens, SeletorMinhaUnidade, Ver, useMinhasUnidades } from './comum';

const COM_ATA: Dados['status'][] = ['ata_em_assinatura', 'concluida'];
const LINK = 'Ver cobranças.';

const STATUS_PROCURACAO = {
  pendente: 'Esperando conferência',
  valida: 'Válida',
  rejeitada: 'Recusada',
  revogada: 'Revogada',
} as const;

interface UnidadeDoVoto {
  id: string;
  rotulo: string;
}

export function Assembleias() {
  return (
    <Pagina titulo="Assembleias">
      <Itens
        rota="assembleiasListar"
        filtro={(a) => a.status !== 'rascunho'}
        vazio="Nenhuma assembleia ainda."
      >
        {(itens) => (
          <Cartoes rotulo="Assembleias">
            {itens.map((a) => (
              <li key={a.id}>
                <h2>
                  <Link to={`/m/assembleias/${a.id}`}>{a.titulo}</Link>
                </h2>
                <p>
                  {ROTULO_STATUS[a.status]}. {formatarDataHora(a.dataHora)}
                </p>
              </li>
            ))}
          </Cartoes>
        )}
      </Itens>
    </Pagina>
  );
}

/** Unidades em que a pessoa pode representar: as próprias e as com procuração válida. */
function useUnidadesDoVoto(assembleiaId: string) {
  const { data: me } = useMe();
  const minhas = useMinhasUnidades();
  const procuracoes = useDados('assembleiaProcuracoes', { params: { id: assembleiaId } });
  const unidades = new Map<string, UnidadeDoVoto>();
  for (const u of minhas) if (u.subtipo === 'proprietario') unidades.set(u.id, u);
  // O contrato não traz o id do procurador. O nome só decide o que aparece: quem confere é a API.
  for (const p of procuracoes.data?.itens ?? [])
    if (p.status === 'valida' && p.procuradorNome === me?.nome && !unidades.has(p.unidadeId))
      unidades.set(p.unidadeId, {
        id: p.unidadeId,
        rotulo:
          minhas.find((u) => u.id === p.unidadeId)?.rotulo ?? `Unidade de ${p.outorganteNome}`,
      });
  return { unidades: [...unidades.values()], procuracoes };
}

/** /m/assembleias/:id */
export function Assembleia() {
  const { id = '' } = useParams();
  // A chave impede que o voto ou a unidade escolhida passe de uma assembleia para outra.
  return (
    <Pagina titulo="Assembleia">
      <Link to="/m/assembleias">Voltar às assembleias</Link>
      <Detalhe key={id} id={id} />
    </Pagina>
  );
}

function Detalhe({ id }: { id: string }) {
  const cliente = useQueryClient();
  const consulta = useConsulta(['assembleia', id], (signal) =>
    chamar('assembleiaObter', { signal, params: { id } }),
  );
  const emSessao = EM_SESSAO.includes(consulta.data?.status ?? '');
  const { conectado, mensagens } = useEventos(id, emSessao, (tipo) => {
    for (const nome of CONSULTAS[tipo]) void cliente.invalidateQueries({ queryKey: [nome] });
  });
  const { unidades, procuracoes } = useUnidadesDoVoto(id);
  const [escolhida, setEscolhida] = useState('');
  const [votos, setVotos] = useState<Record<string, { opcao: string; em: number }>>({});
  const unidade = unidades.find((u) => u.id === escolhida) ?? unidades[0];

  return (
    <Ver consulta={consulta}>
      {(a) => (
        <>
          <Edital a={a} />
          {emSessao ? (
            <Cartao titulo="Participar">
              <p role="status">
                {conectado ? 'Atualização em tempo real.' : 'A tela se atualiza a cada 5 segundos.'}
              </p>
              {unidade ? (
                <>
                  <SeletorMinhaUnidade
                    unidades={unidades}
                    valor={unidade.id}
                    onValor={setEscolhida}
                  />
                  <Presenca key={unidade.id} id={id} unidade={unidade} />
                </>
              ) : (
                <p>Só o proprietário, ou quem tem procuração válida, registra a presença e vota.</p>
              )}
            </Cartao>
          ) : null}
          {a.itens.map((item) => {
            // `meuVoto` vale para uma unidade só. Com várias, não diz de qual é o voto.
            const umaSo = unidades.length === 1;
            const chave = `${item.id}:${unidade?.id}`;
            const local = votos[chave];
            // A resposta do voto vale até a próxima consulta, que pode trazer a troca do coproprietário.
            const recente = !!local && (!umaSo || local.em >= consulta.dataUpdatedAt);
            return (
              <CartaoItem
                key={chave}
                a={a}
                item={item}
                unidade={emSessao ? unidade : undefined}
                voto={recente ? local.opcao : umaSo ? item.meuVoto : null}
                aoVotar={(opcao) => setVotos((v) => ({ ...v, [chave]: { opcao, em: Date.now() } }))}
              />
            );
          })}
          {emSessao ? (
            <>
              <Fala id={id} />
              <Presencas id={id} />
              {/* O app nativo não recebe as mensagens em tempo real (D4). */}
              {EH_APP ? null : <Chat id={id} mensagens={mensagens} />}
            </>
          ) : null}
          {a.convocadaEm ? (
            <Procuracoes
              a={a}
              podeMudar={a.status === 'convocada' || emSessao}
              consulta={procuracoes}
            />
          ) : null}
          {COM_ATA.includes(a.status) ? <Ata id={id} /> : null}
          {a.status === 'encerrada' || a.status === 'ata_em_redacao' ? (
            <Cartao titulo="Ata">
              <p>A gestão está escrevendo a ata.</p>
            </Cartao>
          ) : null}
        </>
      )}
    </Ver>
  );
}

function Edital({ a }: { a: Dados }) {
  return (
    <Cartao titulo={a.titulo}>
      <p>
        <strong>{ROTULO_STATUS[a.status]}</strong>
      </p>
      <p>
        {ROTULO_TIPO[a.tipo]}. {ROTULO_MODALIDADE[a.modalidade]}.
      </p>
      <p>Início: {formatarDataHora(a.dataHora)}</p>
      {a.encerraEm ? <p>Votação até: {formatarDataHora(a.encerraEm)}</p> : null}
      {a.linkVideo?.startsWith('https://') ? (
        <p>
          <a href={a.linkVideo} target="_blank" rel="noopener noreferrer">
            Abrir o vídeo (nova janela)
          </a>
        </p>
      ) : null}
      {a.instrucoes ? <Texto>{a.instrucoes}</Texto> : null}
      {a.anexos.length ? (
        <>
          <h3>Anexos do edital</h3>
          <ul>
            {a.anexos.map((x) => (
              <li key={x.id}>
                <Baixar rota="arquivoBaixar" params={{ id: x.id }} nome={x.nome}>
                  {x.nome}
                </Baixar>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Cartao>
  );
}

function Presenca({ id, unidade }: { id: string; unidade: UnidadeDoVoto }) {
  const { enviando, executar, aviso } = useAcao('presencas');
  const presencas = useConsulta(['presencas', id], (signal) =>
    chamar('assembleiaPresencas', { signal, params: { id } }),
  );
  if (presencas.data?.itens.some((p) => p.unidadeId === unidade.id))
    return <p>Presença registrada: {unidade.rotulo}.</p>;
  return (
    <>
      {aviso}
      <Botao
        carregando={enviando}
        onClick={() =>
          void executar(
            () =>
              chamar('assembleiaPresenca', { params: { id }, corpo: { unidadeId: unidade.id } }),
            'Presença registrada.',
          )
        }
      >
        Registrar presença de {unidade.rotulo}
      </Botao>
    </>
  );
}

function CartaoItem({
  a,
  item,
  unidade,
  voto,
  aoVotar,
}: {
  a: Dados;
  item: Item;
  unidade: UnidadeDoVoto | undefined;
  voto: string | null;
  aoVotar: (opcao: string) => void;
}) {
  return (
    <Cartao titulo={`${item.ordem}. ${item.titulo}`}>
      {item.descricao ? <Texto>{item.descricao}</Texto> : null}
      <p>
        {ROTULO_ITEM[item.status]}. Quórum: {ROTULO_QUORUM[item.quorum]}.
      </p>
      {item.encerraEm ? <p>Prazo: {formatarDataHora(item.encerraEm)}</p> : null}
      <Resultado item={item} />
      {item.secreto ? (
        <Aviso tipo="alerta">
          <p>O voto secreto está desativado. Este item não pode ser votado.</p>
        </Aviso>
      ) : (
        <>
          {voto ? (
            <p role="status">
              Voto registrado{unidade ? ` de ${unidade.rotulo}` : ''}: {rotuloOpcao(voto)}
            </p>
          ) : null}
          {unidade && item.status === 'aberto' ? (
            <Votar a={a} item={item} unidade={unidade} jaVotou={!!voto} aoVotar={aoVotar} />
          ) : null}
        </>
      )}
    </Cartao>
  );
}

function Votar({
  a,
  item,
  unidade,
  jaVotou,
  aoVotar,
}: {
  a: Dados;
  item: Item;
  unidade: UnidadeDoVoto;
  jaVotou: boolean;
  aoVotar: (opcao: string) => void;
}) {
  const [opcao, setOpcao] = useState('');
  const [bloqueado, setBloqueado] = useState(false);
  const { enviando, executar, aviso } = useAcao('assembleia');
  const avisar = useToast();
  // O estado só muda no próximo desenho; a ref barra o toque duplo na hora.
  const emCurso = useRef(false);

  async function votar(e: FormEvent) {
    e.preventDefault();
    if (!opcao || emCurso.current) return;
    emCurso.current = true;
    await executar(async () => {
      setBloqueado(false);
      try {
        const r = await chamar('assembleiaVotar', {
          params: { id: a.id, itemId: item.id },
          corpo: { unidadeId: unidade.id, opcao },
        });
        // Só o que o servidor confirmou.
        if (r.opcao) aoVotar(r.opcao);
        setOpcao('');
        avisar('Voto registrado.', 'sucesso');
      } catch (erro) {
        if (!(erro instanceof ErroApi && erro.codigo === 'voto_bloqueado')) throw erro;
        setBloqueado(true);
      }
    });
    emCurso.current = false;
  }

  return (
    <form onSubmit={(e) => void votar(e)} noValidate>
      {aviso}
      {bloqueado ? (
        <Aviso tipo="alerta">
          <p>
            {MENSAGENS_ERRO.voto_bloqueado.replace(LINK, '')}
            <Link to="/m/cobrancas">{LINK}</Link>
          </p>
        </Aviso>
      ) : null}
      <Seletor
        rotulo={`${jaVotou ? 'Trocar o voto' : 'Voto'} de ${unidade.rotulo}`}
        vazio="Escolha"
        valor={opcao}
        onValor={setOpcao}
        opcoes={item.opcoes.map((o) => ({ valor: o, rotulo: rotuloOpcao(o) }))}
        ajuda="Dá para trocar até o fim da votação do item."
      />
      <Botao type="submit" disabled={!opcao} carregando={enviando}>
        Confirmar voto
      </Botao>
    </form>
  );
}

function Fala({ id }: { id: string }) {
  const { enviando, executar, aviso } = useAcao('fala');
  const [pedido, setPedido] = useState<string | null>(null);
  const consulta = useConsulta(['fala', id], (signal) =>
    chamar('assembleiaFalaListar', { signal, params: { id } }),
  );
  return (
    <Cartao titulo="Pedidos de fala">
      {aviso}
      <Ver consulta={consulta}>
        {({ itens }) => (
          <>
            {itens.length ? (
              <ol>
                {itens.map((p) => (
                  <li key={p.id}>
                    {p.nome}
                    {p.status === 'falando' ? ' (com a palavra)' : ''}
                  </li>
                ))}
              </ol>
            ) : (
              <p>Ninguém pediu a palavra.</p>
            )}
            {/* Pedir de novo não cria outro pedido: a API devolve o que já existe. */}
            {itens.some((p) => p.id === pedido) ? (
              <p role="status">Você está na fila.</p>
            ) : (
              <Botao
                variante="secundario"
                carregando={enviando}
                onClick={() =>
                  void executar(async () => {
                    setPedido((await chamar('assembleiaFalaPedir', { params: { id } })).id);
                  }, 'Pedido de fala registrado.')
                }
              >
                Pedir a palavra
              </Botao>
            )}
          </>
        )}
      </Ver>
    </Cartao>
  );
}

/**
 * Até onde o contrato permite: o morador não tem como escolher outra pessoa da lista de membros,
 * e a procuração digital não traz o documento para assinar.
 */
function Procuracoes({
  a,
  podeMudar,
  consulta,
}: {
  a: Dados;
  podeMudar: boolean;
  consulta: ReturnType<typeof useUnidadesDoVoto>['procuracoes'];
}) {
  const { data: me } = useMe();
  const minhas = useMinhasUnidades();
  const params = { id: a.id };
  const inquilino = minhas.filter((u) => u.subtipo !== 'proprietario');
  return (
    <Cartao titulo="Procurações">
      <Ver consulta={consulta}>
        {({ itens }) => {
          // Quem também é da gestão recebe as de todos.
          const doUsuario = itens.filter(
            (p) => p.outorganteNome === me?.nome || p.procuradorNome === me?.nome,
          );
          const ativa = (unidadeId: string) =>
            doUsuario.some(
              (p) => p.unidadeId === unidadeId && ['pendente', 'valida'].includes(p.status),
            );
          return (
            <>
              {doUsuario.length ? (
                <Cartoes rotulo="Procurações">
                  {doUsuario.map((p) => (
                    <li key={p.id}>
                      <p>
                        De {p.outorganteNome} para {p.procuradorNome ?? 'não informado'}.{' '}
                        {p.tipo === 'digital' && p.status === 'pendente'
                          ? 'Esperando a assinatura do proprietário, que ainda não pode ser feita por aqui'
                          : STATUS_PROCURACAO[p.status]}
                        .
                      </p>
                      {podeMudar &&
                      p.outorganteNome === me?.nome &&
                      (p.status === 'pendente' || p.status === 'valida') ? (
                        <Acao
                          rotulo="Revogar"
                          titulo="Revogar a procuração?"
                          descricao="O procurador deixa de representar a unidade nesta assembleia."
                          variante="perigo"
                          enviar={gravar('assembleiaProcuracaoRevogar', {
                            ...params,
                            itemId: p.id,
                          })}
                          sucesso="Procuração revogada."
                        />
                      ) : null}
                    </li>
                  ))}
                </Cartoes>
              ) : (
                <p>Nenhuma procuração sua.</p>
              )}
              {podeMudar
                ? inquilino
                    .filter((u) => !ativa(u.id))
                    .map((u) => (
                      <Acao
                        key={u.id}
                        rotulo={`Enviar procuração de ${u.rotulo}`}
                        descricao="Envie o PDF assinado pelo proprietário, dando a você o direito de representar a unidade. O síndico confere antes de valer."
                        campos={[
                          {
                            nome: 'arquivoId',
                            rotulo: 'PDF da procuração',
                            tipo: 'arquivo',
                            aceita: '.pdf',
                          },
                        ]}
                        enviar={gravar('assembleiaProcuracaoCriar', params, {
                          unidadeId: u.id,
                          tipo: 'pdf',
                        })}
                        sucesso="Procuração enviada. Agora o síndico confere."
                      />
                    ))
                : null}
              {podeMudar ? (
                <p>Para dar uma procuração a outra pessoa, fale com o síndico.</p>
              ) : null}
            </>
          );
        }}
      </Ver>
    </Cartao>
  );
}

function Ata({ id }: { id: string }) {
  const consulta = useConsulta(['ata', id], (signal) =>
    chamar('assembleiaAtaObter', { signal, params: { id } }),
  );
  return (
    <Ver consulta={consulta}>
      {(ata) => <Documento id={id} ata={ata} podeEditar={false} rotaDocumentos="/m/documentos" />}
    </Ver>
  );
}
