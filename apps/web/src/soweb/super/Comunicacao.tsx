import { useState } from 'react';
import { chamar, urlDaRota } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Conteudo, Lista, useAcao, useConsulta, usePaginada } from '../../gestao/painel/comum';
import { Aviso, Botao, Campo, Cartao, Seletor, Tabela } from '../../ui';
import {
  AcaoCritica,
  Cabecalho,
  OPCOES_SITUACAO,
  Selo,
  formatarDataHora,
  rotuloEmail,
  useFiltros,
} from './comum';
import s from './Super.module.css';

type Email = RespostaDe<'superEmails'>['itens'][number];
const ABAS = {
  historico: 'Histórico de envios',
  modelos: 'Modelos',
  comunicado: 'Comunicado aos síndicos',
};

export function Comunicacao() {
  const { valores, definir } = useFiltros(['aba', 'tipo', 'status'] as const);
  const aba = (valores.aba || 'historico') as keyof typeof ABAS;
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Comunicação" />
      <div className={s.abas} role="tablist" aria-label="Partes da comunicação">
        {(Object.keys(ABAS) as (keyof typeof ABAS)[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={k === aba}
            className={`${s.aba} ${k === aba ? s.abaAtiva : ''}`}
            onClick={() => definir({ aba: k === 'historico' ? '' : k })}
          >
            {ABAS[k]}
          </button>
        ))}
      </div>
      {aba === 'historico' ? <Historico valores={valores} definir={definir} /> : null}
      {aba === 'modelos' ? <Modelos /> : null}
      {aba === 'comunicado' ? <Comunicado /> : null}
    </div>
  );
}

function Historico({
  valores,
  definir,
}: {
  valores: { tipo: string; status: string };
  definir: (v: { tipo?: string; status?: string }) => void;
}) {
  const query = {
    ...(valores.tipo && { tipo: valores.tipo }),
    ...(valores.status && { status: valores.status }),
  };
  const emails = usePaginada<Email>(['superEmails', query], (cursor, signal) =>
    chamar('superEmails', { signal, query: { ...query, cursor } as never }),
  );
  return (
    <>
      <p className={s.suave}>
        Sem conteúdo nem links: só o tipo, a situação e o destinatário mascarado.
      </p>
      <div className={s.filtros} role="search">
        <Campo
          rotulo="Tipo"
          opcional
          maxLength={60}
          valor={valores.tipo}
          onValor={(v) => definir({ tipo: v.trim() })}
        />
        <Seletor
          rotulo="Situação"
          vazio="Todas"
          valor={valores.status}
          onValor={(v) => definir({ status: v })}
          opcoes={[
            { valor: 'pendente', rotulo: 'Pendente' },
            { valor: 'enviado', rotulo: 'Enviado' },
            { valor: 'falhou', rotulo: 'Falhou' },
          ]}
        />
      </div>
      <Lista consulta={emails}>
        {(itens) => (
          <Tabela
            legenda="E-mails da plataforma"
            legendaOculta
            linhas={itens}
            chaveLinha={(e) => e.id}
            vazio="Nenhum e-mail ainda."
            colunas={[
              { chave: 'quando', titulo: 'Quando', render: (e) => formatarDataHora(e.criadoEm) },
              { chave: 'tipo', titulo: 'Tipo', render: (e) => rotuloEmail(e.tipo) },
              { chave: 'para', titulo: 'Para', render: (e) => e.destinatario },
              { chave: 'cond', titulo: 'Condomínio', render: (e) => e.condominioNome ?? '—' },
              { chave: 'st', titulo: 'Situação', render: (e) => <Selo valor={e.status} /> },
            ]}
          />
        )}
      </Lista>
    </>
  );
}

/**
 * Prévia num iframe isolado: `sandbox` sem permissões. O HTML vem de uma rota só do superadmin
 * com CSP própria e restrita; a CSP geral do site não muda. A versão em texto fica ao lado.
 */
function Modelos() {
  const modelos = useConsulta(['superModelos'], (signal) => chamar('superModelos', { signal }));
  const [escolhido, setEscolhido] = useState('');
  const texto = useConsulta(
    ['superModeloTexto', escolhido],
    (signal) => chamar('superModeloTexto', { signal, params: { modelo: escolhido } }),
    !!escolhido,
  );
  const { executar, enviando, aviso } = useAcao('superEmails');
  return (
    <Conteudo consulta={modelos}>
      {(d) => (
        <div className={s.pilha}>
          <Seletor
            rotulo="Modelo (dados fictícios)"
            vazio="Escolha um modelo"
            valor={escolhido}
            onValor={setEscolhido}
            opcoes={d.itens.map((m) => ({ valor: m.id, rotulo: `${m.nome} (para ${m.para})` }))}
          />
          {escolhido ? (
            <>
              {aviso}
              <div className={s.linha}>
                <Botao
                  tamanho="pequeno"
                  variante="secundario"
                  carregando={enviando}
                  onClick={() =>
                    void executar(
                      () => chamar('superModeloTeste', { params: { modelo: escolhido } }),
                      'Teste na fila: ele vai só para o seu e-mail.',
                    )
                  }
                >
                  Enviar teste para o meu e-mail
                </Botao>
              </div>
              <div className={s.grade2}>
                <iframe
                  title="Prévia do e-mail"
                  className={s.previa}
                  sandbox=""
                  referrerPolicy="no-referrer"
                  src={urlDaRota('superModeloPrevia', { modelo: escolhido })}
                />
                <Conteudo consulta={texto}>
                  {(t) => (
                    <Cartao titulo={t.assunto}>
                      <pre className={s.texto}>{t.texto}</pre>
                    </Cartao>
                  )}
                </Conteudo>
              </div>
            </>
          ) : null}
        </div>
      )}
    </Conteudo>
  );
}

