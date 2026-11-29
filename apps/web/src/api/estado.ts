/**
 * Estado do cliente fora do React (lido pelo cliente HTTP e pelos componentes via
 * useSyncExternalStore): condomínio ativo (vai no header X-Condominio) e o aviso de
 * assinatura vencida (402).
 *
 * O condomínio ativo fica no localStorage só como conveniência deste aparelho; quem decide
 * se o usuário pertence a ele é a API (PRD §13.2). Sair da conta apaga.
 */
import { useSyncExternalStore } from 'react';

const CHAVE = 'kondify:condominio';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function lerArmazenado(): string | null {
  try {
    const v = window.localStorage.getItem(CHAVE);
    return v && UUID.test(v) ? v : null;
  } catch {
    return null;
  }
}

interface Estado {
  condominioId: string | null;
  assinaturaVencida: boolean;
}

let estado: Estado = { condominioId: lerArmazenado(), assinaturaVencida: false };
const ouvintes = new Set<() => void>();

function mudar(parcial: Partial<Estado>) {
  estado = { ...estado, ...parcial };
  for (const f of ouvintes) f();
}

function assinar(f: () => void) {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
}

export function condominioAtivo(): string | null {
  return estado.condominioId;
}

export function definirCondominioAtivo(id: string | null) {
  if (id !== null && !UUID.test(id)) return;
  if (id === estado.condominioId) return;
  try {
    if (id) window.localStorage.setItem(CHAVE, id);
    else window.localStorage.removeItem(CHAVE);
  } catch {
    /* armazenamento bloqueado: segue só em memória */
  }
  // Trocar de condomínio limpa o aviso de assinatura (é por condomínio).
  mudar({ condominioId: id, assinaturaVencida: false });
}

export function marcarAssinaturaVencida(v: boolean) {
  if (estado.assinaturaVencida !== v) mudar({ assinaturaVencida: v });
}

export function useCondominioArmazenado(): string | null {
  return useSyncExternalStore(assinar, () => estado.condominioId);
}

export function useAssinaturaVencida(): boolean {
  return useSyncExternalStore(assinar, () => estado.assinaturaVencida);
}

/** Só para testes. */
export function reiniciarEstado() {
  estado = { condominioId: lerArmazenado(), assinaturaVencida: false };
}
