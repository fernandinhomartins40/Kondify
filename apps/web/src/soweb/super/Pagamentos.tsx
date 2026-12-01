import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import type { CorpoDe, RespostaDe } from '../../api/tipos';
import { Conteudo, useConsulta, usePaginada } from '../../gestao/painel/comum';
import { Aviso, Botao, Campo, Cartao, Seletor, Tabela, ValorEmReais } from '../../ui';
import {
  AcaoCritica,
  Cabecalho,
  Selo,
  SituacaoOperacao,
  baixarCsv,
  dia,
  formatarDataHora,
  useFiltros,
  useOperacao,
} from './comum';
import s from './Super.module.css';

type Fatura = RespostaDe<'superFaturas'>['itens'][number];
const SITUACOES = ['pendente', 'vencida', 'paga', 'cancelada', 'estornada'].map((v) => ({
  valor: v,
  rotulo: {
    pendente: 'Pendente',
    vencida: 'Vencida',
    paga: 'Paga',
    cancelada: 'Cancelada',
    estornada: 'Estornada',
  }[v]!,
}));

/** Faturas de todas as assinaturas: filtros, totais e CSV. */
export function Pagamentos() {
  const { valores, definir, query } = useFiltros(['status', 'condominioId', 'de', 'ate'] as const);
  const [baixando, setBaixando] = useState(false);
  const faturas = usePaginada<Fatura>(['superFaturas', query], (cursor, signal) =>
    chamar('superFaturas', { signal, query: { ...query, cursor } as never }),
  );
  // Os totais valem para todos os filtros (vêm na primeira página).
  const totais = (faturas.data?.pages[0] as RespostaDe<'superFaturas'> | undefined)?.totais;
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Pagamentos">
        <Botao
          variante="secundario"
          tamanho="pequeno"
          carregando={baixando}
          onClick={async () => {
            setBaixando(true);
            try {
              baixarCsv(await chamar('superFaturasCsv', { query: query as never }));
            } finally {
              setBaixando(false);
            }
          }}
        >
          Exportar CSV
        </Botao>
      </Cabecalho>
      <div className={s.filtros} role="search">
        <Seletor
          rotulo="Situação"
          vazio="Todas"
          valor={valores.status}
          opcoes={SITUACOES}
          onValor={(v) => definir({ status: v })}
        />
        <Campo
          rotulo="Vencimento de"
          type="date"
          opcional
          valor={valores.de}
          onValor={(v) => definir({ de: v })}
        />
        <Campo
          rotulo="Vencimento até"
          type="date"
          opcional
          valor={valores.ate}
          onValor={(v) => definir({ ate: v })}
        />
        {valores.condominioId ? (
          <Botao
            variante="secundario"
            tamanho="pequeno"
            onClick={() => definir({ condominioId: '' })}
          >
            Todos os clientes
          </Botao>
        ) : null}
      </div>
      {totais ? (
        <div className={s.grade}>
          <div className={s.numero}>
            <span className={s.numeroRotulo}>Faturas</span>
            <strong className={s.numeroValor}>{totais.quantidade}</strong>
          </div>
          <div className={s.numero}>
            <span className={s.numeroRotulo}>Total</span>
            <strong className={s.numeroValor}>
              <ValorEmReais centavos={totais.valorCentavos} />
            </strong>
          </div>
        </div>
      ) : null}
      <ListaFaturas consulta={faturas} />
    </div>
  );
}

function ListaFaturas({ consulta }: { consulta: ReturnType<typeof usePaginada<Fatura>> }) {
  return (
    <Conteudo consulta={consulta}>
      {(d) => (
        <>
          <Tabela
            legenda="Faturas"
            legendaOculta
            linhas={d.pages.flatMap((p) => p.itens)}
            chaveLinha={(f) => f.id}
            vazio="Nenhuma fatura com estes filtros."
            colunas={[
              {
                chave: 'cli',
                titulo: 'Cliente',
                render: (f) => <Link to={`/super/pagamentos/${f.id}`}>{f.condominioNome}</Link>,
              },
              { chave: 'comp', titulo: 'Competência', render: (f) => f.competencia },
              { chave: 'venc', titulo: 'Vencimento', render: (f) => dia(f.vencimento) },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhamento: 'direita',
                render: (f) => <ValorEmReais centavos={f.valorCentavos} />,
              },
              { chave: 'st', titulo: 'Situação', render: (f) => <Selo valor={f.status} /> },
            ]}
          />
          {consulta.hasNextPage ? (
            <Botao
              variante="secundario"
              carregando={consulta.isFetchingNextPage}
              onClick={() => void consulta.fetchNextPage()}
            >
              Carregar mais
            </Botao>
          ) : null}
        </>
      )}
    </Conteudo>
  );
}

