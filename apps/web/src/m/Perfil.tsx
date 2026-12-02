/**
 * /m/perfil, /gestao/perfil e /portaria/perfil: dados, senha, 2FA, notificações, exportação e
 * exclusão da conta (PRD §5.3, §14.7).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CANAIS_NOTIFICACAO, type CATEGORIAS_NOTIFICACAO } from '@kondify/shared';
import { Hora } from '@kondify/shared/api';
import { chamar } from '../api/cliente';
import { CHAVE_ME, useMe, type Me } from '../api/consultas';
import type { RespostaDe } from '../api/tipos';
import { PAPEIS_DA_AREA } from '../app/areas';
import { sair } from '../app/sair';
import { Abrir, Formulario, Pagina, erroNoCampo } from '../gestao/comunicados/comum';
import { hoje } from '../gestao/financeiro/comum';
import { useAcao } from '../gestao/painel/comum';
import { salvarArquivo } from '../nativo/arquivos';
import { EH_APP } from '../nativo/plataforma';
import { estadoPush, ligarPush, removerPush } from '../nativo/push';
import { Aviso, Botao, BotaoLink, CaixaMarcacao, Campo, Cartao } from '../ui';
import { Linha, Ver } from './comum';
import s from './m.module.css';

/** Senha errada responde 401: sem isto, a pessoa iria para a tela de entrar. */
const SEM_REDIRECIONAR = { semRedirecionar: true } as const;

function Dados({ me }: { me: Me }) {
  const cliente = useQueryClient();
  const [nome, setNome] = useState(me.nome);
  const [telefone, setTelefone] = useState(me.telefone ?? '');
  const { enviando, campos, executar, aviso } = useAcao();
  function salvar(e: FormEvent) {
    e.preventDefault();
    void executar(async () => {
      const corpo = { nome, telefone: telefone.trim() || null };
      cliente.setQueryData(CHAVE_ME, await chamar('meAtualizar', { corpo }));
    }, 'Dados salvos.');
  }
  return (
    <Cartao titulo="Seus dados">
      <form onSubmit={salvar} noValidate>
        {aviso}
        <Campo
          rotulo="Nome"
          maxLength={120}
          autoComplete="name"
          valor={nome}
          onValor={setNome}
          erro={campos.nome}
        />
        <Campo
          rotulo="Telefone"
          opcional
          type="tel"
          autoComplete="tel"
          maxLength={20}
          valor={telefone}
          onValor={setTelefone}
          erro={campos.telefone}
        />
        <p>E-mail: {me.email}</p>
        {me.cpfMascarado ? <p>CPF: {me.cpfMascarado}</p> : null}
        <Botao type="submit" carregando={enviando}>
          Salvar dados
        </Botao>
      </form>
    </Cartao>
  );
}

function TrocarSenha() {
  const [senhaAtual, setSenhaAtual] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const { enviando, campos, executar, aviso } = useAcao();
  async function salvar(e: FormEvent) {
    e.preventDefault();
    const ok = await executar(async () => {
      if (!novaSenha) throw erroNoCampo('novaSenha', 'Digite a nova senha.');
      await chamar('meAtualizar', { corpo: { senhaAtual, novaSenha }, ...SEM_REDIRECIONAR });
    }, 'Senha alterada. As outras sessões foram encerradas.');
    if (!ok) return;
    setSenhaAtual('');
    setNovaSenha('');
  }
  return (
    <Cartao titulo="Senha">
      <form onSubmit={(e) => void salvar(e)} noValidate>
        {aviso}
        <Campo
          rotulo="Senha atual"
          senha
          autoComplete="current-password"
          maxLength={200}
          valor={senhaAtual}
          onValor={setSenhaAtual}
          erro={campos.senhaAtual}
        />
        <Campo
          rotulo="Nova senha"
          senha
          autoComplete="new-password"
          maxLength={200}
          valor={novaSenha}
          onValor={setNovaSenha}
          erro={campos.novaSenha}
          ajuda="Pelo menos 10 caracteres."
        />
        <Botao type="submit" carregando={enviando}>
          Trocar a senha
        </Botao>
      </form>
    </Cartao>
  );
}

