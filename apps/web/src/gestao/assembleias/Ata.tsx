import { GESTAO } from '@kondify/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { chamar, mensagemDeErro } from '../../api/cliente';
import { useMe } from '../../api/consultas';
import type { RespostaDe } from '../../api/tipos';
import { Aviso, Botao, CaixaMarcacao, Campo, Cartao, useToast } from '../../ui';
import { baixarArquivo } from '../financeiro/arquivos';
import {
  BotaoConfirmar,
  Conteudo,
  Lista,
  useAcao,
  useConsulta,
  usePaginada,
  usePode,
} from '../painel/comum';
import s from '../painel/Comum.module.css';
import { AreaTexto } from './Edital';
import type { Assembleia } from './rotulos';
import css from './assembleias.module.css';

type DadosAta = RespostaDe<'assembleiaAtaObter'>;
type Membro = RespostaDe<'membroAtualizar'>;

const ATUALIZAR = ['ata', 'assembleia', 'assembleias', 'documentos'];

/** Ata: edição pela gestão, envio para assinatura e assinatura (PRD §9.4 e §9.5). */
export function Ata({ id, status }: { id: string; status: Assembleia['status'] }) {
  const podeEditar = usePode(GESTAO);
  const emRedacao = status === 'encerrada' || status === 'ata_em_redacao';
  const visivel = podeEditar || !emRedacao;
  const consulta = useConsulta(
    ['ata', id],
    (signal) => chamar('assembleiaAtaObter', { signal, params: { id } }),
    visivel,
  );
  if (!visivel)
    return (
      <Cartao titulo="Ata">
        <p>A gestão está escrevendo a ata.</p>
      </Cartao>
    );
  return (
    <Conteudo consulta={consulta}>
      {(ata) =>
        emRedacao ? (
          <Editor id={id} ata={ata} salva={status === 'ata_em_redacao'} />
        ) : (
          <Documento id={id} ata={ata} podeEditar={podeEditar && status === 'ata_em_assinatura'} />
        )
      }
    </Conteudo>
  );
}

/** Texto simples: linha que começa com "# " vira título. */
function Previa({ conteudo }: { conteudo: string }) {
  return (
    <div className={s.texto} role="region" aria-label="Texto da ata" tabIndex={0}>
      {conteudo
        .split('\n')
        .map((l, i) =>
          l.startsWith('# ') ? <h3 key={i}>{l.slice(2)}</h3> : <div key={i}>{l || ' '}</div>,
        )}
    </div>
  );
}

function Editor({ id, ata, salva }: { id: string; ata: DadosAta; salva: boolean }) {
  const [conteudo, setConteudo] = useState(ata.conteudo);
  const [previa, setPrevia] = useState(false);
  const { enviando, campos, executar, aviso } = useAcao(...ATUALIZAR);
  const mudou = !salva || conteudo !== ata.conteudo;

  const salvar = () =>
    executar(async () => {
      // O servidor troca aspas curvas e travessões, que o PDF não aceita.
      const r = await chamar('assembleiaAtaSalvar', { params: { id }, corpo: { conteudo } });
      setConteudo(r.conteudo);
    }, 'Rascunho salvo.');

  return (
    <>
      <Cartao titulo="Rascunho da ata">
        <p className={s.suave}>
          O texto veio da presença, da pauta e dos votos. Revise tudo e preencha quem foi o
          presidente e o secretário da mesa. A apuração do sistema entra sempre no fim do PDF. Para
          criar um título, comece a linha com &quot;# &quot;.
        </p>
        {aviso}
        {previa ? (
          <Previa conteudo={conteudo} />
        ) : (
          <AreaTexto
            rotulo="Texto da ata"
            valor={conteudo}
            onValor={setConteudo}
            maximo={200_000}
            linhas={20}
            erro={campos.conteudo}
          />
        )}
        <div className={s.linha}>
          <Botao carregando={enviando} onClick={() => void salvar()}>
            Salvar rascunho
          </Botao>
          <Botao variante="secundario" onClick={() => setPrevia((v) => !v)}>
            {previa ? 'Voltar a editar' : 'Ver como fica'}
          </Botao>
        </div>
      </Cartao>
      {mudou ? (
        <p className={s.suave}>Salve o rascunho para escolher quem assina.</p>
      ) : (
        <Finalizar id={id} />
      )}
    </>
  );
}

function Finalizar({ id }: { id: string }) {
  const [escolhidos, setEscolhidos] = useState<string[]>([]);
  const membros = usePaginada<Membro>(['membros', 'ata'], (cursor, signal) =>
    chamar('membrosListar', { signal, query: { cursor, limite: 100 } }),
  );
  return (
    <Cartao titulo="Enviar para assinatura">
      <p>
        Escolha o presidente e o secretário da mesa e, se quiser, outros presentes. Todos os
        escolhidos precisam assinar para a ata ser concluída.
      </p>
      <Lista consulta={membros}>
        {(itens) => {
          // Uma pessoa pode ter vários vínculos.
          const pessoas = new Map(itens.filter((m) => m.ativo).map((m) => [m.usuarioId, m.nome]));
          return (
            <fieldset className={s.grupo}>
              <legend>Quem assina</legend>
              {[...pessoas].map(([usuarioId, nome]) => (
                <CaixaMarcacao
                  key={usuarioId}
                  marcado={escolhidos.includes(usuarioId)}
                  onMarcado={(v) =>
                    setEscolhidos((l) => (v ? [...l, usuarioId] : l.filter((x) => x !== usuarioId)))
                  }
                >
                  {nome}
                </CaixaMarcacao>
              ))}
            </fieldset>
          );
        }}
      </Lista>
      {escolhidos.length < 2 ? (
        <p className={s.suave}>Escolha pelo menos o presidente e o secretário.</p>
      ) : (
        <BotaoConfirmar
          rotulo={`Gerar PDF e pedir ${escolhidos.length} assinaturas`}
          titulo="Enviar a ata para assinatura?"
          texto="O PDF é gerado, e os moradores já podem ler a ata. Se você editar depois, todos precisam assinar a nova versão."
          acao={() =>
            chamar('assembleiaAtaFinalizar', {
              params: { id },
              corpo: { signatarioUsuarioIds: escolhidos },
            })
          }
          sucesso="Ata enviada para assinatura."
          atualizar={ATUALIZAR}
        />
      )}
    </Cartao>
  );
}

