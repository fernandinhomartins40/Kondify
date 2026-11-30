/**
 * Salvar e compartilhar arquivos. No site, o navegador baixa. No app nativo, que não tem pasta de
 * downloads, o arquivo vai para o cache do app e o sistema abre o compartilhamento (salvar, enviar).
 *
 * O app usa os plugins já instalados em apps/mobile (Filesystem e Share) por `Capacitor.Plugins`,
 * que o próprio Capacitor injeta na página: nada dele entra no bundle.
 */
import { EH_APP } from './plataforma';

interface PluginsDoApp {
  Filesystem?: {
    writeFile(o: {
      path: string;
      data: string;
      directory: 'CACHE';
      recursive: boolean;
    }): Promise<{ uri: string }>;
    rmdir(o: { path: string; directory: 'CACHE'; recursive: boolean }): Promise<void>;
  };
  Share?: { share(o: { title: string; files: string[] }): Promise<unknown> };
}

declare global {
  interface Window {
    Capacitor?: { Plugins?: PluginsDoApp };
  }
}

const PASTA = 'compartilhados';
const EXTENSOES: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/json': 'json',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/** O nome pode vir de outra pessoa: sem pastas nem caracteres especiais. */
export function nomeSeguro(nome: string, tipo = ''): string {
  const limpo = nome.replace(/[^\p{L}\p{N} ._-]+/gu, '_').replace(/^[. ]+/, '');
  const ponto = limpo.lastIndexOf('.');
  const extensao = ponto > 0 ? limpo.slice(ponto + 1) : (EXTENSOES[tipo.split(';')[0]!] ?? '');
  const base = (ponto > 0 ? limpo.slice(0, ponto) : limpo).slice(0, 80) || 'arquivo';
  return extensao ? `${base}.${extensao.slice(0, 10)}` : base;
}

const emBase64 = (blob: Blob) =>
  new Promise<string>((resolver, recusar) => {
    const leitor = new FileReader();
    leitor.onerror = () => recusar(new Error('Não foi possível ler o arquivo.'));
    leitor.onload = () => resolver(String(leitor.result).split(',')[1] ?? '');
    leitor.readAsDataURL(blob);
  });

/** Apaga os arquivos privados do cache do app. Ao sair da conta e antes de cada novo arquivo. */
export async function limparArquivos(): Promise<void> {
  if (!EH_APP) return;
  try {
    await window.Capacitor?.Plugins?.Filesystem?.rmdir({
      path: PASTA,
      directory: 'CACHE',
      recursive: true,
    });
  } catch {
    /* a pasta ainda não existe */
  }
}

async function compartilharNoApp(blob: Blob, nome: string) {
  const { Filesystem, Share } = window.Capacitor?.Plugins ?? {};
  if (!Filesystem || !Share) throw new Error('Plugins de arquivo indisponíveis.');
  await limparArquivos();
  const { uri } = await Filesystem.writeFile({
    path: `${PASTA}/${nome}`,
    data: await emBase64(blob),
    directory: 'CACHE',
    recursive: true,
  });
  try {
    await Share.share({ title: nome, files: [uri] });
  } catch (e) {
    // Fechar o compartilhamento não é um erro.
    if (!/cancel/i.test((e as Error).message)) throw e;
  }
}

function baixar(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nome;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Baixa (site) ou abre o compartilhamento do sistema (app). */
export async function salvarArquivo(blob: Blob, nome: string): Promise<void> {
  const seguro = nomeSeguro(nome, blob.type);
  if (EH_APP) await compartilharNoApp(blob, seguro);
  else baixar(blob, seguro);
}

/** Abre o compartilhamento; o site que não compartilha arquivos baixa. */
export async function compartilharArquivo(blob: Blob, nome: string): Promise<void> {
  const files = [new File([blob], nomeSeguro(nome, blob.type), { type: blob.type })];
  if (EH_APP || !navigator.canShare?.({ files })) return salvarArquivo(blob, nome);
  try {
    await navigator.share({ files });
  } catch (e) {
    if ((e as Error).name !== 'AbortError') return salvarArquivo(blob, nome);
  }
}
