/**
 * Uploads (PRD §13.3, D10, lição R1-12): o tipo vem da ASSINATURA do arquivo (magic bytes),
 * nunca do `mimetype` declarado. Limites por tipo: imagens 5 MB, PDF 15 MB, planilhas 5 MB.
 * Nome aleatório (UUID) em ARQUIVOS_DIR/<condominioId>/, fora do webroot; download sempre
 * pela API com autorização e X-Accel-Redirect para /arquivos-protegidos/ (nginx `internal`).
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import type { PapelCondominio } from '@kondify/shared';

const MB = 1024 * 1024;

export interface TipoArquivo {
  mime: string;
  extensao: string;
  limite: number;
  /** Pode ser exibido no navegador (imagens); o resto vai como anexo. */
  emLinha: boolean;
}

export const TIPOS_ARQUIVO = {
  png: { mime: 'image/png', extensao: 'png', limite: 5 * MB, emLinha: true },
  jpeg: { mime: 'image/jpeg', extensao: 'jpg', limite: 5 * MB, emLinha: true },
  webp: { mime: 'image/webp', extensao: 'webp', limite: 5 * MB, emLinha: true },
  pdf: { mime: 'application/pdf', extensao: 'pdf', limite: 15 * MB, emLinha: false },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extensao: 'xlsx',
    limite: 5 * MB,
    emLinha: false,
  },
  csv: { mime: 'text/csv', extensao: 'csv', limite: 5 * MB, emLinha: false },
  ofx: { mime: 'application/x-ofx', extensao: 'ofx', limite: 5 * MB, emLinha: false },
} as const satisfies Record<string, TipoArquivo>;

/** Maior limite entre os tipos (limite do multipart). */
export const LIMITE_MAXIMO_ARQUIVO = 15 * MB;

function comeca(b: Buffer, bytes: number[], deslocamento = 0): boolean {
  if (b.length < deslocamento + bytes.length) return false;
  return bytes.every((x, i) => b[deslocamento + i] === x);
}

function ascii(t: string): number[] {
  return [...t].map((c) => c.charCodeAt(0));
}

/** CSV: texto sem bytes de controle (aceita UTF-8 e Latin-1, comuns em exportações do Excel). */
function pareceTexto(b: Buffer): boolean {
  if (b.length === 0) return false;
  for (const x of b) {
    if (x === 0x09 || x === 0x0a || x === 0x0d) continue;
    if (x < 0x20 || x === 0x7f) return false;
  }
  return true;
}

/** XLSX = ZIP (OOXML) com o `[Content_Types].xml` e a pasta `xl/` do Excel. */
function pareceXlsx(b: Buffer): boolean {
  if (!comeca(b, [0x50, 0x4b, 0x03, 0x04])) return false;
  return b.includes('[Content_Types].xml', 0, 'latin1') && b.includes('xl/', 0, 'latin1');
}

/**
 * Detecta o tipo pelo conteúdo. O nome declarado só desempata CSV e OFX (texto, sem assinatura).
 * Devolve null para qualquer outro tipo (SVG, HTML, executáveis, ZIP genérico…).
 */
export function detectarTipo(conteudo: Buffer, nomeDeclarado: string): TipoArquivo | null {
  if (comeca(conteudo, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return TIPOS_ARQUIVO.png;
  if (comeca(conteudo, [0xff, 0xd8, 0xff])) return TIPOS_ARQUIVO.jpeg;
  if (comeca(conteudo, ascii('RIFF')) && comeca(conteudo, ascii('WEBP'), 8))
    return TIPOS_ARQUIVO.webp;
  if (comeca(conteudo, ascii('%PDF-'))) return TIPOS_ARQUIVO.pdf;
  if (pareceXlsx(conteudo)) return TIPOS_ARQUIVO.xlsx;
  if (/\.csv$/i.test(nomeDeclarado) && pareceTexto(conteudo)) return TIPOS_ARQUIVO.csv;
  if (
    /\.ofx$/i.test(nomeDeclarado) &&
    pareceTexto(conteudo) &&
    /<OFX>/i.test(conteudo.toString('latin1'))
  )
    return TIPOS_ARQUIVO.ofx;
  return null;
}

/** Nome original seguro para guardar e devolver (sem caminho nem caracteres de controle). */
export function nomeSeguro(nome: string, tipo: TipoArquivo): string {
  const base = basename(nome.replace(/\\/g, '/'))
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|:*?/\\]/g, '')
    .trim()
    .slice(0, 150);
  if (!base || base.startsWith('.')) return `arquivo.${tipo.extensao}`;
  return base;
}

export function sha256(b: Buffer): string {
  return createHash('sha256').update(b).digest('hex');
}

/** Grava o conteúdo com nome aleatório e devolve o caminho relativo a ARQUIVOS_DIR. */
export async function gravarArquivo(
  arquivosDir: string,
  condominioId: string,
  conteudo: Buffer,
  tipo: TipoArquivo,
): Promise<string> {
  const relativo = `${condominioId}/${randomUUID()}.${tipo.extensao}`;
  const destino = caminhoAbsoluto(arquivosDir, relativo);
  await mkdir(join(arquivosDir, condominioId), { recursive: true, mode: 0o750 });
  await writeFile(destino, conteudo, { flag: 'wx', mode: 0o640 });
  return relativo;
}

const RE_CAMINHO = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg|webp|pdf|xlsx|csv|ofx|zip)$/;

/** Caminho absoluto de um arquivo gravado pela API; recusa qualquer coisa fora do padrão. */
export function caminhoAbsoluto(arquivosDir: string, relativo: string): string {
  if (!RE_CAMINHO.test(relativo)) throw new Error('caminho de arquivo inválido');
  const raiz = resolve(arquivosDir);
  const alvo = resolve(raiz, relativo);
  if (!alvo.startsWith(raiz + sep)) throw new Error('caminho de arquivo inválido');
  return alvo;
}

/** Papéis que leem os arquivos do condomínio, menos os de `arquivosRestritos.ts`. */
export const PAPEIS_LEEM_ARQUIVOS: readonly PapelCondominio[] = [
  'sindico',
  'subsindico',
  'conselheiro',
  'administrativo',
  'contador',
];

/** `Content-Disposition` com nome ASCII de reserva e o nome UTF-8 (RFC 6266/5987). */
export function contentDisposition(nome: string, emLinha: boolean): string {
  const reserva = nome.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const codificado = encodeURIComponent(nome).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${emLinha ? 'inline' : 'attachment'}; filename="${reserva}"; filename*=UTF-8''${codificado}`;
}

export function tipoPorMime(mime: string): TipoArquivo | null {
  return Object.values(TIPOS_ARQUIVO).find((t) => t.mime === mime) ?? null;
}
