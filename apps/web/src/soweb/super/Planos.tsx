import { useState } from 'react';
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { Conteudo, useConsulta } from '../../gestao/painel/comum';
import { Aviso, Campo, Cartao, Tabela, ValorEmReais } from '../../ui';
import { AcaoCritica, Cabecalho, formatarDataHora } from './comum';
import s from './Super.module.css';

const centavosDe = (t: string) => {
  const m = /^(\d{1,9})(?:[,.](\d{1,2}))?$/.exec(t.trim());
  return m ? Number(m[1]! + (m[2] ?? '').padEnd(2, '0')) : NaN;
};

/** Preço e prazos com histórico. Mudar o preço nunca muda sozinho as assinaturas existentes. */
export function Planos() {
  const p = useConsulta(['superPlanos'], (signal) => chamar('superPlanos', { signal }));
  const [base, setBase] = useState('');
  const [unidade, setUnidade] = useState('');
  const [teste, setTeste] = useState('30');
  const [tolerancia, setTolerancia] = useState('15');
  const [desde, setDesde] = useState('');
  const valido =
    !Number.isNaN(centavosDe(base)) &&
    !Number.isNaN(centavosDe(unidade)) &&
    centavosDe(base) + centavosDe(unidade) > 0;
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Planos e preços" />
      <Conteudo consulta={p}>
        {(d) => (
          <>
            {d.origem === 'nenhuma' ? (
              <Aviso tipo="erro">
                Não há preço definido: ninguém consegue contratar. Cadastre a tabela abaixo.
              </Aviso>
            ) : d.origem === 'ambiente' ? (
              <Aviso tipo="info">
                Valem as variáveis de ambiente (PRECO_BASE_CENTAVOS e PRECO_POR_UNIDADE_CENTAVOS)
                até a primeira configuração ser salva aqui.
              </Aviso>
            ) : null}
            {d.divergentes ? (
              <Aviso tipo="alerta">
                {d.divergentes} assinatura(s) no Asaas com valor diferente do preço de hoje. Elas
                não mudam sozinhas: veja em <Link to="/super/assinaturas">Assinaturas</Link>.
              </Aviso>
            ) : null}
            {d.vigente ? (
              <div className={s.grade}>
                <div className={s.numero}>
                  <span className={s.numeroRotulo}>Preço base</span>
                  <strong className={s.numeroValor}>
                    <ValorEmReais centavos={d.vigente.precoBaseCentavos} />
                  </strong>
                </div>
                <div className={s.numero}>
                  <span className={s.numeroRotulo}>Por unidade</span>
                  <strong className={s.numeroValor}>
                    <ValorEmReais centavos={d.vigente.precoPorUnidadeCentavos} />
                  </strong>
                </div>
                <div className={s.numero}>
                  <span className={s.numeroRotulo}>Dias de teste</span>
                  <strong className={s.numeroValor}>{d.vigente.diasTeste ?? 'sem prazo'}</strong>
                </div>
                <div className={s.numero}>
                  <span className={s.numeroRotulo}>Tolerância depois do vencimento</span>
                  <strong className={s.numeroValor}>{d.vigente.diasTolerancia} dias</strong>
                </div>
              </div>
            ) : null}
            <Cartao
              titulo="Histórico"
              acoes={
                <AcaoCritica
                  rotulo="Nova tabela"
                  variante="primario"
                  titulo="Nova tabela de preços"
                  descricao="Vale para novos contratos a partir da data escolhida. Assinaturas existentes não mudam."
                  atualizar={['superPlanos', 'superVisaoGeral']}
                  sucesso="Tabela salva."
                  podeConfirmar={valido}
                  acao={({ motivo }) =>
                    chamar('superPlanoCriar', {
                      corpo: {
                        precoBaseCentavos: centavosDe(base),
                        precoPorUnidadeCentavos: centavosDe(unidade),
                        diasTeste: Number(teste),
                        diasTolerancia: Number(tolerancia),
                        vigenteDesde: desde
                          ? new Date(`${desde}T00:00:00-03:00`).toISOString()
                          : undefined,
                        motivo,
                      },
                    })
                  }
                >
                  <Campo
                    rotulo="Preço base (R$)"
                    inputMode="decimal"
                    valor={base}
                    onValor={setBase}
                  />
                  <Campo
                    rotulo="Preço por unidade (R$)"
                    inputMode="decimal"
                    valor={unidade}
                    onValor={setUnidade}
                  />
                  <Campo
                    rotulo="Dias de teste (0 a 180)"
                    inputMode="numeric"
                    valor={teste}
                    onValor={setTeste}
                  />
                  <Campo
                    rotulo="Tolerância em dias (0 a 15)"
                    inputMode="numeric"
                    valor={tolerancia}
                    onValor={setTolerancia}
                  />
                  <Campo
                    rotulo="Vale a partir de (vazio = agora)"
                    type="date"
                    opcional
                    valor={desde}
                    onValor={setDesde}
                  />
                </AcaoCritica>
              }
            >
              <Tabela
                legenda="Histórico de preços"
                legendaOculta
                linhas={d.historico}
                chaveLinha={(h) => h.id}
                vazio="Nenhuma tabela salva ainda."
                colunas={[
                  {
                    chave: 'desde',
                    titulo: 'Vale desde',
                    render: (h) => formatarDataHora(h.vigenteDesde),
                  },
                  {
                    chave: 'base',
                    titulo: 'Base',
                    alinhamento: 'direita',
                    render: (h) => <ValorEmReais centavos={h.precoBaseCentavos} />,
                  },
                  {
                    chave: 'un',
                    titulo: 'Por unidade',
                    alinhamento: 'direita',
                    render: (h) => <ValorEmReais centavos={h.precoPorUnidadeCentavos} />,
                  },
                  {
                    chave: 'dias',
                    titulo: 'Teste / tolerância',
                    render: (h) => `${h.diasTeste} / ${h.diasTolerancia} dias`,
                  },
                  {
                    chave: 'quem',
                    titulo: 'Quem e por quê',
                    render: (h) => `${h.criadoPorNome ?? '—'}: ${h.motivo}`,
                  },
                ]}
              />
            </Cartao>
            <p className={s.suave}>
              Preço ou desconto de um cliente fica na página do cliente. O recálculo mensal por
              unidades não é automático: o Asaas não permite trocar o valor de uma assinatura pela
              API, então a diferença aparece como pendência.
            </p>
          </>
        )}
      </Conteudo>
    </div>
  );
}
