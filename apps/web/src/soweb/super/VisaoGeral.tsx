import { Link } from 'react-router-dom';
import { formatarCompetencia } from '@kondify/shared';
import { chamar } from '../../api/cliente';
import { Conteudo, useConsulta } from '../../gestao/painel/comum';
import { Aviso, Cartao, ValorEmReais } from '../../ui';
import { Cabecalho, Numero, ROTULO_SITUACAO, formatarDataHora } from './comum';
import s from './Super.module.css';

/** Receita, recebimentos, clientes por situação e o que exige ação. Tudo calculado na API. */
export function VisaoGeral() {
  const v = useConsulta(['superVisaoGeral'], (signal) => chamar('superVisaoGeral', { signal }));
  const m = useConsulta(['superMetricas'], (signal) => chamar('superMetricas', { signal }));
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Visão geral" />
      <Conteudo consulta={v}>
        {(d) => (
          <>
            <p className={s.suave}>
              {formatarCompetencia(d.competencia)}. Calculado em {formatarDataHora(d.calculadoEm)},
              no fuso de São Paulo.
            </p>
            <section aria-labelledby="t-alertas">
              <h2 id="t-alertas">O que exige ação</h2>
              {d.alertas.length ? (
                <ul className={s.lista}>
                  {d.alertas.map((a) => (
                    <li key={a.tipo}>
                      <Aviso tipo={a.gravidade === 'falha' ? 'erro' : 'alerta'}>
                        {a.texto} <Link to={a.link}>Ver</Link>
                      </Aviso>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={s.vazio}>Nada pendente agora.</p>
              )}
            </section>
            <section aria-label="Receita e recebimentos" className={s.grade}>
              <Numero
                rotulo="Receita recorrente mensal"
                link={
                  <span className={s.suave}>
                    {d.clientesPagantes} cliente(s) pagante(s). Sem testes, cortesias, suspensas e
                    canceladas.
                  </span>
                }
              >
                <ValorEmReais centavos={d.receitaRecorrenteCentavos} />
              </Numero>
              <Numero
                rotulo="Recebido no mês"
                link={<Link to="/super/pagamentos?status=paga">Ver pagamentos</Link>}
              >
                <ValorEmReais centavos={d.recebidoMesCentavos} />
              </Numero>
              <Numero
                rotulo="Em aberto"
                link={<Link to="/super/pagamentos?status=pendente">Ver faturas</Link>}
              >
                <ValorEmReais centavos={d.emAbertoCentavos} />
              </Numero>
              <Numero
                rotulo="Vencido"
                link={<Link to="/super/pagamentos?status=vencida">Ver vencidas</Link>}
              >
                <ValorEmReais centavos={d.vencidoCentavos} />
              </Numero>
            </section>
            <section aria-labelledby="t-clientes">
              <h2 id="t-clientes">Clientes</h2>
              <div className={s.grade}>
                {(['piloto', 'ativa', 'inadimplente', 'suspensa', 'cancelada'] as const).map(
                  (st) => (
                    <Numero
                      key={st}
                      rotulo={ROTULO_SITUACAO[st]!}
                      link={<Link to={`/super/clientes?status=${st}`}>Ver lista</Link>}
                    >
                      {d.porSituacao[st] ?? 0}
                    </Numero>
                  ),
                )}
                <Numero
                  rotulo="Testes que vencem em 7 dias"
                  link={<Link to="/super/clientes?status=piloto">Ver testes</Link>}
                >
                  {d.testesVencendo}
                </Numero>
                <Numero
                  rotulo="Cortesias vigentes"
                  link={<Link to="/super/clientes?acesso=liberado">Ver cortesias</Link>}
                >
                  {d.cortesias}
                </Numero>
                <Numero rotulo="Novos no mês">{d.novosMes}</Numero>
                <Numero rotulo="Cancelados no mês">{d.canceladosMes}</Numero>
              </div>
            </section>
          </>
        )}
      </Conteudo>
      <Cartao titulo="Uso da plataforma">
        <Conteudo consulta={m}>
          {(x) => (
            <dl className={s.dados}>
              <dt>Condomínios em teste ou ativos</dt>
              <dd>{x.condominiosAtivos}</dd>
              <dt>Unidades nesses condomínios</dt>
              <dd>{x.unidadesAtivas}</dd>
              <dt>Moradores ativos na semana</dt>
              <dd>{x.moradoresAtivosSemana}</dd>
              <dt>Cobranças dos condomínios emitidas no mês</dt>
              <dd>{x.cobrancasEmitidasMes}</dd>
              <dt>Cobranças pagas no mês</dt>
              <dd>{x.cobrancasPagasMes}</dd>
            </dl>
          )}
        </Conteudo>
      </Cartao>
    </div>
  );
}
