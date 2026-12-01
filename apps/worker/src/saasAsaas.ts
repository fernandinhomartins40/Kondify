/**
 * Cliente do Asaas para a assinatura do SaaS (PRD §15). Contrato conferido em docs.asaas.com em
 * 30/11/2026 (API v3, cabeçalho `access_token`):
 *   GET e POST /customers · GET e POST /subscriptions · GET e DELETE /subscriptions/{id}
 *   GET /payments · GET /payments/{id} · GET /payments/{id}/pixQrCode
 * Conferidos em 01/12/2026 para o /super (A14), páginas de referência em docs.asaas.com:
 *   PUT /subscriptions/{id} (billingType, nextDueDate, updatePendingPayments; SEM `value`)
 *   PUT /payments/{id} (billingType, value e dueDate obrigatórios) · DELETE /payments/{id}
 *   POST /payments/{id}/receiveInCash (paymentDate, value, notifyCustomer)
 *   POST /payments/{id}/refund (value, description; só Pix e cartão) · GET /webhooks
 *
 * Só os dois endereços oficiais, sem seguir redirecionamento: a chave nunca vai para outro host.
 * Nenhuma mensagem de erro leva o corpo da resposta, que pode ter dados pessoais.
 */
import { ehDiaValido, type Dia } from '@kondify/shared';
import { ErroEnvio, erroRede } from './envio.js';
import type { Log } from './log.js';

const BASES_ASAAS = ['https://api.asaas.com/v3', 'https://api-sandbox.asaas.com/v3'];
const PRAZO_MS = 15_000;
const POR_PAGINA = 100;
const MAX_PAGINAS = 20;

export class ErroAsaas extends ErroEnvio {
  constructor(
    readonly status: number,
    caminho: string,
  ) {
    super(
      `Asaas ${status} em ${caminho}`,
      ![400, 404, 422].includes(status),
      status >= 500 || status === 408,
    );
    this.name = 'ErroAsaas';
  }
}

export interface AssinaturaAsaas {
  id: string;
  referencia: string | null;
  valorCentavos: number | null;
  forma: 'pix' | 'boleto' | null;
  mensal: boolean;
  ativa: boolean;
  removida: boolean;
  proximoVencimento: Dia | null;
}

export interface CobrancaAsaas {
  id: string;
  assinatura: string | null;
  valorCentavos: number | null;
  /** Preenchido pelo Asaas quando o valor pago é diferente do cobrado. */
  valorDiferente: boolean;
  status: string;
  removida: boolean;
  vencimento: Dia | null;
  pagaEm: Dia | null;
  urlBoleto: string | null;
}

export interface NovaAssinatura {
  clienteId: string;
  forma: 'pix' | 'boleto';
  valorCentavos: number;
  vencimento: Dia;
  referencia: string;
}

/** Reais do JSON (número com até 2 casas) para centavos, por texto e sem multiplicar float. */
export function reaisParaCentavos(v: unknown): number | null {
  const m = typeof v === 'number' ? /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(v)) : null;
  return m ? Number(m[1]! + (m[2] ?? '').padEnd(2, '0')) : null;
}

/** O JavaScript imprime "99.9" a partir de Number("99.90"): o valor não muda no JSON. */
export function centavosParaReais(centavos: number): number {
  return Number(`${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`);
}

type Objeto = Record<string, unknown>;
const texto = (v: unknown) => (typeof v === 'string' && v.length <= 1000 ? v : null);
const dia = (v: unknown): Dia | null => {
  const d = texto(v)?.slice(0, 10);
  return d && ehDiaValido(d) ? d : null;
};

function invalida(caminho: string): ErroEnvio {
  return new ErroEnvio(`Asaas: resposta inválida em ${caminho}`, true, true);
}

/** Id usado em URL e no banco: só o formato do Asaas. */
function lerId(o: Objeto, caminho: string): string {
  if (typeof o.id !== 'string' || !/^[\w-]{1,100}$/.test(o.id)) throw invalida(caminho);
  return o.id;
}

function lerAssinatura(o: Objeto, caminho: string): AssinaturaAsaas {
  return {
    id: lerId(o, caminho),
    referencia: texto(o.externalReference),
    valorCentavos: reaisParaCentavos(o.value),
    forma: o.billingType === 'PIX' ? 'pix' : o.billingType === 'BOLETO' ? 'boleto' : null,
    mensal: o.cycle === 'MONTHLY',
    ativa: o.status === 'ACTIVE',
    removida: o.deleted === true,
    proximoVencimento: dia(o.nextDueDate),
  };
}

