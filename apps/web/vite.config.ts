import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';
import { condicoesCliente, condicoesServidor } from '../../vitest.shared';

/**
 * PWA do Kondify (gestão, morador, portaria, prestador, /super e landing). Modos:
 * - `vite` (dev): proxy de /api para a API (API_URL, padrão http://localhost:3000).
 * - `vite build --mode app` (build:app): app nativo (apps/mobile, Capacitor) em `dist-app/`,
 *   sem service worker e SEM cadastro de condomínio, assinatura do SaaS, /super e marketing
 *   (regras das lojas, PRD §5). `scripts/verificar-bundle-app.mjs` falha se aparecerem.
 *   A API fica em VITE_API_URL (padrão https://www.kondify.com.br).
 */
export default defineConfig(({ mode }) => {
  const app = mode === 'app';
  return {
    define: { __APP_NATIVO__: JSON.stringify(app) },
    resolve: {
      conditions: condicoesCliente,
      // App nativo: as rotas e destinos só do site viram stubs (não entram no bundle das lojas).
      alias: app
        ? [
            {
              find: /^(.*)\/soweb\/rotas$/,
              replacement: fileURLToPath(new URL('./src/soweb/rotas.app.tsx', import.meta.url)),
            },
            {
              find: /^(.*)\/soweb\/destinos$/,
              replacement: fileURLToPath(new URL('./src/soweb/destinos.app.tsx', import.meta.url)),
            },
          ]
        : [],
    },
    ssr: { resolve: { conditions: condicoesServidor, externalConditions: ['@kondify/source'] } },
    plugins: [
      react(),
      app
        ? null
        : VitePWA({
            // Registro por arquivo externo (registerSW.js): nada de script inline (CSP 'self').
            injectRegister: 'script',
            registerType: 'autoUpdate',
            includeAssets: ['icons/favicon-32.png', 'icons/apple-touch-icon-180.png'],
            manifest: {
              name: 'Kondify',
              short_name: 'Kondify',
              description:
                'Seu condomínio sem administradora: gestão completa e transparência em tempo real.',
              lang: 'pt-BR',
              start_url: '/m',
              scope: '/',
              display: 'standalone',
              orientation: 'portrait',
              theme_color: '#173F46',
              background_color: '#F4F7F6',
              icons: [
                { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                {
                  src: '/icons/maskable-512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            },
            workbox: {
              globPatterns: ['**/*.{js,css,html,woff2,webp,png,svg}'],
              navigateFallback: '/index.html',
              // API nunca vem do cache do SW; /super sempre da rede.
              navigateFallbackDenylist: [/^\/api\//, /^\/super(\/|$)/],
              cleanupOutdatedCaches: true,
              // Eventos de push. Fica fora do precache: o navegador busca a versão nova com o sw.js.
              importScripts: ['/sw-push.js'],
              globIgnores: ['**/node_modules/**/*', 'sw-push.js', 'emails/**'],
            },
            devOptions: { enabled: false },
          }),
    ],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: process.env.API_URL ?? 'http://localhost:3000', changeOrigin: true },
      },
    },
    build: {
      outDir: app ? 'dist-app' : 'dist',
      target: 'es2020',
      sourcemap: false,
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 400,
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            query: ['@tanstack/react-query'],
          },
        },
      },
    },
  };
});
