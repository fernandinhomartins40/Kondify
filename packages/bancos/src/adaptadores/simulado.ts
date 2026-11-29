/**
 * Adaptador `simulado` (PRD §8.3): obrigatório, determinístico, sem rede. Emite boleto e Pix
 * FALSOS (banco 999, formato válido) e aceita "pagar" pela tela de dev. Recusa ser criado com
 * NODE_ENV=production, salvo flag explícita de demonstração (superadmin em condomínio demo).
 * O estado fica num repositório injetável (padrão: memória do processo).
 */
import { comoResultado, exigirCampos, lerJsonWebhook } from '../comum.js';
import { linhaDigitavel, montarCodigoBarras, pixCopiaECola } from '../util/boleto.js';
import {
  cabecalho,
  compararConstante,
  corpoComoTexto,
  hmacSha256Hex,
  sha256Hex,
} from '../util/seguranca.js';
import { ehDia, exigirDia } from '../util/valores.js';
import {
  ErroBancario,
  type Centavos,
  type CobrancaParaRegistro,
  type Credenciais,
  type Dia,
  type EventoBancario,
  type ProvedorBancario,
  type ReferenciaCobranca,
  type SituacaoBancaria,
} from '../tipos.js';

export const CABECALHO_ASSINATURA_SIMULADO = 'x-kondify-assinatura';
const BANCO_FICTICIO = '999';

export interface RegistroSimulado {
  nossoNumero: string;
  seuNumero: string;
  valorCentavos: Centavos;
  vencimento: Dia;
  situacao: SituacaoBancaria;
  valorPagoCentavos?: Centavos;
  dataPagamento?: Dia;
}

export interface EstadoSimulado {
  obter(nossoNumero: string): RegistroSimulado | undefined;
  gravar(registro: RegistroSimulado): void;
}

export function estadoEmMemoria(): EstadoSimulado {
  const mapa = new Map<string, RegistroSimulado>();
  return {
    obter: (nn) => {
      const r = mapa.get(nn);
      return r ? { ...r } : undefined;
    },
    gravar: (r) => void mapa.set(r.nossoNumero, { ...r }),
  };
}

export interface OpcoesSimulado {
  estado?: EstadoSimulado;
  /** Padrão: process.env.NODE_ENV. */
  nodeEnv?: string;
  /** Libera em produção para condomínio de demonstração (decisão do superadmin). */
  permitirDemonstracaoEmProducao?: boolean;
}

export interface PagamentoSimulado {
  evento: EventoBancario;
  /** Corpo e cabeçalhos prontos para POST na rota de webhook (fluxo igual ao real). */
  corpo: string;
  cabecalhos: Record<string, string>;
}

export interface ProvedorSimulado extends ProvedorBancario {
  pagar(
    cred: Credenciais,
    ref: ReferenciaCobranca,
    pagamento: { data: Dia; valorPagoCentavos?: Centavos },
  ): PagamentoSimulado;
}

const ZEvento = (
  v: unknown,
): v is {
  idEvento: string;
  tipo: 'paga';
  nossoNumero: string;
  valorPagoCentavos: number;
  data: string;
} => {
  const o = v as Record<string, unknown> | null;
  return (
    typeof o === 'object' &&
    o !== null &&
    typeof o.idEvento === 'string' &&
    o.tipo === 'paga' &&
    typeof o.nossoNumero === 'string' &&
    Number.isSafeInteger(o.valorPagoCentavos) &&
    ehDia(o.data)
  );
};

/** Nosso número determinístico (10 dígitos) a partir do id da cobrança. */
export function nossoNumeroSimulado(idCobranca: string): string {
  const h = sha256Hex(`simulado|${idCobranca}`);
  return (BigInt(`0x${h.slice(0, 15)}`) % 10_000_000_000n).toString().padStart(10, '0');
}

