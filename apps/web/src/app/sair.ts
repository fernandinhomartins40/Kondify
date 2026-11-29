import type { QueryClient } from '@tanstack/react-query';
import { chamar } from '../api/cliente';
import { definirCondominioAtivo } from '../api/estado';

/**
 * Encerra a sessão na API (se der) e apaga tudo do aparelho: cache e condomínio ativo.
 * `depois` (navegação) roda antes de limpar o cache, para nenhuma tela logada refazer
 * consultas no meio do caminho.
 */
export async function sair(cliente: QueryClient, depois?: () => void) {
  try {
    await chamar('authSair', { semRedirecionar: true });
  } catch {
    /* sessão já expirada ou sem rede: limpa do mesmo jeito */
  }
  definirCondominioAtivo(null);
  depois?.();
  cliente.clear();
}
