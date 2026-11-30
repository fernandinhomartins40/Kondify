/**
 * Arquivos no site e no app nativo. Os plugins são simulados: nada aqui foi testado num aparelho.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compartilharArquivo, limparArquivos, nomeSeguro, salvarArquivo } from './arquivos';

const plataforma = vi.hoisted(() => ({ app: false }));
vi.mock('./plataforma', async (original) => ({
  ...(await original<object>()),
  get EH_APP() {
    return plataforma.app;
  },
}));

const pdf = new Blob(['abc'], { type: 'application/pdf' });

beforeEach(() => {
  plataforma.app = false;
});
afterEach(() => {
  delete window.Capacitor;
  for (const p of ['canShare', 'share']) Reflect.deleteProperty(navigator, p);
});

it('o nome não sai da pasta e ganha a extensão do tipo', () => {
  expect(nomeSeguro('../../etc/x.pdf')).not.toMatch(/[/\\]|^\./);
  expect(nomeSeguro('..\\a:b*c.pdf')).not.toMatch(/[/\\:*]|^\./);
  expect(nomeSeguro('Ata de março.pdf')).toBe('Ata de março.pdf');
  expect(nomeSeguro('nota-2026-11-05', 'image/jpeg')).toBe('nota-2026-11-05.jpg');
  expect(nomeSeguro('', 'application/json; charset=utf-8')).toBe('arquivo.json');
  expect(nomeSeguro('a'.repeat(500) + '.pdf').length).toBeLessThan(100);
});

describe('no site', () => {
  function semDownload() {
    const criar = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: criar, revokeObjectURL: vi.fn() }));
    const clicar = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    return { criar, clicar };
  }

  it('baixa o arquivo e ignora os plugins do app', async () => {
    const { criar, clicar } = semDownload();
    const writeFile = vi.fn();
    window.Capacitor = { Plugins: { Filesystem: { writeFile, rmdir: vi.fn() } } };
    await salvarArquivo(pdf, 'ata.pdf');
    expect(criar).toHaveBeenCalledWith(pdf);
    expect((clicar.mock.contexts[0] as HTMLAnchorElement).download).toBe('ata.pdf');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('compartilha se o navegador permitir; se a pessoa cancelar, não baixa', async () => {
    const { criar } = semDownload();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { canShare: () => true, share });
    await compartilharArquivo(pdf, 'convite.pdf');
    expect(share.mock.calls[0]![0].files[0].name).toBe('convite.pdf');
    share.mockRejectedValueOnce(new DOMException('x', 'AbortError'));
    await compartilharArquivo(pdf, 'convite.pdf');
    expect(criar).not.toHaveBeenCalled();
    share.mockRejectedValueOnce(new DOMException('x', 'NotAllowedError'));
    await compartilharArquivo(pdf, 'convite.pdf');
    expect(criar).toHaveBeenCalledTimes(1);
  });
});

describe('no app nativo (plugins simulados)', () => {
  function comPlugins() {
    const passos: string[] = [];
    const Filesystem = {
      writeFile: vi.fn(async (o: { path: string }) => {
        passos.push('gravar');
        return { uri: `file:///cache/${o.path}` };
      }),
      rmdir: vi.fn(async () => {
        passos.push('limpar');
      }),
    };
    const Share = {
      share: vi.fn(async () => {
        passos.push('compartilhar');
      }),
    };
    window.Capacitor = { Plugins: { Filesystem, Share } };
    plataforma.app = true;
    return { Filesystem, Share, passos };
  }

  it.each([salvarArquivo, compartilharArquivo])(
    'apaga o anterior, grava no cache e abre o compartilhamento',
    async (funcao) => {
      const { Filesystem, Share, passos } = comPlugins();
      await funcao(pdf, '../ata.pdf');
      expect(passos).toEqual(['limpar', 'gravar', 'compartilhar']);
      const gravado = Filesystem.writeFile.mock.calls[0]![0];
      expect(gravado).toEqual({
        path: 'compartilhados/_ata.pdf',
        data: btoa('abc'),
        directory: 'CACHE',
        recursive: true,
      });
      expect(Share.share).toHaveBeenCalledWith({
        title: '_ata.pdf',
        files: ['file:///cache/compartilhados/_ata.pdf'],
      });
    },
  );

  it('cancelar não é erro; as outras falhas aparecem', async () => {
    const { Share, Filesystem } = comPlugins();
    Filesystem.rmdir.mockRejectedValue(new Error('Folder does not exist'));
    Share.share.mockRejectedValueOnce(new Error('Share canceled'));
    await expect(salvarArquivo(pdf, 'a.pdf')).resolves.toBeUndefined();
    Share.share.mockRejectedValueOnce(new Error('sem espaço'));
    await expect(salvarArquivo(pdf, 'a.pdf')).rejects.toThrow('sem espaço');
    delete window.Capacitor;
    await expect(salvarArquivo(pdf, 'a.pdf')).rejects.toThrow(/indisponíveis/);
    await expect(limparArquivos()).resolves.toBeUndefined();
  });

  it('ao sair, limpa o cache do app', async () => {
    const { Filesystem } = comPlugins();
    await limparArquivos();
    expect(Filesystem.rmdir).toHaveBeenCalledWith({
      path: 'compartilhados',
      directory: 'CACHE',
      recursive: true,
    });
  });
});