function Comunicado() {
  const [titulo, setTitulo] = useState('');
  const [texto, setTexto] = useState('');
  const [tipo, setTipo] = useState('todos');
  const [status, setStatus] = useState('ativa');
  const [previa, setPrevia] = useState<RespostaDe<'superComunicadoPrever'> | null>(null);
  const { executar, enviando, aviso } = useAcao();
  const lista = useConsulta(['superComunicados'], (signal) =>
    chamar('superComunicados', { signal }),
  );
  const publico =
    tipo === 'todos'
      ? { tipo: 'todos' as const }
      : { tipo: 'situacao' as const, status: [status as 'ativa'] };
  const corpo = { titulo, texto, publico };
  return (
    <div className={s.pilha}>
      <Aviso tipo="info">
        Só texto: HTML e links digitados aparecem como texto. Cada síndico recebe uma vez, pela
        fila, em lotes.
      </Aviso>
      {aviso}
      <Campo
        rotulo="Título"
        maxLength={120}
        valor={titulo}
        onValor={(v) => {
          setTitulo(v);
          setPrevia(null);
        }}
      />
      <Campo
        rotulo="Texto"
        maxLength={4000}
        valor={texto}
        onValor={(v) => {
          setTexto(v);
          setPrevia(null);
        }}
      />
      <div className={s.filtros}>
        <Seletor
          rotulo="Para"
          valor={tipo}
          onValor={(v) => {
            setTipo(v);
            setPrevia(null);
          }}
          opcoes={[
            { valor: 'todos', rotulo: 'Todos os síndicos' },
            { valor: 'situacao', rotulo: 'Síndicos por situação' },
          ]}
        />
        {tipo === 'situacao' ? (
          <Seletor
            rotulo="Situação"
            valor={status}
            onValor={(v) => {
              setStatus(v);
              setPrevia(null);
            }}
            opcoes={OPCOES_SITUACAO}
          />
        ) : null}
      </div>
      <div className={s.linha}>
        <Botao
          variante="secundario"
          carregando={enviando}
          disabled={!titulo.trim() || !texto.trim()}
          onClick={() =>
            void executar(async () => setPrevia(await chamar('superComunicadoPrever', { corpo })))
          }
        >
          Ver prévia
        </Botao>
        {previa ? (
          <AcaoCritica
            rotulo={`Enviar para ${previa.destinatarios} síndico(s)`}
            variante="primario"
            titulo="Enviar o comunicado"
            descricao={`${previa.destinatarios} síndico(s) vão receber "${previa.assunto}". Não dá para desfazer.`}
            atualizar={['superComunicados']}
            sucesso="Comunicado na fila."
            podeConfirmar={previa.destinatarios > 0}
            acao={({ chave }) =>
              chamar('superComunicadoEnviar', {
                corpo: { ...corpo, destinatariosConfirmados: previa.destinatarios, chave },
              }).then(() => {
                setPrevia(null);
                setTitulo('');
                setTexto('');
              })
            }
          />
        ) : null}
      </div>
      {previa ? (
        <Cartao titulo={previa.assunto}>
          <pre className={s.texto}>{previa.texto}</pre>
        </Cartao>
      ) : null}
      <Cartao titulo="Enviados">
        <Conteudo consulta={lista}>
          {(d) => (
            <Tabela
              legenda="Comunicados enviados"
              legendaOculta
              linhas={d.itens}
              chaveLinha={(c) => c.id}
              vazio="Nenhum comunicado ainda."
              colunas={[
                { chave: 'quando', titulo: 'Quando', render: (c) => formatarDataHora(c.criadoEm) },
                { chave: 't', titulo: 'Título', render: (c) => c.titulo },
                {
                  chave: 'and',
                  titulo: 'Andamento',
                  render: (c) =>
                    `${c.enviados} de ${c.destinatarios} enviados${c.falhas ? `, ${c.falhas} falhas` : ''}`,
                },
                { chave: 'quem', titulo: 'Quem', render: (c) => c.criadoPorNome ?? '—' },
              ]}
            />
          )}
        </Conteudo>
      </Cartao>
    </div>
  );
}
