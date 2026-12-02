import { afterEach, describe, expect, it, vi } from 'vitest';
import { iniciarApp, lerQrNativo } from './nativo';

const comPlugins = (plugins: object) => {
  (window as { Capacitor?: unknown }).Capacitor = { Plugins: plugins };
};

describe('nativo', () => {
  afterEach(() => {
    delete (window as { Capacitor?: unknown }).Capacitor;
  });

  it('esconde a splash depois do primeiro quadro', async () => {
    const hide = vi.fn().mockResolvedValue(undefined);
    comPlugins({ SplashScreen: { hide } });
    iniciarApp();
    await vi.waitFor(() => expect(hide).toHaveBeenCalledWith({ fadeOutDuration: 200 }));
  });

  it('lê só QR e devolve o texto sem espaços', async () => {
    const scanBarcode = vi.fn().mockResolvedValue({ ScanResult: ' abc \n' });
    comPlugins({ CapacitorBarcodeScanner: { scanBarcode } });
    expect(await lerQrNativo()).toBe('abc');
    expect(scanBarcode.mock.calls[0]![0]).toMatchObject({ hint: 0, cameraDirection: 1 });
  });

  it('cancelar devolve null; outro erro e plugin ausente falham', async () => {
    const scanBarcode = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'OS-PLUG-BARC-0006' }))
      .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'OS-PLUG-BARC-0007' }));
    comPlugins({ CapacitorBarcodeScanner: { scanBarcode } });
    expect(await lerQrNativo()).toBeNull();
    await expect(lerQrNativo()).rejects.toThrow();
    comPlugins({});
    await expect(lerQrNativo()).rejects.toThrow('indisponível');
  });
});
