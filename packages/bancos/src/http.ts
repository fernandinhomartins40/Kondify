/**
 * Cliente HTTP dos adaptadores (plano §6.4 e §9.1.9):
 * - só HTTPS, só hosts da allowlist do adaptador (sem SSRF), sem credenciais na URL;
 * - timeout de 15 s, sem seguir redirecionamentos, resposta limitada a 2 MiB;
 * - mTLS com o certificado do condomínio quando o banco exige;
 * - transporte injetável: os testes usam fixtures, sem rede.
 * Mensagens de erro nunca incluem corpo, cabeçalhos ou credenciais.
 */
import { Agent, request } from 'undici';
import { ErroBancario, type CertificadoMtls } from './tipos.js';

export const TIMEOUT_MS = 15_000;
export const LIMITE_RESPOSTA_BYTES = 2 * 1024 * 1024;

export type MetodoHttp = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequisicaoHttp {
  metodo: MetodoHttp;
  url: string;
  cabecalhos?: Record<string, string>;
  corpo?: string;
  certificado?: CertificadoMtls;
}

export interface RespostaHttp {
  status: number;
  cabecalhos: Record<string, string>;
  corpo: string;
}

/** Faz a chamada de fato. O padrão usa undici; os testes injetam um transporte de fixtures. */
export type Transporte = (req: RequisicaoHttp & { timeoutMs: number }) => Promise<RespostaHttp>;

/** Confere a URL contra a allowlist. Exportada para teste. */
export function validarUrl(url: string, hostsPermitidos: readonly string[]): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ErroBancario('host_nao_permitido', 'Endereço do banco inválido.');
  }
  const host = u.hostname.toLowerCase();
  if (
    u.protocol !== 'https:' ||
    u.username !== '' ||
    u.password !== '' ||
    (u.port !== '' && u.port !== '443') ||
    !hostsPermitidos.includes(host)
  ) {
    throw new ErroBancario('host_nao_permitido', 'Endereço fora da lista de hosts do banco.');
  }
  return u;
}

/** Junta base fixa + caminho com segmentos codificados (evita path traversal vindo de dados). */
export function montarUrl(
  base: string,
  segmentos: readonly string[],
  consulta?: Record<string, string | undefined>,
): string {
  const caminho = segmentos.map((s) => encodeURIComponent(s)).join('/');
  const u = new URL(`${base.replace(/\/+$/, '')}/${caminho}`);
  for (const [k, v] of Object.entries(consulta ?? {})) {
    if (v !== undefined) u.searchParams.set(k, v);
  }
  return u.toString();
}

function opcoesTls(cert?: CertificadoMtls): Record<string, unknown> {
  if (!cert) return {};
  if (cert.tipo === 'pem') {
    return { cert: cert.certificado, key: cert.chavePrivada, passphrase: cert.senha };
  }
  return { pfx: Buffer.from(cert.pfx), passphrase: cert.senha };
}

/** Transporte real (undici). Um Agent por chamada com mTLS para não misturar certificados. */
export const transporteUndici: Transporte = async (req) => {
  const agente = new Agent({
    connect: { ...opcoesTls(req.certificado), rejectUnauthorized: true },
    headersTimeout: req.timeoutMs,
    bodyTimeout: req.timeoutMs,
    connectTimeout: req.timeoutMs,
  });
  try {
    const r = await request(req.url, {
      method: req.metodo,
      headers: req.cabecalhos,
      body: req.corpo,
      dispatcher: agente,
      signal: AbortSignal.timeout(req.timeoutMs),
    });
    const partes: Buffer[] = [];
    let total = 0;
    for await (const parte of r.body) {
      const b = Buffer.isBuffer(parte) ? parte : Buffer.from(parte as Uint8Array);
      total += b.length;
      if (total > LIMITE_RESPOSTA_BYTES) {
        r.body.destroy();
        throw new ErroBancario('resposta_invalida', 'Resposta do banco grande demais.');
      }
      partes.push(b);
    }
    const cabecalhos: Record<string, string> = {};
    const recebidos: Record<string, string | string[] | undefined> = r.headers;
    for (const k of Object.keys(recebidos)) {
      const v = recebidos[k];
      if (typeof v === 'string') cabecalhos[k.toLowerCase()] = v;
      else if (Array.isArray(v) && v[0] !== undefined) cabecalhos[k.toLowerCase()] = v[0];
    }
    return { status: r.statusCode, cabecalhos, corpo: Buffer.concat(partes).toString('utf8') };
  } finally {
    await agente.close().catch(() => undefined);
  }
};

/** Opções comuns dos adaptadores de API. */
export interface OpcoesAdaptadorHttp {
  transporte?: Transporte;
}

export interface ClienteHttp {
  requisitar(req: RequisicaoHttp): Promise<RespostaHttp>;
  /** Chama e interpreta JSON; status fora de 2xx vira ErroBancario com mensagem neutra. */
  json<T = unknown>(req: RequisicaoHttp): Promise<{ status: number; dados: T }>;
}

function erroPorStatus(status: number): ErroBancario {
  if (status === 401)
    return new ErroBancario('credenciais_invalidas', 'O banco recusou as credenciais.', status);
  if (status === 403)
    return new ErroBancario('nao_autorizado', 'O banco negou acesso a esta operação.', status);
  if (status === 404)
    return new ErroBancario('nao_encontrado', 'Cobrança não encontrada no banco.', status);
  return new ErroBancario('recusado', `O banco recusou a operação (HTTP ${status}).`, status);
}

export function criarClienteHttp(
  hostsPermitidos: readonly string[],
  transporte: Transporte = transporteUndici,
): ClienteHttp {
  const hosts = hostsPermitidos.map((h) => h.toLowerCase());
  async function requisitar(req: RequisicaoHttp): Promise<RespostaHttp> {
    validarUrl(req.url, hosts);
    try {
      return await transporte({ ...req, timeoutMs: TIMEOUT_MS });
    } catch (e) {
      if (e instanceof ErroBancario) throw e;
      const nome = (e as { name?: string } | null)?.name;
      const codigo = (e as { code?: string } | null)?.code;
      if (nome === 'TimeoutError' || nome === 'AbortError' || codigo?.includes('TIMEOUT')) {
        throw new ErroBancario('timeout', 'O banco não respondeu em 15 segundos.');
      }
      throw new ErroBancario('rede', 'Falha de comunicação com o banco.');
    }
  }
  return {
    requisitar,
    async json<T>(req: RequisicaoHttp) {
      const r = await requisitar(req);
      if (r.status < 200 || r.status > 299) throw erroPorStatus(r.status);
      if (r.corpo.trim() === '') return { status: r.status, dados: undefined as T };
      try {
        return { status: r.status, dados: JSON.parse(r.corpo) as T };
      } catch {
        throw new ErroBancario('resposta_invalida', 'O banco devolveu uma resposta ilegível.');
      }
    },
  };
}
