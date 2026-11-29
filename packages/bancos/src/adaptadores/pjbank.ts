/**
 * PJBank: API de Recebimentos (boleto com Pix) por credencial + chave (cabeçalho X-CHAVE).
 *
 * A VALIDAR EM HOMOLOGAÇÃO (DECISOES D25): docs.pjbank.com.br não estava acessível na sessão de
 * implementação (29/11/2026). Contrato a partir do conhecimento prévio da documentação pública
 * (transações em /recebimentos/{credencial}/transacoes, datas MM/DD/AAAA, valores em reais).
 * Pendência do PRD §8.3: confirmar com o PJBank como o condomínio obtém credencial e chave quando
 * a conta foi aberta pela administradora.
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
import { criarClienteHttp, montarUrl, type OpcoesAdaptadorHttp } from '../http.js';
import { corpoComoTexto } from '../util/seguranca.js';
import {
  centavosParaDecimal,
  decimalParaCentavos,
  ehDia,
  exigirDia,
  soDigitos,
} from '../util/valores.js';
import {
  ErroBancario,
  type Credenciais,
  type Dia,
  type EventoBancario,
  type ProvedorBancario,
  type ReferenciaCobranca,
  type StatusBancario,
} from '../tipos.js';

export const HOSTS_PJBANK = ['api.pjbank.com.br', 'sandbox.pjbank.com.br'] as const;
const BASE = {
  producao: 'https://api.pjbank.com.br',
  homologacao: 'https://sandbox.pjbank.com.br',
} as const;

const Texto = z.union([z.string(), z.number()]).transform(String);
const ZRegistro = z.looseObject({
  status: Texto.optional(),
  nossonumero: Texto,
  id_unico: Texto.optional(),
  linkBoleto: z.string().optional(),
  linhaDigitavel: z.string().optional(),
  pedido_numero: Texto.optional(),
  qrcode: z.string().optional(),
});
const ZTransacao = z.looseObject({
  pedido_numero: Texto.optional(),
  nosso_numero: Texto.optional(),
  valor: Texto.optional(),
  valor_pago: Texto.nullish(),
  data_pagamento: z.string().nullish(),
  data_credito: z.string().nullish(),
  registro_sistema_bancario: z.string().optional(),
  id_unico: Texto.optional(),
});

/** 'MM/DD/AAAA' -> 'AAAA-MM-DD'. */
export function dataPjbankParaDia(t: string | null | undefined): Dia | undefined {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t ?? '');
  if (!m) return undefined;
  const d = `${m[3]}-${m[1]}-${m[2]}`;
  return ehDia(d) ? d : undefined;
}
function diaParaPjbank(d: Dia): string {
  const [a, m, dd] = exigirDia(d, 'vencimento').split('-');
  return `${m}/${dd}/${a}`;
}

function statusDaTransacao(t: z.infer<typeof ZTransacao>): StatusBancario {
  const pagamento = dataPjbankParaDia(t.data_pagamento);
  const titulo = decimalParaCentavos(t.valor);
  const base = titulo !== null ? { valorTituloCentavos: titulo } : {};
  if (pagamento) {
    const pago = decimalParaCentavos(t.valor_pago);
    const credito = dataPjbankParaDia(t.data_credito);
    return {
      situacao: 'paga',
      ...base,
      ...(pago !== null ? { valorPagoCentavos: pago } : {}),
      dataPagamento: pagamento,
      ...(credito ? { dataCredito: credito } : {}),
    };
  }
  const reg = (t.registro_sistema_bancario ?? '').toLowerCase();
  if (reg === 'baixado' || reg === 'cancelado') return { situacao: 'cancelada', ...base };
  if (reg === 'rejeitado') return { situacao: 'rejeitada', ...base };
  if (reg === 'confirmado' || reg === 'pendente') return { situacao: 'registrada', ...base };
  return { situacao: 'desconhecida', ...base };
}

function pedido(ref: ReferenciaCobranca): string {
  const p = ref.idExterno ?? ref.seuNumero;
  if (!p) throw new ErroBancario('entrada_invalida', 'Informe o número do pedido no PJBank.');
  return p;
}

