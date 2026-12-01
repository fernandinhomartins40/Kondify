import { useState } from 'react';
import { chamar } from '../../api/cliente';
import { Conteudo, useAcao, useConsulta } from '../../gestao/painel/comum';
import { Aviso, Botao, CaixaMarcacao, Campo, Cartao } from '../../ui';
import { AcaoCritica, Cabecalho, Selo, formatarDataHora } from './comum';
import s from './Super.module.css';

/** Superadmins (nunca o último) e as categorias de alerta por e-mail. */
export function Admins() {
  const admins = useConsulta(['superAdmins'], (signal) => chamar('superAdmins', { signal }));
  const [email, setEmail] = useState('');
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Administradores">
        <AcaoCritica
          rotulo="Adicionar superadmin"
          variante="primario"
          titulo="Adicionar superadmin"
          descricao="A conta precisa existir, estar ativa e ter o e-mail confirmado. As sessões dela são encerradas; o painel exige 2FA."
          atualizar={['superAdmins']}
          sucesso="Superadmin adicionado."
          podeConfirmar={!!email.trim()}
          acao={({ motivo }) => chamar('superAdminPromover', { corpo: { email, motivo } })}
        >
          <Campo rotulo="E-mail da conta" type="email" valor={email} onValor={setEmail} />
        </AcaoCritica>
      </Cabecalho>
      <Conteudo consulta={admins}>
        {(d) => (
          <ul className={s.lista}>
            {d.itens.map((a) => (
              <li key={a.id} className={s.item}>
                <div>
                  <strong>{a.nome}</strong> <span className={s.suave}>{a.email}</span>{' '}
                  {a.euMesmo ? <Selo valor="piloto" texto="Você" /> : null}{' '}
                  <Selo
                    valor={a.totpAtivo ? 'ok' : 'atencao'}
                    texto={a.totpAtivo ? '2FA ativo' : 'Sem 2FA: não abre o painel'}
                  />
                  <p className={s.suave}>
                    Último acesso: {a.ultimoAcessoEm ? formatarDataHora(a.ultimoAcessoEm) : 'nunca'}
                  </p>
                </div>
                {!a.euMesmo && d.itens.length > 1 ? (
                  <AcaoCritica
                    rotulo="Remover"
                    variante="perigo"
                    titulo={`Remover ${a.nome}`}
                    descricao="A pessoa deixa de ser superadmin e perde as sessões. O último superadmin nunca é removido."
                    atualizar={['superAdmins']}
                    sucesso="Superadmin removido."
                    acao={({ motivo }) =>
                      chamar('superAdminRemover', { params: { id: a.id }, corpo: { motivo } })
                    }
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Conteudo>
      <Alertas />
    </div>
  );
}

function Alertas() {
  const a = useConsulta(['superAlertas'], (signal) => chamar('superAlertas', { signal }));
  return (
    <Cartao titulo="Meus alertas por e-mail">
      <p className={s.suave}>
        Alertas repetidos são agrupados (no máximo um por dia por assunto). Os críticos não podem
        ser desligados. Se o próprio worker parar, esse alerta não sai por e-mail: ele aparece na
        Visão geral e em Saúde.
      </p>
      <Conteudo consulta={a}>{(d) => <FormAlertas categorias={d.categorias} />}</Conteudo>
      <Aviso tipo="info">
        O primeiro superadmin é criado pelo comando da VPS (docs/DEPLOY.md, 1.6.1).
      </Aviso>
    </Cartao>
  );
}

type Categoria = { id: string; nome: string; critica: boolean; ativa: boolean };

function FormAlertas({ categorias }: { categorias: Categoria[] }) {
  const [ativas, setAtivas] = useState(
    () => new Set(categorias.filter((c) => c.ativa).map((c) => c.id)),
  );
  const { executar, enviando, aviso } = useAcao('superAlertas');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const desligadas = categorias
          .filter((c) => !c.critica && !ativas.has(c.id))
          .map((c) => c.id);
        void executar(
          () => chamar('superAlertasSalvar', { corpo: { desligadas } }),
          'Preferências salvas.',
        );
      }}
    >
      {aviso}
      <ul className={s.lista}>
        {categorias
          .filter((c) => c.critica)
          .map((c) => (
            <li key={c.id}>
              <Selo valor="falha" texto="Crítico" /> {c.nome}: sempre ligado.
            </li>
          ))}
      </ul>
      {categorias
        .filter((c) => !c.critica)
        .map((c) => (
          <CaixaMarcacao
            key={c.id}
            marcado={ativas.has(c.id)}
            onMarcado={(v) =>
              setAtivas((x) => {
                const n = new Set(x);
                if (v) n.add(c.id);
                else n.delete(c.id);
                return n;
              })
            }
          >
            {c.nome}
          </CaixaMarcacao>
        ))}
      <Botao type="submit" tamanho="pequeno" carregando={enviando}>
        Salvar
      </Botao>
    </form>
  );
}
