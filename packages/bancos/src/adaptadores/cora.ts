/**
 * Cora: "Integração Direta" com mTLS (certificado + client_id emitidos no app da Cora).
 *
 * A VALIDAR EM HOMOLOGAÇÃO (DECISOES D25): developers.cora.com.br não estava acessível na sessão
 * de implementação (29/11/2026). Contrato a partir do conhecimento prévio da documentação pública:
 * token client_credentials em /token com mTLS; boletos em /v2/invoices (valores em CENTAVOS,
 * cabeçalho Idempotency-Key); webhook com o evento nos cabeçalhos webhook-event-id,
 * webhook-event-type e webhook-resource-id, sem assinatura do corpo.
 */
import { z } from 'zod';
import {
  ambiente,
  CAMPO_TOKEN_WEBHOOK,
  comoResultado,
  exigirCampos,
  exigirCertificado,
  idEventoDerivado,
  lerResposta,
  validarTokenWebhook,
} from '../comum.js';
import { criarClienteHttp, montarUrl, type OpcoesAdaptadorHttp } from '../http.js';
import { cabecalho, sha256Hex } from '../util/seguranca.js';
import { ehDia, exigirDia, soDigitos } from '../util/valores.js';
import {
  ErroBancario,
  type Credenciais,
  type EventoBancario,
  type ProvedorBancario,
  type ReferenciaCobranca,
  type SituacaoBancaria,
} from '../tipos.js';

export const HOSTS_CORA = [
  'matls-clients.api.cora.com.br',
  'matls-clients.api.stage.cora.com.br',
] as const;
const BASE = {
  producao: 'https://matls-clients.api.cora.com.br',
  homologacao: 'https://matls-clients.api.stage.cora.com.br',
} as const;

const Inteiro = z.number().int();
const ZToken = z.looseObject({ access_token: z.string().min(1) });
const ZFatura = z.looseObject({
  id: z.string().min(1),
  status: z.string(),
  total_amount: Inteiro.optional(),
  total_paid: Inteiro.optional(),
  occurrence_date: z.string().nullish(),
  payment_options: z
    .looseObject({
      bank_slip: z
        .looseObject({
          barcode: z.string().optional(),
          digitable: z.string().optional(),
          url: z.string().optional(),
          our_number: z.union([z.string(), z.number()]).transform(String).optional(),
        })
        .optional(),
    })
    .optional(),
  pix: z.looseObject({ emv: z.string().optional() }).nullish(),
});

export function situacaoCora(s: string): SituacaoBancaria {
  switch (s.toUpperCase()) {
    case 'PAID':
      return 'paga';
    case 'CANCELLED':
    case 'CANCELED':
      return 'cancelada';
    case 'LATE':
      return 'vencida';
    case 'OPEN':
    case 'IN_PAYMENT':
    case 'DRAFT':
      return 'registrada';
    default:
      return 'desconhecida';
  }
}

