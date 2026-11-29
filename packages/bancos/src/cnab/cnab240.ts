/**
 * CNAB 240 de cobrança (padrão Febraban, layout do arquivo v10): remessa com segmentos P, Q e R
 * e leitura do retorno (segmentos T e U). Parâmetros por banco em `layouts.ts`.
 */
import { aplicarPontosBase, dividirMeioPar, somarDias } from '@kondify/shared';
import { sha256Hex } from '../util/seguranca.js';
import { ddmmaaaaParaDia, diaParaDdmmaaaa, partesEmSaoPaulo, soDigitos } from '../util/valores.js';
import { bancoPorCodigo, LAYOUTS, type LayoutBanco } from './layouts.js';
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
} from './registro.js';
import {
  ErroBancario,
  type ArquivoRemessa,
  type EventoBancario,
  type ItemRemessa,
  type OpcoesRemessa,
  type TipoEventoBancario,
} from '../tipos.js';

const MOVIMENTO_REMESSA = { registrar: '01', baixar: '02', alterar_vencimento: '06' } as const;

/** Juros de mora por dia em centavos (taxa mensal / 30, arredondamento meio-par). */
export function jurosDiarios(valor: number, jurosMensalPontosBase: number | undefined): number {
  if (!jurosMensalPontosBase) return 0;
  return Number(dividirMeioPar(BigInt(aplicarPontosBase(valor, jurosMensalPontosBase)), 30n));
}

export function validarItem(item: ItemRemessa): string {
  if (!item.nossoNumero || !/^[0-9A-Za-z]{1,20}$/.test(item.nossoNumero)) {
    throw new ErroBancario(
      'entrada_invalida',
      `Cobrança ${item.seuNumero}: nosso número obrigatório no CNAB.`,
    );
  }
  if (!Number.isSafeInteger(item.valorCentavos) || item.valorCentavos <= 0) {
    throw new ErroBancario('entrada_invalida', `Cobrança ${item.seuNumero}: valor inválido.`);
  }
  const doc = soDigitos(item.pagador.documento);
  if (doc.length !== 11 && doc.length !== 14) {
    throw new ErroBancario(
      'entrada_invalida',
      `Cobrança ${item.seuNumero}: CPF/CNPJ do pagador inválido.`,
    );
  }
  return item.nossoNumero;
}

function campoNossoNumero(l: LayoutBanco, nn: string) {
  return l.nossoNumero240 === 'direita'
    ? N(38, 57, nn.padStart(20, '0'), 'nosso número')
    : A(38, 57, nn);
}

