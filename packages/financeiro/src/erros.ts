/** Erro HTTP com o corpo padrão `{ erro, codigo?, campos? }` (mensagens em português). */
import { CODIGOS_ERRO, erroApi, type CodigoErro, type ErroApi } from '@kondify/shared/api';

export class ErroHttp extends Error {
  readonly status: number;
  constructor(
    readonly codigo: CodigoErro,
    mensagem?: string,
    readonly campos?: Record<string, string>,
  ) {
    super(mensagem ?? codigo);
    this.status = CODIGOS_ERRO[codigo];
  }
  corpo(): ErroApi {
    return erroApi(
      this.codigo,
      this.message === this.codigo ? undefined : this.message,
      this.campos,
    );
  }
}

export const falha = (codigo: CodigoErro, mensagem?: string, campos?: Record<string, string>) =>
  new ErroHttp(codigo, mensagem, campos);

const CODIGOS_CONEXAO = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'CONNECTION_CLOSED',
  'CONNECTION_ENDED',
  'CONNECTION_DESTROYED',
  'CONNECT_TIMEOUT',
  '57P01',
  '57P02',
  '57P03',
]);

function codigosDaCadeia(e: unknown): { codigo: string; mensagem: string }[] {
  const lista: { codigo: string; mensagem: string }[] = [];
  for (let x: unknown = e, i = 0; x && i < 4; x = (x as { cause?: unknown }).cause, i++) {
    const o = x as { code?: unknown; message?: unknown };
    lista.push({
      codigo: typeof o.code === 'string' ? o.code : '',
      mensagem: typeof o.message === 'string' ? o.message : '',
    });
  }
  return lista;
}

/** Erro de conexão com o Postgres (postgres.js, PGlite fechado ou classe 08 do SQLSTATE). */
export function ehErroDeBanco(e: unknown): boolean {
  return codigosDaCadeia(e).some(
    ({ codigo, mensagem }) =>
      CODIGOS_CONEXAO.has(codigo) ||
      /^08/.test(codigo) ||
      /PGlite is closed|connection terminated/i.test(mensagem),
  );
}

/**
 * Erros do banco que viram resposta conhecida (defesa em profundidade): RLS/privilégio negado
 * (42501) = 403; lançamento imutável (KD001), mês fechado (KD002) e documento assinado (KD003)
 * = 409. Devolve null para os demais (500).
 */
export function erroHttpDoBanco(e: unknown): ErroHttp | null {
  for (const { codigo, mensagem } of codigosDaCadeia(e)) {
    if (codigo === '42501' || /row-level security/i.test(mensagem)) return new ErroHttp('proibido');
    if (codigo === 'KD001') return new ErroHttp('lancamento_imutavel');
    if (codigo === 'KD002') return new ErroHttp('mes_fechado');
    if (codigo === 'KD003') return new ErroHttp('estado_invalido');
  }
  return null;
}

/**
 * Traduz violações esperadas do banco (SQLSTATE, ex.: 23505 único, 23503 FK) em 409 com mensagem
 * própria. Quem decide é a constraint: conferir antes abriria corrida entre requisições.
 */
export async function comErroDoBanco<T>(
  consulta: PromiseLike<T>,
  mensagens: Record<string, string>,
): Promise<T> {
  try {
    return await consulta;
  } catch (e) {
    for (const { codigo } of codigosDaCadeia(e)) {
      const mensagem = mensagens[codigo];
      if (mensagem) throw new ErroHttp('conflito', mensagem);
    }
    throw e;
  }
}
