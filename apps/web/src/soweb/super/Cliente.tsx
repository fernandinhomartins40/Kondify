import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import type { RespostaDe } from '../../api/tipos';
import { Conteudo, useAcao, useConsulta } from '../../gestao/painel/comum';
import { Aviso, Botao, Campo, Cartao, Seletor, Tabela, ValorEmReais } from '../../ui';
import { ROTULO_ACESSO, SeloAcesso } from './Clientes';
import {
  AcaoCritica,
  Cabecalho,
  OPCOES_SITUACAO,
  Selo,
  SituacaoOperacao,
  dia,
  formatarDataHora,
  useOperacao,
} from './comum';
import s from './Super.module.css';

type Detalhe = RespostaDe<'superClienteDetalhe'>;
const ATUALIZAR = ['superClienteDetalhe', 'superCondominios', 'superVisaoGeral'];
const centavosDe = (t: string) => {
  const m = /^(\d{1,9})(?:[,.](\d{1,2}))?$/.exec(t.trim());
  return m ? Number(m[1]! + (m[2] ?? '').padEnd(2, '0')) : NaN;
};

export function Cliente() {
  const { id = '' } = useParams();
  const d = useConsulta(['superClienteDetalhe', id], (signal) =>
    chamar('superClienteDetalhe', { signal, params: { id } }),
  );
  const [opId, setOpId] = useState<string | null>(null);
  const op = useOperacao(opId);
  return (
    <div className={s.pilha}>
      <Link to="/super/clientes">Voltar para Clientes</Link>
      <Conteudo consulta={d}>
        {(x) => (
          <>
            <Cabecalho titulo={x.cliente.nomeFantasia}>
              <Selo valor={x.cliente.statusAssinatura} />
              <SeloAcesso c={x.cliente} />
            </Cabecalho>
            <SituacaoOperacao operacao={op.data} />
            <div className={s.grade2}>
              <Cadastro d={x} id={id} />
              <Acesso d={x} id={id} />
              <Assinatura d={x} id={id} aoOperar={setOpId} />
              <Preco d={x} id={id} />
            </div>
            <Faturas d={x} />
            <div className={s.grade2}>
              <Emails d={x} />
              <Notas d={x} id={id} />
            </div>
            <Historico d={x} />
          </>
        )}
      </Conteudo>
    </div>
  );
}

function Cadastro({ d, id }: { d: Detalhe; id: string }) {
  const [nome, setNome] = useState(d.cadastro.nomeFantasia);
  const [razao, setRazao] = useState(d.cadastro.razaoSocial);
  const [cnpj, setCnpj] = useState(d.cadastro.cnpj);
  const e = d.cadastro.endereco;
  return (
    <Cartao
      titulo="Cadastro"
      acoes={
        <AcaoCritica
          rotulo="Editar"
          titulo="Editar o cadastro"
          descricao="CNPJ válido e único. A mudança fica na auditoria."
          atualizar={ATUALIZAR}
          sucesso="Cadastro atualizado."
          acao={({ motivo }) =>
            chamar('superClienteAtualizar', {
              params: { id },
              corpo: { nomeFantasia: nome, razaoSocial: razao, cnpj, motivo },
            })
          }
        >
          <Campo rotulo="Nome fantasia" maxLength={200} valor={nome} onValor={setNome} />
          <Campo rotulo="Razão social" maxLength={200} valor={razao} onValor={setRazao} />
          <Campo rotulo="CNPJ" inputMode="numeric" valor={cnpj} onValor={setCnpj} />
        </AcaoCritica>
      }
    >
      <dl className={s.dados}>
        <dt>Razão social</dt>
        <dd>{d.cadastro.razaoSocial}</dd>
        <dt>CNPJ</dt>
        <dd>{d.cadastro.cnpj}</dd>
        <dt>Endereço</dt>
        <dd>
          {e.logradouro}, {e.numero}
          {e.complemento ? ` ${e.complemento}` : ''}, {e.bairro}, {e.cidade}/{e.uf}
        </dd>
        <dt>Cliente desde</dt>
        <dd>{formatarDataHora(d.cliente.criadoEm)}</dd>
        <dt>Unidades</dt>
        <dd>{d.numeros.unidades}</dd>
        <dt>Membros ativos</dt>
        <dd>
          {d.numeros.membrosAtivos} ({d.numeros.moradores} moradores)
        </dd>
        <dt>Responsáveis</dt>
        <dd>
          {d.responsaveis.length
            ? d.responsaveis.map((r) => `${r.nome} (${r.papel}, ${r.email})`).join('; ')
            : 'Nenhum com conta ainda.'}
          {d.convitesSindico.map((c) => (
            <span key={c.email} className={s.suave}>
              {' '}
              Convite para {c.email}: {c.status}.
            </span>
          ))}
        </dd>
      </dl>
      <p className={s.suave}>
        Finanças, moradores e documentos só abrem com um acesso de suporte concedido pelo síndico.{' '}
        <Link to={`/super/clientes/${id}/visita`}>Abrir visita de suporte</Link>
      </p>
    </Cartao>
  );
}