export function gerarRemessa240(itens: readonly ItemRemessa[], o: OpcoesRemessa): ArquivoRemessa {
  if (itens.length === 0) throw new ErroBancario('entrada_invalida', 'Remessa sem cobranças.');
  const l = LAYOUTS[o.banco];
  const { dia, hora } = partesEmSaoPaulo(o.geradoEm);
  const data = diaParaDdmmaaaa(dia);
  const cnpj = soDigitos(o.cnpj);
  const conta = {
    agencia: soDigitos(o.agencia),
    agenciaDv: o.agenciaDv ?? '',
    conta: soDigitos(o.conta),
    contaDv: o.contaDv ?? '',
  };

  const registros: string[] = [];
  registros.push(
    montarRegistro(240, [
      N(1, 3, l.codigo),
      N(4, 7, '0000'),
      N(8, 8, '0'),
      B(9, 17),
      N(18, 18, '2'),
      N(19, 32, cnpj, 'CNPJ'),
      A(33, 52, o.convenio),
      N(53, 57, conta.agencia, 'agência'),
      A(58, 58, conta.agenciaDv),
      N(59, 70, conta.conta, 'conta'),
      A(71, 71, conta.contaDv),
      B(72, 72),
      A(73, 102, o.nomeEmpresa),
      A(103, 132, l.nome),
      B(133, 142),
      N(143, 143, '1'),
      N(144, 151, data),
      N(152, 157, hora),
      N(158, 163, o.sequencial, 'NSA'),
      N(164, 166, l.versaoArquivo240),
      N(167, 171, '01600'),
      B(172, 191),
      B(192, 211),
      B(212, 240),
    ]),
  );
  registros.push(
    montarRegistro(240, [
      N(1, 3, l.codigo),
      N(4, 7, '0001'),
      N(8, 8, '1'),
      A(9, 9, 'R'),
      N(10, 11, '01'),
      B(12, 13),
      N(14, 16, l.versaoLote240),
      B(17, 17),
      N(18, 18, '2'),
      N(19, 33, cnpj, 'CNPJ'),
      A(34, 53, o.convenio),
      N(54, 58, conta.agencia),
      A(59, 59, conta.agenciaDv),
      N(60, 71, conta.conta),
      A(72, 72, conta.contaDv),
      B(73, 73),
      A(74, 103, o.nomeEmpresa),
      B(104, 143),
      B(144, 183),
      N(184, 191, o.sequencial),
      N(192, 199, data),
      Z(200, 207),
      B(208, 240),
    ]),
  );

  let seq = 0;
  let total = 0;
  for (const item of itens) {
    const nn = validarItem(item);
    const mov = MOVIMENTO_REMESSA[item.instrucao ?? 'registrar'];
    const doc = soDigitos(item.pagador.documento);
    const juros = jurosDiarios(item.valorCentavos, item.jurosMensalPontosBase);
    const e = item.pagador.endereco;
    const cep = soDigitos(e?.cep ?? '').padStart(8, '0');
    total += item.valorCentavos;
    registros.push(
      montarRegistro(240, [
        N(1, 3, l.codigo),
        N(4, 7, '0001'),
        N(8, 8, '3'),
        N(9, 13, ++seq),
        A(14, 14, 'P'),
        B(15, 15),
        N(16, 17, mov),
        N(18, 22, conta.agencia),
        A(23, 23, conta.agenciaDv),
        N(24, 35, conta.conta),
        A(36, 36, conta.contaDv),
        B(37, 37),
        campoNossoNumero(l, nn),
        N(58, 58, o.carteira, 'carteira'),
        N(59, 59, '1'),
        A(60, 60, '1'),
        N(61, 61, '2'),
        A(62, 62, '2'),
        A(63, 77, item.seuNumero),
        N(78, 85, diaParaDdmmaaaa(item.vencimento)),
        N(86, 100, item.valorCentavos, 'valor'),
        Z(101, 105),
        B(106, 106),
        N(107, 108, '02'),
        A(109, 109, 'N'),
        N(110, 117, diaParaDdmmaaaa(item.emissao)),
        N(118, 118, juros > 0 ? '1' : '3'),
        Z(119, 126),
        N(127, 141, juros),
        N(142, 142, '0'),
        Z(143, 150),
        Z(151, 165),
        Z(166, 180),
        Z(181, 195),
        A(196, 220, item.seuNumero),
        N(221, 221, '3'),
        Z(222, 223),
        N(224, 224, '0'),
        B(225, 227),
        N(228, 229, '09'),
        Z(230, 239),
        B(240, 240),
      ]),
    );
    registros.push(
      montarRegistro(240, [
        N(1, 3, l.codigo),
        N(4, 7, '0001'),
        N(8, 8, '3'),
        N(9, 13, ++seq),
        A(14, 14, 'Q'),
        B(15, 15),
        N(16, 17, mov),
        N(18, 18, doc.length === 14 ? '2' : '1'),
        N(19, 33, doc),
        A(34, 73, item.pagador.nome),
        A(
          74,
          113,
          e
            ? `${e.logradouro}${e.numero ? ` ${e.numero}` : ''}${e.complemento ? ` ${e.complemento}` : ''}`
            : '',
        ),
        A(114, 128, e?.bairro ?? ''),
        N(129, 133, cep.slice(0, 5)),
        N(134, 136, cep.slice(5)),
        A(137, 151, e?.cidade ?? ''),
        A(152, 153, e?.uf ?? ''),
        N(154, 154, '0'),
        Z(155, 169),
        B(170, 209),
        Z(210, 212),
        B(213, 232),
        B(233, 240),
      ]),
    );
    const multa = item.multaPontosBase ?? 0;
    registros.push(
      montarRegistro(240, [
        N(1, 3, l.codigo),
        N(4, 7, '0001'),
        N(8, 8, '3'),
        N(9, 13, ++seq),
        A(14, 14, 'R'),
        B(15, 15),
        N(16, 17, mov),
        N(18, 18, '0'),
        Z(19, 26),
        Z(27, 41),
        N(42, 42, '0'),
        Z(43, 50),
        Z(51, 65),
        N(66, 66, multa > 0 ? '2' : '0'),
        N(67, 74, multa > 0 ? diaParaDdmmaaaa(somarDias(item.vencimento, 1)) : 0),
        N(75, 89, multa),
        B(90, 99),
        B(100, 139),
        B(140, 179),
        B(180, 199),
        Z(200, 207),
        Z(208, 210),
        Z(211, 215),
        B(216, 216),
        Z(217, 228),
        B(229, 229),
        B(230, 230),
        N(231, 231, '0'),
        B(232, 240),
      ]),
    );
  }

  registros.push(
    montarRegistro(240, [
      N(1, 3, l.codigo),
      N(4, 7, '0001'),
      N(8, 8, '5'),
      B(9, 17),
      N(18, 23, seq + 2),
      N(24, 29, itens.length),
      N(30, 46, total),
      Z(47, 52),
      Z(53, 69),
      Z(70, 75),
      Z(76, 92),
      Z(93, 98),
      Z(99, 115),
      B(116, 123),
      B(124, 240),
    ]),
  );
  registros.push(
    montarRegistro(240, [
      N(1, 3, l.codigo),
      N(4, 7, '9999'),
      N(8, 8, '9'),
      B(9, 17),
      N(18, 23, 1),
      N(24, 29, registros.length + 1),
      Z(30, 35),
      B(36, 240),
    ]),
  );
  return {
    nomeArquivo: `KONDIFY_CNAB240_${l.codigo}_${dia.replace(/-/g, '')}_${String(o.sequencial).padStart(6, '0')}.REM`,
    conteudo: juntarArquivo(registros),
  };
}

