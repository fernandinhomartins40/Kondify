/**
 * Áreas da PWA por papel (PRD §3 e §5) e a rota inicial de cada usuário.
 * Espelham as guardas da API, que é quem decide de verdade: aqui só se escolhe o que mostrar.
 * A área /super fica em src/soweb (não existe no build do app nativo).
 */
import { PAPEIS_COM_2FA, PORTARIA, type PapelCondominio } from '@kondify/shared';
import type { Me } from '../api/consultas';
import { ROTA_SUPER } from '../soweb/destinos';

export type IdArea = 'gestao' | 'm' | 'portaria' | 'p' | 'super';

export interface ItemMenu {
  para: string;
  rotulo: string;
  /** Subseções mostradas na página provisória. */
  secoes?: readonly string[];
}

export interface Area {
  id: IdArea;
  titulo: string;
  base: string;
  itens: readonly ItemMenu[];
}

/** Papéis de condomínio aceitos em cada área. `p` e `super` não dependem de condomínio. */
export const PAPEIS_DA_AREA: Record<'gestao' | 'm' | 'portaria', readonly PapelCondominio[]> = {
  gestao: ['sindico', 'subsindico', 'conselheiro', 'administrativo', 'contador'],
  m: ['morador'],
  // A API libera a portaria também para síndico, subsíndico e administrativo (grupo PORTARIA).
  portaria: PORTARIA,
};

export const AREA_GESTAO: Area = {
  id: 'gestao',
  titulo: 'Gestão',
  base: '/gestao',
  itens: [
    { para: '/gestao', rotulo: 'Painel' },
    { para: '/gestao/unidades', rotulo: 'Unidades' },
    {
      para: '/gestao/financeiro',
      rotulo: 'Financeiro',
      secoes: [
        'Cobranças',
        'Rateios',
        'Receitas',
        'Despesas',
        'Contas a pagar',
        'Inadimplência',
        'Conciliação',
        'Fechamento',
        'Prestação de contas',
        'Orçamento',
        'Plano de contas',
        'Consumo',
        'Garantidora',
      ],
    },
    { para: '/gestao/bancos', rotulo: 'Bancos' },
    { para: '/gestao/comunicados', rotulo: 'Comunicados' },
    { para: '/gestao/reservas', rotulo: 'Reservas' },
    { para: '/gestao/ocorrencias', rotulo: 'Ocorrências' },
    { para: '/gestao/documentos', rotulo: 'Documentos' },
    { para: '/gestao/multas', rotulo: 'Multas e advertências' },
    { para: '/gestao/assembleias', rotulo: 'Assembleias' },
    { para: '/gestao/manutencao', rotulo: 'Manutenção' },
    { para: '/gestao/contratos', rotulo: 'Contratos' },
    { para: '/gestao/cotacoes', rotulo: 'Cotações' },
    { para: '/gestao/membros', rotulo: 'Membros' },
    { para: '/gestao/auditoria', rotulo: 'Auditoria' },
    { para: '/gestao/configuracoes', rotulo: 'Configurações' },
    { para: '/gestao/transicao', rotulo: 'Transição' },
    { para: '/gestao/economia', rotulo: 'Economia' },
    { para: '/gestao/perfil', rotulo: 'Perfil' },
  ],
};

export const AREA_MORADOR: Area = {
  id: 'm',
  titulo: 'Morador',
  base: '/m',
  itens: [
    { para: '/m', rotulo: 'Início' },
    { para: '/m/cobrancas', rotulo: 'Cobranças' },
    { para: '/m/transparencia', rotulo: 'Transparência' },
    { para: '/m/comunicados', rotulo: 'Comunicados' },
    { para: '/m/reservas', rotulo: 'Reservas' },
    { para: '/m/ocorrencias', rotulo: 'Ocorrências' },
    { para: '/m/multas', rotulo: 'Multas e advertências' },
    { para: '/m/documentos', rotulo: 'Documentos' },
    { para: '/m/assembleias', rotulo: 'Assembleias' },
    { para: '/m/encomendas', rotulo: 'Encomendas' },
    { para: '/m/visitantes', rotulo: 'Visitantes' },
    { para: '/m/unidade', rotulo: 'Minha unidade' },
    { para: '/m/perfil', rotulo: 'Perfil' },
  ],
};

