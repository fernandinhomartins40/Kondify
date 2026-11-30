/** Comunicados da gestão (PRD §5.2, §10.1). */
import { useId, useRef, useState } from 'react';
import { OPERACAO, type PapelCondominio } from '@kondify/shared';
import { chamar } from '../../api/cliente';
import type { CorpoDe, RespostaDe } from '../../api/tipos';
import { ROTULO_PAPEL } from '../../app/rotulos';
import { Aviso, CaixaMarcacao, Campo, Modal, Seletor, Tabela } from '../../ui';
import { enviarArquivo } from '../financeiro/arquivos';
import { Acao, Acoes, Baixar, gravar, useDados, usePode, useUnidades } from '../financeiro/comum';
import { Lista, formatarDataHora } from '../painel/comum';
import {
  Abrir,
  Formulario,
  Pagina,
  Texto,
  TextoLongo,
  Varios,
  deSaoPaulo,
  erroNoCampo,
  opcoesDe,
  paraSaoPaulo,
  usePaginas,
} from './comum';

type Comunicado = RespostaDe<'comunicadoObter'>;
type Publico = Comunicado['publico'];

const PUBLICO: Record<Publico, string> = {
  todos: 'Todos',
  bloco: 'Blocos',
  unidades: 'Unidades escolhidas',
  papeis: 'Papéis',
};
const MAX_ANEXOS = 10;

function NovoComunicado({ fechar }: { fechar: () => void }) {
  const idAnexos = useId();
  const [titulo, setTitulo] = useState('');
  const [corpo, setCorpo] = useState('');
  const [publico, setPublico] = useState<Publico>('todos');
  const [alvo, setAlvo] = useState<string[]>([]);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [agendar, setAgendar] = useState('');
  const [fixado, setFixado] = useState(false);
  const [exigeConfirmacao, setExigeConfirmacao] = useState(false);
  const unidades = useUnidades();
  const blocos = useDados('blocosListar').data?.itens ?? [];
  // Se a gravação falhar, tentar de novo não envia o mesmo arquivo outra vez.
  const enviados = useRef(new Map<File, string>());

  async function enviar() {
    if (arquivos.length > MAX_ANEXOS)
      throw erroNoCampo('anexoIds', `Envie até ${MAX_ANEXOS} anexos.`);
    const anexoIds: string[] = [];
    for (const a of arquivos) {
      const id = enviados.current.get(a) ?? (await enviarArquivo(a));
      enviados.current.set(a, id);
      anexoIds.push(id);
    }
    const dados: CorpoDe<'comunicadoCriar'> = {
      titulo,
      corpo,
      publico,
      anexoIds,
      fixado,
      exigeConfirmacao,
      agendadoPara: agendar ? deSaoPaulo(agendar) : null,
    };
    if (publico === 'bloco') dados.blocoIds = alvo;
    if (publico === 'unidades') dados.unidadeIds = alvo;
    if (publico === 'papeis') dados.papeis = alvo as PapelCondominio[];
    return chamar('comunicadoCriar', { corpo: dados });
  }

  return (
    <Formulario
      titulo="Novo comunicado"
      descricao="Depois de publicado, o texto não pode ser alterado."
      sucesso={agendar ? 'Comunicado agendado.' : 'Comunicado publicado.'}
      enviar={enviar}
      fechar={fechar}
    >
      {(erros) => (
        <>
          <Campo
            rotulo="Título"
            maxLength={200}
            valor={titulo}
            onValor={setTitulo}
            erro={erros.titulo}
          />
          <TextoLongo
            rotulo="Texto"
            maxLength={20_000}
            valor={corpo}
            onValor={setCorpo}
            erro={erros.corpo}
          />
          <Seletor
            rotulo="Quem recebe"
            valor={publico}
            onValor={(v) => {
              setPublico(v as Publico);
              setAlvo([]);
            }}
            opcoes={opcoesDe(PUBLICO)}
          />
          {publico === 'bloco' ? (
            <Varios
              rotulo="Blocos"
              opcoes={blocos.map((b) => ({ valor: b.id, rotulo: b.nome }))}
              escolhidos={alvo}
              onEscolhidos={setAlvo}
              erro={erros.blocoIds}
            />
          ) : null}
          {publico === 'unidades' ? (
            <Varios
              rotulo="Unidades"
              opcoes={unidades}
              escolhidos={alvo}
              onEscolhidos={setAlvo}
              erro={erros.unidadeIds}
            />
          ) : null}
          {publico === 'papeis' ? (
            <Varios
              rotulo="Papéis"
              opcoes={opcoesDe(ROTULO_PAPEL)}
              escolhidos={alvo}
              onEscolhidos={setAlvo}
              erro={erros.papeis}
            />
          ) : null}
          <div>
            <label htmlFor={idAnexos}>Anexos (opcional)</label>
            <input
              id={idAnexos}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp"
              onChange={(e) => setArquivos([...(e.target.files ?? [])])}
            />
          </div>
          <Campo
            rotulo="Publicar em"
            type="datetime-local"
            opcional
            valor={agendar}
            onValor={setAgendar}
            erro={erros.agendadoPara}
            ajuda="Horário de São Paulo. Em branco, publica agora."
          />
          <CaixaMarcacao marcado={fixado} onMarcado={setFixado}>
            Fixar no topo
          </CaixaMarcacao>
          <CaixaMarcacao marcado={exigeConfirmacao} onMarcado={setExigeConfirmacao}>
            Pedir confirmação de leitura
          </CaixaMarcacao>
        </>
      )}
    </Formulario>
  );
}

