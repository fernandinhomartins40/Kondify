/**
 * CNAB 400 de cobrança: layouts próprios de Bradesco (manual "Cobrança Bradesco CNAB 400") e
 * Itaú (manual "Cobrança CNAB 400 Itaú"). Remessa com header, detalhe tipo 1 e trailer; leitura
 * do retorno pelo detalhe tipo 1. Outros bancos: usar CNAB 240 (DECISOES D26).
 */
import { sha256Hex } from '../util/seguranca.js';
import { ddmmaaParaDia, diaParaDdmmaa, partesEmSaoPaulo, soDigitos } from '../util/valores.js';
import { jurosDiarios, validarItem } from './cnab240.js';
import { bancoPorCodigo, LAYOUTS } from './layouts.js';
import {
  A,
  B,
  juntarArquivo,
  ler,
  lerCentavos,
  linhasDoArquivo,
  montarRegistro,
  N,
  semZerosEsquerda,
  Z,
  type Campo,
} from './registro.js';
import {
  ErroBancario,
  type ArquivoRemessa,
  type EventoBancario,
  type ItemRemessa,
  type OpcoesRemessa,
  type TipoEventoBancario,
} from '../tipos.js';

const OCORRENCIA_REMESSA = { registrar: '01', baixar: '02', alterar_vencimento: '06' } as const;

/** DV do nosso número Bradesco: módulo 11 (pesos 2 a 7) sobre carteira + nosso número. */
export function dvNossoNumeroBradesco(carteira: string, nossoNumero: string): string {
  const base = `${carteira.padStart(2, '0').slice(-2)}${nossoNumero.padStart(11, '0')}`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += Number(base[i]) * peso;
    peso = peso === 7 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  if (resto === 0) return '0';
  if (resto === 1) return 'P';
  return String(11 - resto);
}

function detalheBradesco(item: ItemRemessa, o: OpcoesRemessa, seq: number): Campo[] {
  const nn = validarItem(item);
  if (!/^\d{1,11}$/.test(nn)) {
    throw new ErroBancario(
      'entrada_invalida',
      `Cobrança ${item.seuNumero}: nosso número Bradesco tem até 11 dígitos.`,
    );
  }
  const doc = soDigitos(item.pagador.documento);
  const e = item.pagador.endereco;
  const multa = item.multaPontosBase ?? 0;
  const ident = `0${o.carteira.padStart(3, '0')}${soDigitos(o.agencia).padStart(5, '0')}${soDigitos(o.conta).padStart(7, '0')}${o.contaDv ?? '0'}`;
  return [
    N(1, 1, '1'),
    Z(2, 6),
    A(7, 7, ''),
    Z(8, 12),
    Z(13, 19),
    A(20, 20, ''),
    A(21, 37, ident),
    A(38, 62, item.seuNumero),
    Z(63, 65),
    N(66, 66, multa > 0 ? '2' : '0'),
    N(67, 70, multa, 'multa'),
    N(71, 81, nn, 'nosso número'),
    A(82, 82, dvNossoNumeroBradesco(o.carteira, nn)),
    Z(83, 92),
    N(93, 93, '2'),
    A(94, 94, 'N'),
    B(95, 104),
    A(105, 105, ''),
    N(106, 106, '2'),
    B(107, 108),
    N(109, 110, OCORRENCIA_REMESSA[item.instrucao ?? 'registrar']),
    A(111, 120, item.seuNumero),
    N(121, 126, diaParaDdmmaa(item.vencimento)),
    N(127, 139, item.valorCentavos, 'valor'),
    Z(140, 142),
    Z(143, 147),
    N(148, 149, '99'),
    A(150, 150, 'N'),
    N(151, 156, diaParaDdmmaa(item.emissao)),
    Z(157, 158),
    Z(159, 160),
    N(161, 173, jurosDiarios(item.valorCentavos, item.jurosMensalPontosBase)),
    Z(174, 179),
    Z(180, 192),
    Z(193, 205),
    Z(206, 218),
    N(219, 220, doc.length === 14 ? '02' : '01'),
    N(221, 234, doc),
    A(235, 274, item.pagador.nome),
    A(275, 314, e ? `${e.logradouro}${e.numero ? ` ${e.numero}` : ''}` : ''),
    B(315, 326),
    N(327, 334, soDigitos(e?.cep ?? '').padStart(8, '0')),
    B(335, 394),
    N(395, 400, seq),
  ];
}