export const AREA_PORTARIA: Area = {
  id: 'portaria',
  titulo: 'Portaria',
  base: '/portaria',
  itens: [
    { para: '/portaria', rotulo: 'Encomendas' },
    { para: '/portaria/visitantes', rotulo: 'Visitantes' },
    { para: '/portaria/livro', rotulo: 'Livro da portaria' },
    { para: '/portaria/perfil', rotulo: 'Perfil' },
  ],
};

export const AREA_PRESTADOR: Area = {
  id: 'p',
  titulo: 'Prestador',
  base: '/p',
  itens: [
    { para: '/p', rotulo: 'Cotações' },
    { para: '/p/contratos', rotulo: 'Contratos' },
  ],
};

/** Condomínios distintos do usuário, na ordem em que a API devolveu. */
export function condominiosDoUsuario(me: Me): { id: string; nome: string }[] {
  const vistos = new Map<string, string>();
  for (const m of me.membros)
    if (!vistos.has(m.condominioId)) vistos.set(m.condominioId, m.condominioNome);
  return [...vistos].map(([id, nome]) => ({ id, nome }));
}

/** O condomínio armazenado, se o usuário ainda for membro; senão o primeiro da lista. */
export function condominioEfetivo(me: Me, armazenado: string | null): string | null {
  if (armazenado && me.membros.some((m) => m.condominioId === armazenado)) return armazenado;
  return me.membros[0]?.condominioId ?? null;
}

export function papeisNoCondominio(me: Me, condominioId: string | null): PapelCondominio[] {
  if (!condominioId) return [];
  return me.membros.filter((m) => m.condominioId === condominioId).map((m) => m.papel);
}

export function podeNaArea(papeis: readonly PapelCondominio[], area: keyof typeof PAPEIS_DA_AREA) {
  return papeis.some((p) => PAPEIS_DA_AREA[area].includes(p));
}

/** D7: papéis de gestão só acessam dados do condomínio com o 2FA ativo. */
export function precisaDe2fa(me: Me, papeis: readonly PapelCondominio[]): boolean {
  return !me.totpAtivo && papeis.some((p) => PAPEIS_COM_2FA.includes(p));
}

/** Sessão aberta com o código do app autenticador ainda pendente. */
export function sessaoParcial(me: Me): boolean {
  return me.totpAtivo && !me.sessaoVerificada;
}

/** Para onde o usuário vai depois de entrar (ou ao abrir /inicio). */
export function rotaInicial(me: Me, condominioId: string | null): string {
  if (sessaoParcial(me)) return '/entrar?etapa=totp';
  if (ROTA_SUPER && me.papelPlataforma === 'superadmin') return ROTA_SUPER;
  const papeis = papeisNoCondominio(me, condominioEfetivo(me, condominioId));
  if (podeNaArea(papeis, 'gestao')) return '/gestao';
  if (papeis.includes('porteiro')) return '/portaria';
  if (papeis.includes('morador')) return '/m';
  if (me.ehPrestador) return '/p';
  return '/sem-condominio';
}

/** `?voltar=` só aceita caminho interno (nada de //host, \\host ou URL absoluta). */
export function destinoSeguro(voltar: string | null | undefined): string | null {
  if (!voltar || !voltar.startsWith('/') || voltar.startsWith('//') || voltar.startsWith('/\\'))
    return null;
  for (let i = 0; i < voltar.length; i++) if (voltar.charCodeAt(i) < 32) return null;
  return voltar;
}
