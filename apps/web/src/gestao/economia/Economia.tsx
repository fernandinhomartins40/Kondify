/** /gestao/economia: custo da administradora antiga x custo do Kondify (PRD §5.2). */
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { Aviso, Cartao, ValorEmReais } from '../../ui';
import { Conteudo, useConsulta } from '../painel/comum';
import s from '../painel/Comum.module.css';

export function Economia() {
  const economia = useConsulta(['economia'], (signal) => chamar('economiaObter', { signal }));
  return (
    <div className={s.pilha}>
      <h1>Economia</h1>
      <Conteudo consulta={economia}>
        {(e) =>
          e.custoAdministradoraMensalCentavos === 0 ? (
            <Aviso tipo="info">
              Informe quanto o condomínio pagava à administradora em{' '}
              <Link to="/gestao/configuracoes">Configurações</Link> para ver a economia.
            </Aviso>
          ) : (
            <div className={s.grade}>
              <Cartao titulo="Administradora antiga">
                <p className={s.valor}>
                  <ValorEmReais centavos={e.custoAdministradoraMensalCentavos} />
                </p>
                <p className={s.suave}>por mês</p>
              </Cartao>
              <Cartao titulo="Kondify">
                <p className={s.valor}>
                  <ValorEmReais centavos={e.custoKondifyMensalCentavos} />
                </p>
                <p className={s.suave}>por mês</p>
              </Cartao>
              <Cartao titulo="Economia acumulada">
                <p className={s.valor}>
                  <ValorEmReais centavos={e.economiaAcumuladaCentavos} colorir />
                </p>
                <p className={s.suave}>
                  {e.meses === 1 ? '1 mês completo' : `${e.meses} meses completos`}, descontadas as
                  faturas emitidas
                </p>
              </Cartao>
            </div>
          )
        }
      </Conteudo>
    </div>
  );
}
