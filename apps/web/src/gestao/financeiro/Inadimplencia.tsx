/** Inadimplência por unidade, nada consta e acordos (PRD §5.2, §7.7). */
import { useState, type FormEvent } from 'react';
import {
  GESTAO,
  OPERACAO,
  formatarCompetencia,
  formatarDia,
  formatarReais,
  lerReais,
} from '@kondify/shared';
import { chamar, mensagemDeErro } from '../../api/cliente';
import type { CorpoDe, RespostaDe } from '../../api/tipos';
import {
  Aviso,
  Botao,
  CaixaMarcacao,
  Campo,
  Cartao,
  Modal,
  Tabela,
  ValorEmReais,
  useToast,
} from '../../ui';
import {
  Acao,
  Acoes,
  Baixar,
  Consultar,
  Pagina,
  Paginada,
  Resumo,
  gravar,
  hoje,
  useAtualizar,
  useDados,
  usePode,
  useTodos,
  useUnidades,
} from './comum';
import s from './financeiro.module.css';

type Unidade = RespostaDe<'inadimplencia'>['unidades'][number];
type Simulacao = RespostaDe<'acordoSimular'>;

const STATUS_ACORDO: Record<RespostaDe<'acordoObter'>['status'], string> = {
  vigente: 'Vigente',
  quitado: 'Quitado',
  quebrado: 'Quebrado',
  cancelado: 'Cancelado',
};

