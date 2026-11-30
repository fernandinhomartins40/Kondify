/** Fechamento e reabertura do mês (PRD §7.8). A API pede a reautenticação. */
import { GESTAO, diaEmSaoPaulo, formatarCompetencia, formatarDia } from '@kondify/shared';
import { Aviso, Tabela } from '../../ui';
import { Acao, Consultar, Pagina, gravar, mesAtual, useDados, usePode } from './comum';

export function Fechamento() {
  const consulta = useDados('competenciasListar');
  const podeFechar = usePode()(GESTAO);
  return (
    <Pagina titulo="Fechamento">
      <Aviso tipo="info">
        <p>
          Depois de fechar um mês, nada mais é lançado nele nem nos meses anteriores. Correções são
          feitas por estorno, com a data do dia.
        </p>
      </Aviso>
      <Consultar consulta={consulta}>
        {({ itens }) => (
          <Tabela
            legenda="Meses"
            linhas={itens}
            chaveLinha={(m) => m.mes}
            colunas={[
              { chave: 'mes', titulo: 'Mês', render: (m) => formatarCompetencia(m.mes) },
              {
                chave: 'status',
                titulo: 'Situação',
                render: (m) =>
                  m.status === 'aberta'
                    ? 'Aberto'
                    : `Fechado${m.fechadaPor ? ` por ${m.fechadaPor}` : ''}${m.fechadaEm ? ` em ${formatarDia(diaEmSaoPaulo(new Date(m.fechadaEm)))}` : ''}`,
              },
              { chave: 'pendenciasCriticas', titulo: 'Pendências críticas' },
              { chave: 'despesasSemAnexo', titulo: 'Despesas sem anexo' },
              {
                chave: 'acoes',
                titulo: 'Ações',
                render: (m) => {
                  if (!podeFechar) return null;
                  const params = { mes: m.mes };
                  if (m.status === 'fechada')
                    return (
                      <Acao
                        rotulo="Reabrir"
                        titulo={`Reabrir ${formatarCompetencia(m.mes)}`}
                        descricao="Se a prestação de contas deste mês já foi publicada, ela sai da transparência e precisa ser refeita."
                        variante="perigo"
                        campos={[{ nome: 'justificativa', rotulo: 'Justificativa' }]}
                        enviar={gravar('competenciaReabrir', params)}
                        sucesso="Mês reaberto."
                      />
                    );
                  if (m.mes >= mesAtual()) return 'Disponível quando o mês terminar';
                  return (
                    <Acao
                      rotulo="Fechar mês"
                      titulo={`Fechar ${formatarCompetencia(m.mes)}`}
                      campos={[
                        ...(m.pendenciasCriticas
                          ? [
                              {
                                nome: 'justificativaPendencias',
                                rotulo: 'Por que fechar com pendências críticas?',
                              },
                            ]
                          : []),
                        ...(m.despesasSemAnexo
                          ? [
                              {
                                nome: 'justificativaAnexos',
                                rotulo: 'Por que há despesas sem anexo?',
                              },
                            ]
                          : []),
                      ]}
                      enviar={gravar('competenciaFechar', params)}
                      sucesso="Mês fechado. Agora gere a prestação de contas."
                    />
                  );
                },
              },
            ]}
          />
        )}
      </Consultar>
    </Pagina>
  );
}