/** Idempotency-Key determinística (formato UUID) a partir do id da cobrança. */
function chaveIdempotencia(idCobranca: string): string {
  const h = sha256Hex(`cora|${idCobranca}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function idFatura(ref: ReferenciaCobranca): string {
  if (!ref.idExterno) throw new ErroBancario('entrada_invalida', 'Informe o id da fatura na Cora.');
  return ref.idExterno;
}

export function criarProvedorCora(opcoes: OpcoesAdaptadorHttp = {}): ProvedorBancario {
  const http = criarClienteHttp(HOSTS_CORA, opcoes.transporte);

  async function sessao(cred: Credenciais) {
    const { clientId } = exigirCampos(cred, ['clientId']);
    const certificado = exigirCertificado(cred);
    const base = BASE[ambiente(cred)];
    const r = await http.json({
      metodo: 'POST',
      url: `${base}/token`,
      cabecalhos: { 'content-type': 'application/x-www-form-urlencoded' },
      corpo: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
      }).toString(),
      certificado,
    });
    const token = lerResposta(ZToken, r.dados).access_token;
    return {
      base,
      certificado,
      cabecalhos: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    };
  }

  return {
    id: 'cora',
    validacao: 'a_validar_em_homologacao',
    capacidades: {
      api: true,
      pix: true,
      boletoHibrido: true,
      webhook: true,
      alterarVencimento: false,
      cnab: false,
    },
    camposCredenciais: [
      {
        nome: 'clientId',
        rotulo: 'Client ID da integração direta',
        segredo: false,
        obrigatorio: true,
      },
      CAMPO_TOKEN_WEBHOOK,
    ],

    testarConexao: (cred) =>
      comoResultado(async () => {
        await sessao(cred);
        return 'Conexão com a Cora confirmada.';
      }),

    async registrarCobranca(cred, cob) {
      const s = await sessao(cred);
      const p = cob.pagador;
      const doc = soDigitos(p.documento);
      const corpo = {
        code: cob.seuNumero,
        customer: {
          name: p.nome.slice(0, 60),
          ...(p.email ? { email: p.email } : {}),
          document: { identity: doc, type: doc.length === 14 ? 'CNPJ' : 'CPF' },
          ...(p.endereco
            ? {
                address: {
                  street: p.endereco.logradouro,
                  number: p.endereco.numero ?? 'S/N',
                  district: p.endereco.bairro ?? '',
                  city: p.endereco.cidade,
                  state: p.endereco.uf,
                  complement: p.endereco.complemento ?? '',
                  zip_code: soDigitos(p.endereco.cep),
                },
              }
            : {}),
        },
        services: [
          {
            name: (cob.descricao ?? 'Taxa condominial').slice(0, 100),
            amount: cob.valorCentavos,
          },
        ],
        payment_terms: {
          due_date: exigirDia(cob.vencimento, 'vencimento'),
          ...(cob.multaPontosBase ? { fine: { rate: cob.multaPontosBase / 100 } } : {}),
          ...(cob.jurosMensalPontosBase
            ? { interest: { rate: cob.jurosMensalPontosBase / 100 } }
            : {}),
        },
        payment_forms: ['BANK_SLIP', 'PIX'],
      };
      const r = await http.json({
        metodo: 'POST',
        url: `${s.base}/v2/invoices/`,
        cabecalhos: { ...s.cabecalhos, 'idempotency-key': chaveIdempotencia(cob.id) },
        corpo: JSON.stringify(corpo),
        certificado: s.certificado,
      });
      const d = lerResposta(ZFatura, r.dados);
      const boleto = d.payment_options?.bank_slip;
      return {
        nossoNumero: boleto?.our_number ?? d.id,
        idExterno: d.id,
        ...(boleto?.digitable ? { linhaDigitavel: boleto.digitable } : {}),
        ...(boleto?.barcode ? { codigoBarras: boleto.barcode } : {}),
        ...(boleto?.url ? { urlPdf: boleto.url } : {}),
        ...(d.pix?.emv ? { pixCopiaECola: d.pix.emv } : {}),
      };
    },

    async consultarCobranca(cred, ref) {
      const id = idFatura(ref);
      const s = await sessao(cred);
      const r = await http.json({
        metodo: 'GET',
        url: montarUrl(s.base, ['v2', 'invoices', id]),
        cabecalhos: s.cabecalhos,
        certificado: s.certificado,
      });
      const d = lerResposta(ZFatura, r.dados);
      const situacao = situacaoCora(d.status);
      const data = d.occurrence_date?.slice(0, 10);
      return {
        situacao,
        ...(d.total_amount !== undefined ? { valorTituloCentavos: d.total_amount } : {}),
        ...(situacao === 'paga' && d.total_paid !== undefined
          ? { valorPagoCentavos: d.total_paid }
          : {}),
        ...(situacao === 'paga' && ehDia(data) ? { dataPagamento: data } : {}),
      };
    },

    cancelarCobranca: (cred, ref) =>
      comoResultado(async () => {
        const id = idFatura(ref);
        const s = await sessao(cred);
        await http.json({
          metodo: 'DELETE',
          url: montarUrl(s.base, ['v2', 'invoices', id]),
          cabecalhos: s.cabecalhos,
          certificado: s.certificado,
        });
        return undefined;
      }),

    validarWebhook: (headers, _corpo, cred, consulta) =>
      validarTokenWebhook(headers, cred, consulta),

    interpretarWebhook(_corpo, headers = {}) {
      const tipo = cabecalho(headers, 'webhook-event-type');
      const recurso = cabecalho(headers, 'webhook-resource-id');
      if (!tipo || !recurso) return [];
      const idEvento =
        cabecalho(headers, 'webhook-event-id') ?? idEventoDerivado('cora', recurso, tipo);
      const t = tipo.toLowerCase();
      const evento: EventoBancario = {
        idEvento,
        provedor: 'cora',
        tipo:
          t === 'invoice.paid'
            ? 'paga'
            : t === 'invoice.canceled' || t === 'invoice.cancelled'
              ? 'cancelada'
              : 'aviso',
        ref: { idExterno: recurso },
        codigo: tipo,
        // Sem valor no evento nem assinatura: baixa só depois de consultar a fatura.
        exigeConfirmacao: true,
      };
      return [evento];
    },
  };
}
