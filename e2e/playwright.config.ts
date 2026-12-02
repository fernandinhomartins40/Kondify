/**
 * Playwright do Kondify (como no Fuse Aprova, D11). Sobe:
 * 1. a API real com PGlite novo em memória e seed (servidor.ts, porta 3100);
 * 2. a PWA de produção (vite build + vite preview, porta 4173) com proxy de /api para a API.
 *
 *   pnpm e2e                 (na raiz)
 *   E2E_SEM_BUILD=1 pnpm e2e (reaproveita apps/web/dist)
 *
 * Testes: fumaça, e-mails e os fluxos do PRD §19 (assembleia em tempo real, ciclo financeiro com o
 * adaptador `simulado` e o morador sem acesso à dívida alheia). O servidor de teste roda também o
 * worker e tem relógio ajustável (servidor.ts); os arquivos rodam em ordem, num worker só.
 */
import { defineConfig, devices } from '@playwright/test';

const API = 'http://127.0.0.1:3100';
const WEB = 'http://localhost:4173';
const build = process.env.E2E_SEM_BUILD ? '' : 'pnpm --filter @kondify/web build && ';

export default defineConfig({
  testDir: './testes',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 90_000,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: WEB,
    viewport: { width: 390, height: 844 },
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Navegador já instalado na máquina (fora do CI), se indicado.
    ...(process.env.E2E_CHROMIUM
      ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM } }
      : {}),
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'pnpm servidor',
      url: `${API}/api/saude`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: 'pipe',
    },
    {
      command: `${build}pnpm --filter @kondify/web exec vite preview --port 4173 --strictPort --host localhost`,
      url: WEB,
      reuseExistingServer: false,
      timeout: 300_000,
      env: { API_URL: API },
    },
  ],
});
