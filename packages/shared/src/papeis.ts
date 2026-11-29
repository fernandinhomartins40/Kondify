/**
 * Grupos de papéis usados pelas guardas das rotas (PRD §3). A guarda `membro` de cada rota
 * em `api/rotas.ts` declara um destes grupos; o teste de contrato confere que toda rota tem guarda.
 */
import type { PapelCondominio } from './dominio.js';

type Grupo = readonly PapelCondominio[];

/** 2FA TOTP obrigatório para estes papéis antes de qualquer ação com dados do condomínio (PRD §3, D7). */
export const PAPEIS_COM_2FA: Grupo = [
  'sindico',
  'subsindico',
  'conselheiro',
  'administrativo',
  'contador',
];

/** Configuração, permissões e operação completa. */
export const GESTAO: Grupo = ['sindico', 'subsindico'];
/** Só o síndico: credenciais bancárias e troca de síndico (PRD §3). */
export const SO_SINDICO: Grupo = ['sindico'];
/** Operação delegada: lançamentos, cobranças, comunicados, reservas. */
export const OPERACAO: Grupo = ['sindico', 'subsindico', 'administrativo'];
/** Leitura de todo o financeiro. */
export const LEITURA_FINANCEIRA: Grupo = [
  'sindico',
  'subsindico',
  'conselheiro',
  'administrativo',
  'contador',
];
/** Aprovação de despesas e da prestação de contas. */
export const CONSELHO: Grupo = ['conselheiro'];
/** Leitura da auditoria (PRD §5.2: síndico e conselho). */
export const LEITURA_AUDITORIA: Grupo = ['sindico', 'subsindico', 'conselheiro'];
/** Exportação e documentos fiscais. */
export const CONTABIL: Grupo = ['sindico', 'subsindico', 'administrativo', 'contador'];
/** Portaria: encomendas, visitantes, livro (PRD §5.4). */
export const PORTARIA: Grupo = ['sindico', 'subsindico', 'administrativo', 'porteiro'];
/** Qualquer membro ativo do condomínio. */
export const TODOS: Grupo = [
  'sindico',
  'subsindico',
  'conselheiro',
  'administrativo',
  'contador',
  'porteiro',
  'morador',
];
/** Quem tem unidade (área do morador). A gestão também pode ser moradora. */
export const MORADOR: Grupo = ['morador'];
/** Comunidade: leitura para todos menos portaria/contador onde fizer sentido. */
export const COMUNIDADE: Grupo = [
  'sindico',
  'subsindico',
  'conselheiro',
  'administrativo',
  'morador',
];

export function exige2fa(papel: PapelCondominio): boolean {
  return PAPEIS_COM_2FA.includes(papel);
}
