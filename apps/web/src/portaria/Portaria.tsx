/**
 * Telas da portaria (PRD §5.4, §10.5). Nada financeiro é pedido nem mostrado. O sucesso só aparece
 * depois da resposta do servidor, e a ref barra o toque duplo na hora.
 */
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { chamar } from '../api/cliente';
import type { RespostaDe } from '../api/tipos';
import { Pagina, Texto, TextoLongo } from '../gestao/comunicados/comum';
import { Acao, gravar, hoje } from '../gestao/financeiro/comum';
import { formatarDataHora, useAcao } from '../gestao/painel/comum';
import { SeletorUnidade } from '../gestao/unidades/SeletorUnidade';
import { CHAVE, Cartoes, Itens, useConferir } from '../m/comum';
import { CampoFotos, useEnviarFotos } from '../m/fotos';
import { Aviso, Botao, Campo, Cartao, Seletor } from '../ui';
import { LeitorQr } from './LeitorQr';
import s from './portaria.module.css';

type Visitante = RespostaDe<'visitanteValidar'>;

const TIPO_VISITANTE: Record<Visitante['tipo'], string> = {
  visitante: 'Visitante',
  prestador_servico: 'Prestador de serviço',
};

const Tela = ({ titulo, children }: { titulo: string; children: ReactNode }) => (
  <div className={s.grande}>
    <Pagina titulo={titulo}>{children}</Pagina>
  </div>
);

/** Formulário na própria tela, com um envio por vez. */
function useEnvio() {
  const acao = useAcao(CHAVE);
  const emCurso = useRef(false);
  return {
    ...acao,
    async enviar(e: FormEvent | null, pedido: () => Promise<unknown>, sucesso?: string) {
      e?.preventDefault();
      if (emCurso.current) return false;
      emCurso.current = true;
      const ok = await acao.executar(pedido, sucesso);
      emCurso.current = false;
      return ok;
    },
  };
}

/* ------------------------------------------------------------- encomendas */

function NovaEncomenda({ aoRegistrar }: { aoRegistrar: () => void }) {
  const [unidadeId, setUnidadeId] = useState('');
  const [transportadora, setTransportadora] = useState('');
  const [descricao, setDescricao] = useState('');
  const [fotos, setFotos] = useState<File[]>([]);
  const enviarFotos = useEnviarFotos('fotoArquivoId', 1);
  const conferir = useConferir();
  const { enviando, campos, aviso, enviar } = useEnvio();

  async function registrar(e: FormEvent) {
    const ok = await enviar(
      e,
      async () => {
        const [fotoArquivoId] = await enviarFotos(fotos);
        await conferir(
          chamar('encomendaCriar', {
            corpo: {
              unidadeId,
              transportadora: transportadora || undefined,
              descricao: descricao || undefined,
              fotoArquivoId,
            },
          }),
        );
      },
      'Encomenda registrada. O morador será avisado.',
    );
    if (ok) aoRegistrar();
  }

  return (
    <form onSubmit={(e) => void registrar(e)} noValidate>
      {aviso}
      <SeletorUnidade
        valor={unidadeId}
        onValor={setUnidadeId}
        erro={campos.unidadeId ? 'Escolha a unidade.' : undefined}
      />
      <Campo
        rotulo="Transportadora"
        opcional
        maxLength={60}
        valor={transportadora}
        onValor={setTransportadora}
        erro={campos.transportadora}
      />
      <Campo
        rotulo="Descrição"
        opcional
        maxLength={200}
        valor={descricao}
        onValor={setDescricao}
        erro={campos.descricao}
      />
      <CampoFotos rotulo="Foto" camera erro={campos.fotoArquivoId} onFotos={setFotos} />
      <Botao type="submit" bloco carregando={enviando}>
        Registrar encomenda
      </Botao>
    </form>
  );
}

/** /portaria */
export function Encomendas() {
  const [registradas, setRegistradas] = useState(0);
  const [status, setStatus] = useState<'aguardando' | 'retirada'>('aguardando');
  return (
    <Tela titulo="Encomendas">
      <Cartao titulo="Chegou uma encomenda">
        {/* A chave limpa tudo, inclusive a busca e a foto, depois de registrar. */}
        <NovaEncomenda key={registradas} aoRegistrar={() => setRegistradas((n) => n + 1)} />
      </Cartao>
      <Cartao titulo="Encomendas registradas">
        <Seletor
          rotulo="Mostrar"
          valor={status}
          onValor={(v) => setStatus(v as typeof status)}
          opcoes={[
            { valor: 'aguardando', rotulo: 'Esperando retirada' },
            { valor: 'retirada', rotulo: 'Já retiradas' },
          ]}
        />
        <Itens rota="encomendasListar" query={{ status }} vazio="Nenhuma encomenda.">
          {(itens) => (
            <Cartoes rotulo="Encomendas">
              {itens.map((e) => (
                <li key={e.id}>
                  <h3>{e.unidadeRotulo}</h3>
                  <p>Chegou em {formatarDataHora(e.recebidaEm)}</p>
                  {e.transportadora || e.descricao ? (
                    <p>{[e.transportadora, e.descricao].filter(Boolean).join(' · ')}</p>
                  ) : null}
                  {e.retiradaEm ? (
                    <p>
                      Retirada por {e.retiradaPor} em {formatarDataHora(e.retiradaEm)}
                    </p>
                  ) : (
                    <Acao
                      rotulo="Registrar retirada"
                      titulo={`Retirada: ${e.unidadeRotulo}`}
                      variante="primario"
                      campos={[{ nome: 'retiradaPor', rotulo: 'Nome de quem retirou' }]}
                      enviar={gravar('encomendaRetirar', { id: e.id })}
                      sucesso="Retirada registrada."
                    />
                  )}
                </li>
              ))}
            </Cartoes>
          )}
        </Itens>
      </Cartao>
    </Tela>
  );
}

