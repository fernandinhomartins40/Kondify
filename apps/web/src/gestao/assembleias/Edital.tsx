import { MODALIDADES_ASSEMBLEIA, TIPOS_ASSEMBLEIA, TIPOS_QUORUM } from '@kondify/shared';
import { AssembleiaEntrada } from '@kondify/shared/api';
import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { validar } from '../../app/formulario';
import { Aviso, Botao, CaixaMarcacao, Campo, Cartao, Seletor } from '../../ui';
import { enviarArquivo } from '../financeiro/arquivos';
import { Conteudo, useAcao, useConsulta } from '../painel/comum';
import s from '../painel/Comum.module.css';
import {
  ROTULO_MODALIDADE,
  ROTULO_QUORUM,
  ROTULO_TIPO,
  lerPercentual,
  paraCampo,
  paraIso,
  type Assembleia,
  type Item,
} from './rotulos';
import css from './assembleias.module.css';

interface ItemForm {
  chave: number;
  titulo: string;
  descricao: string;
  quorum: Item['quorum'];
  percentual: string;
  /** Uma por linha. Vazio = sim, não e abstenção. */
  opcoes: string;
  encerraEm: string;
}

let proximaChave = 0;
const novoItem = (): ItemForm => ({
  chave: proximaChave++,
  titulo: '',
  descricao: '',
  quorum: 'maioria_simples',
  percentual: '',
  opcoes: '',
  encerraEm: '',
});

const PADRAO = 'sim,nao,abstencao';

function itemGravado(i: Item): ItemForm {
  return {
    ...novoItem(),
    titulo: i.titulo,
    descricao: i.descricao ?? '',
    quorum: i.quorum,
    opcoes: i.opcoes.join() === PADRAO ? '' : i.opcoes.filter((o) => o !== 'abstencao').join('\n'),
    encerraEm: paraCampo(i.encerraEm),
  };
}

const opcoesDe = <T extends string>(lista: readonly T[], rotulos: Record<T, string>) =>
  lista.map((valor) => ({ valor, rotulo: rotulos[valor] }));

/** /gestao/assembleias/nova */
export function NovaAssembleia() {
  return (
    <div className={s.pilha}>
      <h1>Nova assembleia</h1>
      <FormEdital atual={null} />
    </div>
  );
}

/** /gestao/assembleias/:id/editar */
export function EditarAssembleia() {
  const { id = '' } = useParams();
  const consulta = useConsulta(['assembleia', id], (signal) =>
    chamar('assembleiaObter', { signal, params: { id } }),
  );
  return (
    <div className={s.pilha}>
      <h1>Editar edital</h1>
      <Conteudo consulta={consulta}>
        {(a) =>
          a.status === 'rascunho' ? (
            <FormEdital key={a.id} atual={a} />
          ) : (
            <p>
              Depois da convocação, o edital não muda.{' '}
              <Link to={`/gestao/assembleias/${a.id}`}>Voltar</Link>
            </p>
          )
        }
      </Conteudo>
    </div>
  );
}

