import { Totp2faConfirmarEntrada } from '@kondify/shared/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { camposDoErro, chamar, mensagemDeErro } from '../../api/cliente';
import { CHAVE_ME } from '../../api/consultas';
import { destinoSeguro } from '../../app/areas';
import { validar } from '../../app/formulario';
import { Aviso, Botao, CaixaMarcacao, Campo, Carregando, ErroTela, useToast } from '../../ui';
import { LayoutConta } from './LayoutConta';
import { QrCode } from './QrCode';
import s from './Conta.module.css';

type Etapa =
  | { tipo: 'inicio' }
  | { tipo: 'qr'; urlOtpauth: string; segredo: string }
  | { tipo: 'codigos'; codigos: string[] };

/** Segredo em grupos de 4 para digitar à mão no app autenticador. */
export function formatarSegredo(segredo: string): string {
  return segredo.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

/**
 * /2fa/configurar (PRD §5.1, D7): gera o segredo, mostra o QR (gerado no aparelho), confirma
 * com o primeiro código e mostra os 10 códigos de recuperação uma única vez.
 */
export function Configurar2fa() {
  const [busca] = useSearchParams();
  const voltar = destinoSeguro(busca.get('voltar'));
  const navegar = useNavigate();
  const cliente = useQueryClient();
  const toast = useToast();
  const status = useQuery({
    queryKey: ['me', '2fa'],
    queryFn: ({ signal }) => chamar('me2faStatus', { signal }),
  });
  const [etapa, setEtapa] = useState<Etapa>({ tipo: 'inicio' });
  const [codigo, setCodigo] = useState('');
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [guardou, setGuardou] = useState(false);

  function continuar() {
    void cliente.invalidateQueries({ queryKey: CHAVE_ME });
    navegar(voltar ?? '/inicio', { replace: true });
  }

  async function iniciar() {
    setErro(null);
    setEnviando(true);
    try {
      const r = await chamar('me2faIniciar');
      if (!r.urlOtpauth.startsWith('otpauth://totp/')) throw new Error('otpauth inválido');
      setEtapa({ tipo: 'qr', urlOtpauth: r.urlOtpauth, segredo: r.segredo });
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  }

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const v = validar(Totp2faConfirmarEntrada, { codigo });
    if (!v.ok) return setCampos(v.campos);
    setCampos({});
    setEnviando(true);
    try {
      const r = await chamar('me2faConfirmar', { corpo: v.dados });
      setEtapa({ tipo: 'codigos', codigos: r.codigosRecuperacao });
      void cliente.invalidateQueries({ queryKey: CHAVE_ME });
    } catch (err) {
      setErro(mensagemDeErro(err));
      setCampos(camposDoErro(err));
    } finally {
      setEnviando(false);
    }
  }

  async function copiar(codigos: string[]) {
    try {
      await navigator.clipboard.writeText(codigos.join('\n'));
      toast('Códigos copiados.', 'sucesso');
    } catch {
      toast('Não foi possível copiar. Anote os códigos.', 'erro');
    }
  }

  if (status.isPending) return <Carregando telaCheia />;
  if (status.isError)
    return (
      <LayoutConta titulo="Verificação em duas etapas">
        <ErroTela mensagem={mensagemDeErro(status.error)} onTentar={() => void status.refetch()} />
      </LayoutConta>
    );

  if (etapa.tipo === 'codigos') {
    return (
      <LayoutConta titulo="Guarde seus códigos de recuperação" largo>
        <Aviso tipo="alerta">
          <p>
            Cada código funciona uma única vez, se você perder o celular. Eles não serão mostrados
            de novo: guarde em um lugar seguro.
          </p>
        </Aviso>
        <ol className={s.codigos} aria-label="Códigos de recuperação">
          {etapa.codigos.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ol>
        <div className={s.acoes}>
          <Botao variante="secundario" onClick={() => void copiar(etapa.codigos)}>
            Copiar códigos
          </Botao>
          <CaixaMarcacao marcado={guardou} onMarcado={setGuardou}>
            Guardei os códigos em um lugar seguro.
          </CaixaMarcacao>
          <Botao disabled={!guardou} onClick={continuar}>
            Continuar
          </Botao>
        </div>
      </LayoutConta>
    );
  }

  if (status.data.ativo) {
    return (
      <LayoutConta titulo="Verificação em duas etapas">
        <Aviso tipo="sucesso">A verificação em duas etapas já está ativa na sua conta.</Aviso>
        <p>
          Códigos de recuperação restantes: <strong>{status.data.codigosRestantes}</strong>
        </p>
        <Botao bloco onClick={continuar}>
          Continuar
        </Botao>
      </LayoutConta>
    );
  }

  if (etapa.tipo === 'qr') {
    return (
      <LayoutConta
        titulo="Escaneie o QR code"
        subtitulo="Abra o app autenticador (Google Authenticator, Microsoft Authenticator, Authy ou outro) e escaneie."
      >
        <div className={s.qr}>
          <QrCode texto={etapa.urlOtpauth} rotulo="QR code para o app autenticador" />
        </div>
        <p>Não consegue escanear? Digite esta chave no app:</p>
        <p className={s.segredo}>{formatarSegredo(etapa.segredo)}</p>
        <form onSubmit={confirmar} noValidate>
          {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
          <Campo
            rotulo="Código de 6 dígitos do app"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            valor={codigo}
            onValor={(v) => setCodigo(v.replace(/\D/g, ''))}
            erro={campos.codigo}
          />
          <Botao type="submit" bloco carregando={enviando}>
            Ativar verificação
          </Botao>
        </form>
      </LayoutConta>
    );
  }

  return (
    <LayoutConta
      titulo="Verificação em duas etapas"
      subtitulo="Além da senha, um código do app autenticador no celular protege a sua conta."
    >
      {status.data.obrigatorio ? (
        <Aviso tipo="alerta">
          Ative a verificação em duas etapas para acessar os dados do condomínio.
        </Aviso>
      ) : null}
      {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
      <Botao bloco carregando={enviando} onClick={() => void iniciar()}>
        Começar
      </Botao>
    </LayoutConta>
  );
}
