/** Peças da exportação ao contador (PRD §7.11): CSV seguro para planilha e ZIP em disco. */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { crc32 } from 'node:zlib';
import { caminhoAbsoluto, type TipoArquivo } from './arquivos.js';

export const TIPO_ZIP: TipoArquivo = {
  mime: 'application/zip',
  extensao: 'zip',
  limite: 0,
  emLinha: false,
};

/** Um texto que começa como fórmula ganha um apóstrofo, para a planilha não executar. */
export function celulaCsv(texto: string): string {
  const seguro = /^[\s\0]*[=+\-@]/.test(texto) || /^[\t\r\n]/.test(texto) ? `'${texto}` : texto;
  return `"${seguro.replace(/"/g, '""')}"`;
}

/** "1234,56" ou "-1234,56" (número gerado aqui, nunca texto do usuário). */
export function valorCsv(centavos: number): string {
  const abs = String(Math.abs(centavos)).padStart(3, '0');
  return `${centavos < 0 ? '-' : ''}${abs.slice(0, -2)},${abs.slice(-2)}`;
}

export interface EntradaZip {
  nome: string;
  conteudo: Buffer | { caminho: string };
}

/**
 * Grava um ZIP sem compressão (notas já são PDF ou imagem) lendo um arquivo por vez, para não
 * ocupar a memória da VPS. Sem ZIP64: quem chama limita a quantidade e o tamanho.
 */
export async function gravarZip(
  arquivosDir: string,
  condominioId: string,
  entradas: EntradaZip[],
): Promise<{ caminho: string; tamanho: number; sha256: string }> {
  const caminho = `${condominioId}/${randomUUID()}.zip`;
  const destino = caminhoAbsoluto(arquivosDir, caminho);
  await mkdir(dirname(destino), { recursive: true, mode: 0o750 });
  const saida = await open(destino, 'wx', 0o640);
  const hash = createHash('sha256');
  let posicao = 0;
  const escrever = async (b: Buffer) => {
    await saida.writeFile(b);
    hash.update(b);
    posicao += b.length;
  };
  try {
    const diretorio: Buffer[] = [];
    for (const e of entradas) {
      const dados = Buffer.isBuffer(e.conteudo)
        ? e.conteudo
        : await readFile(caminhoAbsoluto(arquivosDir, e.conteudo.caminho));
      const nome = Buffer.from(e.nome, 'utf8');
      // Campos comuns aos dois cabeçalhos: versão, nome em UTF-8, sem compressão, data fixa.
      const comum = Buffer.alloc(26);
      comum.writeUInt16LE(20, 0);
      comum.writeUInt16LE(0x0800, 2);
      comum.writeUInt16LE(0x21, 8);
      comum.writeUInt32LE(crc32(dados), 10);
      comum.writeUInt32LE(dados.length, 14);
      comum.writeUInt32LE(dados.length, 18);
      comum.writeUInt16LE(nome.length, 22);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(20, 4);
      comum.copy(central, 6);
      central.writeUInt32LE(posicao, 42);
      diretorio.push(central, nome);
      await escrever(Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), comum, nome]));
      await escrever(dados);
    }
    const inicio = posicao;
    await escrever(Buffer.concat(diretorio));
    const fim = Buffer.alloc(22);
    fim.writeUInt32LE(0x06054b50, 0);
    fim.writeUInt16LE(entradas.length, 8);
    fim.writeUInt16LE(entradas.length, 10);
    fim.writeUInt32LE(posicao - inicio, 12);
    fim.writeUInt32LE(inicio, 16);
    await escrever(fim);
    await saida.close();
    return { caminho, tamanho: posicao, sha256: hash.digest('hex') };
  } catch (e) {
    await saida.close().catch(() => {});
    await rm(destino, { force: true });
    throw e;
  }
}
