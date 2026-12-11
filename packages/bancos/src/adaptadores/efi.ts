/**
 * Efí (antiga Gerencianet): API Cobranças v1 (boleto com Pix "Bolix"), Client ID/Secret.
 * Certificado: a API Cobranças não exige mTLS (a API Pix exige); se o condomínio cadastrar o
 * certificado, ele é enviado em todas as chamadas.
 *
 * A VALIDAR EM HOMOLOGAÇÃO (DECISOES D25): dev.efipay.com.br não estava acessível na sessão de
 * implementação (29/11/2026). Contrato a partir do conhecimento prévio da documentação pública:
 * token em POST /v1/authorize (Basic client_id:client_secret), emissão em POST /v1/charge/one-step
 * (valores em CENTAVOS), consulta GET /v1/charge/:id, cancelamento PUT /v1/charge/:id/cancel,
 * vencimento PUT /v1/charge/:id/billet. A notificação chega como form `notification=<token>` e os
 * eventos são lidos em GET /v1/notification/:token (com credencial): `buscarNotificacao`.
 * Conferido em dev.efipay.com.br/en/docs/api-cobrancas/notificacoes (11/12/2026): a URL de aviso
 * vai em `metadata.notification_url` na criação da cobrança (ou depois, em PUT
 * /v1/charge/:id/metadata), a Efí faz um POST com só o token `notification` a cada mudança de
 * situação e espera 2xx; sem 2xx, tenta de novo até 10 vezes.
 */
import { z } from 'zod';
import {
  ambiente,
  CAMPO_TOKEN_WEBHOOK,
  comoResultado,
  exigirCampos,
  lerResposta,
  validarTokenWebhook,
} from '../comum.js';
import { criarClienteHttp, montarUrl, type OpcoesAdaptadorHttp } from '../http.js';
import { corpoComoTexto } from '../util/seguranca.js';
import { ehDia, exigirDia, soDigitos } from '../util/valores.js';
import {
  ErroBancario,
  type Credenciais,
  type EventoBancario,
  type ProvedorBancario,
  type ReferenciaCobranca,
  type SituacaoBancaria,
} from '../tipos.js';

export const HOSTS_EFI = ['cobrancas.api.efipay.com.br', 'cobrancas-h.api.efipay.com.br'] as const;
const BASE = {
  producao: 'https://cobrancas.api.efipay.com.br',
  homologacao: 'https://cobrancas-h.api.efipay.com.br',
} as const;

const Id = z.union([z.string(), z.number()]).transform(String);
const ZToken = z.looseObject({ access_token: z.string().min(1) });
const ZEmissao = z.looseObject({
  data: z.looseObject({
    charge_id: Id,
    barcode: z.string().optional(),
    link: z.string().optional(),
    billet_link: z.string().optional(),
    pdf: z.looseObject({ charge: z.string().optional() }).optional(),
    pix: z
      .looseObject({ qrcode: z.string().optional(), qrcode_image: z.string().optional() })
      .optional(),
  }),
});
const ZCobranca = z.looseObject({
  data: z.looseObject({
    charge_id: Id,
    status: z.string(),
    total: z.number().int().optional(),
    paid_value: z.number().int().optional(),
    payment: z.looseObject({ paid_at: z.string().nullish() }).nullish(),
  }),
});
const ZNotificacao = z.looseObject({
  data: z.array(
    z.looseObject({
      id: Id,
      type: z.string(),
      custom_id: z.string().nullish(),
      status: z.looseObject({ current: z.string() }),
      identifiers: z.looseObject({ charge_id: Id.optional() }).optional(),
      value: z.number().int().optional(),
      received_by_bank_at: z.string().nullish(),
      created_at: z.string().optional(),
    }),
  ),
});

export function situacaoEfi(s: string): SituacaoBancaria {
  switch (s.toLowerCase()) {
    case 'paid':
    case 'settled':
      return 'paga';
    case 'canceled':
    case 'expired':
      return 'cancelada';
    case 'unpaid':
      return 'vencida';
    case 'waiting':
    case 'link':
    case 'new':
      return 'registrada';
    default:
      return 'desconhecida';
  }
}

function idCobranca(ref: ReferenciaCobranca): string {
  return ref.idExterno ?? ref.nossoNumero;
}

