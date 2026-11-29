import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ErroApi, mensagemDeErro } from '../api/cliente';
import { useMe, type Me } from '../api/consultas';
import { definirCondominioAtivo, useCondominioArmazenado } from '../api/estado';
import { Carregando, ErroTela } from '../ui';
import {
  condominioEfetivo,
  papeisNoCondominio,
  podeNaArea,
  precisaDe2fa,
  sessaoParcial,
  type IdArea,
} from './areas';

function useVoltar() {
  const { pathname, search } = useLocation();
  return `voltar=${encodeURIComponent(pathname + search)}`;
}

/**
 * Sessão completa: sem sessão (401) vai para /entrar; com o código TOTP pendente, para a
 * etapa do código. Devolve o usuário ou o elemento que substitui a tela.
 */
function useSessao(): { me: Me } | { elemento: ReactNode } {
  const me = useMe();
  const voltar = useVoltar();
  if (me.isPending) return { elemento: <Carregando telaCheia /> };
  if (me.isError) {
    if (me.error instanceof ErroApi && me.error.status === 401)
      return { elemento: <Navigate to={`/entrar?${voltar}`} replace /> };
    return {
      elemento: (
        <main className="pagina-estreita">
          <ErroTela mensagem={mensagemDeErro(me.error)} onTentar={() => void me.refetch()} />
        </main>
      ),
    };
  }
  if (sessaoParcial(me.data))
    return { elemento: <Navigate to={`/entrar?etapa=totp&${voltar}`} replace /> };
  return { me: me.data };
}

/** Telas de conta que só exigem login completo (/2fa/configurar, /inicio). */
export function GuardaLogin({ children }: { children: ReactNode }) {
  const r = useSessao();
  return <>{'elemento' in r ? r.elemento : children}</>;
}

/**
 * Guarda de área por papel (PRD §3), espelho das guardas da API:
 * - gestao, m, portaria: membro do condomínio ativo com um papel da área; papéis de gestão
 *   sem 2FA vão para /2fa/configurar (D7);
 * - p: conta de prestador; super: superadmin com 2FA.
 * Sem permissão, volta para /inicio (a casa do usuário).
 */
export function GuardaArea({ area, children }: { area: IdArea; children: ReactNode }) {
  const r = useSessao();
  const armazenado = useCondominioArmazenado();
  const voltar = useVoltar();
  const me = 'me' in r ? r.me : null;
  const porCondominio = area === 'gestao' || area === 'm' || area === 'portaria';
  const efetivo = me ? condominioEfetivo(me, armazenado) : null;
  const sincronizado = !porCondominio || efetivo === armazenado;

  useEffect(() => {
    if (me && porCondominio && efetivo !== armazenado) definirCondominioAtivo(efetivo);
  }, [me, porCondominio, efetivo, armazenado]);

  if (!me) return <>{'elemento' in r ? r.elemento : null}</>;

  if (area === 'super') {
    if (me.papelPlataforma !== 'superadmin') return <Navigate to="/inicio" replace />;
    if (!me.totpAtivo) return <Navigate to={`/2fa/configurar?${voltar}`} replace />;
    return <>{children}</>;
  }
  if (area === 'p') {
    if (!me.ehPrestador) return <Navigate to="/inicio" replace />;
    return <>{children}</>;
  }
  // Espera o condomínio ativo ir para o header X-Condominio antes de montar a área.
  if (!sincronizado) return <Carregando telaCheia />;
  const papeis = papeisNoCondominio(me, efetivo);
  if (!podeNaArea(papeis, area)) return <Navigate to="/inicio" replace />;
  if (area !== 'm' && precisaDe2fa(me, papeis))
    return <Navigate to={`/2fa/configurar?${voltar}`} replace />;
  return <>{children}</>;
}
