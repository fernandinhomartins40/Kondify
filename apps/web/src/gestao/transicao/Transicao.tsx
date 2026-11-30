/** /gestao/transicao: saída da administradora, documentos por banco e kit de troca de síndico. */
import { GESTAO } from '@kondify/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { Aviso, Botao, CaixaMarcacao, Cartao, Seletor, useToast } from '../../ui';
import { Conteudo, useAcao, useConsulta, usePode } from '../painel/comum';
import s from '../painel/Comum.module.css';
import { modelosDeTransicao } from './modelos';

export function Transicao() {
  const pode = usePode(GESTAO);
  const guia = useConsulta(['transicao'], (signal) => chamar('transicaoObter', { signal }), pode);
  const condominio = useConsulta(
    ['condominio'],
    (signal) => chamar('condominioObter', { signal }),
    pode,
  );
  const { enviando, executar, aviso } = useAcao('transicao');
  const avisar = useToast();
  const [banco, setBanco] = useState('');

  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      avisar('Texto copiado.', 'sucesso');
    } catch {
      avisar('Não foi possível copiar. Selecione o texto e copie.', 'erro');
    }
  }

  if (!pode)
    return (
      <div className={s.pilha}>
        <h1>Transição</h1>
        <Aviso tipo="info">O guia de transição é do síndico e do subsíndico.</Aviso>
      </div>
    );

  return (
    <div className={s.pilha}>
      <h1>Transição</h1>
      {aviso}
      <Conteudo consulta={guia}>
        {(g) => (
          <div className={s.pilha}>
            <Cartao
              titulo={`Saída da administradora (${g.checklist.filter((i) => i.feito).length} de ${g.checklist.length})`}
            >
              <fieldset className={s.grupo} disabled={enviando}>
                <legend className="sr-only">Passos da transição</legend>
                {g.checklist.map((item) => (
                  <CaixaMarcacao
                    key={item.chave}
                    marcado={item.feito}
                    onMarcado={(feito) =>
                      void executar(() =>
                        chamar('transicaoAtualizar', { corpo: { chave: item.chave, feito } }),
                      )
                    }
                  >
                    {item.titulo}
                  </CaixaMarcacao>
                ))}
              </fieldset>
            </Cartao>
            <Cartao titulo="Documentos para o banco">
              <Seletor
                rotulo="Banco"
                vazio="Selecione"
                valor={banco}
                onValor={setBanco}
                opcoes={Object.keys(g.documentosPorBanco).map((b) => ({ valor: b, rotulo: b }))}
              />
              <ul>
                {(g.documentosPorBanco[banco] ?? []).map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
              <p className={s.suave}>
                Confirme com o banco se ele pede algum documento a mais antes de enviar.
              </p>
            </Cartao>
          </div>
        )}
      </Conteudo>
      <Conteudo consulta={condominio}>
        {(c) => (
          <div className={s.pilha}>
            <Aviso tipo="info">
              Os modelos são um ponto de partida: preencha os campos entre colchetes e confira a
              convenção. Com a ata assinada, faça a troca em{' '}
              <Link to="/gestao/membros">Membros</Link>.
            </Aviso>
            {modelosDeTransicao(c).map((m) => (
              <Cartao
                key={m.titulo}
                titulo={m.titulo}
                acoes={
                  <Botao
                    variante="secundario"
                    tamanho="pequeno"
                    aria-label={`Copiar: ${m.titulo}`}
                    onClick={() => void copiar(m.texto)}
                  >
                    Copiar
                  </Botao>
                }
              >
                <pre className={s.texto}>{m.texto}</pre>
              </Cartao>
            ))}
          </div>
        )}
      </Conteudo>
    </div>
  );
}
