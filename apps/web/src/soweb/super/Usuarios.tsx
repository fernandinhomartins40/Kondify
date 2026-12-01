import { useState } from 'react';
import { Link } from 'react-router-dom';
import { chamar } from '../../api/cliente';
import type { CorpoDe, RespostaDe } from '../../api/tipos';
import { Lista, usePaginada } from '../../gestao/painel/comum';
import { Botao, Campo } from '../../ui';
import { AcaoCritica, Cabecalho, Selo, formatarDataHora, useFiltros } from './comum';
import s from './Super.module.css';

type Usuario = RespostaDe<'superUsuarios'>['itens'][number];
type Acao = CorpoDe<'superUsuarioAcao'>['acao'];
const PAPEL: Record<string, string> = {
  sindico: 'síndico',
  subsindico: 'subsíndico',
  conselheiro: 'conselheiro',
  administrativo: 'administrativo',
  contador: 'contador',
  porteiro: 'porteiro',
  morador: 'morador',
};

/** Contas: só dados mínimos. Nunca definir senha, confirmar e-mail ou desligar 2FA de outra pessoa. */
export function Usuarios() {
  const { valores, definir, query } = useFiltros(['busca'] as const);
  const [busca, setBusca] = useState(valores.busca);
  const usuarios = usePaginada<Usuario>(['superUsuarios', query], (cursor, signal) =>
    chamar('superUsuarios', { signal, query: { ...query, cursor } as never }),
  );
  return (
    <div className={s.pilha}>
      <Cabecalho titulo="Usuários" />
      <form
        className={s.filtros}
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          definir({ busca: busca.trim() });
        }}
      >
        <Campo rotulo="Nome ou e-mail" opcional maxLength={100} valor={busca} onValor={setBusca} />
        <Botao type="submit">Buscar</Botao>
      </form>
      <Lista consulta={usuarios}>
        {(itens) =>
          itens.length ? (
            <ul className={s.lista}>
              {itens.map((u) => (
                <li key={u.id} className={s.item}>
                  <div>
                    <strong>{u.nome}</strong> <span className={s.suave}>{u.email}</span>
                    <div className={s.linha}>
                      {u.superadmin ? <Selo valor="piloto" texto="Superadmin" /> : null}
                      <Selo
                        valor={u.emailConfirmado ? 'ok' : 'atencao'}
                        texto={u.emailConfirmado ? 'E-mail confirmado' : 'E-mail não confirmado'}
                      />
                      <Selo
                        valor={u.totpAtivo ? 'ok' : 'sem_informacao'}
                        texto={u.totpAtivo ? '2FA ativo' : 'Sem 2FA'}
                      />
                      {u.bloqueado ? <Selo valor="falha" texto="Bloqueado" /> : null}
                    </div>
                    <p className={s.suave}>
                      {u.vinculos.length
                        ? u.vinculos.map((v, i) => (
                            <span key={`${v.condominioId}${v.papel}`}>
                              {i ? '; ' : ''}
                              <Link to={`/super/clientes/${v.condominioId}`}>
                                {v.condominioNome}
                              </Link>{' '}
                              ({PAPEL[v.papel] ?? v.papel})
                            </span>
                          ))
                        : 'Sem condomínio.'}{' '}
                      Último acesso:{' '}
                      {u.ultimoAcessoEm ? formatarDataHora(u.ultimoAcessoEm) : 'nunca'}.
                    </p>
                  </div>
                  <div className={s.linha}>
                    {acoes(u).map(([acao, rotulo, texto, perigo]) => (
                      <AcaoCritica
                        key={acao}
                        rotulo={rotulo}
                        variante={perigo ? 'perigo' : 'secundario'}
                        titulo={`${rotulo}: ${u.nome}`}
                        descricao={texto}
                        atualizar={['superUsuarios']}
                        sucesso="Feito."
                        acao={({ motivo }) =>
                          chamar('superUsuarioAcao', {
                            params: { id: u.id },
                            corpo: { acao, motivo },
                          })
                        }
                      />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.vazio}>Nenhuma conta encontrada.</p>
          )
        }
      </Lista>
    </div>
  );
}

function acoes(u: Usuario): [Acao, string, string, boolean?][] {
  return [
    ...(!u.emailConfirmado
      ? [
          [
            'reenviar_confirmacao',
            'Reenviar confirmação',
            'Envia ao e-mail da conta o link para criar a senha, que confirma o endereço.',
          ] as [Acao, string, string],
        ]
      : []),
    [
      'enviar_recuperacao',
      'Enviar recuperação',
      'Envia ao e-mail da conta o link de "Esqueci minha senha". Ninguém além do dono do e-mail vê o link.',
    ],
    [
      'encerrar_sessoes',
      'Encerrar sessões',
      'A pessoa precisa entrar de novo em todos os aparelhos.',
    ],
    u.bloqueado
      ? ['desbloquear', 'Desbloquear', 'A pessoa volta a poder entrar.']
      : [
          'bloquear',
          'Bloquear conta',
          'Vale na próxima requisição: todas as sessões caem e o login é recusado. Nada é apagado.',
          true,
        ],
  ];
}
