import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import { Conteudo, useAcao, useConsulta } from '../../gestao/painel/comum';
import { Aviso, Botao, Cartao } from '../../ui';
import { Cabecalho, Selo, SituacaoOperacao, formatarDataHora, useOperacao } from './comum';
import s from './Super.module.css';

/** Conexão com o Asaas: a chave vem só da secret do GitHub (D48) e nunca aparece aqui. */
export function Asaas() {
  const a = useConsulta(['superAsaas'], (signal) => chamar('superAsaas', { signal }));
  const [opId, setOpId] = useState<string | null>(null);
  const op = useOperacao(opId);
  const { executar, enviando, aviso } = useAcao('superAsaas');
  const pedir = (nome: 'superAsaasTestar' | 'superAsaasWebhook') =>
    void executar(async () => setOpId((await chamar(nome)).id));
  const terminou = !!op.data && ['concluido', 'morto'].includes(op.data.status);
  // Quando o worker termina, a página relê o estado que ele gravou.
  useEffect(() => {
    if (terminou) void a.refetch();
  }, [terminou]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Asaas">
        <Botao
          tamanho="pequeno"
          variante="secundario"
          carregando={enviando}
          onClick={() => pedir('superAsaasTestar')}
        >
          Testar conexão
        </Botao>
        <Botao
          tamanho="pequeno"
          variante="secundario"
          carregando={enviando}
          onClick={() => pedir('superAsaasWebhook')}
        >
          Verificar webhook
        </Botao>
      </Cabecalho>
      {aviso}
      {op.data && !terminou ? <SituacaoOperacao operacao={op.data} /> : null}
      <Conteudo consulta={a}>
        {(d) => (
          <>
            {!d.configurado ? (
              <Aviso tipo="alerta">
                O Asaas não está configurado. Cadastre a chave na secret ASAAS_API_KEY do GitHub e
                rode o deploy. A chave nunca é digitada aqui.
              </Aviso>
            ) : null}
            {d.vinculosOutroAmbiente ? (
              <Aviso tipo="erro">
                {d.vinculosOutroAmbiente} assinatura(s) foram criadas em outro ambiente do Asaas. As
                operações delas estão bloqueadas até o ambiente voltar. Veja em{' '}
                <Link to="/super/assinaturas">Assinaturas</Link>.
              </Aviso>
            ) : null}
            <div className={s.grade2}>
              <Cartao titulo="Conexão">
                <dl className={s.dados}>
                  <dt>Configurado</dt>
                  <dd>{d.configurado ? 'Sim' : 'Não'}</dd>
                  <dt>Ambiente</dt>
                  <dd>
                    {d.ambiente === 'producao'
                      ? 'Produção'
                      : d.ambiente === 'sandbox'
                        ? 'Sandbox (testes)'
                        : 'Sem informação'}
                  </dd>
                  <dt>Token do webhook</dt>
                  <dd>{d.webhookConfigurado ? 'Configurado' : 'Faltando'}</dd>
                  <dt>Último contato com sucesso</dt>
                  <dd>{d.ultimoContatoEm ? formatarDataHora(d.ultimoContatoEm) : 'Nenhum'}</dd>
                  <dt>Último evento recebido</dt>
                  <dd>{d.ultimoEventoEm ? formatarDataHora(d.ultimoEventoEm) : 'Nenhum'}</dd>
                  <dt>Eventos pendentes</dt>
                  <dd>{d.eventosPendentes}</dd>
                  <dt>Operações com falha</dt>
                  <dd>{d.falhas ? <Link to="/super/assinaturas">{d.falhas}</Link> : 0}</dd>
                </dl>
              </Cartao>
              <Cartao titulo="Últimas verificações">
                <h3>Teste de conexão</h3>
                {d.teste ? (
                  <p>
                    <Selo valor={d.teste.ok ? 'ok' : 'falha'} /> {d.teste.mensagem}{' '}
                    <span className={s.suave}>{formatarDataHora(d.teste.em)}</span>
                  </p>
                ) : (
                  <p className={s.suave}>Ainda não testado.</p>
                )}
                <h3>Webhook</h3>
                {d.webhook ? (
                  <>
                    <p>
                      <Selo valor={d.webhook.ok ? 'ok' : 'falha'} /> {d.webhook.mensagem}{' '}
                      <span className={s.suave}>{formatarDataHora(d.webhook.em)}</span>
                    </p>
                    {d.webhook.eventosFaltando.length ? (
                      <p className={s.suave}>Faltam: {d.webhook.eventosFaltando.join(', ')}</p>
                    ) : null}
                  </>
                ) : (
                  <p className={s.suave}>Ainda não verificado.</p>
                )}
              </Cartao>
            </div>
          </>
        )}
      </Conteudo>
    </div>
  );
}
