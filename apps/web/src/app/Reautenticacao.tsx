import { ReautenticarEntrada } from '@kondify/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { camposDoErro, chamar, definirReautenticador, mensagemDeErro } from '../api/cliente';
import { CHAVE_ME, type Me } from '../api/consultas';
import { Aviso, Botao, Campo, Modal } from '../ui';
import { validar } from './formulario';

type Pedido = { resolver: (ok: boolean) => void };

/**
 * 403 `reautenticar` (PRD §3): ações críticas pedem senha + código do app autenticador dos
 * últimos 10 minutos (sem 2FA ativo, só a senha: é o caso de ativar o 2FA, D60). O cliente HTTP abre este modal e, se der certo, repete a chamada.
 */
export function ProvedorReautenticacao({ children }: { children: ReactNode }) {
  const [pedido, setPedido] = useState<Pedido | null>(null);
  useEffect(
    () => definirReautenticador(() => new Promise<boolean>((resolver) => setPedido({ resolver }))),
    [],
  );
  const concluir = (ok: boolean) => {
    pedido?.resolver(ok);
    setPedido(null);
  };
  return (
    <>
      {children}
      {pedido ? <ModalReautenticacao onConcluir={concluir} /> : null}
    </>
  );
}

function ModalReautenticacao({ onConcluir }: { onConcluir: (ok: boolean) => void }) {
  const cliente = useQueryClient();
  const comTotp = cliente.getQueryData<Me>(CHAVE_ME)?.totpAtivo ?? true;
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    const v = validar(ReautenticarEntrada, { senha, ...(comTotp ? { codigo } : {}) });
    if (!v.ok) return setCampos(v.campos);
    setCampos({});
    setEnviando(true);
    try {
      await chamar('authReautenticar', { corpo: v.dados, semReautenticar: true });
      onConcluir(true);
    } catch (err) {
      setErro(mensagemDeErro(err));
      setCampos(camposDoErro(err));
      setEnviando(false);
    }
  }

  return (
    <Modal
      aberto
      titulo="Confirme que é você"
      descricao={
        comTotp
          ? 'Por segurança, confirme sua senha e o código do app autenticador.'
          : 'Por segurança, confirme sua senha.'
      }
      onFechar={() => onConcluir(false)}
    >
      <form onSubmit={enviar} noValidate>
        {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
        <Campo
          rotulo="Senha"
          senha
          autoComplete="current-password"
          valor={senha}
          onValor={setSenha}
          erro={campos.senha}
          data-autofoco
        />
        {comTotp ? (
          <Campo
            rotulo="Código do app autenticador"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            valor={codigo}
            onValor={(v) => setCodigo(v.replace(/\D/g, ''))}
            erro={campos.codigo}
          />
        ) : null}
        <Botao type="submit" bloco carregando={enviando}>
          Confirmar
        </Botao>
      </form>
    </Modal>
  );
}
