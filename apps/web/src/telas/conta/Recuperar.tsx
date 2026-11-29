import { RecuperarEntrada, RedefinirEntrada } from '@kondify/shared/api';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErroApi, camposDoErro, chamar, mensagemDeErro } from '../../api/cliente';
import { validar } from '../../app/formulario';
import { Aviso, Botao, BotaoLink, Campo } from '../../ui';
import { LayoutConta } from './LayoutConta';
import s from './Conta.module.css';

/** Neutra de propósito (lição R1-08): não revela se o e-mail tem conta. */
export const TEXTO_RECUPERACAO_ENVIADA =
  'Se houver uma conta com este e-mail, enviamos um link para criar uma nova senha. Ele vale por pouco tempo; confira também a caixa de spam.';

/** /recuperar: pede o link de nova senha. */
export function Recuperar() {
  const [email, setEmail] = useState('');
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviado, setEnviado] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const v = validar(RecuperarEntrada, { email });
    if (!v.ok) return setCampos(v.campos);
    setCampos({});
    setEnviando(true);
    try {
      await chamar('authRecuperar', { corpo: v.dados });
      setEnviado(true);
    } catch (err) {
      setErro(mensagemDeErro(err));
      setCampos(camposDoErro(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <LayoutConta
      titulo="Recuperar senha"
      subtitulo="Enviamos um link para você criar uma nova senha."
    >
      {enviado ? (
        <Aviso tipo="sucesso">{TEXTO_RECUPERACAO_ENVIADA}</Aviso>
      ) : (
        <form onSubmit={enviar} noValidate>
          {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
          <Campo
            rotulo="E-mail"
            type="email"
            autoComplete="email"
            inputMode="email"
            valor={email}
            onValor={setEmail}
            erro={campos.email}
          />
          <Botao type="submit" bloco carregando={enviando}>
            Enviar link
          </Botao>
        </form>
      )}
      <div className={s.links}>
        <Link to="/entrar">Voltar para o login</Link>
      </div>
    </LayoutConta>
  );
}

/** /recuperar/:token: cria a nova senha (token de uso único). */
export function RedefinirSenha() {
  const { token = '' } = useParams();
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<ErroApi | string | null>(null);
  const [pronto, setPronto] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const v = validar(RedefinirEntrada, { token, senha });
    const c = v.ok ? {} : { ...v.campos };
    if (senha && confirmacao !== senha) c.confirmacao = 'As senhas não coincidem.';
    if (c.token) {
      setErro('Este link é inválido ou expirou. Peça um novo.');
      delete c.token;
    }
    setCampos(c);
    if (!v.ok || Object.keys(c).length) return;
    setEnviando(true);
    try {
      await chamar('authRedefinir', { corpo: v.dados });
      setPronto(true);
    } catch (err) {
      setErro(err instanceof ErroApi ? err : mensagemDeErro(err));
      setCampos(camposDoErro(err));
    } finally {
      setEnviando(false);
    }
  }

  const tokenInvalido = erro instanceof ErroApi && erro.codigo === 'token_invalido';
  const textoErro = erro instanceof ErroApi ? erro.message : erro;

  return (
    <LayoutConta titulo="Criar nova senha">
      {pronto ? (
        <>
          <Aviso tipo="sucesso">Senha alterada. Entre com a nova senha.</Aviso>
          <BotaoLink to="/entrar" bloco>
            Entrar
          </BotaoLink>
        </>
      ) : (
        <form onSubmit={enviar} noValidate>
          {textoErro ? (
            <Aviso tipo="erro">
              <p>{textoErro}</p>
              {tokenInvalido ? <Link to="/recuperar">Pedir um novo link</Link> : null}
            </Aviso>
          ) : null}
          <Campo
            rotulo="Nova senha"
            senha
            autoComplete="new-password"
            valor={senha}
            onValor={setSenha}
            erro={campos.senha}
            ajuda="Pelo menos 10 caracteres. Evite senhas óbvias."
          />
          <Campo
            rotulo="Confirme a nova senha"
            senha
            autoComplete="new-password"
            valor={confirmacao}
            onValor={setConfirmacao}
            erro={campos.confirmacao}
          />
          <Botao type="submit" bloco carregando={enviando}>
            Salvar nova senha
          </Botao>
        </form>
      )}
    </LayoutConta>
  );
}
