/** Advertências e multas da gestão (PRD §5.2, §10.4). */
import { useState } from 'react';
import { GESTAO, formatarDia, lerReais } from '@kondify/shared';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Campo, Modal, Seletor, Tabela, ValorEmReais } from '../../ui';
import { Acao, Acoes, Baixar, gravar, hoje, usePode, useUnidades } from '../financeiro/comum';
import { Lista } from '../painel/comum';
import { SeletorUnidade } from '../unidades/SeletorUnidade';
import {
  Abrir,
  Formulario,
  Pagina,
  Texto,
  TextoLongo,
  erroNoCampo,
  opcoesDe,
  usePaginas,
} from '../comunicados/comum';

type Multa = RespostaDe<'multaCriar'>;
type Tipo = Multa['tipo'];

export const TIPO: Record<Tipo, string> = { advertencia: 'Advertência', multa: 'Multa' };
export const STATUS: Record<Multa['status'], string> = {
  notificada: 'Notificada',
  em_defesa: 'Defesa recebida',
  mantida: 'Mantida',
  cancelada: 'Cancelada',
  lancada: 'Lançada na cobrança',
};

/** Textos de partida. O síndico completa o que está entre colchetes antes de enviar. */
const MODELOS: { nome: string; texto: string }[] = [
  {
    nome: 'Barulho',
    texto:
      'No dia [data], às [hora], foi registrado barulho vindo da unidade em horário de silêncio. [Descreva o ocorrido e as provas.]',
  },
  {
    nome: 'Uso irregular da área comum',
    texto:
      'No dia [data], às [hora], a área [nome da área] foi usada em desacordo com o regimento. [Descreva o ocorrido e as provas.]',
  },
  {
    nome: 'Vaga de garagem',
    texto:
      'No dia [data], às [hora], o veículo da unidade foi estacionado em local não permitido. [Descreva o ocorrido e as provas.]',
  },
  {
    nome: 'Animal de estimação',
    texto:
      'No dia [data], às [hora], foi descumprida a regra do regimento sobre animais. [Descreva o ocorrido e as provas.]',
  },
];

function NovaNotificacao({ fechar }: { fechar: () => void }) {
  const [unidadeId, setUnidadeId] = useState('');
  const [tipo, setTipo] = useState<Tipo>('advertencia');
  const [modelo, setModelo] = useState('');
  const [artigo, setArtigo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [prazo, setPrazo] = useState('15');

  async function enviar() {
    const valorCentavos = tipo === 'multa' ? lerReais(valor) : 0;
    if (valorCentavos === null)
      throw erroNoCampo('valorCentavos', 'Valor inválido. Exemplo: 1.234,56.');
    if (/\[[^\]]+\]/.test(descricao))
      throw erroNoCampo('descricao', 'Complete os trechos entre colchetes antes de enviar.');
    return chamar('multaCriar', {
      corpo: {
        unidadeId,
        tipo,
        artigoRegimento: artigo,
        descricao,
        valorCentavos,
        prazoDefesaDias: prazo.trim() === '' ? NaN : Number(prazo),
        ...(modelo ? { modelo } : {}),
      },
    });
  }

  return (
    <Formulario
      titulo="Nova notificação"
      descricao="Os moradores da unidade são avisados e podem enviar a defesa até o fim do prazo."
      sucesso="Notificação enviada."
      enviar={enviar}
      fechar={fechar}
    >
      {(erros) => (
        <>
          <SeletorUnidade valor={unidadeId} onValor={setUnidadeId} erro={erros.unidadeId} />
          <Seletor
            rotulo="Tipo"
            valor={tipo}
            onValor={(v) => setTipo(v as Tipo)}
            opcoes={opcoesDe(TIPO)}
          />
          <Seletor
            rotulo="Modelo"
            opcional
            vazio="Sem modelo"
            valor={modelo}
            onValor={(v) => {
              setModelo(v);
              const m = MODELOS.find((x) => x.nome === v);
              if (m) setDescricao(m.texto);
            }}
            opcoes={MODELOS.map((m) => ({ valor: m.nome, rotulo: m.nome }))}
            ajuda="Escolher um modelo troca o texto da descrição."
          />
          <Campo
            rotulo="Artigo do regimento"
            maxLength={60}
            valor={artigo}
            onValor={setArtigo}
            erro={erros.artigoRegimento}
          />
          <TextoLongo
            rotulo="Descrição"
            maxLength={5000}
            valor={descricao}
            onValor={setDescricao}
            erro={erros.descricao}
          />
          {tipo === 'multa' ? (
            <Campo
              rotulo="Valor"
              inputMode="decimal"
              valor={valor}
              onValor={setValor}
              erro={erros.valorCentavos}
            />
          ) : null}
          <Campo
            rotulo="Prazo de defesa (dias)"
            type="number"
            min={0}
            max={60}
            valor={prazo}
            onValor={setPrazo}
            erro={erros.prazoDefesaDias}
          />
        </>
      )}
    </Formulario>
  );
}

