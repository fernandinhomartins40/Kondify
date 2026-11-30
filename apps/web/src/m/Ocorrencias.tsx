/** /m/ocorrencias e /m/multas (PRD §10.3 e §10.4). */
import { useState } from 'react';
import { formatarDia } from '@kondify/shared';
import { chamar } from '../api/cliente';
import { useMe } from '../api/consultas';
import type { RespostaDe } from '../api/tipos';
import { Abrir, Formulario, Pagina, Texto, TextoLongo } from '../gestao/comunicados/comum';
import { hoje } from '../gestao/financeiro/comum';
import { formatarDataHora } from '../gestao/painel/comum';
import { STATUS as STATUS_MULTA, TIPO as TIPO_MULTA } from '../gestao/multas/Multas';
import { Detalhe, STATUS } from '../gestao/ocorrencias/Ocorrencias';
import { CaixaMarcacao, Campo, ValorEmReais } from '../ui';
import {
  Cartoes,
  Itens,
  Linha,
  SeletorMinhaUnidade,
  useConferir,
  useMinhasUnidades,
} from './comum';
import { CampoFotos, useEnviarFotos } from './fotos';

type Ocorrencia = RespostaDe<'ocorrenciaObter'>;
type Multa = RespostaDe<'multaDefesa'>;

const MAX_FOTOS = 6;

function NovaOcorrencia({ fechar }: { fechar: () => void }) {
  const unidades = useMinhasUnidades();
  const [unidadeId, setUnidadeId] = useState(unidades[0]?.id ?? '');
  const [categoria, setCategoria] = useState('');
  const [descricao, setDescricao] = useState('');
  const [publica, setPublica] = useState(false);
  const [fotos, setFotos] = useState<File[]>([]);
  const enviarFotos = useEnviarFotos('fotoIds', MAX_FOTOS);
  const conferir = useConferir();
  return (
    <Formulario
      titulo="Nova ocorrência"
      descricao="A ocorrência privada aparece só para você e para o síndico."
      sucesso="Ocorrência aberta."
      enviar={async () => {
        const fotoIds = await enviarFotos(fotos);
        return conferir(
          chamar('ocorrenciaCriar', {
            corpo: {
              categoria,
              descricao,
              fotoIds,
              privada: !publica,
              unidadeId: unidadeId || undefined,
            },
          }),
        );
      }}
      fechar={fechar}
    >
      {(erros) => (
        <>
          <SeletorMinhaUnidade
            unidades={unidades}
            valor={unidadeId}
            onValor={setUnidadeId}
            erro={erros.unidadeId}
          />
          <Campo
            rotulo="Assunto"
            maxLength={60}
            valor={categoria}
            onValor={setCategoria}
            erro={erros.categoria}
          />
          <TextoLongo
            rotulo="O que aconteceu"
            maxLength={5000}
            valor={descricao}
            onValor={setDescricao}
            erro={erros.descricao}
          />
          <CampoFotos rotulo="Fotos" varias erro={erros.fotoIds} onFotos={setFotos} />
          <CaixaMarcacao marcado={publica} onMarcado={setPublica}>
            Mostrar para todos do condomínio, com o meu nome
          </CaixaMarcacao>
        </>
      )}
    </Formulario>
  );
}

function Responder({ id, fechar }: { id: string; fechar: () => void }) {
  const [texto, setTexto] = useState('');
  const conferir = useConferir();
  return (
    <Formulario
      titulo="Responder"
      sucesso="Resposta enviada."
      enviar={() => conferir(chamar('ocorrenciaMensagem', { params: { id }, corpo: { texto } }))}
      fechar={fechar}
    >
      {(erros) => (
        <TextoLongo
          rotulo="Mensagem"
          maxLength={5000}
          valor={texto}
          onValor={setTexto}
          erro={erros.texto}
        />
      )}
    </Formulario>
  );
}

const ENCERRADAS: Ocorrencia['status'][] = ['resolvida', 'arquivada'];

