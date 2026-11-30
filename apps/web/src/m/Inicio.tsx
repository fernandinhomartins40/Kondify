/** /m: o que pede atenção agora (PRD §5.3). */
import { formatarDia } from '@kondify/shared';
import { useDados } from '../gestao/financeiro/comum';
import { Pagina } from '../gestao/comunicados/comum';
import { BotaoLink, Cartao, ValorEmReais } from '../ui';
import { Ver } from './comum';
import s from './m.module.css';

const ATALHOS = [
  ['/m/reservas', 'Reservar área'],
  ['/m/visitantes', 'Autorizar visitante'],
  ['/m/ocorrencias', 'Abrir ocorrência'],
  ['/m/transparencia', 'Contas do condomínio'],
  ['/m/documentos', 'Documentos'],
] as const;

/** A IA só aparece quando está ligada no condomínio. Quem decide de verdade é a API. */
export function useIaLigada(): boolean {
  return useDados('condominioObter').data?.configuracoes.ia.ligada ?? false;
}

export function Inicio() {
  const consulta = useDados('mInicio');
  const iaLigada = useIaLigada();
  const atalhos = iaLigada ? [...ATALHOS, ['/m/assistente', 'Assistente'] as const] : ATALHOS;
  return (
    <Pagina titulo="Início">
      <Ver consulta={consulta}>
        {({ proximaCobranca: c, avisos, encomendasPendentes: n, assembleiaAberta: a }) => (
          <>
            {a ? (
              <Cartao titulo="Assembleia aberta">
                <p>{a.titulo}</p>
                <BotaoLink to={`/m/assembleias/${a.id}`}>Participar</BotaoLink>
              </Cartao>
            ) : null}
            <Cartao titulo="Próxima cobrança">
              {c ? (
                <>
                  <p className={s.destaque}>
                    <ValorEmReais centavos={c.valorAtualizadoCentavos} />
                  </p>
                  <p>
                    {c.status === 'vencida' ? 'Venceu' : 'Vence'} em {formatarDia(c.vencimento)}.{' '}
                    {c.unidadeRotulo}.
                  </p>
                  <BotaoLink to={`/m/cobrancas/${c.id}`}>Ver e pagar</BotaoLink>
                </>
              ) : (
                <p className={s.vazio}>Nenhuma cobrança em aberto.</p>
              )}
            </Cartao>
            <Cartao titulo="Encomendas">
              {n ? (
                <>
                  <p>
                    {n === 1
                      ? '1 encomenda esperando na portaria.'
                      : `${n} encomendas esperando na portaria.`}
                  </p>
                  <BotaoLink to="/m/encomendas" variante="secundario">
                    Ver encomendas
                  </BotaoLink>
                </>
              ) : (
                <p className={s.vazio}>Nenhuma encomenda esperando.</p>
              )}
            </Cartao>
            <Cartao titulo="Avisos">
              {avisos.length ? (
                <ul>
                  {avisos.map((x) => (
                    <li key={x.id}>
                      {x.titulo}
                      {x.lido ? '' : ' (novo)'}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={s.vazio}>Nenhum aviso.</p>
              )}
              <BotaoLink to="/m/comunicados" variante="secundario">
                Ver comunicados
              </BotaoLink>
            </Cartao>
          </>
        )}
      </Ver>
      <nav aria-label="Atalhos">
        <ul className={s.atalhos}>
          {atalhos.map(([para, rotulo]) => (
            <li key={para}>
              <BotaoLink to={para} variante="secundario" bloco>
                {rotulo}
              </BotaoLink>
            </li>
          ))}
        </ul>
      </nav>
    </Pagina>
  );
}