export function Documento({
  id,
  ata,
  podeEditar,
  rotaDocumentos = '/gestao/documentos',
}: {
  id: string;
  ata: DadosAta;
  podeEditar: boolean;
  rotaDocumentos?: string;
}) {
  const me = useMe();
  const avisar = useToast();
  const { documentoId, hashSha256, signatariosPendentes: pendentes } = ata;
  if (!documentoId || !hashSha256) return null;
  // O nome só decide se o botão aparece: quem confere o signatário é a API.
  const faltaEu = !!me.data && pendentes.includes(me.data.nome);
  return (
    <Cartao titulo="Ata">
      {pendentes.length ? (
        <Aviso tipo="info" titulo="Faltam assinaturas">
          <ul className={css.lista}>
            {pendentes.map((nome, i) => (
              <li key={i}>{nome}</li>
            ))}
          </ul>
        </Aviso>
      ) : (
        <Aviso tipo="sucesso">
          <p>
            Assinada por todos. A versão com o manifesto está em{' '}
            <Link to={rotaDocumentos}>Documentos</Link>.
          </p>
        </Aviso>
      )}
      <Previa conteudo={ata.conteudo} />
      <p>
        SHA-256 do PDF: <span className={css.hash}>{hashSha256}</span>
      </p>
      <div className={s.linha}>
        <Botao
          variante="secundario"
          tamanho="pequeno"
          onClick={() =>
            void baixarArquivo('documentoBaixar', { id: documentoId }, 'ata.pdf').catch((e) =>
              avisar(mensagemDeErro(e), 'erro'),
            )
          }
        >
          Baixar o PDF
        </Botao>
        {podeEditar ? (
          <BotaoConfirmar
            rotulo="Voltar para a edição"
            titulo="Voltar a ata para a edição?"
            texto="Esta versão deixa de valer, mesmo que alguém já tenha assinado. Depois de editar, todos precisam assinar a nova."
            acao={() =>
              chamar('assembleiaAtaSalvar', { params: { id }, corpo: { conteudo: ata.conteudo } })
            }
            sucesso="A ata voltou para a edição."
            atualizar={ATUALIZAR}
          />
        ) : null}
      </div>
      {faltaEu ? <Assinar documentoId={documentoId} hashSha256={hashSha256} /> : null}
    </Cartao>
  );
}

/** Assinatura com código por e-mail. Serve para qualquer documento com signatários. */
export function Assinar({ documentoId, hashSha256 }: { documentoId: string; hashSha256: string }) {
  const params = { id: documentoId };
  const [enviadoPara, setEnviadoPara] = useState<string | null>(null);
  const [codigo, setCodigo] = useState('');
  const [aceite, setAceite] = useState(false);
  const [erroAceite, setErroAceite] = useState<string | null>(null);
  const { enviando, campos, executar, aviso } = useAcao(...ATUALIZAR);

  const pedir = () =>
    void executar(async () => {
      const r = await chamar('assinarCodigo', { params, corpo: { canal: 'email' } });
      setEnviadoPara(r.enviadoPara);
      setCodigo('');
    });

  async function assinar(e: FormEvent) {
    e.preventDefault();
    if (!aceite) return setErroAceite('Confirme que leu e concorda com o documento.');
    await executar(
      () => chamar('assinar', { params, corpo: { codigo, hashSha256, aceite: true } }),
      'Documento assinado.',
    );
  }

  return (
    <section aria-label="Assinar" className={s.pilha}>
      <h3>Assinar</h3>
      {aviso}
      {enviadoPara === null ? (
        <p>
          <Botao carregando={enviando} onClick={pedir}>
            Receber o código para assinar
          </Botao>
        </p>
      ) : (
        <form onSubmit={(e) => void assinar(e)} noValidate className={s.pilha}>
          <p>
            Enviamos um código de 6 dígitos para seu e-mail. Ele vale por 10 minutos. ({enviadoPara}
            )
          </p>
          <Campo
            rotulo="Código"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            valor={codigo}
            onValor={setCodigo}
            erro={campos.codigo}
          />
          <CaixaMarcacao
            marcado={aceite}
            onMarcado={(v) => {
              setAceite(v);
              setErroAceite(null);
            }}
            erro={erroAceite}
          >
            Li e concordo com o documento de hash <span className={css.hash}>{hashSha256}</span>.
          </CaixaMarcacao>
          <div className={s.linha}>
            <Botao type="submit" carregando={enviando}>
              Assinar
            </Botao>
            <Botao variante="fantasma" disabled={enviando} onClick={pedir}>
              Enviar outro código
            </Botao>
          </div>
        </form>
      )}
    </section>
  );
}
