import type { QueryClient } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { chamar } from '../api/cliente';
import { definirCondominioAtivo } from '../api/estado';

/**
 * Encerra a sessão na API (se der) e apaga tudo do aparelho: cache e condomínio ativo.
 * `depois` (navegação) é aplicado na hora (flushSync, com useTransitions={false} no router):
 * a tela logada sai antes da limpeza e não refaz o /me nem regrava o condomínio.
 */
export async function sair(cliente: QueryClient, depois?: () => void) {
  try {
    await chamar('authSair', { semRedirecionar: true });
  } catch {
    /* sessão já expirada ou sem rede: limpa do mesmo jeito */
  }
  if (depois) flushSync(depois);
  definirCondominioAtivo(null);
  cliente.clear();
}