/** Simular e só então confirmar: o acordo criado é exatamente o simulado. */
function NovoAcordo({ unidade, fechar }: { unidade: Unidade; fechar: () => void }) {
  const cobrancas = useTodos('cobrancasListar', {
    unidadeId: unidade.unidadeId,
    status: 'vencida',
  });
  const [escolhidas, setEscolhidas] = useState<string[]>([]);
  const [entrada, setEntrada] = useState('0,00');
  const [parcelas, setParcelas] = useState('3');
  const [vencimento, setVencimento] = useState(hoje());
  const [simulado, setSimulado] = useState<{
    corpo: CorpoDe<'acordoCriar'>;
    resultado: Simulacao;
  } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const atualizar = useAtualizar();
  const avisar = useToast();

  async function tentar(fn: () => Promise<void>) {
    if (enviando) return;
    setErro(null);
    setEnviando(true);
    try {
      await fn();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  }

  function simular(e: FormEvent) {
    e.preventDefault();
    const entradaCentavos = lerReais(entrada);
    if (entradaCentavos === null) {
      setErro('Valor da entrada inválido.');
      return;
    }
    const corpo = {
      unidadeId: unidade.unidadeId,
      cobrancaIds: escolhidas,
      entradaCentavos,
      parcelas: Number(parcelas),
      primeiroVencimento: vencimento,
    };
    void tentar(async () => {
      setSimulado({ corpo, resultado: await chamar('acordoSimular', { corpo }) });
    });
  }

  const confirmar = (corpo: CorpoDe<'acordoCriar'>) =>
    tentar(async () => {
      await chamar('acordoCriar', { corpo });
      await atualizar();
      avisar('Acordo criado.', 'sucesso');
      fechar();
    });

  return (
    <Modal
      aberto
      titulo={`Acordo: ${unidade.rotulo}`}
      onFechar={fechar}
      semFechar={enviando}
      descricao="Escolha as cobranças vencidas, simule e confirme."
    >
      {erro ? (
        <Aviso tipo="erro">
          <p>{erro}</p>
        </Aviso>
      ) : null}
      {simulado ? (
        <div className={s.formulario}>
          <Resumo
            itens={[
              ['Total atualizado', formatarReais(simulado.resultado.totalAtualizadoCentavos)],
              ['Entrada', formatarReais(simulado.resultado.entradaCentavos)],
            ]}
          />
          <Tabela
            legenda="Parcelas"
            linhas={simulado.resultado.parcelas}
            chaveLinha={(p) => String(p.numero)}
            colunas={[
              { chave: 'numero', titulo: 'Parcela' },
              {
                chave: 'vencimento',
                titulo: 'Vencimento',
                render: (p) => formatarDia(p.vencimento),
              },
              {
                chave: 'valor',
                titulo: 'Valor',
                alinhamento: 'direita',
                render: (p) => <ValorEmReais centavos={p.valorCentavos} />,
              },
            ]}
          />
          <Acoes>
            <Botao carregando={enviando} onClick={() => void confirmar(simulado.corpo)}>
              Criar acordo
            </Botao>
            <Botao variante="secundario" disabled={enviando} onClick={() => setSimulado(null)}>
              Alterar
            </Botao>
          </Acoes>
        </div>
      ) : (
        <form className={s.formulario} onSubmit={simular} noValidate>
          <Consultar consulta={cobrancas}>
            {(itens) => (
              <fieldset>
                <legend>Cobranças vencidas</legend>
                {itens.map((c) => (
                  <CaixaMarcacao
                    key={c.id}
                    marcado={escolhidas.includes(c.id)}
                    onMarcado={(v) =>
                      setEscolhidas((a) => (v ? [...a, c.id] : a.filter((id) => id !== c.id)))
                    }
                  >
                    {formatarCompetencia(c.competencia)}, {formatarReais(c.valorCentavos)} (venceu
                    em {formatarDia(c.vencimento)})
                  </CaixaMarcacao>
                ))}
              </fieldset>
            )}
          </Consultar>
          <Campo rotulo="Entrada" valor={entrada} onValor={setEntrada} inputMode="decimal" />
          <Campo
            rotulo="Número de parcelas"
            type="number"
            min={1}
            max={60}
            valor={parcelas}
            onValor={setParcelas}
          />
          <Campo
            rotulo="Primeiro vencimento"
            type="date"
            valor={vencimento}
            onValor={setVencimento}
          />
          <Botao type="submit" carregando={enviando} disabled={!escolhidas.length}>
            Simular
          </Botao>
        </form>
      )}
    </Modal>
  );
}

export function Inadimplencia() {
  const pode = usePode();
  const consulta = useDados('inadimplencia');
  const unidades = useUnidades();
  const [acordo, setAcordo] = useState<Unidade | null>(null);
  const [declaracao, setDeclaracao] = useState<RespostaDe<'nadaConsta'> | null>(null);
  const rotulo = (id: string) => unidades.find((u) => u.valor === id)?.rotulo ?? '';
  return (
    <Pagina
      titulo="Inadimplência"
      acoes={
        pode(OPERACAO) ? (
          <Acao
            rotulo="Emitir nada consta"
            campos={[{ nome: 'unidadeId', rotulo: 'Unidade', tipo: 'selecao', opcoes: unidades }]}
            enviar={({ unidadeId }) => gravar('nadaConsta', { id: String(unidadeId) })({})}
            sucesso={(r) => {
              setDeclaracao(r.nadaConsta ? r : null);
              return r.nadaConsta
                ? 'Declaração emitida.'
                : { atencao: 'Esta unidade tem cobrança vencida ou acordo em andamento.' };
            }}
          />
        ) : null
      }
    >
      {declaracao?.documentoId ? (
        <Aviso tipo="sucesso" titulo={`Nada consta: ${rotulo(declaracao.unidadeId)}`}>
          <Baixar
            rota="documentoBaixar"
            params={{ id: declaracao.documentoId }}
            nome="nada-consta.pdf"
          >
            Baixar declaração
          </Baixar>
        </Aviso>
      ) : null}
      <Consultar consulta={consulta}>
        {(d) => (
          <>
            <Cartao titulo="Total em atraso, com encargos até hoje">
              <Resumo
                itens={[
                  ['Total', formatarReais(d.totalCentavos)],
                  ['Percentual', `${d.percentual.toLocaleString('pt-BR')}%`],
                  ['Até 30 dias', formatarReais(d.aging.ate30)],
                  ['31 a 60 dias', formatarReais(d.aging.de31a60)],
                  ['61 a 90 dias', formatarReais(d.aging.de61a90)],
                  ['Mais de 90 dias', formatarReais(d.aging.acima90)],
                ]}
              />
            </Cartao>
            <Tabela
              legenda="Unidades em atraso"
              linhas={d.unidades}
              chaveLinha={(u) => u.unidadeId}
              vazio="Nenhuma unidade em atraso."
              colunas={[
                { chave: 'rotulo', titulo: 'Unidade' },
                { chave: 'cobrancasVencidas', titulo: 'Cobranças vencidas' },
                {
                  chave: 'total',
                  titulo: 'Total atualizado',
                  alinhamento: 'direita',
                  render: (u) => <ValorEmReais centavos={u.totalAtualizadoCentavos} />,
                },
                {
                  chave: 'emAcordo',
                  titulo: 'Tem acordo',
                  render: (u) => (u.emAcordo ? 'Sim' : 'Não'),
                },
                {
                  chave: 'acoes',
                  titulo: 'Ações',
                  render: (u) =>
                    pode(OPERACAO) ? (
                      <Botao tamanho="pequeno" variante="secundario" onClick={() => setAcordo(u)}>
                        Fazer acordo
                      </Botao>
                    ) : null,
                },
              ]}
            />
          </>
        )}
      </Consultar>
      {acordo ? <NovoAcordo unidade={acordo} fechar={() => setAcordo(null)} /> : null}
      <Paginada rota="acordosListar">
        {(itens) => (
          <Tabela
            legenda="Acordos"
            linhas={itens}
            chaveLinha={(a) => a.id}
            vazio="Nenhum acordo."
            colunas={[
              { chave: 'unidade', titulo: 'Unidade', render: (a) => rotulo(a.unidadeId) },
              {
                chave: 'total',
                titulo: 'Total',
                alinhamento: 'direita',
                render: (a) => <ValorEmReais centavos={a.totalCentavos} />,
              },
              {
                chave: 'parcelas',
                titulo: 'Cobranças',
                render: (a) => a.cobrancasAcordo.length,
              },
              { chave: 'status', titulo: 'Situação', render: (a) => STATUS_ACORDO[a.status] },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (a) =>
                  a.status === 'vigente' && pode(GESTAO) ? (
                    <Acao
                      rotulo="Cancelar"
                      titulo="Cancelar este acordo?"
                      descricao="As parcelas são canceladas e as cobranças originais voltam a ficar vencidas. Não é possível se alguma parcela já foi paga."
                      variante="perigo"
                      enviar={gravar('acordoCancelar', { id: a.id })}
                      sucesso="Acordo cancelado."
                    />
                  ) : null,
              },
            ]}
          />
        )}
      </Paginada>
    </Pagina>
  );
}
