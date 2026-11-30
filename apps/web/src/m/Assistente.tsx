/**
 * /m/assistente (PRD §11). A resposta da IA é mostrada só como texto simples: nada de HTML,
 * Markdown ou links. A conversa fica só na memória desta tela.
 */
import { useRef, useState, type FormEvent } from 'react';
import { ErroApi, chamar } from '../api/cliente';
import type { RespostaDe } from '../api/tipos';
import { Pagina, TextoLongo } from '../gestao/comunicados/comum';
import { Baixar, useDados } from '../gestao/financeiro/comum';
import { useAcao } from '../gestao/painel/comum';
import { Aviso, Botao, Cartao } from '../ui';
import { Cartoes, Ver } from './comum';
import s from './m.module.css';

type Resposta = RespostaDe<'iaAssistente'> & { pergunta: string };

const Desligado = () => (
  <Aviso tipo="info">
    <p>
      O assistente não está disponível neste condomínio. Veja os documentos ou fale com o síndico.
    </p>
  </Aviso>
);

function Conversa() {
  const [pergunta, setPergunta] = useState('');
  const [respostas, setRespostas] = useState<Resposta[]>([]);
  const [desligado, setDesligado] = useState(false);
  const { enviando, campos, executar, aviso } = useAcao();
  const emCurso = useRef(false);

  async function perguntar(e: FormEvent) {
    e.preventDefault();
    if (emCurso.current) return;
    emCurso.current = true;
    await executar(async () => {
      try {
        const r = await chamar('iaAssistente', { corpo: { pergunta } });
        setRespostas((l) => [{ ...r, pergunta }, ...l]);
        setPergunta('');
      } catch (erro) {
        const semIa =
          erro instanceof ErroApi && (erro.status === 501 || erro.codigo === 'ia_desligada');
        if (!semIa) throw erro;
        setDesligado(true);
      }
    });
    emCurso.current = false;
  }

  if (desligado) return <Desligado />;
  return (
    <>
      <Cartao titulo="Sua pergunta">
        <p>
          O assistente usa inteligência artificial e os documentos públicos do condomínio. Ele pode
          errar: confira o documento citado. Não escreva dados pessoais.
        </p>
        <form onSubmit={(e) => void perguntar(e)} noValidate>
          {aviso}
          <TextoLongo
            rotulo="Pergunta"
            maxLength={1000}
            valor={pergunta}
            onValor={setPergunta}
            erro={campos.pergunta}
          />
          <Botao type="submit" carregando={enviando}>
            Perguntar
          </Botao>
        </form>
      </Cartao>
      <div aria-live="polite">
        {respostas.length ? (
          <Cartoes rotulo="Respostas">
            {respostas.map((r, i) => (
              <li key={respostas.length - i}>
                <h2>{r.pergunta}</h2>
                <p className={s.conversa}>{r.resposta}</p>
                {r.citacoes.map((c, n) => (
                  <div key={n}>
                    <blockquote className={s.conversa}>{c.trecho}</blockquote>
                    <Baixar
                      rota="documentoBaixar"
                      params={{ id: c.documentoId }}
                      nome={`${c.titulo}.pdf`}
                    >
                      Baixar {c.titulo}
                    </Baixar>
                  </div>
                ))}
              </li>
            ))}
          </Cartoes>
        ) : null}
      </div>
    </>
  );
}

export function Assistente() {
  const consulta = useDados('condominioObter');
  return (
    <Pagina titulo="Assistente">
      <Ver consulta={consulta}>
        {(c) => (c.configuracoes.ia.ligada ? <Conversa /> : <Desligado />)}
      </Ver>
    </Pagina>
  );
}
