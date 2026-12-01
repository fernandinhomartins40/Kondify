import { useState } from 'react';
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Conteudo, useConsulta } from '../../gestao/painel/comum';
import { Aviso, Tabela } from '../../ui';
import {
  AcaoCritica,
  Cabecalho,
  Selo,
  SituacaoOperacao,
  formatarDataHora,
  useOperacao,
} from './comum';
import s from './Super.module.css';

type Pendencia = RespostaDe<'superPendencias'>['itens'][number];
const ROTULO: Record<Pendencia['tipo'], string> = {
  criacao_sem_resposta: 'Criação sem resposta',
  falha_asaas: 'Falha no Asaas',
  evento_morto: 'Evento não processado',
  ambiente_divergente: 'Ambiente diferente',
  valor_desatualizado: 'Valor a revisar',
};

/** Recorrência: pendências que exigem decisão e os clientes com assinatura. */
export function Assinaturas() {
  const p = useConsulta(['superPendencias'], (signal) => chamar('superPendencias', { signal }));
  const vinculados = useConsulta(['superCondominios', 'ativa'], (signal) =>
    chamar('superCondominios', { signal, query: { status: 'ativa', limite: 100 } }),
  );
  const [opId, setOpId] = useState<string | null>(null);
  const op = useOperacao(opId);
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Assinaturas" />
      <p className={s.suave}>
        Só o worker fala com o Asaas. Reprocessar consulta o Asaas de novo antes de agir e nunca
        cria outra assinatura nem repete às cegas uma operação de dinheiro.
      </p>
      <SituacaoOperacao operacao={op.data} />
      <section aria-labelledby="t-pend">
        <h2 id="t-pend">Pendências</h2>
        <Conteudo consulta={p}>
          {(d) =>
            d.itens.length ? (
              <ul className={s.lista}>
                {d.itens.map((x, i) => (
                  <li key={`${x.tipo}${x.jobId ?? x.condominioId ?? i}`} className={s.item}>
                    <div>
                      <Selo
                        valor={x.tipo === 'valor_desatualizado' ? 'atencao' : 'falha'}
                        texto={ROTULO[x.tipo]}
                      />{' '}
                      {x.condominioId ? (
                        <Link to={`/super/clientes/${x.condominioId}`}>{x.condominioNome}</Link>
                      ) : null}
                      <p>{x.texto}</p>
                      <span className={s.suave}>Desde {formatarDataHora(x.desde)}</span>
                    </div>
                    {x.jobId ? (
                      <AcaoCritica
                        rotulo="Reprocessar"
                        titulo="Reprocessar no worker"
                        descricao="O worker consulta o Asaas e só age se ainda for preciso. O resultado aparece aqui."
                        atualizar={['superPendencias']}
                        acao={() => chamar('superJobReprocessar', { params: { id: x.jobId! } })}
                        aoConcluir={(r) => setOpId((r as { id: string }).id)}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={s.vazio}>Nenhuma pendência com o Asaas.</p>
            )
          }
        </Conteudo>
      </section>
      <section aria-labelledby="t-ativas">
        <h2 id="t-ativas">Clientes com assinatura ativa</h2>
        <Aviso tipo="info">
          Para criar, mudar ou cancelar uma assinatura, abra o cliente. Os clientes em outras
          situações ficam em <Link to="/super/clientes">Clientes</Link>.
        </Aviso>
        <Conteudo consulta={vinculados}>
          {(d) => (
            <Tabela
              legenda="Clientes com assinatura ativa"
              legendaOculta
              linhas={d.itens}
              chaveLinha={(c) => c.id}
              vazio="Nenhum cliente com assinatura ativa."
              colunas={[
                {
                  chave: 'n',
                  titulo: 'Cliente',
                  render: (c) => <Link to={`/super/clientes/${c.id}`}>{c.nomeFantasia}</Link>,
                },
                {
                  chave: 's',
                  titulo: 'Situação',
                  render: (c) => <Selo valor={c.statusAssinatura} />,
                },
                {
                  chave: 'u',
                  titulo: 'Unidades',
                  alinhamento: 'direita',
                  render: (c) => c.unidades,
                },
              ]}
            />
          )}
        </Conteudo>
      </section>
    </div>
  );
}