/** Código de movimento do retorno (Febraban, segmento T) -> tipo do evento. */
export function tipoMovimento240(codigo: string): TipoEventoBancario {
  switch (codigo) {
    case '02':
      return 'registrada';
    case '03':
      return 'rejeitada';
    case '06':
    case '17':
      return 'paga';
    case '09':
      return 'cancelada';
    case '14':
      return 'vencimento_alterado';
    default:
      return 'aviso';
  }
}

export function lerRetorno240(conteudo: string): EventoBancario[] {
  const linhas = linhasDoArquivo(conteudo, 240);
  const header = linhas[0];
  if (!header || ler(header, 8, 8) !== '0' || ler(header, 143, 143) !== '2') {
    throw new ErroBancario('entrada_invalida', 'Arquivo não é um retorno CNAB 240.');
  }
  const codigoBanco = ler(header, 1, 3);
  if (!bancoPorCodigo(codigoBanco)) {
    throw new ErroBancario('entrada_invalida', `Banco ${codigoBanco} não suportado no CNAB 240.`);
  }
  const eventos: EventoBancario[] = [];
  for (let i = 0; i < linhas.length; i++) {
    const t = linhas[i]!;
    if (ler(t, 8, 8) !== '3' || ler(t, 14, 14) !== 'T') continue;
    const u = linhas[i + 1];
    if (!u || ler(u, 8, 8) !== '3' || ler(u, 14, 14) !== 'U') {
      throw new ErroBancario('entrada_invalida', `Segmento T sem segmento U na linha ${i + 1}.`);
    }
    const codigo = ler(t, 16, 17);
    const tipo = tipoMovimento240(codigo);
    const dataOcorrencia = ddmmaaaaParaDia(ler(u, 138, 145));
    const dataCredito = ddmmaaaaParaDia(ler(u, 146, 153));
    const seuNumero = ler(t, 59, 73).trim();
    const juros = lerCentavos(u, 18, 32);
    const desconto = lerCentavos(u, 33, 47);
    const tarifa = lerCentavos(t, 199, 213);
    eventos.push({
      idEvento: sha256Hex(`cnab240|${t}|${u}`),
      provedor: 'cnab240',
      tipo,
      ref: { nossoNumero: semZerosEsquerda(ler(t, 38, 57)), ...(seuNumero ? { seuNumero } : {}) },
      valorTituloCentavos: lerCentavos(t, 82, 96),
      ...(tipo === 'paga' ? { valorPagoCentavos: lerCentavos(u, 78, 92) } : {}),
      ...(juros ? { jurosMultaCentavos: juros } : {}),
      ...(desconto ? { descontoCentavos: desconto } : {}),
      ...(tarifa ? { tarifaCentavos: tarifa } : {}),
      ...(dataOcorrencia ? { dataOcorrencia } : {}),
      ...(dataCredito ? { dataCredito } : {}),
      codigo,
      exigeConfirmacao: false,
    });
    i++;
  }
  return eventos;
}
