/** /gestao: visão geral do condomínio (PRD §5.2). */
import { formatarDia } from '@kondify/shared';
import { chamar } from '../../api/cliente';
import { Aviso, Cartao, ValorEmReais } from '../../ui';
import { Conteudo, useConsulta } from './comum';
import s from './Comum.module.css';

export function Painel() {
  const painel = useConsulta(['painel'], (signal) => chamar('painelGestao', { signal }));
  return (
    <div className={s.pilha}>
      <h1>Painel</h1>
      <Conteudo consulta={painel}>
        {(p) => (
          <div className={s.pilha}>
            {p.alertas.map((a) => (
              <Aviso key={a.tipo} tipo="alerta">
                {a.mensagem}
              </Aviso>
            ))}
            <div className={s.grade}>
              {p.saldos.map((c) => (
                <Cartao key={c.contaId} titulo={c.nome}>
                  <p className={s.valor}>
                    <ValorEmReais centavos={c.saldoCentavos} colorir />
                  </p>
                </Cartao>
              ))}
              <Cartao titulo="Inadimplência">
                <p className={s.valor}>
                  <ValorEmReais centavos={p.inadimplencia.valorCentavos} />
                </p>
                <p className={s.suave}>
                  {p.inadimplencia.percentual.toLocaleString('pt-BR')}% do que venceu nos últimos 12
                  meses
                </p>
              </Cartao>
              <Cartao titulo="Arrecadação do mês">
                <p className={s.valor}>
                  <ValorEmReais centavos={p.arrecadacao.realizadoCentavos} />
                </p>
                <p className={s.suave}>
                  de <ValorEmReais centavos={p.arrecadacao.previstoCentavos} /> previstos
                </p>
              </Cartao>
              <Cartao titulo="Despesas a aprovar">
                <p className={s.valor}>{p.despesasAAprovar}</p>
              </Cartao>
              <Cartao titulo="Assembleias em andamento">
                <p className={s.valor}>{p.assembleiasAbertas}</p>
              </Cartao>
            </div>
            <Cartao titulo="Próximas manutenções">
              {p.proximasManutencoes.length ? (
                <ul>
                  {p.proximasManutencoes.map((m) => (
                    <li key={m.id}>
                      {m.titulo}: {formatarDia(m.vencimento)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Nenhuma manutenção vence nos próximos 30 dias.</p>
              )}
            </Cartao>
          </div>
        )}
      </Conteudo>
    </div>
  );
}
