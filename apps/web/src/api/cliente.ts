/**
 * Cliente HTTP da PWA, tipado pelos contratos de `ROTAS` (@kondify/shared/api), no padrão do
 * Fuse Aprova.
 *
 * - Caminho `/api` + `montarCaminho`; sessão por cookie httpOnly (`credentials: 'include'`).
 * - Corpo validado no cliente com o MESMO schema Zod da API; a resposta também é validada.
 * - Mutações levam `X-Requested-With: kondify` (CSRF, plano §9.1.12); rotas de condomínio
 *   levam `X-Condominio` com o condomínio ativo (PRD §13.2).
 * - Erros `{ erro, codigo?, campos? }` viram `ErroApi`, com a mensagem pronta para o usuário.
 * - Tratamento global: 401 → /entrar; 403 `2fa_obrigatorio` → /2fa/configurar; 403
 *   `2fa_pendente` → código do app autenticador; 403 `reautenticar` → modal de reautenticação
 *   e nova tentativa; 402 `assinatura_vencida` → aviso de assinatura.
 */
import {
  HEADER_CONDOMINIO,
  HEADER_CSRF,
  MENSAGENS_ERRO,
  PREFIXO_API,
  ROTAS,
  VALOR_HEADER_CSRF,
  erroDeValidacao,
  montarCaminho,
  type DefinicaoRota,
  type NomeRota,
} from '@kondify/shared/api';
import type { ZodError } from 'zod';
import { urlDoServidor } from '../nativo/plataforma';
import { condominioAtivo, marcarAssinaturaVencida } from './estado';
import type { CorpoDe, ParamsDe, QueryDe, RespostaDe } from './tipos';

export const MENSAGEM_SEM_CONEXAO =
  'Sem conexão com a internet. Verifique sua rede e tente de novo.';

export class ErroApi extends Error {
  readonly status: number;
  readonly codigo: string | undefined;
  readonly campos: Record<string, string>;

  constructor(
    mensagem: string,
    status: number,
    codigo?: string,
    campos: Record<string, string> = {},
  ) {
    super(mensagem);
    this.name = 'ErroApi';
    this.status = status;
    this.codigo = codigo;
    this.campos = campos;
  }

  /** Falha de rede (sem resposta do servidor). */
  get semConexao(): boolean {
    return this.status === 0;
  }
}

export function mensagemDeErro(e: unknown): string {
  if (e instanceof ErroApi) return e.message;
  return MENSAGENS_ERRO.interno;
}

export function camposDoErro(e: unknown): Record<string, string> {
  return e instanceof ErroApi ? e.campos : {};
}

/* -------------------------------------------------- redirecionamento global */

export type Destino = 'entrar' | '2fa_configurar' | '2fa_pendente';
type Ouvinte = (destino: Destino) => void;
const ouvintes = new Set<Ouvinte>();

/** O App registra aqui a navegação de 401/403. Devolve a função de remoção. */
export function aoRedirecionar(fn: Ouvinte): () => void {
  ouvintes.add(fn);
  return () => {
    ouvintes.delete(fn);
  };
}

function redirecionar(destino: Destino) {
  for (const fn of ouvintes) fn(destino);
}

/** Abre o modal de senha + TOTP; resolve `true` quando a reautenticação deu certo. */
type Reautenticador = () => Promise<boolean>;
let reautenticador: Reautenticador | null = null;
let reautenticando: Promise<boolean> | null = null;

export function definirReautenticador(fn: Reautenticador | null): () => void {
  reautenticador = fn;
  return () => {
    if (reautenticador === fn) reautenticador = null;
  };
}

function pedirReautenticacao(): Promise<boolean> {
  if (!reautenticador) return Promise.resolve(false);
  // Várias chamadas recusadas ao mesmo tempo compartilham um único modal.
  reautenticando ??= reautenticador().finally(() => {
    reautenticando = null;
  });
  return reautenticando;
}

/* ------------------------------------------------------------------ chamada */

type ValorQuery = string | number | boolean | null | undefined;