function Acesso({ d, id }: { d: Detalhe; id: string }) {
  const c = d.cliente;
  const [ate, setAte] = useState('');
  const [semPrazo, setSemPrazo] = useState('nao');
  const [pilotoAte, setPilotoAte] = useState(c.pilotoAte ?? '');
  const [status, setStatus] = useState(c.statusAssinatura);
  return (
    <Cartao titulo="Acesso e situação">
      <dl className={s.dados}>
        <dt>Regra única de acesso</dt>
        <dd>{ROTULO_ACESSO[c.motivoAcesso]}</dd>
        <dt>Escrita da gestão</dt>
        <dd>{c.escrita ? 'Liberada' : 'Só leitura (pagar e exportar continuam)'}</dd>
        <dt>Decisão manual</dt>
        <dd>
          {c.acessoManual
            ? `${c.acessoManual === 'liberado' ? `Liberado ${c.acessoManualAte ? `até ${dia(c.acessoManualAte)}` : 'sem prazo'}` : 'Bloqueado'} por ${d.acesso.acessoManualPorNome ?? '—'}: ${d.acesso.acessoManualMotivo ?? ''}`
            : 'Nenhuma'}
        </dd>
        <dt>Teste até</dt>
        <dd>{dia(c.pilotoAte)}</dd>
      </dl>
      <p className={s.suave}>
        Precedência: bloqueio manual vence tudo; liberação vigente vence a falta de pagamento; o fim
        da liberação volta à regra normal sozinho.
      </p>
      <div className={s.linha}>
        <AcaoCritica
          rotulo="Liberar (cortesia)"
          titulo="Liberar o acesso"
          descricao="Libera a gestão mesmo sem pagamento, até a data escolhida (inclusive) ou sem prazo."
          atualizar={ATUALIZAR}
          sucesso="Acesso liberado."
          podeConfirmar={semPrazo === 'sim' || !!ate}
          acao={({ motivo }) =>
            chamar('superAcesso', {
              params: { id },
              corpo: { acao: 'liberar', ate: semPrazo === 'sim' ? null : ate, motivo },
            })
          }
        >
          <Seletor
            rotulo="Prazo"
            valor={semPrazo}
            onValor={setSemPrazo}
            opcoes={[
              { valor: 'nao', rotulo: 'Até uma data' },
              { valor: 'sim', rotulo: 'Sem prazo' },
            ]}
          />
          {semPrazo === 'nao' ? (
            <Campo rotulo="Liberado até" type="date" valor={ate} onValor={setAte} />
          ) : null}
        </AcaoCritica>
        <AcaoCritica
          rotulo="Bloquear"
          variante="perigo"
          titulo="Bloquear o acesso"
          descricao="A gestão fica só para leitura. Nada é apagado; o síndico ainda paga, lê e exporta, e os moradores veem e pagam as próprias cobranças."
          atualizar={ATUALIZAR}
          sucesso="Acesso bloqueado."
          acao={({ motivo }) =>
            chamar('superAcesso', { params: { id }, corpo: { acao: 'bloquear', motivo } })
          }
        />
        {c.acessoManual ? (
          <AcaoCritica
            rotulo="Voltar à regra normal"
            titulo="Voltar à regra normal"
            descricao="Tira a decisão manual: vale a situação da assinatura."
            atualizar={ATUALIZAR}
            sucesso="Decisão manual removida."
            acao={({ motivo }) =>
              chamar('superAcesso', { params: { id }, corpo: { acao: 'regra_normal', motivo } })
            }
          />
        ) : null}
        <AcaoCritica
          rotulo="Dar ou prorrogar teste"
          titulo="Período de teste"
          descricao="Recusado se a assinatura já estiver no Asaas: ela continuaria cobrando."
          atualizar={ATUALIZAR}
          sucesso="Teste atualizado."
          acao={({ motivo }) =>
            chamar('superPiloto', {
              params: { id },
              corpo: { pilotoAte: pilotoAte || null, motivo },
            })
          }
        >
          <Campo
            rotulo="Teste até (vazio = sem prazo)"
            type="date"
            opcional
            valor={pilotoAte}
            onValor={setPilotoAte}
          />
        </AcaoCritica>
        <AcaoCritica
          rotulo="Mudar situação"
          variante="perigo"
          titulo="Mudar a situação da assinatura"
          descricao="Suspender, reativar ou cancelar. Cancelar remove a assinatura no Asaas pelo worker."
          atualizar={ATUALIZAR}
          sucesso="Situação alterada."
          acao={({ motivo }) =>
            chamar('superStatus', { params: { id }, corpo: { status: status as never, motivo } })
          }
        >
          <Seletor
            rotulo="Nova situação"
            valor={status}
            onValor={(v) => setStatus(v as never)}
            opcoes={OPCOES_SITUACAO}
          />
        </AcaoCritica>
      </div>
    </Cartao>
  );
}