function EditarAgendado({ comunicado: c, fechar }: { comunicado: Comunicado; fechar: () => void }) {
  const [titulo, setTitulo] = useState(c.titulo);
  const [corpo, setCorpo] = useState(c.corpo);
  const [agendar, setAgendar] = useState(paraSaoPaulo(c.agendadoPara!));
  return (
    <Formulario
      titulo="Editar comunicado agendado"
      descricao="Quem recebe e os anexos continuam os mesmos."
      sucesso="Comunicado atualizado."
      enviar={() =>
        chamar('comunicadoAtualizar', {
          params: { id: c.id },
          corpo: { titulo, corpo, agendadoPara: agendar ? deSaoPaulo(agendar) : null },
        })
      }
      fechar={fechar}
    >
      {(erros) => (
        <>
          <Campo
            rotulo="Título"
            maxLength={200}
            valor={titulo}
            onValor={setTitulo}
            erro={erros.titulo}
          />
          <TextoLongo
            rotulo="Texto"
            maxLength={20_000}
            valor={corpo}
            onValor={setCorpo}
            erro={erros.corpo}
          />
          <Campo
            rotulo="Publicar em"
            type="datetime-local"
            opcional
            valor={agendar}
            onValor={setAgendar}
            erro={erros.agendadoPara}
            ajuda="Horário de São Paulo. Em branco, publica agora."
          />
        </>
      )}
    </Formulario>
  );
}

function Ler({ comunicado: c, fechar }: { comunicado: Comunicado; fechar: () => void }) {
  return (
    <Modal aberto titulo={c.titulo} onFechar={fechar}>
      <Texto>{c.corpo}</Texto>
      <Acoes>
        {c.anexos.map((a) => (
          <Baixar key={a.id} rota="arquivoBaixar" params={{ id: a.id }} nome={a.nome}>
            {a.nome}
          </Baixar>
        ))}
      </Acoes>
      {c.lido ? <Aviso tipo="sucesso">Leitura confirmada.</Aviso> : null}
    </Modal>
  );
}

function AcoesDoComunicado({ comunicado: c }: { comunicado: Comunicado }) {
  const opera = usePode()(OPERACAO);
  const params = { id: c.id };
  return (
    <Acoes>
      <Abrir rotulo="Ler">{(fechar) => <Ler comunicado={c} fechar={fechar} />}</Abrir>
      {c.exigeConfirmacao && c.publicadoEm && !c.lido ? (
        <Acao
          rotulo="Confirmar leitura"
          titulo={`Você leu "${c.titulo}"?`}
          enviar={gravar('comunicadoLeitura', params)}
          sucesso="Leitura confirmada."
        />
      ) : null}
      {opera ? (
        <>
          {c.publicadoEm ? null : (
            <Abrir rotulo="Editar">
              {(fechar) => <EditarAgendado comunicado={c} fechar={fechar} />}
            </Abrir>
          )}
          <Acao
            rotulo={c.fixado ? 'Desafixar' : 'Fixar'}
            enviar={gravar('comunicadoAtualizar', params, { fixado: !c.fixado })}
            sucesso="Comunicado atualizado."
          />
          <Acao
            rotulo="Remover"
            titulo="Remover este comunicado?"
            descricao="Ele some para todos, com as confirmações de leitura."
            variante="perigo"
            enviar={gravar('comunicadoRemover', params)}
            sucesso="Comunicado removido."
          />
        </>
      ) : null}
    </Acoes>
  );
}

export function Comunicados() {
  const opera = usePode()(OPERACAO);
  const consulta = usePaginas('comunicadosListar', {});
  return (
    <Pagina
      titulo="Comunicados"
      acoes={
        opera ? (
          <Abrir rotulo="Novo comunicado" variante="primario">
            {(fechar) => <NovoComunicado fechar={fechar} />}
          </Abrir>
        ) : null
      }
    >
      <Lista consulta={consulta}>
        {(itens) => (
          <Tabela
            legenda="Comunicados"
            legendaOculta
            linhas={itens}
            chaveLinha={(c) => c.id}
            vazio="Nenhum comunicado."
            colunas={[
              {
                chave: 'titulo',
                titulo: 'Título',
                render: (c) => (c.fixado ? `${c.titulo} (fixado)` : c.titulo),
              },
              { chave: 'publico', titulo: 'Quem recebe', render: (c) => PUBLICO[c.publico] },
              {
                chave: 'publicacao',
                titulo: 'Publicação',
                render: (c) =>
                  c.publicadoEm
                    ? formatarDataHora(c.publicadoEm)
                    : `Agendado para ${formatarDataHora(c.agendadoPara!)}`,
              },
              ...(opera
                ? [
                    {
                      chave: 'leituras',
                      titulo: 'Leituras',
                      render: (c: Comunicado) => c.totalLeituras ?? 0,
                    },
                  ]
                : []),
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (c) => <AcoesDoComunicado comunicado={c} />,
              },
            ]}
          />
        )}
      </Lista>
    </Pagina>
  );
}
