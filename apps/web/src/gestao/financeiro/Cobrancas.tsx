/** Cobranças: geração e emissão do mês, segunda via, vencimento, baixa e cancelamento (PRD §5.2). */
import { useState } from 'react';
import {
  GESTAO,
  OPERACAO,
  formatarCompetencia,
  formatarDia,
  formatarReais,
  somarMeses,
  type StatusCobranca,
} from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';
import { Botao, Campo, Modal, Seletor, Tabela, ValorEmReais } from '../../ui';
import {
  Acao,
  Acoes,
  Filtros,
  Pagina,
  Paginada,
  gravar,
  hoje,
  mesAtual,
  useContas,
  usePode,
  useUnidades,
  type Valores,
} from './comum';
import s from './financeiro.module.css';

type Cobranca = RespostaDe<'cobrancaObter'>;

export const STATUS_COBRANCA: Record<StatusCobranca, string> = {
  rascunho: 'Rascunho',
  emitida: 'Emitida',
  registrada: 'Registrada no banco',
  paga: 'Paga',
  vencida: 'Vencida',
  paga_em_atraso: 'Paga em atraso',
  em_acordo: 'Em acordo',
  cedida: 'Cedida à garantidora',
  cancelada: 'Cancelada',
};

const TIPOS_AVULSA = [
  { valor: 'outro', rotulo: 'Outro' },
  { valor: 'ordinaria', rotulo: 'Taxa ordinária' },
  { valor: 'reserva', rotulo: 'Reserva' },
  { valor: 'multa_regimental', rotulo: 'Multa regimental' },
  { valor: 'consumo_agua', rotulo: 'Consumo de água' },
  { valor: 'consumo_gas', rotulo: 'Consumo de gás' },
];

const ABERTAS = ['emitida', 'registrada', 'vencida'];

function Detalhes({ cobranca: c }: { cobranca: Cobranca }) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <Botao tamanho="pequeno" variante="fantasma" onClick={() => setAberto(true)}>
        Detalhes
      </Botao>
      <Modal
        aberto={aberto}
        titulo={`${c.unidadeRotulo}, ${formatarCompetencia(c.competencia)}`}
        onFechar={() => setAberto(false)}
      >
        <Tabela
          legenda="Composição"
          linhas={c.itens.map((item, i) => ({ ...item, chave: String(i) }))}
          chaveLinha={(i) => i.chave}
          colunas={[
            { chave: 'descricao', titulo: 'Item' },
            {
              chave: 'valor',
              titulo: 'Valor',
              alinhamento: 'direita',
              render: (i) => <ValorEmReais centavos={i.valorCentavos} />,
            },
          ]}
        />
        {c.erroRegistro ? <p>{c.erroRegistro}</p> : null}
        {c.linhaDigitavel ? (
          <p>
            Linha digitável: <span className={s.codigo}>{c.linhaDigitavel}</span>
          </p>
        ) : null}
        {c.pagoEm ? <p>Paga em {formatarDia(c.pagoEm)}.</p> : null}
      </Modal>
    </>
  );
}

function AcoesDaCobranca({ cobranca: c }: { cobranca: Cobranca }) {
  const pode = usePode();
  const contas = useContas();
  const params = { id: c.id };
  const aberta = ABERTAS.includes(c.status);
  const novaData = {
    nome: 'novoVencimento',
    rotulo: 'Novo vencimento',
    tipo: 'dia' as const,
    inicial: hoje(),
  };
  const motivo = { nome: 'motivo', rotulo: 'Motivo' };
  return (
    <Acoes>
      <Detalhes cobranca={c} />
      {pode(OPERACAO) && aberta ? (
        <>
          <Acao
            rotulo="Dar baixa"
            titulo={`Baixa manual: ${c.unidadeRotulo}`}
            descricao="O valor é conferido com o devido na data do pagamento. Se for diferente, a cobrança continua em aberto e vira uma pendência na conciliação."
            campos={[
              { nome: 'pagoEm', rotulo: 'Pago em', tipo: 'dia', inicial: hoje() },
              { nome: 'valorPagoCentavos', rotulo: 'Valor pago', tipo: 'dinheiro' },
              { nome: 'contaFinanceiraId', rotulo: 'Conta', tipo: 'selecao', opcoes: contas },
              { nome: 'comprovanteArquivoId', rotulo: 'Comprovante', tipo: 'arquivo' },
              { nome: 'observacao', rotulo: 'Observação', opcional: true },
            ]}
            enviar={(v) => gravar('cobrancaBaixaManual', params)(v)}
            sucesso={(r) =>
              r.pagoEm
                ? 'Baixa registrada.'
                : {
                    atencao:
                      'A baixa não foi feita: o valor é diferente do devido. Justifique a pendência na conciliação e repita a baixa com os mesmos dados, ou corrija o valor.',
                  }
            }
          />
          <Acao
            rotulo="Segunda via"
            descricao="Calcula os encargos até a nova data. A cobrança atual é cancelada e trocada por outra."
            campos={[novaData]}
            enviar={(v) => gravar('cobrancaSegundaVia', params)(v)}
            sucesso={(r) => `Cobrança de ${formatarReais(r.valorCentavos)} pronta.`}
          />
        </>
      ) : null}
      {pode(OPERACAO) && ['rascunho', 'emitida', 'registrada'].includes(c.status) ? (
        <Acao
          rotulo="Mudar vencimento"
          campos={[{ ...novaData, inicial: c.vencimento }, motivo]}
          enviar={gravar('cobrancaVencimento', params)}
          sucesso="Vencimento alterado."
        />
      ) : null}
      {pode(GESTAO) && (aberta || c.status === 'rascunho') ? (
        <Acao
          rotulo="Cancelar"
          titulo={`Cancelar cobrança de ${c.unidadeRotulo}`}
          descricao="O cancelamento não pode ser desfeito."
          variante="perigo"
          campos={[motivo]}
          enviar={gravar('cobrancaCancelar', params)}
          sucesso="Cobrança cancelada."
        />
      ) : null}
    </Acoes>
  );
}

