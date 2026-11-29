import type { CapacitorConfig } from '@capacitor/cli';

/**
 * App nativo do Kondify (Android e iOS). O conteúdo é o build `app` do @kondify/web
 * (`apps/web/dist-app`): gestão, conselho, morador e portaria, sem cadastro de condomínio,
 * assinatura do SaaS, /super nem marketing (regras das lojas, PRD §5).
 *
 * A API fica em https://www.kondify.com.br e é chamada pelo HTTP nativo (CapacitorHttp):
 * sem CORS e com o cookie de sessão guardado no armazenamento do sistema (CapacitorCookies).
 */
const config: CapacitorConfig = {
  appId: 'br.com.kondify.app',
  appName: 'Kondify',
  webDir: '../web/dist-app',
  backgroundColor: '#F6F7FB',
  // Logs do bridge (inclusive respostas HTTP) só no build de debug; nunca no da loja.
  loggingBehavior: 'debug',
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: 'never',
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    CapacitorHttp: { enabled: true },
    CapacitorCookies: { enabled: true },
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: false,
      backgroundColor: '#F6F7FB',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    // LIGHT = texto escuro, sobre o fundo claro do app (tokens: --cor-fundo).
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
      backgroundColor: '#F6F7FB',
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_kondify',
      iconColor: '#23336B',
    },
  },
};

export default config;