function FormEdital({ atual }: { atual: Assembleia | null }) {
  const navegar = useNavigate();
  const idAnexos = useId();
  const { enviando, campos, setCampos, executar, aviso } = useAcao('assembleias', 'assembleia');
  const [tipo, setTipo] = useState(atual?.tipo ?? 'AGE');
  const [titulo, setTitulo] = useState(atual?.titulo ?? '');
  const [modalidade, setModalidade] = useState(atual?.modalidade ?? 'virtual');
  const [dataHora, setDataHora] = useState(paraCampo(atual?.dataHora ?? null));
  const [encerraEm, setEncerraEm] = useState(paraCampo(atual?.encerraEm ?? null));
  const [linkVideo, setLinkVideo] = useState(atual?.linkVideo ?? '');
  const [instrucoes, setInstrucoes] = useState(atual?.instrucoes ?? '');
  const [itens, setItens] = useState<ItemForm[]>(() =>
    atual ? atual.itens.map(itemGravado) : [novoItem()],
  );
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [confirmou, setConfirmou] = useState(false);

  const mudar = (chave: number, dados: Partial<ItemForm>) =>
    setItens((l) => l.map((i) => (i.chave === chave ? { ...i, ...dados } : i)));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const problemas: Record<string, string> = {};
    // O contrato não aceita apagar estes dois campos num rascunho já gravado.
    if (atual?.encerraEm && !encerraEm)
      problemas.encerraEm =
        'Não dá para apagar o encerramento. Troque a data ou crie outro edital.';
    if (atual?.linkVideo && !linkVideo)
      problemas.linkVideo = 'Não dá para apagar o link. Troque o link ou crie outro edital.';
    const pauta = itens.map((i, n) => {
      const pb = i.quorum === 'personalizado' ? lerPercentual(i.percentual) : undefined;
      if (pb === null)
        problemas[`pauta.${n}.quorumPersonalizadoPontosBase`] =
          'Informe um percentual entre 0,01 e 100.';
      const opcoes = i.opcoes
        .split('\n')
        .map((o) => o.trim())
        .filter(Boolean);
      return {
        titulo: i.titulo,
        descricao: i.descricao || undefined,
        quorum: i.quorum,
        quorumPersonalizadoPontosBase: pb ?? undefined,
        secreto: false,
        opcoes: opcoes.length ? opcoes : undefined,
        encerraEm: paraIso(i.encerraEm),
      };
    });
    const v = validar(AssembleiaEntrada, {
      tipo,
      titulo,
      modalidade,
      dataHora: paraIso(dataHora) ?? '',
      encerraEm: paraIso(encerraEm),
      linkVideo: linkVideo || undefined,
      instrucoes: instrucoes || undefined,
      pauta,
      confirmouRequisitosLegais: confirmou,
    });
    if (!dataHora) problemas.dataHora = 'Informe a data e a hora.';
    if (!v.ok || Object.keys(problemas).length)
      return setCampos({ ...(v.ok ? {} : v.campos), ...problemas });

    let id = atual?.id;
    const ok = await executar(
      async () => {
        const anexoIds: string[] = [];
        for (const a of arquivos) anexoIds.push(await enviarArquivo(a));
        const { anexoIds: _, ...corpo } = v.dados;
        const r = atual
          ? await chamar('assembleiaAtualizar', {
              params: { id: atual.id },
              corpo: { ...corpo, ...(anexoIds.length && { anexoIds }) },
            })
          : await chamar('assembleiaCriar', { corpo: { ...corpo, anexoIds } });
        id = r.id;
      },
      atual ? 'Edital salvo.' : 'Rascunho criado. Revise e convoque.',
    );
    if (ok) navegar(`/gestao/assembleias/${id}`);
  }

  return (
    <form className={s.pilha} onSubmit={(e) => void salvar(e)} noValidate>
      <Cartao titulo="Dados">
        <div className={s.grade}>
          <Seletor
            rotulo="Tipo"
            valor={tipo}
            onValor={(x) => setTipo(x as Assembleia['tipo'])}
            opcoes={opcoesDe(TIPOS_ASSEMBLEIA, ROTULO_TIPO)}
          />
          <Campo
            rotulo="Título"
            valor={titulo}
            onValor={setTitulo}
            erro={campos.titulo}
            maxLength={200}
          />
          <Seletor
            rotulo="Modalidade"
            valor={modalidade}
            onValor={(x) => setModalidade(x as Assembleia['modalidade'])}
            opcoes={opcoesDe(MODALIDADES_ASSEMBLEIA, ROTULO_MODALIDADE)}
          />
          <Campo
            rotulo="Início"
            type="datetime-local"
            valor={dataHora}
            onValor={setDataHora}
            erro={campos.dataHora}
            ajuda="Horário de Brasília"
          />
          <Campo
            rotulo="Encerramento da votação"
            type="datetime-local"
            opcional
            valor={encerraEm}
            onValor={setEncerraEm}
            erro={campos.encerraEm}
            ajuda="Só para votação com prazo, de até 60 dias. Com prazo, a votação não pode ser encerrada antes. Numa sessão ao vivo, deixe em branco."
          />
          <Campo
            rotulo="Link do vídeo"
            type="url"
            opcional
            valor={linkVideo}
            onValor={setLinkVideo}
            erro={campos.linkVideo}
            ajuda="Jitsi, Meet ou Zoom (https)"
          />
        </div>
        <AreaTexto
          rotulo="Instruções de acesso (opcional)"
          valor={instrucoes}
          onValor={setInstrucoes}
          maximo={5000}
          erro={campos.instrucoes}
        />
        <label htmlFor={idAnexos}>Anexos (opcional)</label>
        <input
          id={idAnexos}
          type="file"
          multiple
          accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx"
          onChange={(e) => setArquivos([...(e.target.files ?? [])].slice(0, 20))}
        />
        {atual ? <p className={s.suave}>Os anexos escolhidos aqui substituem os atuais.</p> : null}
      </Cartao>

      {itens.map((i, n) => {
        const erro = (campo: string) => campos[`pauta.${n}.${campo}`];
        return (
          <Cartao
            key={i.chave}
            titulo={`Item ${n + 1} da pauta`}
            acoes={
              itens.length > 1 ? (
                <Botao
                  variante="fantasma"
                  tamanho="pequeno"
                  onClick={() => setItens((l) => l.filter((x) => x.chave !== i.chave))}
                >
                  Remover item {n + 1}
                </Botao>
              ) : null
            }
          >
            <div className={s.grade}>
              <Campo
                rotulo="O que será votado"
                valor={i.titulo}
                onValor={(titulo) => mudar(i.chave, { titulo })}
                erro={erro('titulo')}
                maxLength={300}
              />
              <Seletor
                rotulo="Quórum"
                valor={i.quorum}
                onValor={(q) => mudar(i.chave, { quorum: q as Item['quorum'] })}
                opcoes={opcoesDe(TIPOS_QUORUM, ROTULO_QUORUM)}
                ajuda="Confira na convenção e na lei."
              />
              {i.quorum === 'personalizado' ? (
                <Campo
                  rotulo="Percentual do condomínio"
                  inputMode="decimal"
                  valor={i.percentual}
                  onValor={(percentual) => mudar(i.chave, { percentual })}
                  erro={erro('quorumPersonalizadoPontosBase')}
                  ajuda="Exemplo: 75 ou 66,67"
                />
              ) : null}
              <Campo
                rotulo="Prazo deste item"
                type="datetime-local"
                opcional
                valor={i.encerraEm}
                onValor={(encerraEm) => mudar(i.chave, { encerraEm })}
                erro={erro('encerraEm')}
              />
            </div>
            <AreaTexto
              rotulo="Descrição (opcional)"
              valor={i.descricao}
              onValor={(descricao) => mudar(i.chave, { descricao })}
              maximo={5000}
              erro={erro('descricao')}
            />
            <AreaTexto
              rotulo="Opções de voto (opcional)"
              valor={i.opcoes}
              onValor={(opcoes) => mudar(i.chave, { opcoes })}
              maximo={2100}
              erro={erro('opcoes')}
              ajuda="Uma por linha. Em branco: sim, não e abstenção. A abstenção sempre entra. A opção mais votada precisa atingir o quórum sozinha, e empate não elege."
            />
          </Cartao>
        );
      })}
      <p>
        <Botao
          variante="secundario"
          disabled={itens.length >= 50}
          onClick={() => setItens((l) => [...l, novoItem()])}
        >
          Adicionar item
        </Botao>
      </p>
      <p className={s.suave}>
        O voto secreto está desativado: o sistema ainda não consegue garantir o sigilo.
      </p>

      <Cartao titulo="Requisitos da assembleia eletrônica">
        <p>O Código Civil (art. 1.354-A, incluído pela Lei 14.309/2022) exige que:</p>
        <ul>
          <li>a convenção do condomínio não proíba a assembleia eletrônica;</li>
          <li>os condôminos possam falar, debater e votar;</li>
          <li>a convocação diga como será a assembleia, como participar e como votar;</li>
          <li>a sessão permanente dure no máximo 60 dias.</li>
        </ul>
        <CaixaMarcacao
          marcado={confirmou}
          onMarcado={setConfirmou}
          erro={campos.confirmouRequisitosLegais}
        >
          Conferi a convenção e confirmo estes requisitos.
        </CaixaMarcacao>
      </Cartao>

      {Object.keys(campos).length ? (
        <Aviso tipo="alerta">
          <p>Confira os campos com erro.</p>
        </Aviso>
      ) : null}
      {aviso}
      <div className={s.linha}>
        <Botao type="submit" carregando={enviando}>
          {atual ? 'Salvar edital' : 'Criar rascunho'}
        </Botao>
        <Link to={atual ? `/gestao/assembleias/${atual.id}` : '/gestao/assembleias'}>Cancelar</Link>
      </div>
    </form>
  );
}

export function AreaTexto({
  rotulo,
  valor,
  onValor,
  maximo,
  linhas = 3,
  erro,
  ajuda,
}: {
  rotulo: string;
  valor: string;
  onValor: (v: string) => void;
  maximo: number;
  linhas?: number;
  erro?: string;
  ajuda?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id}>{rotulo}</label>
      <textarea
        id={id}
        rows={linhas}
        maxLength={maximo}
        value={valor}
        onChange={(e) => onValor(e.target.value)}
        aria-invalid={erro ? true : undefined}
        aria-describedby={`${id}-nota`}
        className={css.area}
      />
      <p id={`${id}-nota`} className={s.suave} role={erro ? 'alert' : undefined}>
        {erro ?? ajuda}
      </p>
    </div>
  );
}