function Assinatura({
  d,
  id,
  aoOperar,
}: {
  d: Detalhe;
  id: string;
  aoOperar: (op: string) => void;
}) {
  const a = d.assinatura;
  const [forma, setForma] = useState<string>(a.formaPagamento ?? 'pix');
  const [venc, setVenc] = useState('');
  const { executar, enviando, aviso } = useAcao('superClienteDetalhe');
  const operar = (r: unknown) => aoOperar((r as { id: string }).id);
  return (
    <Cartao titulo="Assinatura no Asaas">
      {aviso}
      {a.criacaoSemResposta ? (
        <Aviso tipo="erro">
          A criação ficou sem resposta do Asaas. Resolva em{' '}
          <Link to="/super/assinaturas">Assinaturas</Link> antes de qualquer coisa.
        </Aviso>
      ) : null}
      {a.emProcessamento ? (
        <Aviso tipo="info">Há um pedido de criação em processamento.</Aviso>
      ) : null}
      <dl className={s.dados}>
        <dt>Vínculo</dt>
        <dd>
          {a.vinculada
            ? `Sim, ${a.ambiente === 'producao' ? 'produção' : a.ambiente === 'sandbox' ? 'sandbox (testes)' : 'ambiente não registrado'}`
            : 'Não'}
        </dd>
        <dt>Forma</dt>
        <dd>
          {a.formaPagamento === 'pix' ? 'Pix' : a.formaPagamento === 'boleto' ? 'Boleto' : '—'}
        </dd>
        <dt>Valor mensal</dt>
        <dd>{a.vinculada ? <ValorEmReais centavos={a.valorCentavos} /> : '—'}</dd>
        <dt>Próximo vencimento</dt>
        <dd>{dia(a.proximoVencimento)}</dd>
      </dl>
      <div className={s.linha}>
        {!a.vinculada && !a.emProcessamento && !a.criacaoSemResposta ? (
          <AcaoCritica
            rotulo="Criar assinatura"
            variante="primario"
            titulo="Criar a assinatura no Asaas"
            descricao="O valor sai do preço vigente. O worker cria a assinatura uma vez só, com o e-mail do síndico."
            atualizar={ATUALIZAR}
            acao={({ motivo, chave }) =>
              chamar('superAssinaturaCriar', {
                params: { id },
                corpo: { formaPagamento: forma as 'pix', motivo, chave },
              })
            }
            aoConcluir={operar}
          >
            <Seletor
              rotulo="Forma de pagamento"
              valor={forma}
              onValor={setForma}
              opcoes={[
                { valor: 'pix', rotulo: 'Pix' },
                { valor: 'boleto', rotulo: 'Boleto' },
              ]}
            />
          </AcaoCritica>
        ) : null}
        {a.vinculada ? (
          <>
            <AcaoCritica
              rotulo="Mudar forma ou vencimento"
              titulo="Mudar a assinatura no Asaas"
              descricao="As cobranças pendentes acompanham. O valor não muda por aqui: a API do Asaas não permite."
              atualizar={ATUALIZAR}
              acao={({ motivo, chave }) =>
                chamar('superAssinaturaAlterar', {
                  params: { id },
                  corpo: {
                    formaPagamento: forma !== a.formaPagamento ? (forma as 'pix') : undefined,
                    proximoVencimento: venc || undefined,
                    motivo,
                    chave,
                  },
                })
              }
              aoConcluir={operar}
            >
              <Seletor
                rotulo="Forma de pagamento"
                valor={forma}
                onValor={setForma}
                opcoes={[
                  { valor: 'pix', rotulo: 'Pix' },
                  { valor: 'boleto', rotulo: 'Boleto' },
                ]}
              />
              <Campo
                rotulo="Próximo vencimento"
                type="date"
                opcional
                valor={venc}
                onValor={setVenc}
              />
            </AcaoCritica>
            <Botao
              variante="secundario"
              tamanho="pequeno"
              carregando={enviando}
              onClick={() =>
                void executar(async () =>
                  aoOperar((await chamar('superAssinaturaSincronizar', { params: { id } })).id),
                )
              }
            >
              Sincronizar agora
            </Botao>
          </>
        ) : null}
      </div>
    </Cartao>
  );
}

