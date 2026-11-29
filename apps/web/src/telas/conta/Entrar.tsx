import { DoisFatoresEntrada, EntrarEntrada } from '@kondify/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { camposDoErro, chamar, mensagemDeErro } from '../../api/cliente';
import { CHAVE_ME } from '../../api/consultas';
import { destinoSeguro } from '../../app/areas';
import { validar } from '../../app/formulario';
import { sair } from '../../app/sair';
import { Aviso, Botao, Campo } from '../../ui';
import { LayoutConta } from './LayoutConta';
import s from './Conta.module.css';

const [SoCodigo, SoRecuperacao] = DoisFatoresEntrada.options;

/**
 * /entrar (PRD §5.1): e-mail + senha; quando a API responde `etapa: 'totp'`, pede o código do
 * app autenticador (ou um código de recuperação). A mensagem de erro é a da API, neutra.
 */
export function Entrar() {
  const [busca] = useSearchParams();
  const navegar = useNavigate();
  const cliente = useQueryClient();
  const voltar = destinoSeguro(busca.get('voltar'));
  const [etapa, setEtapa] = useState<'senha' | 'totp'>(
    busca.get('etapa') === 'totp' ? 'totp' : 'senha',
  );
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [recuperacao, setRecuperacao] = useState(false);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  function concluir() {
    cliente.removeQueries({ queryKey: CHAVE_ME });
    navegar(voltar ?? '/inicio', { replace: true });
  }

  function falhou(e: unknown) {
    setErro(mensagemDeErro(e));
    setCampos(camposDoErro(e));
  }

  async function enviarSenha(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const v = validar(EntrarEntrada, { email, senha });
    if (!v.ok) return setCampos(v.campos);
    setCampos({});
    setEnviando(true);
    try {
      const r = await chamar('authEntrar', { corpo: v.dados });
      if (r.etapa === 'totp') {
        setEtapa('totp');
        setSenha('');
      } else concluir();
    } catch (err) {
      falhou(err);
    } finally {
      setEnviando(false);
    }
  }

  async function enviarCodigo(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const v = recuperacao
      ? validar(SoRecuperacao, { codigoRecuperacao: codigo.trim().toUpperCase() })
      : validar(SoCodigo, { codigo: codigo.trim() });
    if (!v.ok) return setCampos({ codigo: Object.values(v.campos)[0] ?? 'Código inválido.' });
    setCampos({});
    setEnviando(true);
    try {
      const r = await chamar('auth2fa', { corpo: v.dados });
      if (r.etapa === 'ok') concluir();
    } catch (err) {
      falhou(err);
      const c = camposDoErro(err);
      if (c.codigoRecuperacao) setCampos({ codigo: c.codigoRecuperacao });
    } finally {
      setEnviando(false);
    }
  }

  if (etapa === 'totp') {
    return (
      <LayoutConta
        titulo="Verificação em duas etapas"
        subtitulo={
          recuperacao
            ? 'Digite um dos códigos de recuperação que você guardou ao ativar a verificação.'
            : 'Digite o código de 6 dígitos do seu app autenticador.'
        }
      >
        <form onSubmit={enviarCodigo} noValidate>
          {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
          <Campo
            key={recuperacao ? 'rec' : 'totp'}
            rotulo={recuperacao ? 'Código de recuperação' : 'Código do app autenticador'}
            valor={codigo}
            onValor={(v) => setCodigo(recuperacao ? v.toUpperCase() : v.replace(/\D/g, ''))}
            inputMode={recuperacao ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            maxLength={recuperacao ? 9 : 6}
            placeholder={recuperacao ? 'XXXX-XXXX' : undefined}
            erro={campos.codigo}
            autoFocus
          />
          <Botao type="submit" bloco carregando={enviando}>
            Confirmar
          </Botao>
        </form>
        <div className={s.links}>
          <button
            type="button"
            className={s.linkBotao}
            onClick={() => {
              setRecuperacao((r) => !r);
              setCodigo('');
              setCampos({});
              setErro(null);
            }}
          >
            {recuperacao ? 'Usar o app autenticador' : 'Usar um código de recuperação'}
          </button>
          <button
            type="button"
            className={s.linkBotao}
            onClick={async () => {
              await sair(cliente);
              setEtapa('senha');
              setCodigo('');
              setErro(null);
            }}
          >
            Entrar com outra conta
          </button>
        </div>
      </LayoutConta>
    );
  }

  return (
    <LayoutConta titulo="Entrar" subtitulo="Acesse a gestão do seu condomínio.">
      <form onSubmit={enviarSenha} noValidate>
        {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
        <Campo
          rotulo="E-mail"
          type="email"
          autoComplete="username"
          inputMode="email"
          valor={email}
          onValor={setEmail}
          erro={campos.email}
        />
        <Campo
          rotulo="Senha"
          senha
          autoComplete="current-password"
          valor={senha}
          onValor={setSenha}
          erro={campos.senha}
        />
        <Botao type="submit" bloco carregando={enviando}>
          Entrar
        </Botao>
      </form>
      <div className={s.links}>
        <Link to="/recuperar">Esqueci minha senha</Link>
      </div>
    </LayoutConta>
  );
}