/* ------------------------------------------------------------- visitantes */

/** A validação já registra a entrada: nada mais é chamado depois dela. */
function ValidarConvite() {
  const [codigo, setCodigo] = useState('');
  const [entrou, setEntrou] = useState<Visitante | null>(null);
  const conferir = useConferir();
  const { enviando, campos, aviso, enviar } = useEnvio();

  async function validar(e: FormEvent | null, lido: string) {
    await enviar(e, async () => {
      setEntrou(null);
      setEntrou(await conferir(chamar('visitanteValidar', { corpo: { codigo: lido.trim() } })));
      setCodigo('');
    });
  }

  return (
    <Cartao titulo="Entrada com convite">
      <div role="status">
        {entrou ? (
          <Aviso tipo="sucesso" titulo="Entrada registrada">
            <p>
              {entrou.nome} ({TIPO_VISITANTE[entrou.tipo]}) para {entrou.unidadeRotulo}.
            </p>
          </Aviso>
        ) : null}
      </div>
      {aviso}
      <LeitorQr aoLer={(lido) => void validar(null, lido)} />
      <form onSubmit={(e) => void validar(e, codigo)} noValidate>
        <Campo
          rotulo="Código do convite"
          valor={codigo}
          onValor={setCodigo}
          erro={campos.codigo ? 'Confira o código do convite.' : undefined}
          maxLength={100}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <Botao type="submit" bloco carregando={enviando}>
          Validar e registrar entrada
        </Botao>
      </form>
    </Cartao>
  );
}

function Pessoa({ v, children }: { v: Visitante; children: ReactNode }) {
  return (
    <li>
      <h3>{v.nome}</h3>
      <p>
        {TIPO_VISITANTE[v.tipo]} · {v.unidadeRotulo}
      </p>
      {children}
    </li>
  );
}

/** /portaria/visitantes */
export function Visitantes() {
  return (
    <Tela titulo="Visitantes">
      <ValidarConvite />
      <Cartao titulo="Esperados hoje">
        <Itens
          rota="visitantesListar"
          query={{ status: 'pre_autorizado', dia: hoje() }}
          vazio="Ninguém esperado."
        >
          {(itens) => (
            <Cartoes rotulo="Esperados hoje">
              {itens.map((v) => (
                <Pessoa key={v.id} v={v}>
                  <p>
                    De {formatarDataHora(v.validoDe)} até {formatarDataHora(v.validoAte)}
                  </p>
                  <Acao
                    rotulo="Entrada sem QR"
                    titulo={`Entrada de ${v.nome}`}
                    descricao={`Confira o nome com a pessoa. Ela vai para ${v.unidadeRotulo}.`}
                    variante="primario"
                    enviar={gravar('visitanteEntrada', { id: v.id })}
                    sucesso="Entrada registrada."
                  />
                </Pessoa>
              ))}
            </Cartoes>
          )}
        </Itens>
      </Cartao>
      <Cartao titulo="Dentro agora">
        <Itens
          rota="visitantesListar"
          query={{ status: 'dentro' }}
          vazio="Nenhum visitante dentro."
        >
          {(itens) => (
            <Cartoes rotulo="Dentro agora">
              {itens.map((v) => (
                <Pessoa key={v.id} v={v}>
                  {v.entradaEm ? <p>Entrou em {formatarDataHora(v.entradaEm)}</p> : null}
                  <Acao
                    rotulo="Registrar saída"
                    titulo={`Saída de ${v.nome}`}
                    variante="primario"
                    enviar={gravar('visitanteSaida', { id: v.id })}
                    sucesso="Saída registrada."
                  />
                </Pessoa>
              ))}
            </Cartoes>
          )}
        </Itens>
      </Cartao>
    </Tela>
  );
}

/* ------------------------------------------------------------------- livro */

/** /portaria/livro */
export function Livro() {
  const [texto, setTexto] = useState('');
  const conferir = useConferir();
  const { enviando, campos, aviso, enviar } = useEnvio();
  async function registrar(e: FormEvent) {
    const pedido = () => conferir(chamar('livroPortariaCriar', { corpo: { texto } }));
    if (await enviar(e, pedido, 'Registrado no livro.')) setTexto('');
  }
  return (
    <Tela titulo="Livro da portaria">
      <Cartao titulo="Novo registro">
        <p>O registro não pode ser editado nem apagado.</p>
        <form onSubmit={(e) => void registrar(e)} noValidate>
          {aviso}
          <TextoLongo
            rotulo="O que aconteceu"
            maxLength={5000}
            valor={texto}
            onValor={setTexto}
            erro={campos.texto}
          />
          <Botao type="submit" bloco carregando={enviando}>
            Registrar
          </Botao>
        </form>
      </Cartao>
      <Cartao titulo="Registros">
        <Itens rota="livroPortariaListar" vazio="Nenhum registro.">
          {(itens) => (
            <Cartoes rotulo="Registros">
              {itens.map((l) => (
                <li key={l.id}>
                  <p>
                    {l.autorNome}, {formatarDataHora(l.em)}
                  </p>
                  <Texto>{l.texto}</Texto>
                </li>
              ))}
            </Cartoes>
          )}
        </Itens>
      </Cartao>
    </Tela>
  );
}
