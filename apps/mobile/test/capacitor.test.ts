import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../capacitor.config.js';

const ler = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('app nativo (plano §1, §6.6)', () => {
  it('identidade Kondify em todas as plataformas', () => {
    expect(config.appId).toBe('br.com.kondify.app');
    expect(config.appName).toBe('Kondify');
    expect(config.webDir).toBe('../web/dist-app');
    expect(ler('android/app/build.gradle')).toContain('applicationId "br.com.kondify.app"');
    expect(ler('ios/App/App.xcodeproj/project.pbxproj')).toContain(
      'PRODUCT_BUNDLE_IDENTIFIER = br.com.kondify.app;',
    );
  });

  it('HTTP e cookies nativos ligados; depuração da WebView desligada', () => {
    expect(config.plugins?.CapacitorHttp).toEqual({ enabled: true });
    expect(config.plugins?.CapacitorCookies).toEqual({ enabled: true });
    expect(config.android?.webContentsDebuggingEnabled).toBe(false);
    expect(config.android?.allowMixedContent).toBe(false);
  });
});