/** Link que aparece para o síndico: só HTTPS do próprio Asaas. */
function urlDoAsaas(v: unknown): string | null {
  const t = texto(v);
  if (!t || !URL.canParse(t)) return null;
  const u = new URL(t);
  return u.protocol === 'https:' && /(^|\.)asaas\.com$/.test(u.hostname) ? u.href : null;
}

function lerCobranca(o: Objeto, caminho: string): CobrancaAsaas {
  return {
    id: lerId(o, caminho),
    assinatura: texto(o.subscription),
    valorCentavos: reaisParaCentavos(o.value),
    valorDiferente: o.originalValue !== undefined && o.originalValue !== null,
    status: texto(o.status) ?? '',
    removida: o.deleted === true,
    vencimento: dia(o.dueDate),
    pagaEm: dia(o.paymentDate) ?? dia(o.confirmedDate),
    urlBoleto: urlDoAsaas(o.bankSlipUrl),
  };
}

export type ClienteAsaas = ReturnType<typeof criarClienteAsaas>;

export function criarClienteAsaas(c: {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  prazoMs?: number;
}) {
  const base = c.baseUrl.replace(/\/+$/, '');
  if (!BASES_ASAAS.includes(base)) throw new Error('ASAAS_BASE_URL não é um endereço oficial');
  const f = c.fetch ?? fetch;

  async function chamar(
    metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
    recurso: string,
    sufixo = '',
    corpo?: Objeto,
  ): Promise<Objeto> {
    let r: Response;
    let dados: unknown;
    try {
      r = await f(`${base}${recurso}${sufixo}`, {
        method: metodo,
        headers: {
          access_token: c.apiKey,
          Accept: 'application/json',
          'User-Agent': 'Kondify/1.0',
          ...(corpo && { 'Content-Type': 'application/json' }),
        },
        ...(corpo && { body: JSON.stringify(corpo) }),
        redirect: 'manual',
        signal: AbortSignal.timeout(c.prazoMs ?? PRAZO_MS),
      });
      dados = r.ok ? await r.json().catch(() => null) : null;
    } catch (e) {
      throw erroRede('Asaas', e);
    }
    if (!r.ok) {
      await r.body?.cancel().catch(() => {});
      throw new ErroAsaas(r.status, recurso);
    }
    if (!dados || typeof dados !== 'object') throw invalida(recurso);
    return dados as Objeto;
  }

  async function listar(recurso: string, filtro: Record<string, string>): Promise<Objeto[]> {
    const itens: Objeto[] = [];
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const q = new URLSearchParams({
        ...filtro,
        limit: String(POR_PAGINA),
        offset: String(pagina * POR_PAGINA),
      });
      const r = await chamar('GET', recurso, `?${q}`);
      if (!Array.isArray(r.data)) throw invalida(recurso);
      itens.push(...(r.data as Objeto[]));
      if (r.hasMore !== true) return itens;
    }
    // Lista incompleta esconderia uma assinatura e criaria outra.
    throw invalida(recurso);
  }

  return {
    /** Ambiente pela URL oficial: a chave define a URL no deploy (D48). */
    ambiente: (base === BASES_ASAAS[0] ? 'producao' : 'sandbox') as 'producao' | 'sandbox',
    /** Só leitura: confirma que a chave vale (um cliente, no máximo). */
    async testar(): Promise<void> {
      await chamar('GET', '/customers', '?limit=1');
    },
    async listarWebhooks(): Promise<
      {
        url: string | null;
        ativo: boolean;
        interrompido: boolean;
        eventos: string[];
        temToken: boolean;
      }[]
    > {
      return (await listar('/webhooks', {})).map((o) => ({
        url: texto(o.url),
        ativo: o.enabled === true,
        interrompido: o.interrupted === true,
        eventos: Array.isArray(o.events)
          ? o.events.filter((e): e is string => typeof e === 'string')
          : [],
        temToken: o.hasAuthToken === true,
      }));
    },
    /** Forma e próximo vencimento; as cobranças pendentes acompanham. O valor NÃO muda aqui. */
    async atualizarAssinatura(
      id: string,
      d: { forma?: 'pix' | 'boleto' | null; proximoVencimento?: Dia | null },
    ): Promise<AssinaturaAsaas> {
      const r = await chamar('PUT', '/subscriptions', `/${id}`, {
        ...(d.forma && { billingType: d.forma === 'pix' ? 'PIX' : 'BOLETO' }),
        ...(d.proximoVencimento && { nextDueDate: d.proximoVencimento }),
        updatePendingPayments: true,
      });
      return lerAssinatura(r, '/subscriptions');
    },
    async atualizarCobranca(
      id: string,
      d: { forma: 'pix' | 'boleto'; valorCentavos: number; vencimento: Dia },
    ): Promise<CobrancaAsaas> {
      const r = await chamar('PUT', '/payments', `/${id}`, {
        billingType: d.forma === 'pix' ? 'PIX' : 'BOLETO',
        value: centavosParaReais(d.valorCentavos),
        dueDate: d.vencimento,
      });
      return lerCobranca(r, '/payments');
    },
    /** Já removida (404) não é erro. */
    async removerCobranca(id: string): Promise<void> {
      try {
        await chamar('DELETE', '/payments', `/${id}`);
      } catch (e) {
        if (!(e instanceof ErroAsaas) || e.status !== 404) throw e;
      }
    },
    async receberEmDinheiro(id: string, d: { dia: Dia; valorCentavos: number }): Promise<void> {
      await chamar('POST', '/payments', `/${id}/receiveInCash`, {
        paymentDate: d.dia,
        value: centavosParaReais(d.valorCentavos),
        notifyCustomer: false,
      });
    },
    /** Estorno integral (sem `value`). */
    async estornar(id: string): Promise<void> {
      await chamar('POST', '/payments', `/${id}/refund`, {
        description: 'Estorno da assinatura do Kondify',
      });
    },
    /** Primeiro cliente não removido com esta referência. */
    async buscarCliente(referencia: string): Promise<string | null> {
      const itens = await listar('/customers', { externalReference: referencia });
      const c1 = itens.find((o) => o.externalReference === referencia && o.deleted !== true);
      return c1 ? lerId(c1, '/customers') : null;
    },
    async criarCliente(d: {
      nome: string;
      cnpj: string;
      email: string;
      referencia: string;
    }): Promise<string> {
      const r = await chamar('POST', '/customers', '', {
        name: d.nome,
        cpfCnpj: d.cnpj,
        email: d.email,
        externalReference: d.referencia,
      });
      return lerId(r, '/customers');
    },
    /** Assinaturas não removidas com esta referência. */
    async buscarAssinaturas(referencia: string): Promise<AssinaturaAsaas[]> {
      const itens = await listar('/subscriptions', { externalReference: referencia });
      return itens
        .map((o) => lerAssinatura(o, '/subscriptions'))
        .filter((a) => a.referencia === referencia && !a.removida);
    },
    async criarAssinatura(d: NovaAssinatura): Promise<AssinaturaAsaas> {
      const r = await chamar('POST', '/subscriptions', '', {
        customer: d.clienteId,
        billingType: d.forma === 'pix' ? 'PIX' : 'BOLETO',
        value: centavosParaReais(d.valorCentavos),
        nextDueDate: d.vencimento,
        cycle: 'MONTHLY',
        description: 'Assinatura mensal do Kondify',
        externalReference: d.referencia,
      });
      return lerAssinatura(r, '/subscriptions');
    },
    async obterAssinatura(id: string): Promise<AssinaturaAsaas> {
      return lerAssinatura(await chamar('GET', '/subscriptions', `/${id}`), '/subscriptions');
    },
    /** Também remove as cobranças em aberto dela. Já removida (404) não é erro. */
    async removerAssinatura(id: string): Promise<void> {
      try {
        await chamar('DELETE', '/subscriptions', `/${id}`);
      } catch (e) {
        if (!(e instanceof ErroAsaas) || e.status !== 404) throw e;
      }
    },
    async listarCobrancas(assinaturaId: string): Promise<CobrancaAsaas[]> {
      const itens = await listar('/payments', { subscription: assinaturaId });
      return itens
        .map((o) => lerCobranca(o, '/payments'))
        .filter((x) => x.assinatura === assinaturaId);
    },
    /** null = a cobrança não existe mais. */
    async obterCobranca(id: string): Promise<CobrancaAsaas | null> {
      try {
        return lerCobranca(await chamar('GET', '/payments', `/${id}`), '/payments');
      } catch (e) {
        if (e instanceof ErroAsaas && e.status === 404) return null;
        throw e;
      }
    },
    async pixCopiaECola(cobrancaId: string): Promise<string | null> {
      return texto((await chamar('GET', '/payments', `/${cobrancaId}/pixQrCode`)).payload);
    },
  };
}

export function criarClienteAsaasDoAmbiente(
  env: NodeJS.ProcessEnv,
  log: Log,
): ClienteAsaas | undefined {
  if (!env.ASAAS_API_KEY) return undefined;
  try {
    return criarClienteAsaas({ baseUrl: env.ASAAS_BASE_URL ?? '', apiKey: env.ASAAS_API_KEY });
  } catch {
    log.error({}, 'assinatura do SaaS desligada: confira ASAAS_BASE_URL');
    return undefined;
  }
}
