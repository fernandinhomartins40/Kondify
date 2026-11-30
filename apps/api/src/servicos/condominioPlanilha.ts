// O e2e compila este arquivo sem o tsconfig da API: a referência leva junto os tipos do saxen.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../saxen.d.ts" />
/**
 * Leitura de CSV e XLSX enviados pelo usuário (PRD §6.3), com limites fixos: 5 MB, 20 mil linhas
 * e 50 colunas. O XLSX é um ZIP de XML:
 * - só as partes necessárias são descompactadas, pelo `node:zlib` com teto de bytes REAIS (o
 *   tamanho declarado no ZIP pode mentir): é a proteção contra zip bomb;
 * - o XML é lido pelo `saxen`, que não processa DTD nem entidades (sem XXE nem "billion laughs").
 */
import { inflateRawSync } from 'node:zlib';
import { Parser } from 'saxen';
import { ErroHttp, falha } from '../http/erros.js';
import { TIPOS_ARQUIVO } from './arquivos.js';

export const MAX_LINHAS = 20_000;
export const MAX_BYTES = TIPOS_ARQUIVO.xlsx.limite;
const MAX_COLUNAS = 50;
/** Soma das partes descompactadas: 20 mil linhas cheias ocupam bem menos que isso. */
const MAX_DESCOMPACTADO = 40 * 1024 * 1024;
const MAX_CELULA = 2000;

/** `numero` é a linha como o usuário vê na planilha (a primeira é 1). */
export interface LinhaPlanilha {
  numero: number;
  celulas: string[];
}

const invalida = (motivo: string) => falha('arquivo_invalido', motivo);
const ILEGIVEL = 'Não foi possível ler a planilha. Salve de novo como XLSX ou CSV e reenvie.';

/** Guarda as linhas com conteúdo e corta no limite (o cabeçalho não conta). */
function criarColetor() {
  const linhas: LinhaPlanilha[] = [];
  return {
    linhas,
    guardar(numero: number, celulas: string[]) {
      const limpas = Array.from(celulas, (c) => (c ?? '').trim());
      if (limpas.every((c) => !c)) return;
      if (limpas.some((c) => c.length > MAX_CELULA))
        throw invalida(`Há texto longo demais na linha ${numero}.`);
      if (linhas.length > MAX_LINHAS)
        throw invalida('A planilha tem mais de 20 mil linhas. Divida em arquivos menores.');
      linhas.push({ numero, celulas: limpas });
    },
  };
}

/* -------------------------------------------------------------------- CSV */

function decodificar(conteudo: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(conteudo);
  } catch {
    // Padrão do Excel em português.
    return new TextDecoder('windows-1252').decode(conteudo);
  }
}

export function lerCsv(conteudo: Buffer): LinhaPlanilha[] {
  const texto = decodificar(conteudo);
  const cabecalho = texto.slice(0, texto.search(/[\r\n]|$/));
  const separador = [';', '\t', ','].find((s) => cabecalho.includes(s)) ?? ';';
  const { linhas, guardar } = criarColetor();
  let celulas: string[] = [];
  let celula = '';
  let aspas = false;
  let numero = 1;
  let inicio = 1;
  const fecharCelula = () => {
    if (celulas.length < MAX_COLUNAS) celulas.push(celula);
    celula = '';
  };
  const fecharLinha = () => {
    fecharCelula();
    guardar(inicio, celulas);
    celulas = [];
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    const quebra = c === '\n' || (c === '\r' && texto[i + 1] !== '\n');
    if (quebra) numero += 1;
    if (aspas) {
      if (c !== '"') celula += c;
      else if (texto[i + 1] === '"') {
        celula += '"';
        i += 1;
      } else aspas = false;
    } else if (c === '"' && !celula) aspas = true;
    else if (c === separador) fecharCelula();
    else if (quebra) {
      fecharLinha();
      inicio = numero;
    } else if (c !== '\r') celula += c;
  }
  if (aspas) throw invalida(`Há aspas abertas e não fechadas a partir da linha ${inicio}.`);
  fecharLinha();
  return linhas;
}

/* -------------------------------------------------------------------- ZIP */

const FIM_CENTRAL = 0x06054b50;
const ENTRADA_CENTRAL = 0x02014b50;
const ENTRADA_LOCAL = 0x04034b50;

interface EntradaZip {
  metodo: number;
  comprimido: number;
  local: number;
}

