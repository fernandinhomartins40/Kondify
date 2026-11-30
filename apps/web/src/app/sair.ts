import type { QueryClient } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { chamar } from '../api/cliente';
import { definirCondominioAtivo } from '../api/estado';
import { limparArquivos } from '../nativo/arquivos';
import { removerPush } from '../nativo/push';

/**
 * Encerra a sessão na API (se der) e apaga tudo do aparelho: cache e condomínio ativo.
 * `depois` (navegação) é aplicado na hora (flushSync, com useTransitions={false} no router):
 * a tela logada sai antes da limpeza e não refaz o /me nem regrava o condomínio.
 */
export async function sair(cliente: QueryClient, depois?: () => void) {
  // Antes de encerrar a sessão: a API só remove a inscrição de quem está conectado.
  await Promise.all([removerPush(), limparArquivos()]);
  try {
    await chamar('authSair', { semRedirecionar: true });
  } catch {
    /* sessão já expirada ou sem rede: limpa do mesmo jeito */
  }
  if (depois) flushSync(depois);
  definirCondominioAtivo(null);
  cliente.clear();
}
