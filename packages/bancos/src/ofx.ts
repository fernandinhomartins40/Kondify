/**
 * Parser OFX próprio (PRD §8.5): lê extratos OFX 1.x (SGML, tags sem fechamento) e 2.x (XML)
 * de qualquer banco, para conciliação. Sem dependência externa, sem avaliar entidades externas
 * (nada de DTD/XXE: só os cinco escapes básicos são decodificados). Valores em centavos por texto.
 */
import { sha256Hex } from './util/seguranca.js';
import { decimalParaCentavos, ehDia } from './util/valores.js';
import { ErroBancario, type Centavos, type Dia } from './tipos.js';

export const LIMITE_OFX_BYTES = 5 * 1024 * 1024;
const LIMITE_TRANSACOES = 50_000;
const PROFUNDIDADE_MAXIMA = 50;

export interface TransacaoOfx {
  /** FITID: id da transação no banco. */
  idTransacao: string;
  /** TRNTYPE (CREDIT, DEBIT, PAYMENT, XFER...). */
  tipo: string;
  data: Dia;
  /** Com sinal: crédito positivo, débito negativo. */
  valorCentavos: Centavos;
  descricao: string;
  documento?: string;
  /** Chave estável para não importar a mesma transação duas vezes. */
  idDeduplicacao: string;
}

export interface ExtratoOfx {
  banco?: string;
  agencia?: string;
  conta?: string;
  moeda?: string;
  inicio?: Dia;
  fim?: Dia;
  saldoCentavos?: Centavos;
  saldoEm?: Dia;
  transacoes: TransacaoOfx[];
}

interface No {
  nome: string;
  valor?: string;
  filhos: No[];
}

function decodificar(bytes: Uint8Array): string {
  const inicio = new TextDecoder('latin1').decode(bytes.subarray(0, 600));
  const ehWin1252 = /CHARSET:\s*1252|encoding="(?:windows-1252|ISO-8859-1)"/i.test(inicio);
  return new TextDecoder(ehWin1252 ? 'windows-1252' : 'utf-8').decode(bytes);
}

function desescapar(t: string): string {
  return t
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

const malformado = () => new ErroBancario('entrada_invalida', 'O arquivo OFX está malformado.');

/** Tempo linear: uma expressão regular voltaria ao fim do arquivo a cada comentário sem fim. */
function semComentarios(texto: string): string {
  const partes: string[] = [];
  let de = 0;
  for (let abre = texto.indexOf('<!--'); abre >= 0; abre = texto.indexOf('<!--', de)) {
    const fecha = texto.indexOf('-->', abre + 4);
    if (fecha < 0) throw malformado();
    partes.push(texto.slice(de, abre));
    de = fecha + 3;
  }
  partes.push(texto.slice(de));
  return partes.join('');
}

function arvore(texto: string): No {
  const inicio = texto.search(/<OFX>/i);
  if (inicio < 0) throw new ErroBancario('entrada_invalida', 'Arquivo não é um extrato OFX.');
  const corpo = semComentarios(texto.slice(inicio));
  const raiz: No = { nome: '#raiz', filhos: [] };
  const pilha: No[] = [raiz];
  const re = /<(\/?)([A-Za-z0-9._]+)>([^<]*)/g;
  for (let m = re.exec(corpo); m; m = re.exec(corpo)) {
    const fechando = m[1] === '/';
    const nome = m[2]!.toUpperCase();
    const valor = m[3]!.trim();
    const topo = pilha[pilha.length - 1]!;
    if (fechando) {
      // Fecha o agregado correspondente; fechamento de folha (XML) é ignorado.
      const idx = pilha.map((n) => n.nome).lastIndexOf(nome);
      if (idx > 0) pilha.length = idx;
      continue;
    }
    if (valor !== '') {
      topo.filhos.push({ nome, valor: desescapar(valor), filhos: [] });
    } else {
      const no: No = { nome, filhos: [] };
      topo.filhos.push(no);
      // A raiz conta como um nível. Sem o limite, cada fechamento percorreria a pilha inteira.
      if (pilha.push(no) > PROFUNDIDADE_MAXIMA + 1) throw malformado();
    }
  }
  return raiz;
}

function todos(no: No, nome: string, saida: No[] = []): No[] {
  for (const f of no.filhos) {
    if (f.nome === nome) saida.push(f);
    todos(f, nome, saida);
  }
  return saida;
}
function primeiro(no: No | undefined, nome: string): No | undefined {
  return no ? todos(no, nome)[0] : undefined;
}
function valor(no: No | undefined, nome: string): string | undefined {
  return no?.filhos.find((f) => f.nome === nome)?.valor;
}

/** "20261105120000[-3:BRT]" -> "2026-11-05" (data local do banco, como informada). */
export function dataOfx(t: string | undefined): Dia | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(t ?? '');
  if (!m) return undefined;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  return ehDia(d) ? d : undefined;
}