function Desativar2fa({ fechar }: { fechar: () => void }) {
  const cliente = useQueryClient();
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  return (
    <Formulario
      titulo="Desativar a verificação em duas etapas"
      descricao="Sua conta fica protegida só pela senha."
      sucesso="Verificação em duas etapas desativada."
      enviar={async () => {
        await chamar('me2faDesativar', { corpo: { senha, codigo } });
        await cliente.invalidateQueries({ queryKey: CHAVE_ME });
      }}
      fechar={fechar}
    >
      {(erros) => (
        <>
          <Campo
            rotulo="Senha"
            senha
            autoComplete="current-password"
            valor={senha}
            onValor={setSenha}
            erro={erros.senha}
          />
          <Campo
            rotulo="Código do app autenticador"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            valor={codigo}
            onValor={setCodigo}
            erro={erros.codigo}
          />
        </>
      )}
    </Formulario>
  );
}

function NovosCodigos() {
  const cliente = useQueryClient();
  const [codigos, setCodigos] = useState<string[] | null>(null);
  const { enviando, executar, aviso } = useAcao();
  const gerar = () =>
    void executar(async () => {
      // A API pede a senha de novo (reautenticação) antes de gerar.
      setCodigos((await chamar('me2faCodigos')).codigosRecuperacao);
      await cliente.invalidateQueries({ queryKey: [...CHAVE_ME, '2fa'] });
    });
  if (codigos)
    return (
      <>
        <Aviso tipo="alerta">
          Os códigos antigos deixaram de valer. Cada novo código funciona uma única vez e não será
          mostrado de novo: guarde em um lugar seguro.
        </Aviso>
        <ol aria-label="Códigos de recuperação">
          {codigos.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ol>
      </>
    );
  return (
    <>
      {aviso}
      <Botao variante="secundario" carregando={enviando} onClick={gerar}>
        Gerar novos códigos de recuperação
      </Botao>
    </>
  );
}

function DuasEtapas() {
  const { pathname } = useLocation();
  const consulta = useQuery({
    queryKey: [...CHAVE_ME, '2fa'],
    queryFn: ({ signal }) => chamar('me2faStatus', { signal }),
  });
  return (
    <Cartao titulo="Verificação em duas etapas">
      <Ver consulta={consulta}>
        {({ ativo, obrigatorio, codigosRestantes }) =>
          !ativo ? (
            <>
              <p>
                {obrigatorio
                  ? 'Obrigatória para o seu papel no condomínio.'
                  : 'Opcional. Além da senha, pede um código do app autenticador.'}
              </p>
              <BotaoLink
                to={`/2fa/configurar?voltar=${pathname}`}
                variante="secundario"
              >
                Ativar
              </BotaoLink>
            </>
          ) : (
            <>
              <p>
                {obrigatorio ? 'Ativa. É obrigatória para o seu papel no condomínio.' : 'Ativa.'}{' '}
                Códigos de recuperação restantes: {codigosRestantes}.
              </p>
              <Linha>
                <NovosCodigos />
                {obrigatorio ? null : (
                  <Abrir rotulo="Desativar" variante="perigo">
                    {(fechar) => <Desativar2fa fechar={fechar} />}
                  </Abrir>
                )}
              </Linha>
            </>
          )
        }
      </Ver>
    </Cartao>
  );
}

/* ------------------------------------------------------------ notificações */

type Preferencias = RespostaDe<'meNotificacoes'>;
type Canal = (typeof CANAIS_NOTIFICACAO)[number];
type Categoria = (typeof CATEGORIAS_NOTIFICACAO)[number];

/** As do morador. As escolhas das outras categorias são mantidas. */
const CATEGORIAS_MORADOR: [Categoria, string][] = [
  ['cobranca', 'Cobranças'],
  ['comunicado', 'Comunicados'],
  ['assembleia', 'Assembleias'],
  ['encomenda', 'Encomendas'],
  ['visitante', 'Visitantes'],
  ['reserva', 'Reservas'],
  ['ocorrencia', 'Ocorrências e multas'],
];
/** Quem é da gestão também recebe pedidos de aprovação e avisos de manutenção. */
const CATEGORIAS_GESTAO: [Categoria, string][] = [
  ['aprovacao', 'Aprovações'],
  ['manutencao', 'Manutenção'],
];
const CANAL: Record<Canal, string> = {
  email: 'E-mail',
  push: 'Notificação no navegador',
  whatsapp: 'WhatsApp, se o condomínio usar',
};
/** O que vale enquanto a pessoa não escolhe (D36). */
const PADRAO: Canal[] = ['email', 'push'];

function FormPreferencias({ inicial, gestao }: { inicial: Preferencias; gestao: boolean }) {
  const [categorias, setCategorias] = useState(inicial.categorias);
  const [silencio, setSilencio] = useState(inicial.silencio);
  const { enviando, campos, executar, aviso } = useAcao('me');
  function mudar(categoria: Categoria, canal: Canal, ligar: boolean) {
    const atuais = categorias[categoria] ?? PADRAO;
    const novos = CANAIS_NOTIFICACAO.filter((c) => (c === canal ? ligar : atuais.includes(c)));
    setCategorias({ ...categorias, [categoria]: novos });
  }
  function salvar(e: FormEvent) {
    e.preventDefault();
    void executar(async () => {
      for (const campo of ['inicio', 'fim'] as const)
        if (!Hora.safeParse(silencio[campo]).success)
          throw erroNoCampo(campo, 'Informe um horário (HH:MM).');
      await chamar('meNotificacoesAtualizar', { corpo: { categorias, silencio } });
    }, 'Preferências salvas.');
  }
  return (
    <form onSubmit={salvar} noValidate>
      {aviso}
      <p>Se você desligar os avisos de assembleia, pode perder a convocação.</p>
      <p>Avisos de segurança da conta chegam sempre por e-mail.</p>
      {[...CATEGORIAS_MORADOR, ...(gestao ? CATEGORIAS_GESTAO : [])].map(([categoria, rotulo]) => (
        <fieldset key={categoria} className={s.grupo}>
          <legend>{rotulo}</legend>
          {CANAIS_NOTIFICACAO.map((canal) => (
            <CaixaMarcacao
              key={canal}
              marcado={(categorias[categoria] ?? PADRAO).includes(canal)}
              onMarcado={(v) => mudar(categoria, canal, v)}
            >
              {CANAL[canal]}
            </CaixaMarcacao>
          ))}
        </fieldset>
      ))}
      <Campo
        rotulo="Não incomodar a partir de"
        type="time"
        valor={silencio.inicio}
        onValor={(inicio) => setSilencio({ ...silencio, inicio })}
        erro={campos.inicio}
        ajuda="Avisos urgentes chegam a qualquer hora."
      />
      <Campo
        rotulo="Não incomodar até"
        type="time"
        valor={silencio.fim}
        onValor={(fim) => setSilencio({ ...silencio, fim })}
        erro={campos.fim}
      />
      <Botao type="submit" carregando={enviando}>
        Salvar preferências
      </Botao>
    </form>
  );
}

function PushDoAparelho({ usuarioId }: { usuarioId: string }) {
  const consulta = useQuery({
    queryKey: [...CHAVE_ME, 'push'],
    queryFn: () => estadoPush(usuarioId),
    // É uma consulta ao navegador, não à rede.
    networkMode: 'always',
  });
  const { enviando, executar, aviso } = useAcao('me');
  return (
    <>
      {aviso}
      <Ver consulta={consulta}>
        {(estado) => {
          if (estado === 'sem_suporte')
            return (
              <p>
                Este navegador não recebe notificações do Kondify. No iPhone, instale o site na tela
                de início.
              </p>
            );
          if (estado === 'bloqueado')
            return <p>As notificações estão bloqueadas. Libere nas configurações do navegador.</p>;
          return estado === 'ligado' ? (
            <Botao
              variante="secundario"
              carregando={enviando}
              onClick={() => void executar(removerPush, 'Notificações desligadas neste aparelho.')}
            >
              Desligar neste aparelho
            </Botao>
          ) : (
            <Botao
              variante="secundario"
              carregando={enviando}
              onClick={() =>
                void executar(() => ligarPush(usuarioId), 'Notificações ligadas neste aparelho.')
              }
            >
              Ligar neste aparelho
            </Botao>
          );
        }}
      </Ver>
    </>
  );
}

function Notificacoes({ usuarioId, gestao }: { usuarioId: string; gestao: boolean }) {
  const consulta = useQuery({
    queryKey: [...CHAVE_ME, 'notificacoes'],
    queryFn: ({ signal }) => chamar('meNotificacoes', { signal }),
  });
  return (
    <Cartao titulo="Notificações">
      {EH_APP ? (
        <p>O aplicativo ainda não recebe notificações. Os avisos chegam pelos outros canais.</p>
      ) : (
        <PushDoAparelho usuarioId={usuarioId} />
      )}
      <Ver consulta={consulta}>{(p) => <FormPreferencias inicial={p} gestao={gestao} />}</Ver>
    </Cartao>
  );
}

/* ------------------------------------------------------------------- conta */

function Excluir({ fechar }: { fechar: () => void }) {
  const cliente = useQueryClient();
  const navegar = useNavigate();
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  return (
    <Formulario
      titulo="Excluir a conta"
      descricao="Seus dados pessoais são apagados e você perde o acesso. Os registros financeiros do condomínio continuam guardados, por obrigação legal. Isso não pode ser desfeito."
      sucesso="Conta excluída."
      enviar={async () => {
        // A API recusa se não for exatamente EXCLUIR.
        const corpo = { senha, confirmacao: confirmacao as 'EXCLUIR' };
        await chamar('meExcluir', { corpo, ...SEM_REDIRECIONAR });
        await sair(cliente, () => navegar('/entrar', { replace: true }));
      }}
      fechar={fechar}
    >
      {(erros) => (
        <>
          <Campo
            rotulo="Sua senha"
            senha
            autoComplete="current-password"
            valor={senha}
            onValor={setSenha}
            erro={erros.senha}
          />
          <Campo
            rotulo="Digite EXCLUIR para confirmar"
            autoComplete="off"
            autoCapitalize="characters"
            valor={confirmacao}
            onValor={setConfirmacao}
            erro={erros.confirmacao}
          />
        </>
      )}
    </Formulario>
  );
}

function Conta() {
  const { enviando, executar, aviso } = useAcao();
  const exportar = async () => {
    const texto = JSON.stringify(await chamar('meExportar'), null, 2);
    const arquivo = new Blob([texto], { type: 'application/json' });
    await salvarArquivo(arquivo, `meus-dados-kondify-${hoje()}.json`);
  };
  return (
    <Cartao titulo="Seus dados e sua conta">
      <p>O arquivo tem dados pessoais: guarde em um lugar seguro.</p>
      {aviso}
      <Linha>
        <Botao variante="secundario" carregando={enviando} onClick={() => void executar(exportar)}>
          Exportar meus dados
        </Botao>
        <Abrir rotulo="Excluir a conta" variante="perigo">
          {(fechar) => <Excluir fechar={fechar} />}
        </Abrir>
      </Linha>
    </Cartao>
  );
}

export function Perfil() {
  const me = useMe();
  return (
    <Pagina titulo="Perfil">
      <Ver consulta={me}>
        {(eu) => (
          <>
            <Dados me={eu} />
            <TrocarSenha />
            <DuasEtapas />
            <Notificacoes
              usuarioId={eu.id}
              gestao={eu.membros.some((m) => PAPEIS_DA_AREA.gestao.includes(m.papel))}
            />
            <Conta />
          </>
        )}
      </Ver>
    </Pagina>
  );
}