export function criarProvedorPjbank(opcoes: OpcoesAdaptadorHttp = {}): ProvedorBancario {
  const http = criarClienteHttp(HOSTS_PJBANK, opcoes.transporte);
  const conf = (cred: Credenciais) => {
    const c = exigirCampos(cred, ['credencial', 'chave']);
    return {
      c,
      base: BASE[ambiente(cred)],
      cabecalhos: { 'x-chave': c.chave, 'content-type': 'application/json' },
    };
  };
  const urlTransacao = (cred: Credenciais, ref?: ReferenciaCobranca) => {
    const { c, base, cabecalhos } = conf(cred);
    const segs = ['recebimentos', c.credencial, 'transacoes', ...(ref ? [pedido(ref)] : [])];
    return { url: montarUrl(base, segs), cabecalhos };
  };

  return {
    id: 'pjbank',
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
        nome: 'credencial',
        rotulo: 'Credencial de recebimento',
        segredo: false,
        obrigatorio: true,
      },
      { nome: 'chave', rotulo: 'Chave (X-CHAVE)', segredo: true, obrigatorio: true },
      CAMPO_TOKEN_WEBHOOK,
    ],

    testarConexao: (cred) =>
      comoResultado(async () => {
        // Extrato de transações (consulta só leitura) confirma credencial e chave.
        const { url, cabecalhos } = urlTransacao(cred);
        await http.json({ metodo: 'GET', url, cabecalhos });
        return 'Conexão com o PJBank confirmada.';
      }),

    async registrarCobranca(cred, cob) {
      const { url, cabecalhos } = urlTransacao(cred);
      const p = cob.pagador;
      const corpo = {
        vencimento: diaParaPjbank(cob.vencimento),
        valor: centavosParaDecimal(cob.valorCentavos),
        juros: centavosParaDecimal(cob.jurosMensalPontosBase ?? 0),
        multa: centavosParaDecimal(cob.multaPontosBase ?? 0),
        nome_cliente: p.nome.slice(0, 80),
        cpf_cliente: soDigitos(p.documento),
        ...(p.email ? { email_cliente: p.email } : {}),
        ...(p.endereco
          ? {
              endereco_cliente: p.endereco.logradouro,
              numero_cliente: p.endereco.numero ?? '',
              complemento_cliente: p.endereco.complemento ?? '',
              bairro_cliente: p.endereco.bairro ?? '',
              cidade_cliente: p.endereco.cidade,
              estado_cliente: p.endereco.uf,
              cep_cliente: soDigitos(p.endereco.cep),
            }
          : {}),
        texto: (cob.descricao ?? '').slice(0, 300),
        pedido_numero: cob.seuNumero,
        pix: 'pix-e-boleto',
      };
      const r = await http.json({ metodo: 'POST', url, cabecalhos, corpo: JSON.stringify(corpo) });
      const d = lerResposta(ZRegistro, r.dados);
      return {
        nossoNumero: d.nossonumero,
        idExterno: d.pedido_numero ?? cob.seuNumero,
        ...(d.linhaDigitavel ? { linhaDigitavel: d.linhaDigitavel } : {}),
        ...(d.linkBoleto ? { urlPdf: d.linkBoleto } : {}),
        ...(d.qrcode ? { pixCopiaECola: d.qrcode } : {}),
      };
    },

    async consultarCobranca(cred, ref) {
      const { url, cabecalhos } = urlTransacao(cred, ref);
      const r = await http.json({ metodo: 'GET', url, cabecalhos });
      const lista = Array.isArray(r.dados) ? r.dados : [r.dados];
      const t = lerResposta(ZTransacao, lista[0]);
      return statusDaTransacao(t);
    },

    cancelarCobranca: (cred, ref) =>
      comoResultado(async () => {
        const { url, cabecalhos } = urlTransacao(cred, ref);
        await http.json({ metodo: 'DELETE', url, cabecalhos });
        return undefined;
      }),

    validarWebhook: (headers, _corpo, cred, consulta) =>
      validarTokenWebhook(headers, cred, consulta),

    interpretarWebhook(corpo) {
      const dados = lerJsonWebhook(corpoComoTexto(corpo));
      const lista = Array.isArray(dados) ? dados : [dados];
      const eventos: EventoBancario[] = [];
      for (const item of lista) {
        const r = ZTransacao.safeParse(item);
        if (!r.success || (!r.data.nosso_numero && !r.data.pedido_numero)) continue;
        const t = r.data;
        const st = statusDaTransacao(t);
        eventos.push({
          idEvento: idEventoDerivado(
            'pjbank',
            t.id_unico ?? t.nosso_numero,
            st.situacao,
            st.dataPagamento,
          ),
          provedor: 'pjbank',
          tipo:
            st.situacao === 'paga' ? 'paga' : st.situacao === 'cancelada' ? 'cancelada' : 'aviso',
          ref: {
            ...(t.nosso_numero ? { nossoNumero: t.nosso_numero } : {}),
            ...(t.pedido_numero ? { idExterno: t.pedido_numero } : {}),
          },
          ...(st.valorPagoCentavos !== undefined
            ? { valorPagoCentavos: st.valorPagoCentavos }
            : {}),
          ...(st.dataPagamento ? { dataOcorrencia: st.dataPagamento } : {}),
          ...(st.dataCredito ? { dataCredito: st.dataCredito } : {}),
          exigeConfirmacao: true,
        });
      }
      return eventos;
    },
  };
}
