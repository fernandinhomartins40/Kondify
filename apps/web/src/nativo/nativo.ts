/**
 * Recursos do app nativo (Capacitor), carregados só no build `app` (import dinâmico atrás de
 * `EH_APP`). Como em `arquivos.ts`, os plugins instalados em apps/mobile são chamados por
 * `Capacitor.Plugins`, que o próprio Capacitor injeta na página: nada dele entra no bundle.
 */

interface PluginsNativos {
  SplashScreen?: { hide(o: { fadeOutDuration: number }): Promise<void> };
  /** @capacitor/barcode-scanner (D52). Os números seguem os enums do plugin. */
  CapacitorBarcodeScanner?: {
    scanBarcode(o: {
      hint: number;
      scanInstructions: string;
      scanButton: boolean;
      scanText: string;
      cameraDirection: number;
      scanOrientation: number;
      cancelButtonAccessibilityLabel: string;
    }): Promise<{ ScanResult: string }>;
  };
}

const plugins = () => window.Capacitor?.Plugins as PluginsNativos | undefined;

/** A splash (launchAutoHide: false) some quando o React já pintou a 1ª tela. */
export function iniciarApp(): void {
  requestAnimationFrame(
    () =>
      void plugins()
        ?.SplashScreen?.hide({ fadeOutDuration: 200 })
        .catch(() => undefined),
  );
}

/** Código do plugin quando a pessoa fecha o leitor sem ler (igual no Android e no iOS). */
const CANCELADO = 'OS-PLUG-BARC-0006';

/**
 * Abre o leitor de QR do sistema (tela cheia do plugin, que pede a permissão da câmera).
 * Devolve o texto lido ou `null` se a pessoa cancelou; falha se a câmera não pôde ser usada.
 */
export async function lerQrNativo(): Promise<string | null> {
  const leitor = plugins()?.CapacitorBarcodeScanner;
  if (!leitor) throw new Error('Leitor de QR indisponível.');
  try {
    const { ScanResult } = await leitor.scanBarcode({
      hint: 0, // QR_CODE
      scanInstructions: 'Aponte a câmera para o QR do convite.',
      scanButton: false,
      scanText: ' ',
      cameraDirection: 1, // traseira
      scanOrientation: 3, // acompanha o aparelho
      cancelButtonAccessibilityLabel: 'Fechar a câmera',
    });
    return ScanResult.trim() || null;
  } catch (e) {
    if ((e as { code?: string }).code === CANCELADO) return null;
    throw e;
  }
}