export function criarProvedorSimulado(opcoes: OpcoesSimulado = {}): ProvedorSimulado {
  const nodeEnv = opcoes.nodeEnv ?? process.env.NODE_ENV;
  if (nodeEnv === 'production' && opcoes.permitirDemonstracaoEmProducao !== true) {
    throw new ErroBancario(
      'proibido_em_producao',
      'O banco simulado não está disponível em produção (só em condomínio de demonstração).',
    );
  }
  const estado = opcoes.estado ?? estadoEmMemoria();

  function exigir(ref: ReferenciaCobranca): RegistroSimulado {
    const r = estado.obter(ref.nossoNumero);
    if (!r) throw new ErroBancario('nao_encontrado', 'Cobrança não encontrada no banco simulado.');
    return r;
  }

  function validarCobranca(c: CobrancaParaRegistro): void {
    exigirDia(c.vencimento, 'vencimento');
    if (!Number.isSafeInteger(c.valorCentavos) || c.valorCentavos <= 0) {
      throw new ErroBancario('entrada_invalida', 'Valor da cobrança inválido.');
    }
  }

  return {
    id: 'simulado',
    validacao: 'homologado',
    capacidades: {
      api: true,
      pix: true,
      boletoHibrido: true,
      webhook: true,
      alterarVencimento: true,
      cnab: false,
    },
    camposCredenciais: [
      {
        nome: 'segredoWebhook',
        rotulo: 'Segredo do webhook simulado',
        segredo: true,
        obrigatorio: true,
      },
    ],

    testarConexao: (cred) =>
      comoResultado(async () => {
        exigirCampos(cred, ['segredoWebhook']);
        return 'Banco simulado conectado (ambiente de teste, sem dinheiro real).';
      }),

    async registrarCobranca(_cred, c) {
      validarCobranca(c);
      const nossoNumero = c.nossoNumero ?? nossoNumeroSimulado(c.id);
      const existente = estado.obter(nossoNumero);
      if (!existente) {
        estado.gravar({
          nossoNumero,
          seuNumero: c.seuNumero,
          valorCentavos: c.valorCentavos,
          vencimento: c.vencimento,
          situacao: 'registrada',
        });
      }
      const campoLivre = nossoNumero.padStart(25, '0');
      const codigoBarras = montarCodigoBarras(
        BANCO_FICTICIO,
        c.vencimento,
        c.valorCentavos,
        campoLivre,
      );
      return {
        nossoNumero,
        idExterno: `sim-${nossoNumero}`,
        codigoBarras,
        linhaDigitavel: linhaDigitavel(codigoBarras),
        pixCopiaECola: pixCopiaECola({
          chave: 'simulado@kondify.test',
          valor: c.valorCentavos,
          nome: 'KONDIFY SIMULADO',
          cidade: 'SAO PAULO',
          txid: `SIM${nossoNumero}`,
        }),
      };
    },

    async consultarCobranca(_cred, ref) {
      const r = exigir(ref);
      return {
        situacao: r.situacao,
        valorTituloCentavos: r.valorCentavos,
        ...(r.valorPagoCentavos !== undefined ? { valorPagoCentavos: r.valorPagoCentavos } : {}),
        ...(r.dataPagamento
          ? { dataPagamento: r.dataPagamento, dataCredito: r.dataPagamento }
          : {}),
      };
    },

    cancelarCobranca: (_cred, ref) =>
      comoResultado(async () => {
        const r = exigir(ref);
        if (r.situacao === 'paga') {
          throw new ErroBancario('recusado', 'Cobrança já paga não pode ser cancelada.');
        }
        estado.gravar({ ...r, situacao: 'cancelada' });
        return undefined;
      }),

    alterarVencimento: (_cred, ref, novaData) =>
      comoResultado(async () => {
        const r = exigir(ref);
        if (r.situacao !== 'registrada' && r.situacao !== 'vencida') {
          throw new ErroBancario('recusado', 'Só cobrança em aberto pode mudar de vencimento.');
        }
        estado.gravar({
          ...r,
          vencimento: exigirDia(novaData, 'novaData'),
          situacao: 'registrada',
        });
        return undefined;
      }),

    validarWebhook(headers, corpoBruto, cred) {
      const segredo = cred.campos.segredoWebhook;
      const assinatura = cabecalho(headers, CABECALHO_ASSINATURA_SIMULADO);
      if (!segredo || !assinatura?.startsWith('sha256=')) return false;
      return compararConstante(assinatura.slice(7), hmacSha256Hex(segredo, corpoBruto));
    },

    interpretarWebhook(corpo) {
      const dados = lerJsonWebhook(corpoComoTexto(corpo));
      const lista = Array.isArray(dados) ? dados : [dados];
      return lista.filter(ZEvento).map((e) => ({
        idEvento: e.idEvento,
        provedor: 'simulado' as const,
        tipo: 'paga' as const,
        ref: { nossoNumero: e.nossoNumero },
        valorPagoCentavos: e.valorPagoCentavos,
        dataOcorrencia: e.data,
        dataCredito: e.data,
        exigeConfirmacao: false,
      }));
    },

    pagar(cred, ref, pagamento) {
      const { segredoWebhook } = exigirCampos(cred, ['segredoWebhook']);
      const r = exigir(ref);
      if (r.situacao === 'cancelada') {
        throw new ErroBancario('recusado', 'Cobrança cancelada não pode ser paga.');
      }
      const data = exigirDia(pagamento.data, 'data');
      const valor = pagamento.valorPagoCentavos ?? r.valorCentavos;
      if (!Number.isSafeInteger(valor) || valor <= 0) {
        throw new ErroBancario('entrada_invalida', 'Valor pago inválido.');
      }
      estado.gravar({ ...r, situacao: 'paga', valorPagoCentavos: valor, dataPagamento: data });
      const idEvento = sha256Hex(`simulado|pago|${r.nossoNumero}|${data}|${valor}`);
      const corpo = JSON.stringify({
        idEvento,
        tipo: 'paga',
        nossoNumero: r.nossoNumero,
        valorPagoCentavos: valor,
        data,
      });
      return {
        evento: {
          idEvento,
          provedor: 'simulado',
          tipo: 'paga',
          ref: { nossoNumero: r.nossoNumero },
          valorPagoCentavos: valor,
          dataOcorrencia: data,
          dataCredito: data,
          exigeConfirmacao: false,
        },
        corpo,
        cabecalhos: {
          'content-type': 'application/json',
          [CABECALHO_ASSINATURA_SIMULADO]: `sha256=${hmacSha256Hex(segredoWebhook, corpo)}`,
        },
      };
    },
  };
}
