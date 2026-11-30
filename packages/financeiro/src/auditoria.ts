/**
 * Gravação da auditoria (PRD §2.9, §14.7). Campos sensíveis em `antes`/`depois` são ocultados
 * antes de gravar (senha, token, segredo, credenciais, CPF, códigos).
 */
import { schema, type Transacao } from '@kondify/db';

export interface Origem {
  ip: string | null;
  porta: number | null;
}

const CHAVES_SENSIVEIS =
  /senha|token|segredo|secret|credencia|cpf|recuperacao|totp|hash|cifrad|chave(api|privada|mestra|acesso)|apikey|authorization|cookie|pix/i;

/** Copia o objeto ocultando valores de chaves sensíveis (profundidade limitada). */
export function ocultarSensiveis(valor: unknown, profundidade = 0): unknown {
  if (valor === null || typeof valor !== 'object') return valor;
  if (profundidade > 6) return '[profundo]';
  if (valor instanceof Date) return valor.toISOString();
  if (Array.isArray(valor)) return valor.map((v) => ocultarSensiveis(v, profundidade + 1));
  const saida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(valor)) {
    saida[k] = CHAVES_SENSIVEIS.test(k) ? '[oculto]' : ocultarSensiveis(v, profundidade + 1);
  }
  return saida;
}

export interface RegistroAuditoria {
  condominioId?: string | null;
  usuarioId: string | null;
  acao: string;
  entidade: string;
  entidadeId?: string | null;
  antes?: Record<string, unknown> | null;
  depois?: Record<string, unknown> | null;
  origem?: Origem | null;
}

/**
 * Grava uma linha de auditoria na transação recebida (comCondominio ou comPlataforma). Numa
 * transação de condomínio, `condominioId` precisa ser o do contexto (RLS).
 */
export async function auditar(tx: Transacao, r: RegistroAuditoria, agora: Date): Promise<void> {
  await tx.insert(schema.auditoria).values({
    condominioId: r.condominioId ?? null,
    usuarioId: r.usuarioId,
    acao: r.acao.slice(0, 100),
    entidade: r.entidade.slice(0, 60),
    entidadeId: r.entidadeId ?? null,
    antes: r.antes ? (ocultarSensiveis(r.antes) as Record<string, unknown>) : null,
    depois: r.depois ? (ocultarSensiveis(r.depois) as Record<string, unknown>) : null,
    ip: r.origem?.ip ?? null,
    porta: r.origem?.porta ?? null,
    em: agora,
  });
}