function Preco({ d, id }: { d: Detalhe; id: string }) {
  const [tipo, setTipo] = useState('desconto');
  const [valor, setValor] = useState('');
  const [ate, setAte] = useState('');
  const p = d.preco;
  const diferente =
    p.atualCentavos !== null &&
    p.calculadoCentavos !== null &&
    p.atualCentavos !== p.calculadoCentavos;
  return (
    <Cartao titulo="Preço">
      <dl className={s.dados}>
        <dt>Valor atual (Asaas)</dt>
        <dd>
          {p.atualCentavos === null ? (
            'Sem assinatura'
          ) : (
            <ValorEmReais centavos={p.atualCentavos} />
          )}
        </dd>
        <dt>Valor pelo preço de hoje</dt>
        <dd>
          {p.calculadoCentavos === null ? (
            'Sem preço definido'
          ) : (
            <ValorEmReais centavos={p.calculadoCentavos} />
          )}
        </dd>
      </dl>
      {diferente ? (
        <Aviso tipo="alerta">
          O valor no Asaas é diferente do preço de hoje e não muda sozinho. A API do Asaas não troca
          o valor de uma assinatura: ajuste no painel do Asaas ou cancele e contrate de novo.
        </Aviso>
      ) : null}
      <ul className={s.lista}>
        {p.precosCliente.map((x) => (
          <li key={x.id} className={s.item}>
            <div>
              {x.valorMensalCentavos ? (
                <ValorEmReais centavos={x.valorMensalCentavos} />
              ) : (
                `${x.descontoPercentual}% de desconto`
              )}{' '}
              <span className={s.suave}>
                {x.validoAte ? `até ${dia(x.validoAte)}` : 'sem prazo'}. {x.motivo}
                {x.revogadoEm ? ' (encerrado)' : ''}
              </span>
            </div>
            {!x.revogadoEm ? (
              <AcaoCritica
                rotulo="Encerrar"
                titulo="Encerrar o preço do cliente"
                descricao="Volta a valer o preço da tabela."
                atualizar={ATUALIZAR}
                sucesso="Preço encerrado."
                acao={({ motivo }) =>
                  chamar('superPrecoClienteRevogar', {
                    params: { id, precoId: x.id },
                    corpo: { motivo },
                  })
                }
              />
            ) : null}
          </li>
        ))}
      </ul>
      <AcaoCritica
        rotulo="Preço ou desconto do cliente"
        titulo="Preço próprio do cliente"
        descricao="Não muda uma assinatura que já está no Asaas."
        atualizar={ATUALIZAR}
        sucesso="Preço do cliente salvo."
        podeConfirmar={
          !Number.isNaN(tipo === 'valor' ? centavosDe(valor) : Number(valor)) && !!valor
        }
        acao={({ motivo }) =>
          chamar('superPrecoCliente', {
            params: { id },
            corpo: {
              ...(tipo === 'valor'
                ? { valorMensalCentavos: centavosDe(valor) }
                : { descontoPercentual: Number(valor) }),
              validoAte: ate || null,
              motivo,
            },
          })
        }
      >
        <Seletor
          rotulo="Tipo"
          valor={tipo}
          onValor={setTipo}
          opcoes={[
            { valor: 'desconto', rotulo: 'Desconto (%)' },
            { valor: 'valor', rotulo: 'Valor mensal fixo (R$)' },
          ]}
        />
        <Campo
          rotulo={tipo === 'valor' ? 'Valor (ex.: 349,90)' : 'Desconto (1 a 100)'}
          inputMode="decimal"
          valor={valor}
          onValor={setValor}
        />
        <Campo
          rotulo="Válido até (vazio = sem prazo)"
          type="date"
          opcional
          valor={ate}
          onValor={setAte}
        />
      </AcaoCritica>
    </Cartao>
  );
}

