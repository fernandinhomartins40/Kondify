import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { aoRedirecionar } from '../api/cliente';
import { CHAVE_ME } from '../api/consultas';

/** Liga os redirecionamentos globais do cliente HTTP (401/403) à navegação. */
export function Redirecionador() {
  const navegar = useNavigate();
  const cliente = useQueryClient();
  const local = useLocation();
  const atual = useRef(local);
  atual.current = local;

  useEffect(
    () =>
      aoRedirecionar((destino) => {
        const { pathname, search } = atual.current;
        const voltar = pathname.startsWith('/entrar')
          ? ''
          : `voltar=${encodeURIComponent(pathname + search)}`;
        if (destino === 'entrar') {
          cliente.removeQueries({ queryKey: CHAVE_ME });
          navegar(`/entrar${voltar ? `?${voltar}` : ''}`, { replace: true });
        } else if (destino === '2fa_pendente') {
          navegar(`/entrar?etapa=totp${voltar ? `&${voltar}` : ''}`, { replace: true });
        } else if (!pathname.startsWith('/2fa/configurar')) {
          navegar(`/2fa/configurar${voltar ? `?${voltar}` : ''}`);
        }
      }),
    [navegar, cliente],
  );
  return null;
}