function detalheItau(item: ItemRemessa, o: OpcoesRemessa, seq: number): Campo[] {
  const nn = validarItem(item);
  if (!/^\d{1,8}$/.test(nn)) {
    throw new ErroBancario(
      'entrada_invalida',
      `Cobrança ${item.seuNumero}: nosso número Itaú tem até 8 dígitos.`,
    );
  }
  const doc = soDigitos(item.pagador.documento);
  const e = item.pagador.endereco;
  return [
    N(1, 1, '1'),
    N(2, 3, '02'),
    N(4, 17, soDigitos(o.cnpj), 'CNPJ'),
    N(18, 21, soDigitos(o.agencia), 'agência'),
    Z(22, 23),
    N(24, 28, soDigitos(o.conta), 'conta'),
    N(29, 29, o.contaDv ?? '0'),
    B(30, 33),
    Z(34, 37),
    A(38, 62, item.seuNumero),
    N(63, 70, nn, 'nosso número'),
    Z(71, 83),
    N(84, 86, o.carteira, 'carteira'),
    B(87, 107),
    A(108, 108, 'I'),
    N(109, 110, OCORRENCIA_REMESSA[item.instrucao ?? 'registrar']),
    A(111, 120, item.seuNumero),
    N(121, 126, diaParaDdmmaa(item.vencimento)),
    N(127, 139, item.valorCentavos, 'valor'),
    N(140, 142, '341'),
    Z(143, 147),
    A(148, 149, '99'),
    A(150, 150, 'N'),
    N(151, 156, diaParaDdmmaa(item.emissao)),
    A(157, 158, '00'),
    A(159, 160, '00'),
    N(161, 173, jurosDiarios(item.valorCentavos, item.jurosMensalPontosBase)),
    Z(174, 179),
    Z(180, 192),
    Z(193, 205),
    Z(206, 218),
    N(219, 220, doc.length === 14 ? '02' : '01'),
    N(221, 234, doc),
    A(235, 264, item.pagador.nome),
    B(265, 274),
    A(275, 314, e ? `${e.logradouro}${e.numero ? ` ${e.numero}` : ''}` : ''),
    A(315, 326, e?.bairro ?? ''),
    N(327, 334, soDigitos(e?.cep ?? '').padStart(8, '0')),
    A(335, 349, e?.cidade ?? ''),
    A(350, 351, e?.uf ?? ''),
    B(352, 381),
    B(382, 385),
    Z(386, 391),
    Z(392, 393),
    B(394, 394),
    N(395, 400, seq),
  ];
}

export function gerarRemessa400(itens: readonly ItemRemessa[], o: OpcoesRemessa): ArquivoRemessa {
  if (itens.length === 0) throw new ErroBancario('entrada_invalida', 'Remessa sem cobranças.');
  const l = LAYOUTS[o.banco];
  if (!l.layout400) {
    throw new ErroBancario(
      'nao_suportado',
      `CNAB 400 do banco ${l.nome} ainda não disponível. Use CNAB 240 para este banco.`,
    );
  }
  const { dia } = partesEmSaoPaulo(o.geradoEm);
  const data = diaParaDdmmaa(dia);
  const registros: string[] = [];
  if (l.layout400 === 'bradesco') {
    registros.push(
      montarRegistro(400, [
        N(1, 1, '0'),
        N(2, 2, '1'),
        A(3, 9, 'REMESSA'),
        N(10, 11, '01'),
        A(12, 26, 'COBRANCA'),
        N(27, 46, soDigitos(o.convenio), 'código da empresa'),
        A(47, 76, o.nomeEmpresa),
        N(77, 79, '237'),
        A(80, 94, 'BRADESCO'),
        N(95, 100, data),
        B(101, 108),
        A(109, 110, 'MX'),
        N(111, 117, o.sequencial),
        B(118, 394),
        N(395, 400, 1),
      ]),
    );
  } else {
    registros.push(
      montarRegistro(400, [
        N(1, 1, '0'),
        N(2, 2, '1'),
        A(3, 9, 'REMESSA'),
        N(10, 11, '01'),
        A(12, 26, 'COBRANCA'),
        N(27, 30, soDigitos(o.agencia)),
        Z(31, 32),
        N(33, 37, soDigitos(o.conta)),
        N(38, 38, o.contaDv ?? '0'),
        B(39, 46),
        A(47, 76, o.nomeEmpresa),
        N(77, 79, '341'),
        A(80, 94, 'BANCO ITAU SA'),
        N(95, 100, data),
        B(101, 394),
        N(395, 400, 1),
      ]),
    );
  }
  for (const item of itens) {
    const seq = registros.length + 1;
    registros.push(
      montarRegistro(
        400,
        l.layout400 === 'bradesco' ? detalheBradesco(item, o, seq) : detalheItau(item, o, seq),
      ),
    );
  }
  registros.push(montarRegistro(400, [N(1, 1, '9'), B(2, 394), N(395, 400, registros.length + 1)]));
  return {
    nomeArquivo: `KONDIFY_CNAB400_${l.codigo}_${dia.replace(/-/g, '')}_${String(o.sequencial).padStart(6, '0')}.REM`,
    conteudo: juntarArquivo(registros),
  };
}