/** Só o diretório central vale, sem ZIP64, senha ou partes repetidas (um XLSX normal não usa). */
function listarZip(b: Buffer): Map<string, EntradaZip> {
  const fim = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (fim < 0 || b.readUInt32LE(fim) !== FIM_CENTRAL) throw invalida(ILEGIVEL);
  const total = b.readUInt16LE(fim + 10);
  let p = b.readUInt32LE(fim + 16);
  const entradas = new Map<string, EntradaZip>();
  for (let i = 0; i < total; i++) {
    if (b.readUInt32LE(p) !== ENTRADA_CENTRAL) throw invalida(ILEGIVEL);
    const tamanhoNome = b.readUInt16LE(p + 28);
    const nome = b.toString('utf8', p + 46, p + 46 + tamanhoNome);
    const cifrada = (b.readUInt16LE(p + 8) & 1) === 1;
    if (cifrada) throw invalida('A planilha está protegida por senha. Remova a senha e reenvie.');
    if (entradas.has(nome)) throw invalida(ILEGIVEL);
    entradas.set(nome, {
      metodo: b.readUInt16LE(p + 10),
      comprimido: b.readUInt32LE(p + 20),
      local: b.readUInt32LE(p + 42),
    });
    p += 46 + tamanhoNome + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return entradas;
}

/** Leitor das partes do ZIP que soma os bytes descompactados e para no limite. */
function abrirZip(b: Buffer) {
  const entradas = listarZip(b);
  let restante = MAX_DESCOMPACTADO;
  return (nome: string): string | null => {
    const e = entradas.get(nome);
    if (!e) return null;
    if (b.readUInt32LE(e.local) !== ENTRADA_LOCAL) throw invalida(ILEGIVEL);
    const inicio = e.local + 30 + b.readUInt16LE(e.local + 26) + b.readUInt16LE(e.local + 28);
    const dados = b.subarray(inicio, inicio + e.comprimido);
    let saida: Buffer;
    if (e.metodo === 0) saida = dados;
    else if (e.metodo === 8) {
      try {
        saida = inflateRawSync(dados, { maxOutputLength: Math.max(restante, 1) });
      } catch (erro) {
        if ((erro as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE')
          throw falha('arquivo_grande', 'A planilha descompactada é grande demais.');
        throw erro;
      }
    } else throw invalida(ILEGIVEL);
    restante -= saida.length;
    if (restante < 0) throw falha('arquivo_grande', 'A planilha descompactada é grande demais.');
    return saida.toString('utf8');
  };
}

/* ------------------------------------------------------------------- XLSX */

type Atributos = Record<string, string | undefined>;

interface Leitor {
  abre?(tag: string, atributos: () => Atributos): void;
  fecha?(tag: string): void;
  texto?(valor: string): void;
}

/** Nome sem o prefixo do namespace ("x:row" = "row"). */
const semPrefixo = (nome: string) => nome.slice(nome.indexOf(':') + 1);

function lerXml(xml: string, leitor: Leitor) {
  const parser = new Parser();
  parser.on('openTag', (nome, lerAtributos, decodificarXml) => {
    leitor.abre?.(semPrefixo(nome), () => {
      const saida: Atributos = {};
      for (const [k, v] of Object.entries(lerAtributos())) saida[k] = decodificarXml(String(v));
      return saida;
    });
  });
  parser.on('closeTag', (nome) => leitor.fecha?.(semPrefixo(nome)));
  parser.on('text', (valor, decodificarXml) => leitor.texto?.(decodificarXml(valor)));
  parser.on('cdata', (valor) => leitor.texto?.(valor));
  parser.on('error', (erro) => {
    throw erro;
  });
  parser.parse(xml);
}

/** Textos compartilhados, sem a pronúncia fonética (`rPh`). */
function lerTextos(xml: string): string[] {
  const textos: string[] = [];
  let atual = '';
  let dentro = false;
  let fonetica = false;
  lerXml(xml, {
    abre(tag) {
      if (tag === 'si') atual = '';
      else if (tag === 'rPh') fonetica = true;
      else if (tag === 't') dentro = !fonetica;
    },
    texto(valor) {
      if (dentro) atual += valor;
    },
    fecha(tag) {
      if (tag === 't') dentro = false;
      else if (tag === 'rPh') fonetica = false;
      else if (tag === 'si') textos.push(atual);
    },
  });
  return textos;
}

/** "AB12" → 27 (índice da coluna a partir de 0); -1 sem referência. */
function colunaDe(referencia: string | undefined): number {
  let n = 0;
  for (const letra of /^[A-Z]{1,3}/.exec(referencia ?? '')?.[0] ?? '')
    n = n * 26 + letra.charCodeAt(0) - 64;
  return n - 1;
}

// Um formatador só: criar um por célula travaria a API numa planilha grande.
const NUMERO = new Intl.NumberFormat('pt-BR', { useGrouping: false, maximumFractionDigits: 15 });

/**
 * Número da célula como texto brasileiro sem milhar ("1234,5"): o Excel guarda 15 dígitos, e
 * 0,1 + 0,2 chega como 0.30000000000000004.
 */
function numeroComoTexto(valor: string): string {
  const n = Number(valor);
  if (!valor.trim() || !Number.isFinite(n)) return valor;
  return NUMERO.format(Number(n.toPrecision(15)));
}

function caminhoDaPrimeiraAba(ler: (nome: string) => string | null): string {
  const pasta = ler('xl/workbook.xml');
  const relacoes = ler('xl/_rels/workbook.xml.rels');
  if (!pasta || !relacoes) throw invalida(ILEGIVEL);
  let id: string | undefined;
  lerXml(pasta, {
    abre(tag, atributos) {
      if (tag === 'workbookPr' && ['1', 'true'].includes(atributos().date1904 ?? ''))
        throw invalida('A planilha usa o sistema de datas 1904. Envie como CSV.');
      if (tag !== 'sheet' || id !== undefined) return;
      const a = atributos();
      id = Object.entries(a).find(([k]) => k.endsWith(':id'))?.[1];
    },
  });
  let alvo: string | undefined;
  lerXml(relacoes, {
    abre(tag, atributos) {
      if (tag !== 'Relationship') return;
      const a = atributos();
      if (id !== undefined && a.Id === id) alvo = a.Target;
    },
  });
  if (!alvo) throw invalida(ILEGIVEL);
  return alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo}`;
}

function lerAba(xml: string, textos: string[]): LinhaPlanilha[] {
  const { linhas, guardar } = criarColetor();
  let numero = 0;
  let celulas: string[] = [];
  let coluna = -1;
  let tipo = 'n';
  let valor = '';
  let dentro = false;
  let fonetica = false;
  lerXml(xml, {
    abre(tag, atributos) {
      if (tag === 'row') {
        const r = Number(atributos().r);
        numero = Number.isInteger(r) && r > 0 ? r : numero + 1;
        celulas = [];
        coluna = -1;
      } else if (tag === 'c') {
        const a = atributos();
        const posicao = colunaDe(a.r);
        coluna = posicao >= 0 ? posicao : coluna + 1;
        tipo = a.t ?? 'n';
        valor = '';
      } else if (tag === 'rPh') fonetica = true;
      else if (tag === 'v' || tag === 't') dentro = !fonetica;
    },
    texto(trecho) {
      if (dentro) valor += trecho;
    },
    fecha(tag) {
      if (tag === 'v' || tag === 't') dentro = false;
      else if (tag === 'rPh') fonetica = false;
      else if (tag === 'c' && coluna < MAX_COLUNAS) {
        if (tipo === 's') celulas[coluna] = textos[Number(valor)] ?? '';
        else if (tipo === 'n') celulas[coluna] = numeroComoTexto(valor);
        // Erro de fórmula (#REF!, #N/D) segue como texto e cai na validação da linha.
        else celulas[coluna] = valor;
      } else if (tag === 'row') guardar(numero, celulas);
    },
  });
  return linhas;
}

export function lerXlsx(conteudo: Buffer): LinhaPlanilha[] {
  try {
    const ler = abrirZip(conteudo);
    const aba = ler(caminhoDaPrimeiraAba(ler));
    if (!aba) throw invalida(ILEGIVEL);
    return lerAba(aba, lerTextos(ler('xl/sharedStrings.xml') ?? '<sst/>'));
  } catch (e) {
    if (e instanceof ErroHttp) throw e;
    // ZIP ou XML corrompido (posições fora do arquivo, deflate inválido, tag aberta).
    throw invalida(ILEGIVEL);
  }
}

/** Lê a planilha pelo tipo já detectado no upload (magic bytes). */
export function lerPlanilha(conteudo: Buffer, mime: string): LinhaPlanilha[] {
  if (conteudo.length > MAX_BYTES)
    throw falha('arquivo_grande', 'A planilha pode ter no máximo 5 MB.');
  if (mime === TIPOS_ARQUIVO.xlsx.mime) return lerXlsx(conteudo);
  if (mime === TIPOS_ARQUIVO.csv.mime) return lerCsv(conteudo);
  throw invalida('Envie uma planilha XLSX ou CSV.');
}