function montarQuery(query: object | undefined): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query as Record<string, ValorQuery>)) {
    if (v === undefined || v === null || v === '') continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export type OpcoesChamada<N extends NomeRota> = {
  /** Não redirecionar em 401/403/402 (ex.: a consulta de sessão). */
  semRedirecionar?: boolean;
  /** Não abrir o modal de reautenticação (a tela trata o 403 `reautenticar`). */
  semReautenticar?: boolean;
  signal?: AbortSignal;
} & ([ParamsDe<N>] extends [never] ? { params?: never } : { params: ParamsDe<N> }) &
  ([QueryDe<N>] extends [never] ? { query?: never } : { query?: QueryDe<N> }) &
  ([CorpoDe<N>] extends [never] ? { corpo?: never } : { corpo: CorpoDe<N> });

type Argumentos<N extends NomeRota> = [ParamsDe<N>] extends [never]
  ? [CorpoDe<N>] extends [never]
    ? [opcoes?: OpcoesChamada<N>]
    : [opcoes: OpcoesChamada<N>]
  : [opcoes: OpcoesChamada<N>];

interface OpcoesInternas {
  params?: Record<string, string>;
  query?: object;
  corpo?: unknown;
  semRedirecionar?: boolean;
  semReautenticar?: boolean;
  signal?: AbortSignal;
}

async function lerErro(res: Response): Promise<ErroApi> {
  let corpo: unknown = null;
  try {
    corpo = await res.json();
  } catch {
    /* sem corpo JSON */
  }
  if (corpo && typeof corpo === 'object' && 'erro' in corpo) {
    const c = corpo as { erro: unknown; codigo?: unknown; campos?: unknown };
    const campos: Record<string, string> = {};
    if (c.campos && typeof c.campos === 'object')
      for (const [k, v] of Object.entries(c.campos)) if (typeof v === 'string') campos[k] = v;
    return new ErroApi(
      String(c.erro),
      res.status,
      typeof c.codigo === 'string' ? c.codigo : undefined,
      campos,
    );
  }
  if (res.status === 401)
    return new ErroApi(MENSAGENS_ERRO.nao_autenticado, 401, 'nao_autenticado');
  if (res.status === 402)
    return new ErroApi(MENSAGENS_ERRO.assinatura_vencida, 402, 'assinatura_vencida');
  if (res.status === 403) return new ErroApi(MENSAGENS_ERRO.proibido, 403, 'proibido');
  if (res.status === 429)
    return new ErroApi(MENSAGENS_ERRO.limite_requisicoes, 429, 'limite_requisicoes');
  return new ErroApi(MENSAGENS_ERRO.interno, res.status, 'interno');
}

function erroValidacao(e: ZodError): ErroApi {
  const v = erroDeValidacao(e);
  return new ErroApi(v.erro, 400, 'validacao', v.campos ?? {});
}

/** URL completa de uma rota (downloads de arquivo autorizados pela API, SSE). */
export function urlDaRota(nome: NomeRota, params: Record<string, string> = {}): string {
  return urlDoServidor(`${PREFIXO_API}${montarCaminho(ROTAS[nome].caminho, params)}`);
}

/** Chama uma rota de `ROTAS` pelo nome, com os tipos de entrada e saída do contrato. */
export async function chamar<N extends NomeRota>(
  nome: N,
  ...[opcoes]: Argumentos<N>
): Promise<RespostaDe<N>> {
  const def = ROTAS[nome] as DefinicaoRota;
  const o = (opcoes ?? {}) as OpcoesInternas;
  if (def.resposta === 'arquivo' || def.resposta === 'sse')
    throw new Error(`A rota ${nome} não é JSON: use urlDaRota.`);

  let params: Record<string, string> = o.params ?? {};
  if (def.params) {
    const r = def.params.safeParse(params);
    if (!r.success) throw erroValidacao(r.error);
    params = r.data as Record<string, string>;
  }
  let query: object | undefined = o.query;
  if (def.query) {
    const r = def.query.safeParse(o.query ?? {});
    if (!r.success) throw erroValidacao(r.error);
    query = r.data as object;
  }

  const headers: Record<string, string> = { accept: 'application/json' };
  const mutacao = def.metodo !== 'GET';
  if (mutacao) headers[HEADER_CSRF] = VALOR_HEADER_CSRF;
  if (def.guarda.tipo === 'membro') {
    const condominio = condominioAtivo();
    if (!condominio)
      throw new ErroApi(MENSAGENS_ERRO.condominio_invalido, 403, 'condominio_invalido');
    headers[HEADER_CONDOMINIO] = condominio;
  }

  const init: RequestInit = {
    method: def.metodo,
    credentials: 'include',
    headers,
    signal: o.signal,
  };
  if (def.corpo) {
    const r = def.corpo.safeParse(o.corpo);
    if (!r.success) throw erroValidacao(r.error);
    if (r.data !== undefined) {
      init.body = JSON.stringify(r.data);
      headers['content-type'] = 'application/json';
    }
  }

  const url = urlDoServidor(
    `${PREFIXO_API}${montarCaminho(def.caminho, params)}${montarQuery(query)}`,
  );

  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ErroApi(MENSAGEM_SEM_CONEXAO, 0, 'sem_conexao');
  }

  if (!res.ok) {
    const erro = await lerErro(res);
    if (res.status === 403 && erro.codigo === 'reautenticar' && !o.semReautenticar) {
      if (await pedirReautenticacao()) {
        return chamar(nome, { ...o, semReautenticar: true } as never) as Promise<RespostaDe<N>>;
      }
      throw erro;
    }
    if (!o.semRedirecionar) {
      // 401 numa rota pública é erro do formulário (ex.: senha errada), não sessão expirada.
      if (res.status === 401 && def.guarda.tipo !== 'publica') redirecionar('entrar');
      if (res.status === 403 && erro.codigo === '2fa_obrigatorio') redirecionar('2fa_configurar');
      if (res.status === 403 && erro.codigo === '2fa_pendente') redirecionar('2fa_pendente');
      if (res.status === 402) marcarAssinaturaVencida(true);
    }
    throw erro;
  }

  if (res.status === 204 || def.resposta === null) return undefined as RespostaDe<N>;
  let corpo: unknown;
  try {
    corpo = await res.json();
  } catch {
    throw new ErroApi(MENSAGENS_ERRO.interno, res.status, 'resposta_invalida');
  }
  const r = def.resposta.safeParse(corpo);
  if (!r.success) {
    // Só o nome da rota: nunca o corpo (pode ter dado pessoal).
    console.error(`Resposta fora do contrato em ${nome}.`);
    throw new ErroApi(MENSAGENS_ERRO.interno, res.status, 'resposta_invalida');
  }
  return r.data as RespostaDe<N>;
}