function Faturas({ d }: { d: Detalhe }) {
  return (
    <Cartao titulo="Faturas">
      <Tabela
        legenda="Faturas do cliente"
        legendaOculta
        linhas={d.faturas}
        chaveLinha={(f) => f.id}
        vazio="Nenhuma fatura."
        colunas={[
          {
            chave: 'comp',
            titulo: 'Competência',
            render: (f) => <Link to={`/super/pagamentos/${f.id}`}>{f.competencia}</Link>,
          },
          { chave: 'venc', titulo: 'Vencimento', render: (f) => dia(f.vencimento) },
          {
            chave: 'valor',
            titulo: 'Valor',
            alinhamento: 'direita',
            render: (f) => <ValorEmReais centavos={f.valorCentavos} />,
          },
          { chave: 'st', titulo: 'Situação', render: (f) => <Selo valor={f.status} /> },
        ]}
      />
      <Link to={`/super/pagamentos?condominioId=${d.cliente.id}`}>Ver todas</Link>
    </Cartao>
  );
}

function Emails({ d }: { d: Detalhe }) {
  return (
    <Cartao titulo="E-mails da plataforma">
      {d.emails.length ? (
        <ul className={s.lista}>
          {d.emails.map((e) => (
            <li key={e.id} className={s.item}>
              <div>
                {e.tipo}{' '}
                <span className={s.suave}>
                  para {e.destinatario}, {formatarDataHora(e.criadoEm)}
                </span>
              </div>
              <Selo valor={e.status} />
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.vazio}>Nenhum e-mail ainda.</p>
      )}
    </Cartao>
  );
}

function Notas({ d, id }: { d: Detalhe; id: string }) {
  const [texto, setTexto] = useState('');
  const { executar, enviando, aviso } = useAcao('superClienteDetalhe');
  return (
    <Cartao titulo="Observações internas">
      {aviso}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!texto.trim()) return;
          void executar(
            () => chamar('superNotaCriar', { params: { id }, corpo: { texto } }),
            'Observação salva.',
          ).then((ok) => ok && setTexto(''));
        }}
      >
        <Campo
          rotulo="Nova observação (só a equipe vê)"
          maxLength={2000}
          valor={texto}
          onValor={setTexto}
        />
        <Botao type="submit" tamanho="pequeno" carregando={enviando}>
          Salvar
        </Botao>
      </form>
      <ul className={s.lista}>
        {d.notas.map((n) => (
          <li key={n.id} className={s.item}>
            <div>
              <p>{n.texto}</p>
              <span className={s.suave}>
                {n.autorNome ?? '—'}, {formatarDataHora(n.criadoEm)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Cartao>
  );
}

function Historico({ d }: { d: Detalhe }) {
  return (
    <Cartao titulo="Histórico">
      <Tabela
        legenda="Histórico do cliente"
        legendaOculta
        linhas={d.historico}
        chaveLinha={(h) => `${h.em}${h.acao}`}
        vazio="Sem registros."
        colunas={[
          { chave: 'em', titulo: 'Quando', render: (h) => formatarDataHora(h.em) },
          {
            chave: 'acao',
            titulo: 'Ação',
            render: (h) => h.acao.replace(/^(super|saas|suporte)\./, '').replace(/_/g, ' '),
          },
          { chave: 'quem', titulo: 'Quem', render: (h) => h.usuarioNome ?? 'Sistema' },
          { chave: 'motivo', titulo: 'Motivo', render: (h) => h.motivo ?? '' },
        ]}
      />
    </Cartao>
  );
}