function enviarAvulsa({ tipo, descricao, valorCentavos, ...dados }: Valores) {
  return gravar('cobrancaAvulsa')({ ...dados, itens: [{ tipo, descricao, valorCentavos }] });
}

export function Cobrancas() {
  const pode = usePode();
  const unidades = useUnidades();
  const [competencia, setCompetencia] = useState('');
  const [status, setStatus] = useState('');
  const mes = {
    nome: 'competencia',
    rotulo: 'Competência',
    tipo: 'mes' as const,
    inicial: competencia || somarMeses(mesAtual(), 1),
  };
  return (
    <Pagina
      titulo="Cobranças"
      acoes={
        <>
          {pode(OPERACAO) ? (
            <>
              <Acao
                rotulo="Gerar cobranças do mês"
                variante="primario"
                descricao="Cria os rascunhos de todas as unidades para você conferir. Se o mês já foi gerado, nada muda."
                campos={[
                  mes,
                  {
                    nome: 'vencimento',
                    rotulo: 'Vencimento',
                    tipo: 'dia',
                    opcional: true,
                    ajuda: 'Em branco, usa o dia das configurações.',
                  },
                ]}
                enviar={(v) => gravar('cobrancasLote')(v)}
                sucesso={(r) => {
                  setCompetencia(r.competencia);
                  return `${r.quantidade} cobranças no mês, total de ${formatarReais(r.totalCentavos)}.`;
                }}
              />
              <Acao
                rotulo="Cobrança avulsa"
                campos={[
                  { nome: 'unidadeId', rotulo: 'Unidade', tipo: 'selecao', opcoes: unidades },
                  { ...mes, inicial: mesAtual() },
                  { nome: 'vencimento', rotulo: 'Vencimento', tipo: 'dia' },
                  {
                    nome: 'tipo',
                    rotulo: 'Tipo',
                    tipo: 'selecao',
                    opcoes: TIPOS_AVULSA,
                    inicial: 'outro',
                  },
                  { nome: 'descricao', rotulo: 'Descrição' },
                  { nome: 'valorCentavos', rotulo: 'Valor', tipo: 'dinheiro' },
                ]}
                enviar={enviarAvulsa}
                sucesso="Rascunho criado. Falta aprovar."
              />
            </>
          ) : null}
          {pode(GESTAO) ? (
            <Acao
              rotulo="Aprovar rascunhos"
              descricao="Emite todos os rascunhos da competência e registra no banco, se houver um conectado. Confira os valores antes."
              campos={[mes]}
              enviar={(v) => gravar('cobrancasAprovarLote')(v)}
              sucesso={(r) =>
                r.quantidade
                  ? `${r.quantidade} cobranças emitidas, total de ${formatarReais(r.totalCentavos)}.`
                  : 'Não havia rascunhos nessa competência.'
              }
            />
          ) : null}
        </>
      }
    >
      <Filtros>
        <Campo
          rotulo="Competência"
          type="month"
          valor={competencia}
          onValor={setCompetencia}
          opcional
        />
        <Seletor
          rotulo="Situação"
          valor={status}
          onValor={setStatus}
          vazio="Todas"
          opcoes={Object.entries(STATUS_COBRANCA).map(([valor, rotulo]) => ({ valor, rotulo }))}
        />
      </Filtros>
      <Paginada
        rota="cobrancasListar"
        query={{
          competencia: competencia || undefined,
          status: (status || undefined) as StatusCobranca | undefined,
        }}
      >
        {(itens) => (
          <Tabela
            legenda="Cobranças"
            linhas={itens}
            chaveLinha={(c) => c.id}
            vazio="Nenhuma cobrança com esses filtros."
            colunas={[
              { chave: 'unidadeRotulo', titulo: 'Unidade' },
              {
                chave: 'competencia',
                titulo: 'Mês',
                render: (c) => formatarCompetencia(c.competencia),
              },
              {
                chave: 'vencimento',
                titulo: 'Vencimento',
                render: (c) => formatarDia(c.vencimento),
              },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhamento: 'direita',
                render: (c) => <ValorEmReais centavos={c.valorCentavos} />,
              },
              {
                chave: 'status',
                titulo: 'Situação',
                render: (c) =>
                  `${STATUS_COBRANCA[c.status]}${c.erroRegistro ? ' (sem boleto)' : ''}`,
              },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (c) => <AcoesDaCobranca cobranca={c} />,
              },
            ]}
          />
        )}
      </Paginada>
    </Pagina>
  );
}
