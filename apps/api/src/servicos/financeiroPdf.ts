/** PDFs simples do financeiro (pdf-lib, fontes padrão) e a gravação de arquivos gerados. */
import { randomUUID } from 'node:crypto';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { schema, type Transacao } from '@kondify/db';
import {
  TIPOS_ARQUIVO,
  caminhoAbsoluto,
  gravarArquivo,
  nomeSeguro,
  sha256,
  type TipoArquivo,
} from './arquivos.js';

const { arquivos, documentos } = schema;

/** Texto à esquerda e, se houver, valor à direita. Linha vazia = espaço. */
export interface LinhaPdf {
  texto: string;
  valor?: string;
  destaque?: boolean;
}

const A4: [number, number] = [595.28, 841.89];
const MARGEM = 50;

/** As fontes padrão só têm Latin-1: o resto vira "?" em vez de derrubar a geração. */
const latin1 = (t: string) =>
  t
    .normalize('NFC')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

function quebrar(texto: string, fonte: PDFFont, tamanho: number, largura: number): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of latin1(texto).split(' ')) {
    const junto = atual ? `${atual} ${palavra}` : palavra;
    if (fonte.widthOfTextAtSize(junto, tamanho) <= largura) {
      atual = junto;
      continue;
    }
    if (atual) linhas.push(atual);
    atual = '';
    // Uma palavra maior que a linha (Pix copia e cola) é quebrada letra a letra.
    for (const letra of palavra) {
      if (fonte.widthOfTextAtSize(atual + letra, tamanho) > largura) {
        linhas.push(atual);
        atual = '';
      }
      atual += letra;
    }
  }
  return [...linhas, atual];
}

export async function gerarPdf(titulo: string, conteudo: LinhaPdf[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(latin1(titulo));
  pdf.setProducer('Kondify');
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const cor = rgb(0.1, 0.1, 0.1);
  let pagina = pdf.addPage(A4);
  let y = A4[1] - MARGEM;
  const escrever = (l: LinhaPdf, tamanho: number) => {
    const fonte = l.destaque ? negrito : normal;
    const valor = latin1(l.valor ?? '');
    const larguraValor = valor ? fonte.widthOfTextAtSize(valor, tamanho) : 0;
    const largura = A4[0] - 2 * MARGEM - (valor ? larguraValor + 12 : 0);
    quebrar(l.texto, fonte, tamanho, largura).forEach((texto, i) => {
      if (y < MARGEM) {
        pagina = pdf.addPage(A4);
        y = A4[1] - MARGEM;
      }
      pagina.drawText(texto, { x: MARGEM, y, size: tamanho, font: fonte, color: cor });
      if (i === 0 && valor)
        pagina.drawText(valor, {
          x: A4[0] - MARGEM - larguraValor,
          y,
          size: tamanho,
          font: fonte,
          color: cor,
        });
      y -= tamanho * 1.5;
    });
  };
  escrever({ texto: titulo, destaque: true }, 16);
  y -= 8;
  for (const l of conteudo) escrever(l, 10);
  return Buffer.from(await pdf.save());
}

/** Registra um arquivo gerado pelo sistema. Sem `enviadoPor`: o acesso segue só o papel atual. */
export async function registrarArquivo(
  tx: Transacao,
  condominioId: string,
  a: { caminho: string; nome: string; tipo: TipoArquivo; tamanho: number; sha256: string },
  agora: Date,
): Promise<string> {
  const [linha] = await tx
    .insert(arquivos)
    .values({
      condominioId,
      nomeOriginal: nomeSeguro(a.nome, a.tipo),
      caminho: a.caminho,
      tipoMime: a.tipo.mime,
      tamanho: a.tamanho,
      sha256: a.sha256,
      criadoEm: agora,
    })
    .returning({ id: arquivos.id });
  return linha!.id;
}

export async function guardarArquivo(
  tx: Transacao,
  arquivosDir: string,
  condominioId: string,
  nome: string,
  tipo: TipoArquivo,
  conteudo: Buffer,
  agora: Date,
): Promise<string> {
  const caminho = await gravarArquivo(arquivosDir, condominioId, conteudo, tipo);
  return registrarArquivo(
    tx,
    condominioId,
    { caminho, nome, tipo, tamanho: conteudo.length, sha256: sha256(conteudo) },
    agora,
  );
}

type NovoDocumento = Pick<
  typeof documentos.$inferInsert,
  'titulo' | 'pasta' | 'visibilidade' | 'versao' | 'versaoDe' | 'criadoPor'
>;

/** Grava o PDF e cria o documento correspondente. */
export async function criarDocumentoPdf(
  tx: Transacao,
  arquivosDir: string,
  condominioId: string,
  dados: NovoDocumento,
  pdf: Buffer,
  agora: Date,
): Promise<string> {
  const arquivoId = await guardarArquivo(
    tx,
    arquivosDir,
    condominioId,
    `${dados.titulo}.pdf`,
    TIPOS_ARQUIVO.pdf,
    pdf,
    agora,
  );
  const [d] = await tx
    .insert(documentos)
    .values({ ...dados, condominioId, arquivoId, hashSha256: sha256(pdf), criadoEm: agora })
    .returning({ id: documentos.id });
  return d!.id;
}

/**
 * PDF recriável, com o nome tirado do conteúdo: baixar de novo reaproveita o arquivo em vez de
 * encher o disco. Devolve o caminho relativo.
 */
export async function pdfEmCache(
  arquivosDir: string,
  condominioId: string,
  titulo: string,
  conteudo: LinhaPdf[],
): Promise<string> {
  const h = sha256(Buffer.from(JSON.stringify([titulo, conteudo])));
  const nome = [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)];
  const caminho = `${condominioId}/${nome.join('-')}.pdf`;
  const destino = caminhoAbsoluto(arquivosDir, caminho);
  if (await stat(destino).catch(() => null)) return caminho;
  await mkdir(dirname(destino), { recursive: true, mode: 0o750 });
  const temporario = `${destino}.${randomUUID()}.tmp`;
  await writeFile(temporario, await gerarPdf(titulo, conteudo), { flag: 'wx', mode: 0o640 });
  await rename(temporario, destino);
  return caminho;
}