export interface ProvedorEfi extends ProvedorBancario {
  /** Lê os eventos de uma notificação (token recebido no webhook), com credencial. */
  buscarNotificacao(cred: Credenciais, tokenNotificacao: string): Promise<EventoBancario[]>;
}

export function criarProvedorEfi(opcoes: OpcoesAdaptadorHttp = {}): ProvedorEfi {
  const http = criarClienteHttp(HOSTS_EFI, opcoes.transporte);

  async function sessao(cred: Credenciais) {
    const c = exigirCampos(cred, ['clientId', 'clientSecret']);
    const base = BASE[ambiente(cred)];
    const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`, 'utf8').toString('base64');
    const certificado = cred.certificado;
    const r = await http.json({
      metodo: 'POST',
      url: `${base}/v1/authorize`,
      cabecalhos: { authorization: `Basic ${basic}`, 'content-type': 'application/json' },
      corpo: JSON.stringify({ grant_type: 'client_credentials' }),
      ...(certificado ? { certificado } : {}),
    });
    const token = lerResposta(ZToken, r.dados).access_token;
    return {
      base,
      extra: certificado ? { certificado } : {},
      cabecalhos: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    };
  }

  return {
    id: 'efi',
    validacao: 'a_validar_em_homologacao',
    capacidades: {
      api: true,
      pix: true,
      boletoHibrido: true,
      webhook: true,
      alterarVencimento: true,
      cnab: false,
    },
    camposCredenciais: [
      { nome: 'clientId', rotulo: 'Client ID', segredo: false, obrigatorio: true },
      { nome: 'clientSecret', rotulo: 'Client Secret', segredo: true, obrigatorio: true },
      CAMPO_TOKEN_WEBHOOK,
    ],

    testarConexao: (cred) =>
      comoResultado(async () => {
        await sessao(cred);
        return 'Conexão com a Efí confirmada.';
      }),

    async registrarCobranca(cred, cob) {
      const s = await sessao(cred);
      const p = cob.pagador;
      const doc = soDigitos(p.documento);
      // A Efí manda o formulário `notification=<token>` para esta URL; a API confere o `token`
      // da conexão na query (bancos.test.ts › "Efí: aviso em formulário…").
      const tokenWebhook = cred.campos.tokenWebhook?.trim();
      const urlAviso =
        cob.urlAviso && tokenWebhook
          ? `${cob.urlAviso}?token=${encodeURIComponent(tokenWebhook)}`
          : undefined;
      const cliente =
        doc.length === 14
          ? { juridical_person: { corporate_name: p.nome.slice(0, 255), cnpj: doc } }
          : { name: p.nome.slice(0, 255), cpf: doc };
      const corpo = {
        items: [
          {
            name: (cob.descricao ?? 'Taxa condominial').slice(0, 255),
            value: cob.valorCentavos,
            amount: 1,
          },
        ],
        metadata: { custom_id: cob.id, ...(urlAviso ? { notification_url: urlAviso } : {}) },
        payment: {
          banking_billet: {
            expire_at: exigirDia(cob.vencimento, 'vencimento'),
            customer: { ...cliente, ...(p.email ? { email: p.email } : {}) },
            ...(cob.multaPontosBase || cob.jurosMensalPontosBase
              ? {
                  configurations: {
                    // Efí: multa em centésimos de % (200 = 2%) e juros ao dia em milésimos de %.
                    fine: cob.multaPontosBase ?? 0,
                    interest: Math.round(((cob.jurosMensalPontosBase ?? 0) * 10) / 30),
                  },
                }
              : {}),
          },
        },
      };
      const r = await http.json({
        metodo: 'POST',
        url: `${s.base}/v1/charge/one-step`,
        cabecalhos: s.cabecalhos,
        corpo: JSON.stringify(corpo),
        ...s.extra,
      });
      const d = lerResposta(ZEmissao, r.dados).data;
      const codigoBarras = d.barcode ? soDigitos(d.barcode) : undefined;
      const urlPdf = d.pdf?.charge ?? d.billet_link ?? d.link;
      return {
        nossoNumero: d.charge_id,
        idExterno: d.charge_id,
        ...(d.barcode ? { linhaDigitavel: d.barcode } : {}),
        ...(codigoBarras?.length === 44 ? { codigoBarras } : {}),
        ...(d.pix?.qrcode ? { pixCopiaECola: d.pix.qrcode } : {}),
        ...(d.pix?.qrcode_image?.startsWith('data:image/')
          ? { pixQrBase64: d.pix.qrcode_image }
          : {}),
        ...(urlPdf ? { urlPdf } : {}),
      };
    },

    async consultarCobranca(cred, ref) {
      const s = await sessao(cred);
      const r = await http.json({
        metodo: 'GET',
        url: montarUrl(s.base, ['v1', 'charge', idCobranca(ref)]),
        cabecalhos: s.cabecalhos,
        ...s.extra,
      });
      const d = lerResposta(ZCobranca, r.dados).data;
      const situacao = situacaoEfi(d.status);
      const data = d.payment?.paid_at?.slice(0, 10);
      return {
        situacao,
        ...(d.total !== undefined ? { valorTituloCentavos: d.total } : {}),
        ...(situacao === 'paga' ? { valorPagoCentavos: d.paid_value ?? d.total } : {}),
        ...(situacao === 'paga' && ehDia(data) ? { dataPagamento: data } : {}),
      };
    },

    cancelarCobranca: (cred, ref) =>
      comoResultado(async () => {
        const s = await sessao(cred);
        await http.json({
          metodo: 'PUT',
          url: montarUrl(s.base, ['v1', 'charge', idCobranca(ref), 'cancel']),
          cabecalhos: s.cabecalhos,
          ...s.extra,
        });
        return undefined;
      }),

    alterarVencimento: (cred, ref, novaData) =>
      comoResultado(async () => {
        const s = await sessao(cred);
        await http.json({
          metodo: 'PUT',
          url: montarUrl(s.base, ['v1', 'charge', idCobranca(ref), 'billet']),
          cabecalhos: s.cabecalhos,
          corpo: JSON.stringify({ expire_at: exigirDia(novaData, 'novaData') }),
          ...s.extra,
        });
        return undefined;
      }),

    validarWebhook: (headers, _corpo, cred, consulta) =>
      validarTokenWebhook(headers, cred, consulta),

    /** O POST da Efí traz só o token da notificação: vira um aviso para `buscarNotificacao`. */
    interpretarWebhook(corpo) {
      const token = new URLSearchParams(corpoComoTexto(corpo)).get('notification');
      if (!token || !/^[A-Za-z0-9-]{8,100}$/.test(token)) return [];
      return [
        {
          idEvento: `notificacao:${token}`,
          provedor: 'efi',
          tipo: 'aviso',
          ref: {},
          codigo: token,
          exigeConfirmacao: true,
        },
      ];
    },

    async buscarNotificacao(cred, tokenNotificacao) {
      if (!/^[A-Za-z0-9-]{8,100}$/.test(tokenNotificacao)) {
        throw new ErroBancario('entrada_invalida', 'Token de notificação inválido.');
      }
      const s = await sessao(cred);
      const r = await http.json({
        metodo: 'GET',
        url: montarUrl(s.base, ['v1', 'notification', tokenNotificacao]),
        cabecalhos: s.cabecalhos,
        ...s.extra,
      });
      const lista = lerResposta(ZNotificacao, r.dados).data;
      return lista
        .filter((n) => n.type === 'charge' && n.identifiers?.charge_id)
        .map((n): EventoBancario => {
          const situacao = situacaoEfi(n.status.current);
          const data = (n.received_by_bank_at ?? n.created_at)?.slice(0, 10);
          const chargeId = n.identifiers!.charge_id!;
          return {
            idEvento: n.id,
            provedor: 'efi',
            tipo: situacao === 'paga' ? 'paga' : situacao === 'cancelada' ? 'cancelada' : 'aviso',
            ref: { nossoNumero: chargeId, idExterno: chargeId },
            ...(situacao === 'paga' && n.value !== undefined ? { valorPagoCentavos: n.value } : {}),
            ...(ehDia(data) ? { dataOcorrencia: data } : {}),
            codigo: n.status.current,
            // Lido da API com credencial: é fonte confiável.
            exigeConfirmacao: false,
          };
        });
    },
  };
}
