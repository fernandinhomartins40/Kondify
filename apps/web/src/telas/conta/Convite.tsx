import { AceitarConviteEntrada, type ConviteInfoResposta } from '@kondify/shared/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { z } from 'zod';
import { ErroApi, camposDoErro, chamar, mensagemDeErro } from '../../api/cliente';
import { CHAVE_ME } from '../../api/consultas';
import { validar } from '../../app/formulario';
import { ROTULO_PAPEL } from '../../app/rotulos';
import { Aviso, Botao, CaixaMarcacao, Campo, Carregando } from '../../ui';
import { LayoutConta } from './LayoutConta';

/** /convite/:token (PRD §5.1, §6.4): aceitar o convite, criar a senha e aceitar os termos. */
export function Convite() {
  const { token = '' } = useParams();
  const info = useQuery({
    queryKey: ['convite', token],
    queryFn: ({ signal }) => chamar('authConviteInfo', { params: { token }, signal }),
    retry: false,
    staleTime: Infinity,
  });

  if (info.isPending) return <Carregando telaCheia />;
  if (info.isError) {
    const e = info.error;
    const texto =
      e instanceof ErroApi && (e.status === 404 || e.status === 400)
        ? 'Este convite é inválido, expirou ou já foi usado. Peça um novo convite ao síndico.'
        : mensagemDeErro(e);
    return (
      <LayoutConta titulo="Convite">
        <Aviso tipo="erro">{texto}</Aviso>
        <Link to="/entrar">Ir para o login</Link>
      </LayoutConta>
    );
  }
  return <FormConvite token={token} info={info.data} />;
}

function FormConvite({
  token,
  info,
}: {
  token: string;
  info: z.output<typeof ConviteInfoResposta>;
}) {
  const navegar = useNavigate();
  const cliente = useQueryClient();
  const [nome, setNome] = useState(info.nome);
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [cpf, setCpf] = useState('');
  const [telefone, setTelefone] = useState('');
  const [aceite, setAceite] = useState(false);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [emailEnviado, setEmailEnviado] = useState(false);
  // Link manual (D52): sem conta, a senha é criada pelo e-mail; com conta, é a senha dela.
  const manual = info.confirmarEmail;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const v = validar(AceitarConviteEntrada, {
      token,
      nome,
      senha: manual && !senha ? undefined : senha,
      cpf: cpf.trim() || undefined,
      telefone: telefone.trim() || undefined,
      aceiteTermos: aceite,
    });
    const c = v.ok ? {} : { ...v.campos };
    if (!manual && !senha) c.senha = 'Crie uma senha.';
    if (!manual && senha && confirmacao !== senha) c.confirmacao = 'As senhas não coincidem.';
    setCampos(c);
    if (!v.ok || Object.keys(c).length) return;
    setEnviando(true);
    try {
      const r = await chamar('authConviteAceitar', { corpo: v.dados });
      if (r.etapa === 'email') return setEmailEnviado(true);
      cliente.removeQueries({ queryKey: CHAVE_ME });
      navegar(r.etapa === 'totp' ? '/entrar?etapa=totp' : '/inicio', { replace: true });
    } catch (err) {
      setErro(mensagemDeErro(err));
      setCampos(camposDoErro(err));
      setEnviando(false);
    }
  }

  if (emailEnviado)
    return (
      <LayoutConta titulo="Confira seu e-mail">
        <Aviso tipo="sucesso">
          Enviamos um link ao e-mail do convite. Abra-o em até 24 horas para criar sua senha e
          entrar.
        </Aviso>
      </LayoutConta>
    );

  const papel = ROTULO_PAPEL[info.papel].toLowerCase();
  return (
    <LayoutConta
      titulo={`Bem-vindo ao ${info.condominioNome}`}
      subtitulo={
        manual
          ? `Você foi convidado como ${papel}. Se já tem conta no Kondify, informe a senha dela. Se não tem, enviaremos ao e-mail do convite um link para criar a senha.`
          : `Você foi convidado como ${papel}. Crie sua senha para entrar.`
      }
    >
      <form onSubmit={enviar} noValidate>
        {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
        <Campo
          rotulo="Nome completo"
          autoComplete="name"
          valor={nome}
          onValor={setNome}
          erro={campos.nome}
        />
        {manual ? (
          <Campo
            rotulo="Senha da sua conta Kondify"
            senha
            opcional
            autoComplete="current-password"
            valor={senha}
            onValor={setSenha}
            erro={campos.senha}
            ajuda="Só se você já tem conta."
          />
        ) : (
          <>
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
          </>
        )}
        <Campo
          rotulo="CPF"
          opcional
          inputMode="numeric"
          maxLength={14}
          valor={cpf}
          onValor={setCpf}
          erro={campos.cpf}
          ajuda="Usado só para identificar você nas assinaturas de atas."
        />
        <Campo
          rotulo="Telefone"
          opcional
          type="tel"
          autoComplete="tel"
          valor={telefone}
          onValor={setTelefone}
          erro={campos.telefone}
        />
        <CaixaMarcacao marcado={aceite} onMarcado={setAceite} erro={campos.aceiteTermos}>
          Li e aceito os{' '}
          <Link to="/termos" target="_blank" rel="noopener noreferrer">
            termos de uso
          </Link>{' '}
          e a{' '}
          <Link to="/privacidade" target="_blank" rel="noopener noreferrer">
            política de privacidade
          </Link>
          .
        </CaixaMarcacao>
        <Botao type="submit" bloco carregando={enviando}>
          {manual ? 'Aceitar convite' : 'Criar conta e entrar'}
        </Botao>
      </form>
    </LayoutConta>
  );
}