/** Anexos da defesa, para baixar. */
export function AnexosDefesa({ multa }: { multa: Multa }) {
  if (!multa.defesaAnexos.length) return null;
  return (
    <ul>
      {multa.defesaAnexos.map((a) => (
        <li key={a.id}>
          <Baixar rota="arquivoBaixar" params={{ id: a.id }} nome={a.nome}>
            {a.nome}
          </Baixar>
        </li>
      ))}
    </ul>
  );
}

function Detalhe({ multa: m, fechar }: { multa: Multa; fechar: () => void }) {
  return (
    <Modal aberto titulo={`${TIPO[m.tipo]}: ${m.artigoRegimento}`} onFechar={fechar}>
      <h3>Notificação</h3>
      <Texto>{m.descricao}</Texto>
      <h3>Defesa</h3>
      {m.defesa ? <Texto>{m.defesa}</Texto> : <p>Nenhuma defesa enviada.</p>}
      <AnexosDefesa multa={m} />
      <h3>Decisão</h3>
      {m.decisao ? <Texto>{m.decisao}</Texto> : <p>Ainda sem decisão.</p>}
    </Modal>
  );
}

function AcoesDaMulta({ multa: m }: { multa: Multa }) {
  const gestao = usePode()(GESTAO);
  const decidir = (manter: boolean) => gravar('multaDecidir', { id: m.id }, { manter });
  const campos = [{ nome: 'justificativa', rotulo: 'Justificativa' }];
  const aberta = m.status === 'notificada' || m.status === 'em_defesa';
  return (
    <Acoes>
      <Abrir rotulo="Ver">{(fechar) => <Detalhe multa={m} fechar={fechar} />}</Abrir>
      {gestao && (m.status === 'em_defesa' || (aberta && hoje() > m.prazoDefesa)) ? (
        <Acao
          rotulo="Manter"
          titulo={`Manter esta ${TIPO[m.tipo].toLowerCase()}?`}
          descricao={
            m.tipo === 'multa' ? 'A multa entra na próxima cobrança da unidade.' : undefined
          }
          campos={campos}
          enviar={decidir(true)}
          sucesso="Decisão registrada."
        />
      ) : null}
      {gestao && aberta ? (
        <Acao
          rotulo="Cancelar"
          titulo={`Cancelar esta ${TIPO[m.tipo].toLowerCase()}?`}
          variante="perigo"
          campos={campos}
          enviar={decidir(false)}
          sucesso="Decisão registrada."
        />
      ) : null}
    </Acoes>
  );
}

export function Multas() {
  const gestao = usePode()(GESTAO);
  const unidades = useUnidades();
  const consulta = usePaginas('multasListar', {});
  return (
    <Pagina
      titulo="Multas e advertências"
      acoes={
        gestao ? (
          <Abrir rotulo="Nova notificação" variante="primario">
            {(fechar) => <NovaNotificacao fechar={fechar} />}
          </Abrir>
        ) : null
      }
    >
      <Lista consulta={consulta}>
        {(itens) => (
          <Tabela
            legenda="Multas e advertências"
            legendaOculta
            linhas={itens}
            chaveLinha={(m) => m.id}
            vazio="Nenhuma notificação."
            colunas={[
              {
                chave: 'unidade',
                titulo: 'Unidade',
                render: (m) => unidades.find((u) => u.valor === m.unidadeId)?.rotulo ?? '',
              },
              { chave: 'tipo', titulo: 'Tipo', render: (m) => TIPO[m.tipo] },
              { chave: 'artigoRegimento', titulo: 'Artigo' },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhamento: 'direita',
                render: (m) => <ValorEmReais centavos={m.valorCentavos} />,
              },
              {
                chave: 'prazo',
                titulo: 'Defesa até',
                render: (m) => formatarDia(m.prazoDefesa),
              },
              { chave: 'status', titulo: 'Situação', render: (m) => STATUS[m.status] },
              { chave: 'acoes', titulo: 'Ações', render: (m) => <AcoesDaMulta multa={m} /> },
            ]}
          />
        )}
      </Lista>
    </Pagina>
  );
}
