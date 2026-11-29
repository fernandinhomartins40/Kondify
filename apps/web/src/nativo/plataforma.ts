/**
 * Alvo do build (como no Fuse Aprova). `vite build --mode app` gera o conteúdo do app nativo
 * (apps/mobile, Capacitor); o resto é o site/PWA. Constante em tempo de build: o código de um
 * alvo some do bundle do outro.
 *
 * No app, o `fetch` vai pelo HTTP nativo do Capacitor (`CapacitorHttp`/`CapacitorCookies` em
 * apps/mobile/capacitor.config.ts): sem CORS e com o cookie de sessão no armazenamento do
 * sistema. Nenhum plugin Capacitor é importado aqui.
 */
export const EH_APP: boolean = __APP_NATIVO__;

/** Disparado no botão voltar do Android. Um diálogo aberto cancela o evento e fecha. */
export const EVENTO_VOLTAR = 'kondify:voltar';

/** Origem da API: vazia no site (mesmo domínio); absoluta no app (os arquivos estão no aparelho). */
export const ORIGEM_API: string = EH_APP
  ? ((import.meta.env.VITE_API_URL as string | undefined) ?? 'https://www.kondify.com.br').replace(
      /\/$/,
      '',
    )
  : '';

/** URL de um caminho da API (`/api/...`). */
export function urlDoServidor(caminho: string): string {
  return caminho.startsWith('/') ? `${ORIGEM_API}${caminho}` : caminho;
}