export function Ocorrencias() {
  const { data: me } = useMe();
  return (
    <Pagina
      titulo="Ocorrências"
      acoes={
        <Abrir rotulo="Nova ocorrência" variante="primario">
          {(fechar) => <NovaOcorrencia fechar={fechar} />}
        </Abrir>
      }
    >
      <Itens
        rota="ocorrenciasListar"
        // Quem também é síndico recebe as privadas de todos: aqui, só as dele.
        filtro={(o) => !o.privada || o.autorNome === me?.nome}
        vazio="Nenhuma ocorrência."
      >
        {(itens) => (
          <Cartoes rotulo="Ocorrências">
            {itens.map((o) => (
              <li key={o.id}>
                <h2>{o.categoria}</h2>
                <p>
                  {STATUS[o.status]}. {o.privada ? 'Privada' : 'Pública'}.{' '}
                  {formatarDataHora(o.criadoEm)}
                </p>
                <Linha>
                  <Abrir rotulo={`Ver ${o.categoria}`}>
                    {(fechar) => <Detalhe ocorrencia={o} fechar={fechar} />}
                  </Abrir>
                  {/* O nome só decide se o botão aparece: quem confere o autor é a API. */}
                  {o.autorNome === me?.nome && !ENCERRADAS.includes(o.status) ? (
                    <Abrir rotulo="Responder">
                      {(fechar) => <Responder id={o.id} fechar={fechar} />}
                    </Abrir>
                  ) : null}
                </Linha>
              </li>
            ))}
          </Cartoes>
        )}
      </Itens>
    </Pagina>
  );
}

/* ------------------------------------------------------------------ multas */

function Defesa({ multa, fechar }: { multa: Multa; fechar: () => void }) {
  const [texto, setTexto] = useState('');
  return (
    <Formulario
      titulo="Enviar defesa"
      descricao="Dá para enviar uma defesa só, em texto. Ela não pode ser alterada depois."
      sucesso="Defesa enviada."
      enviar={() => chamar('multaDefesa', { params: { id: multa.id }, corpo: { texto } })}
      fechar={fechar}
    >
      {(erros) => (
        <TextoLongo
          rotulo="Sua defesa"
          maxLength={5000}
          valor={texto}
          onValor={setTexto}
          erro={erros.texto}
        />
      )}
    </Formulario>
  );
}

export function Multas() {
  const unidades = useMinhasUnidades();
  const rotulos = new Map(unidades.map((u) => [u.id, u.rotulo]));
  return (
    <Pagina titulo="Multas e advertências">
      <Itens
        rota="multasListar"
        filtro={(m) => rotulos.has(m.unidadeId)}
        vazio="Nenhuma multa ou advertência."
      >
        {(itens) => (
          <Cartoes rotulo="Multas e advertências">
            {itens.map((m) => (
              <li key={m.id}>
                <h2>
                  {TIPO_MULTA[m.tipo]} · {rotulos.get(m.unidadeId)}
                </h2>
                <p>
                  {STATUS_MULTA[m.status]}. {m.artigoRegimento}.
                  {m.tipo === 'multa' ? (
                    <>
                      {' '}
                      <ValorEmReais centavos={m.valorCentavos} />
                    </>
                  ) : null}
                </p>
                <Texto>{m.descricao}</Texto>
                {m.defesa ? (
                  <>
                    <h3>Defesa</h3>
                    <Texto>{m.defesa}</Texto>
                  </>
                ) : null}
                {m.decisao ? (
                  <>
                    <h3>Decisão</h3>
                    <Texto>{m.decisao}</Texto>
                  </>
                ) : null}
                {m.status === 'notificada' ? (
                  <p>Prazo da defesa: {formatarDia(m.prazoDefesa)}</p>
                ) : null}
                {m.status === 'notificada' && hoje() <= m.prazoDefesa ? (
                  <Abrir rotulo="Enviar defesa" variante="primario">
                    {(fechar) => <Defesa multa={m} fechar={fechar} />}
                  </Abrir>
                ) : null}
              </li>
            ))}
          </Cartoes>
        )}
      </Itens>
    </Pagina>
  );
}
