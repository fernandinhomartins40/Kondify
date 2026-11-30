/** Cadastro de conta (só no site; nunca no build do app, PRD §4 e §5). */
import { CadastrarEntrada, RedefinirEntrada } from '@kondify/shared/api';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { chamar } from '../api/cliente';
import { validar } from '../app/formulario';
import { useAcao } from '../gestao/painel/comum';
import { LayoutConta } from '../telas/conta/LayoutConta';
import { Aviso, Botao, BotaoLink, CaixaMarcacao, Campo } from '../ui';

/** Neutra de propósito (lição R1-08): não revela se o e-mail já tem conta. */
export const TEXTO_CADASTRO_ENVIADO =
  'Enviamos um e-mail com o próximo passo. O link vale por 24 horas; confira também a caixa de spam.';

/** /cadastro: pede o link que confirma o e-mail. */
export function Cadastro() {
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [aceite, setAceite] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const { enviando, campos, setCampos, executar, aviso } = useAcao();

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const v = validar(CadastrarEntrada, { nome, email, aceiteTermos: aceite });
    if (!v.ok) return setCampos(v.campos);
    await executar(async () => {
      await chamar('authCadastrar', { corpo: v.dados });
      setEnviado(true);
    });
  }

  if (enviado)
    return (
      <LayoutConta titulo="Confira seu e-mail">
        <Aviso tipo="sucesso">{TEXTO_CADASTRO_ENVIADO}</Aviso>
        <Link to="/entrar">Ir para o login</Link>
      </LayoutConta>
    );
  return (
    <LayoutConta titulo="Criar conta" subtitulo="Para o síndico que vai cadastrar o condomínio.">
      <form onSubmit={enviar} noValidate>
        {aviso}
        <Campo
          rotulo="Seu nome"
          autoComplete="name"
          valor={nome}
          onValor={setNome}
          erro={campos.nome}
        />
        <Campo
          rotulo="E-mail"
          type="email"
          autoComplete="email"
          inputMode="email"
          valor={email}
          onValor={setEmail}
          erro={campos.email}
        />
        <CaixaMarcacao marcado={aceite} onMarcado={setAceite} erro={campos.aceiteTermos}>
          Li e aceito os <Link to="/termos">termos de uso</Link> e a{' '}
          <Link to="/privacidade">política de privacidade</Link>.
        </CaixaMarcacao>
        <Botao type="submit" bloco carregando={enviando}>
          Criar conta
        </Botao>
      </form>
      <Link to="/entrar">Já tenho conta</Link>
    </LayoutConta>
  );
}

/** /cadastro/:token: cria a senha, o que confirma o e-mail (link de uso único). */
export function ConfirmarCadastro() {
  const { token = '' } = useParams();
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [pronto, setPronto] = useState(false);
  const { enviando, campos, setCampos, executar, aviso } = useAcao();

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const v = validar(RedefinirEntrada, { token, senha });
    if (!v.ok) return setCampos(v.campos);
    if (confirmacao !== senha) return setCampos({ confirmacao: 'As senhas não coincidem.' });
    await executar(async () => {
      await chamar('authRedefinir', { corpo: v.dados });
      setPronto(true);
    });
  }

  if (pronto)
    return (
      <LayoutConta titulo="E-mail confirmado">
        <Aviso tipo="sucesso">
          Entre com a nova senha. Depois, ative a verificação em duas etapas e cadastre o
          condomínio.
        </Aviso>
        <BotaoLink to={`/entrar?voltar=${encodeURIComponent('/novo-condominio')}`} bloco>
          Entrar e continuar
        </BotaoLink>
      </LayoutConta>
    );
  return (
    <LayoutConta titulo="Criar senha" subtitulo="Este passo também confirma seu e-mail.">
      <form onSubmit={enviar} noValidate>
        {aviso}
        {campos.token ? <Aviso tipo="erro">Este link é inválido ou expirou.</Aviso> : null}
        <Campo
          rotulo="Senha"
          senha
          autoComplete="new-password"
          valor={senha}
          onValor={setSenha}
          erro={campos.senha}
          ajuda="Pelo menos 10 caracteres. Evite senhas óbvias."
        />
        <Campo
          rotulo="Confirme a senha"
          senha
          autoComplete="new-password"
          valor={confirmacao}
          onValor={setConfirmacao}
          erro={campos.confirmacao}
        />
        <Botao type="submit" bloco carregando={enviando}>
          Confirmar e-mail e criar senha
        </Botao>
      </form>
      <Link to="/recuperar">O link venceu? Peça um novo</Link>
    </LayoutConta>
  );
}
