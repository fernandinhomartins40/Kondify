import { formatarReais } from '@kondify/shared';
import logoInversa from '../assets/logo-inversa.svg';
import logo from '../assets/logo.svg';
import { IconeLanding } from './IconeLanding';
import s from '../Landing.module.css';

const DESPESAS = [
  ['Pessoal', 1_500_000, s.barraPessoal],
  ['Manutenção', 980_000, s.barraManutencao],
  ['Serviços', 720_000, s.barraServicos],
  ['Consumo', 420_000, s.barraConsumo],
  ['Outros', 169_000, s.barraOutros],
] as const;

/** Exemplo estático declarado, sem consultas ou controles falsos. */
export function DemonstracaoProduto() {
  return (
    <div className={s.demonstracao}>
      <figure className={s.painel} aria-label="Exemplo do painel financeiro com dados ilustrativos">
        <div className={s.lateralPainel} aria-hidden="true">
          <img src={logoInversa} alt="" width={1257} height={320} />
          {['Visão geral', 'Financeiro', 'Cobranças', 'Reservas', 'Assembleias', 'Comunidade'].map(
            (item, i) => (
              <span key={item} className={i === 0 ? s.itemPainelAtivo : undefined}>
                <IconeLanding
                  nome={i === 3 ? 'calendario' : i === 4 ? 'comunidade' : 'documento'}
                />
                {item}
              </span>
            ),
          )}
        </div>
        <div className={s.conteudoPainel}>
          <div className={s.topoPainel}>
            <strong>Visão geral</strong>
            <span>Dados ilustrativos</span>
          </div>
          <dl className={s.metricas}>
            <div>
              <dt>Saldo do condomínio</dt>
              <dd>{formatarReais(8_643_000)}</dd>
            </div>
            <div className={s.metricaReceber}>
              <dt>A receber</dt>
              <dd>{formatarReais(1_260_000)}</dd>
            </div>
            <div>
              <dt>Despesas do mês</dt>
              <dd>{formatarReais(3_789_000)}</dd>
            </div>
          </dl>
          <div className={s.dadosPainel}>
            <div className={s.grafico} aria-hidden="true">
              <strong>Despesas por categoria</strong>
              <div className={s.barras}>
                {DESPESAS.map(([nome, , classe]) => (
                  <div className={s.colunaBarra} key={nome}>
                    <div className={`${s.barraGrafico} ${classe}`} />
                    <span>{nome === 'Manutenção' ? 'Manut.' : nome}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className={s.tabelaPainel}>
              <table>
                <caption>Despesas do mês</caption>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">Categoria</th>
                    <th scope="col">Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {DESPESAS.map(([nome, valor]) => (
                    <tr key={nome}>
                      <th scope="row">{nome}</th>
                      <td>{formatarReais(valor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </figure>
      <div className={s.celular} aria-hidden="true">
        <span className={s.cameraCelular} />
        <img src={logo} alt="" width={1257} height={320} />
        {(['Cobranças', 'Reservas', 'Assembleias'] as const).map((texto, i) => (
          <div key={texto}>
            <IconeLanding nome={i === 0 ? 'documento' : i === 1 ? 'calendario' : 'comunidade'} />
            <span>{texto}</span>
            <span className={s.chevron}>›</span>
          </div>
        ))}
        <span className={s.baseCelular} />
      </div>
    </div>
  );
}
