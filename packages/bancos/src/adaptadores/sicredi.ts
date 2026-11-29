/**
 * Sicredi: API Cobrança (boleto híbrido com QR Pix) do portal do desenvolvedor.
 *
 * A VALIDAR EM HOMOLOGAÇÃO (DECISOES D25): o portal developer.sicredi.com.br não estava acessível
 * na sessão de implementação (29/11/2026). Contrato implementado a partir do conhecimento prévio
 * da documentação pública "API Cobrança v1" (token OAuth2 password com x-api-key e context
 * COBRANCA; boletos em /cobranca/boleto/v1/boletos). Conferir com o manual vigente antes de ligar.
 * Valores em reais com ponto decimal na API; convertidos por texto (sem float).
 */
import { z } from 'zod';
import {
  ambiente,
  CAMPO_TOKEN_WEBHOOK,
  comoResultado,
  exigirCampos,
  idEventoDerivado,
  lerJsonWebhook,
  lerResposta,
  validarTokenWebhook,
} from '../comum.js';
import {
  criarClienteHttp,
  montarUrl,
  type ClienteHttp,
  type OpcoesAdaptadorHttp,
} from '../http.js';
import { corpoComoTexto } from '../util/seguranca.js';
import {
  centavosParaReaisJson,
  decimalParaCentavos,
  ehDia,
  exigirDia,
  soDigitos,
} from '../util/valores.js';
import {
  type Credenciais,
  type EventoBancario,
  type ProvedorBancario,
  type SituacaoBancaria,
} from '../tipos.js';

export const HOSTS_SICREDI = ['api-parceiro.sicredi.com.br'] as const;
const BASE = {
  producao: 'https://api-parceiro.sicredi.com.br',
  homologacao: 'https://api-parceiro.sicredi.com.br/sb',
} as const;
const CAMPOS = ['apiKey', 'codigoAcesso', 'cooperativa', 'posto', 'codigoBeneficiario'] as const;

const ZToken = z.looseObject({ access_token: z.string().min(1) });
const ZRegistro = z.looseObject({
  nossoNumero: z.union([z.string(), z.number()]).transform(String),
  linhaDigitavel: z.string().optional(),
  codigoBarras: z.string().optional(),
  qrCode: z.string().optional(),
  txid: z.string().optional(),
});
const ZConsulta = z.looseObject({
  situacao: z.string(),
  valorNominal: z.union([z.string(), z.number()]).optional(),
  dadosLiquidacao: z
    .looseObject({
      data: z.string().optional(),
      valor: z.union([z.string(), z.number()]).optional(),
    })
    .nullish(),
});
const ZWebhook = z.looseObject({
  nossoNumero: z.union([z.string(), z.number()]).transform(String),
  movimento: z.string(),
  dataEvento: z.string().optional(),
  valorLiquidacao: z.union([z.string(), z.number()]).optional(),
  idEventoWebhook: z.string().optional(),
});

export function situacaoSicredi(s: string): SituacaoBancaria {
  const t = s.toUpperCase();
  if (t.includes('LIQUIDADO')) return 'paga';
  if (t.includes('BAIXADO')) return 'cancelada';
  if (t.includes('VENCIDO')) return 'vencida';
  if (t.includes('CARTEIRA')) return 'registrada';
  return 'desconhecida';
}

