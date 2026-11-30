/** /m/transparencia (PRD §7.9): entradas somadas, sem unidade nem devedor. */
import { useState } from 'react';
import { formatarCompetencia, formatarDia } from '@kondify/shared';
import { Pagina } from '../gestao/comunicados/comum';
import { Baixar, Filtros, mesAtual, useDados } from '../gestao/financeiro/comum';
import { Campo, Cartao, Tabela, ValorEmReais } from '../ui';
import { Cartoes, Ver } from './comum';
import s from './m.module.css';

const Vazio = ({ children }: { children: string }) => <p className={s.vazio}>{children}</p>;

export function Transparencia() {
  const [mes, setMes] = useState(mesAtual);
  const consulta = useDados('mTransparencia', { query: { competencia: mes } });
  return (
    <Pagina titulo="Transparência">
      <p>Cada centavo do condomínio, em tempo real.</p>
      <Filtros>
        <Campo
          rotulo="Mês"
          type="month"
          valor={mes}
          // O navegador devolve vazio quando a pessoa limpa o campo.
          onValor={(v) => setMes(v || mesAtual())}
        />
      </Filtros>
      <Ver consulta={consulta}>
        {(t) => (
          <>
            <Cartao titulo="Saldo de hoje">
              <p className={s.destaque}>
                <ValorEmReais centavos={t.saldoAtualCentavos} />
              </p>
            </Cartao>
            <Cartao titulo="Entradas">
              {t.entradas.length ? (
                <Cartoes rotulo="Entradas">
                  {t.entradas.map((e, i) => (
                    <li key={i}>
                      {formatarDia(e.dia)} · {e.categoria}:{' '}
                      <ValorEmReais centavos={e.valorCentavos} />
                    </li>
                  ))}
                </Cartoes>
              ) : (
                <Vazio>Nenhuma entrada neste mês.</Vazio>
              )}
            </Cartao>
            <Cartao titulo="Despesas">
              {t.despesas.length ? (
                <Cartoes rotulo="Despesas">
                  {t.despesas.map((d, i) => (
                    <li key={i}>
                      <p>
                        {formatarDia(d.dia)} · {d.categoria}:{' '}
                        <ValorEmReais centavos={d.valorCentavos} />
                      </p>
                      {d.fornecedor ? <p>{d.fornecedor}</p> : null}
                      {d.anexoPublicoId ? (
                        <Baixar
                          rota="arquivoBaixar"
                          params={{ id: d.anexoPublicoId }}
                          nome={`nota-${d.dia}`}
                        >
                          Baixar a nota
                        </Baixar>
                      ) : null}
                    </li>
                  ))}
                </Cartoes>
              ) : (
                <Vazio>Nenhuma despesa neste mês.</Vazio>
              )}
            </Cartao>
            <Cartao titulo="Orçado e realizado">
              <Tabela
                legenda={`Orçado e realizado em ${formatarCompetencia(mes)}`}
                legendaOculta
                linhas={t.orcadoRealizado}
                chaveLinha={(l) => l.grupo}
                vazio="Sem orçamento para este mês."
                colunas={[
                  { chave: 'grupo', titulo: 'Grupo' },
                  {
                    chave: 'orcado',
                    titulo: 'Orçado',
                    alinhamento: 'direita',
                    render: (l) => <ValorEmReais centavos={l.orcadoCentavos} />,
                  },
                  {
                    chave: 'realizado',
                    titulo: 'Realizado',
                    alinhamento: 'direita',
                    render: (l) => <ValorEmReais centavos={l.realizadoCentavos} />,
                  },
                ]}
              />
            </Cartao>
            <Cartao titulo="Prestações de contas">
              {t.prestacoesPublicadas.length ? (
                <Cartoes rotulo="Prestações de contas">
                  {t.prestacoesPublicadas.map((p) => (
                    <li key={p.id}>
                      <p>{formatarCompetencia(p.competencia)}</p>
                      {p.documentoId ? (
                        <Baixar
                          rota="documentoBaixar"
                          params={{ id: p.documentoId }}
                          nome={`prestacao-${p.competencia}.pdf`}
                        >
                          Baixar {formatarCompetencia(p.competencia)}
                        </Baixar>
                      ) : null}
                    </li>
                  ))}
                </Cartoes>
              ) : (
                <Vazio>Nenhuma prestação publicada.</Vazio>
              )}
            </Cartao>
          </>
        )}
      </Ver>
    </Pagina>
  );
}