export function valorOfx(t: string | undefined): Centavos | null {
  if (t === undefined) return null;
  const limpo = t.trim().replace(/^([+-]?\d+[.,]\d{2})0+$/, '$1');
  return decimalParaCentavos(limpo);
}

export function lerOfx(conteudo: string | Uint8Array): ExtratoOfx {
  const tamanho =
    typeof conteudo === 'string' ? Buffer.byteLength(conteudo, 'utf8') : conteudo.byteLength;
  if (tamanho > LIMITE_OFX_BYTES)
    throw new ErroBancario('entrada_invalida', 'Arquivo OFX grande demais.');
  const texto = typeof conteudo === 'string' ? conteudo : decodificar(conteudo);
  const raiz = arvore(texto);
  const stmt = primeiro(raiz, 'STMTRS') ?? primeiro(raiz, 'CCSTMTRS');
  if (!stmt) throw new ErroBancario('entrada_invalida', 'Extrato OFX sem movimentação (STMTRS).');
  const conta = primeiro(stmt, 'BANKACCTFROM') ?? primeiro(stmt, 'CCACCTFROM');
  const lista = primeiro(stmt, 'BANKTRANLIST');
  const saldo = primeiro(stmt, 'LEDGERBAL');
  const nosTrans = lista ? todos(lista, 'STMTTRN') : [];
  if (nosTrans.length > LIMITE_TRANSACOES) {
    throw new ErroBancario('entrada_invalida', 'Extrato OFX com transações demais.');
  }
  const idConta = valor(conta, 'ACCTID') ?? '';
  const transacoes = nosTrans.map((t, i): TransacaoOfx => {
    const data = dataOfx(valor(t, 'DTPOSTED'));
    const v = valorOfx(valor(t, 'TRNAMT'));
    if (!data || v === null) {
      throw new ErroBancario(
        'entrada_invalida',
        `Transação ${i + 1} do OFX com data ou valor inválido.`,
      );
    }
    const fitid = valor(t, 'FITID') ?? '';
    const descricao = [valor(t, 'NAME'), valor(t, 'MEMO')].filter(Boolean).join(' - ');
    const documento = valor(t, 'CHECKNUM') ?? valor(t, 'REFNUM');
    return {
      idTransacao: fitid,
      tipo: (valor(t, 'TRNTYPE') ?? 'OTHER').toUpperCase(),
      data,
      valorCentavos: v,
      descricao,
      ...(documento ? { documento } : {}),
      idDeduplicacao: sha256Hex(
        `ofx|${idConta}|${fitid}|${data}|${v}|${fitid ? '' : `${i}|${descricao}`}`,
      ),
    };
  });
  const banco = valor(conta, 'BANKID');
  const agencia = valor(conta, 'BRANCHID');
  const moeda = valor(stmt, 'CURDEF');
  const inicio = dataOfx(valor(lista, 'DTSTART'));
  const fim = dataOfx(valor(lista, 'DTEND'));
  const saldoCentavos = valorOfx(valor(saldo, 'BALAMT'));
  const saldoEm = dataOfx(valor(saldo, 'DTASOF'));
  return {
    ...(banco ? { banco } : {}),
    ...(agencia ? { agencia } : {}),
    ...(idConta ? { conta: idConta } : {}),
    ...(moeda ? { moeda } : {}),
    ...(inicio ? { inicio } : {}),
    ...(fim ? { fim } : {}),
    ...(saldoCentavos !== null ? { saldoCentavos } : {}),
    ...(saldoEm ? { saldoEm } : {}),
    transacoes,
  };
}