export function criarProvedorSicredi(opcoes: OpcoesAdaptadorHttp = {}): ProvedorBancario {
  const http: ClienteHttp = criarClienteHttp(HOSTS_SICREDI, opcoes.transporte);

  async function sessao(cred: Credenciais) {
    const c = exigirCampos(cred, CAMPOS);
    const base = BASE[ambiente(cred)];
    const corpo = new URLSearchParams({
      username: `${c.codigoBeneficiario}${c.cooperativa}`,
      password: c.codigoAcesso,
      scope: 'cobranca',
      grant_type: 'password',
    }).toString();
    const r = await http.json({
      metodo: 'POST',
      url: `${base}/auth/openapi/token`,
      cabecalhos: {
        'x-api-key': c.apiKey,
        context: 'COBRANCA',
        'content-type': 'application/x-www-form-urlencoded',
      },
      corpo,
    });
    const token = lerResposta(ZToken, r.dados).access_token;
    const cabecalhos = {
      authorization: `Bearer ${token}`,
      'x-api-key': c.apiKey,
      cooperativa: c.cooperativa,
      posto: c.posto,
      'content-type': 'application/json',
    };
    return { c, base, cabecalhos };
  }

  return {
    id: 'sicredi',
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
      {
        nome: 'apiKey',
        rotulo: 'Token de acesso (x-api-key) do portal',
        segredo: true,
        obrigatorio: true,
      },
      {
        nome: 'codigoAcesso',
        rotulo: 'Código de acesso gerado no internet banking',
        segredo: true,
        obrigatorio: true,
      },
      { nome: 'cooperativa', rotulo: 'Cooperativa', segredo: false, obrigatorio: true },
      { nome: 'posto', rotulo: 'Posto', segredo: false, obrigatorio: true },
      {
        nome: 'codigoBeneficiario',
        rotulo: 'Código do beneficiário',
        segredo: false,
        obrigatorio: true,
      },
      CAMPO_TOKEN_WEBHOOK,
    ],

    testarConexao: (cred) =>
      comoResultado(async () => {
        await sessao(cred);
        return 'Conexão com o Sicredi confirmada.';
      }),

    async registrarCobranca(cred, cob) {
      const { c, base, cabecalhos } = await sessao(cred);
      const p = cob.pagador;
      const doc = soDigitos(p.documento);
      const corpo = {
        tipoCobranca: 'HIBRIDO',
        codigoBeneficiario: c.codigoBeneficiario,
        pagador: {
          tipoPessoa: doc.length === 14 ? 'PESSOA_JURIDICA' : 'PESSOA_FISICA',
          documento: doc,
          nome: p.nome.slice(0, 40),
          ...(p.endereco
            ? {
                endereco: p.endereco.logradouro.slice(0, 40),
                cidade: p.endereco.cidade.slice(0, 25),
                uf: p.endereco.uf,
                cep: soDigitos(p.endereco.cep),
              }
            : {}),
          ...(p.email ? { email: p.email } : {}),
        },
        especieDocumento: 'DUPLICATA_MERCANTIL_INDICACAO',
        seuNumero: cob.seuNumero.slice(0, 10),
        dataVencimento: exigirDia(cob.vencimento, 'vencimento'),
        valor: centavosParaReaisJson(cob.valorCentavos),
        ...(cob.nossoNumero ? { nossoNumero: cob.nossoNumero } : {}),
      };
      const r = await http.json({
        metodo: 'POST',
        url: `${base}/cobranca/boleto/v1/boletos`,
        cabecalhos,
        corpo: JSON.stringify(corpo),
      });
      const d = lerResposta(ZRegistro, r.dados);
      return {
        nossoNumero: d.nossoNumero,
        ...(d.txid ? { idExterno: d.txid } : {}),
        ...(d.linhaDigitavel ? { linhaDigitavel: d.linhaDigitavel } : {}),
        ...(d.codigoBarras ? { codigoBarras: d.codigoBarras } : {}),
        ...(d.qrCode ? { pixCopiaECola: d.qrCode } : {}),
      };
    },

    async consultarCobranca(cred, ref) {
      const { c, base, cabecalhos } = await sessao(cred);
      const r = await http.json({
        metodo: 'GET',
        url: montarUrl(base, ['cobranca', 'boleto', 'v1', 'boletos'], {
          codigoBeneficiario: c.codigoBeneficiario,
          nossoNumero: ref.nossoNumero,
        }),
        cabecalhos,
      });
      const d = lerResposta(ZConsulta, r.dados);
      const situacao = situacaoSicredi(d.situacao);
      const titulo = decimalParaCentavos(d.valorNominal);
      const pago = decimalParaCentavos(d.dadosLiquidacao?.valor);
      const data = d.dadosLiquidacao?.data?.slice(0, 10);
      return {
        situacao,
        ...(titulo !== null ? { valorTituloCentavos: titulo } : {}),
        ...(situacao === 'paga' && pago !== null ? { valorPagoCentavos: pago } : {}),
        ...(situacao === 'paga' && ehDia(data) ? { dataPagamento: data } : {}),
      };
    },

    cancelarCobranca: (cred, ref) =>
      comoResultado(async () => {
        const { c, base, cabecalhos } = await sessao(cred);
        await http.json({
          metodo: 'PATCH',
          url: montarUrl(base, ['cobranca', 'boleto', 'v1', 'boletos', ref.nossoNumero, 'baixa']),
          cabecalhos: { ...cabecalhos, codigoBeneficiario: c.codigoBeneficiario },
          corpo: '{}',
        });
        return undefined;
      }),

    alterarVencimento: (cred, ref, novaData) =>
      comoResultado(async () => {
        const { c, base, cabecalhos } = await sessao(cred);
        await http.json({
          metodo: 'PATCH',
          url: montarUrl(base, [
            'cobranca',
            'boleto',
            'v1',
            'boletos',
            ref.nossoNumero,
            'data-vencimento',
          ]),
          cabecalhos: { ...cabecalhos, codigoBeneficiario: c.codigoBeneficiario },
          corpo: JSON.stringify({ dataVencimento: exigirDia(novaData, 'novaData') }),
        });
        return undefined;
      }),

    validarWebhook: (headers, _corpo, cred, consulta) =>
      validarTokenWebhook(headers, cred, consulta),

    interpretarWebhook(corpo) {
      const dados = lerJsonWebhook(corpoComoTexto(corpo));
      const lista = Array.isArray(dados) ? dados : [dados];
      const eventos: EventoBancario[] = [];
      for (const item of lista) {
        const r = ZWebhook.safeParse(item);
        if (!r.success) continue;
        const e = r.data;
        const liquidacao = e.movimento.toUpperCase().startsWith('LIQUIDACAO');
        const pago = decimalParaCentavos(e.valorLiquidacao);
        const data = e.dataEvento?.slice(0, 10);
        eventos.push({
          idEvento:
            e.idEventoWebhook ??
            idEventoDerivado('sicredi', e.nossoNumero, e.movimento, e.dataEvento),
          provedor: 'sicredi',
          tipo: liquidacao ? 'paga' : 'aviso',
          ref: { nossoNumero: e.nossoNumero },
          ...(liquidacao && pago !== null ? { valorPagoCentavos: pago } : {}),
          ...(ehDia(data) ? { dataOcorrencia: data } : {}),
          codigo: e.movimento,
          // Sicredi não assina o corpo (até onde documentado): baixa só após consulta.
          exigeConfirmacao: true,
        });
      }
      return eventos;
    },
  };
}