export function tipoOcorrencia400(layout: 'bradesco' | 'itau', codigo: string): TipoEventoBancario {
  if (codigo === '02') return 'registrada';
  if (codigo === '03') return 'rejeitada';
  if (codigo === '14') return 'vencimento_alterado';
  if (layout === 'bradesco') {
    if (codigo === '06' || codigo === '15' || codigo === '17') return 'paga';
    if (codigo === '09' || codigo === '10') return 'cancelada';
  } else {
    if (codigo === '06' || codigo === '08') return 'paga';
    if (codigo === '09') return 'cancelada';
  }
  return 'aviso';
}

type Faixa = readonly [number, number];
type CamposRetorno = Record<
  | 'seuNumero'
  | 'nossoNumero'
  | 'ocorrencia'
  | 'dataOcorrencia'
  | 'valorTitulo'
  | 'tarifa'
  | 'desconto'
  | 'valorPago'
  | 'juros'
  | 'dataCredito',
  Faixa
>;
const lerF = (linha: string, f: Faixa) => ler(linha, f[0], f[1]);
const centavosF = (linha: string, f: Faixa) => lerCentavos(linha, f[0], f[1]);

/** Posições do detalhe de retorno por layout. */
const RETORNO: Record<'bradesco' | 'itau', CamposRetorno> = {
  bradesco: {
    seuNumero: [38, 62],
    nossoNumero: [71, 82],
    ocorrencia: [109, 110],
    dataOcorrencia: [111, 116],
    valorTitulo: [153, 165],
    tarifa: [176, 188],
    desconto: [241, 253],
    valorPago: [254, 266],
    juros: [267, 279],
    dataCredito: [296, 301],
  },
  itau: {
    seuNumero: [38, 62],
    nossoNumero: [63, 70],
    ocorrencia: [109, 110],
    dataOcorrencia: [111, 116],
    valorTitulo: [153, 165],
    tarifa: [177, 189],
    desconto: [242, 254],
    valorPago: [255, 267],
    juros: [268, 280],
    dataCredito: [296, 301],
  },
};

export function lerRetorno400(conteudo: string): EventoBancario[] {
  const linhas = linhasDoArquivo(conteudo, 400);
  const header = linhas[0];
  if (!header || ler(header, 1, 2) !== '02' || ler(header, 3, 9) !== 'RETORNO') {
    throw new ErroBancario('entrada_invalida', 'Arquivo não é um retorno CNAB 400.');
  }
  const banco = bancoPorCodigo(ler(header, 77, 79));
  const layout = banco ? LAYOUTS[banco].layout400 : undefined;
  if (!layout) throw new ErroBancario('nao_suportado', 'Retorno CNAB 400 de banco não suportado.');
  const p = RETORNO[layout];
  const eventos: EventoBancario[] = [];
  for (const linha of linhas) {
    if (ler(linha, 1, 1) !== '1') continue;
    const codigo = lerF(linha, p.ocorrencia);
    const tipo = tipoOcorrencia400(layout, codigo);
    const seuNumero = lerF(linha, p.seuNumero).trim();
    const dataOcorrencia = ddmmaaParaDia(lerF(linha, p.dataOcorrencia));
    const dataCredito = ddmmaaParaDia(lerF(linha, p.dataCredito));
    const juros = centavosF(linha, p.juros);
    const desconto = centavosF(linha, p.desconto);
    const tarifa = centavosF(linha, p.tarifa);
    // Bradesco: 12 posições = 11 do número + DV; o DV não faz parte da referência.
    const nnBruto = lerF(linha, p.nossoNumero);
    const nn = layout === 'bradesco' ? nnBruto.slice(0, 11) : nnBruto;
    eventos.push({
      idEvento: sha256Hex(`cnab400|${linha}`),
      provedor: 'cnab400',
      tipo,
      ref: { nossoNumero: semZerosEsquerda(nn), ...(seuNumero ? { seuNumero } : {}) },
      valorTituloCentavos: centavosF(linha, p.valorTitulo),
      ...(tipo === 'paga' ? { valorPagoCentavos: centavosF(linha, p.valorPago) } : {}),
      ...(juros ? { jurosMultaCentavos: juros } : {}),
      ...(desconto ? { descontoCentavos: desconto } : {}),
      ...(tarifa ? { tarifaCentavos: tarifa } : {}),
      ...(dataOcorrencia ? { dataOcorrencia } : {}),
      ...(dataCredito ? { dataCredito } : {}),
      codigo,
      exigeConfirmacao: false,
    });
  }
  return eventos;
}