type Acao = CorpoDe<'superFaturaAcao'>['acao'];
const ACOES: { acao: Acao; rotulo: string; texto: string; perigo?: boolean; aberta: boolean }[] = [
  {
    acao: 'reenviar_email',
    rotulo: 'Reenviar por e-mail',
    texto: 'Os síndicos recebem de novo o aviso com o botão para pagar.',
    aberta: true,
  },
  {
    acao: 'prorrogar',
    rotulo: 'Prorrogar vencimento',
    texto: 'Muda o vencimento desta cobrança no Asaas (PUT /payments).',
    aberta: true,
  },
  {
    acao: 'receber_dinheiro',
    rotulo: 'Confirmar recebimento em dinheiro',
    texto: 'Marca como recebida fora do Asaas. Não gera saldo na conta.',
    perigo: true,
    aberta: true,
  },
  {
    acao: 'cancelar',
    rotulo: 'Cancelar cobrança',
    texto: 'Remove esta cobrança no Asaas. Não é estorno de valor pago.',
    perigo: true,
    aberta: true,
  },
  {
    acao: 'estornar',
    rotulo: 'Estornar',
    texto: 'Devolve o valor pago com Pix. Boleto não tem estorno pela API do Asaas.',
    perigo: true,
    aberta: false,
  },
];

export function Pagamento() {
  const { id = '' } = useParams();
  const f = useConsulta(['superFatura', id], (signal) =>
    chamar('superFatura', { signal, params: { id } }),
  );
  const [vencimento, setVencimento] = useState('');
  const [pagoEm, setPagoEm] = useState('');
  const [opId, setOpId] = useState<string | null>(null);
  const op = useOperacao(opId);
  return (
    <div className={s.pilha}>
      <Link to="/super/pagamentos">Voltar para Pagamentos</Link>
      <Conteudo consulta={f}>
        {(x) => {
          const aberta = x.status === 'pendente' || x.status === 'vencida';
          return (
            <>
              <Cabecalho titulo={`Fatura ${x.competencia}`}>
                <Selo valor={x.status} />
              </Cabecalho>
              <SituacaoOperacao operacao={op.data ?? x.operacao} />
              <Cartao titulo="Dados">
                <dl className={s.dados}>
                  <dt>Cliente</dt>
                  <dd>
                    <Link to={`/super/clientes/${x.condominioId}`}>{x.condominioNome}</Link>
                  </dd>
                  <dt>Valor</dt>
                  <dd>
                    <ValorEmReais centavos={x.valorCentavos} />
                  </dd>
                  <dt>Vencimento</dt>
                  <dd>{dia(x.vencimento)}</dd>
                  <dt>Forma</dt>
                  <dd>
                    {x.formaPagamento === 'pix'
                      ? 'Pix'
                      : x.formaPagamento === 'boleto'
                        ? 'Boleto'
                        : '—'}
                  </dd>
                  <dt>Pago em</dt>
                  <dd>{x.pagoEm ? formatarDataHora(x.pagoEm) : '—'}</dd>
                </dl>
                {x.pixCopiaECola ? (
                  <>
                    <h3>Pix copia e cola</h3>
                    <p className={s.codigo}>{x.pixCopiaECola}</p>
                  </>
                ) : null}
                {x.urlBoleto ? (
                  <p>
                    <a href={x.urlBoleto} target="_blank" rel="noopener noreferrer">
                      Abrir o boleto no Asaas
                    </a>
                  </p>
                ) : null}
              </Cartao>
              <Cartao titulo="Ações">
                <Aviso tipo="info">
                  Cada ação vai para a fila do worker e só aparece como concluída quando o Asaas
                  confirmar.
                </Aviso>
                <div className={s.linha}>
                  {ACOES.filter((a) => (a.aberta ? aberta : x.status === 'paga')).map((a) => (
                    <AcaoCritica
                      key={a.acao}
                      rotulo={a.rotulo}
                      variante={a.perigo ? 'perigo' : 'secundario'}
                      titulo={a.rotulo}
                      descricao={a.texto}
                      atualizar={['superFatura', 'superFaturas']}
                      podeConfirmar={
                        a.acao === 'prorrogar'
                          ? !!vencimento
                          : a.acao === 'receber_dinheiro'
                            ? !!pagoEm
                            : true
                      }
                      acao={({ motivo, chave }) =>
                        chamar('superFaturaAcao', {
                          params: { id },
                          corpo:
                            a.acao === 'prorrogar'
                              ? { acao: 'prorrogar', vencimento, motivo, chave }
                              : a.acao === 'receber_dinheiro'
                                ? { acao: 'receber_dinheiro', pagoEm, motivo, chave }
                                : ({ acao: a.acao, motivo, chave } as never),
                        })
                      }
                      aoConcluir={(r) => setOpId((r as { id: string }).id)}
                    >
                      {a.acao === 'prorrogar' ? (
                        <Campo
                          rotulo="Novo vencimento"
                          type="date"
                          valor={vencimento}
                          onValor={setVencimento}
                        />
                      ) : null}
                      {a.acao === 'receber_dinheiro' ? (
                        <Campo
                          rotulo="Data do pagamento"
                          type="date"
                          valor={pagoEm}
                          onValor={setPagoEm}
                        />
                      ) : null}
                    </AcaoCritica>
                  ))}
                </div>
                {!aberta && x.status !== 'paga' ? (
                  <p className={s.suave}>Fatura encerrada: sem ações.</p>
                ) : null}
              </Cartao>
            </>
          );
        }}
      </Conteudo>
    </div>
  );
}
