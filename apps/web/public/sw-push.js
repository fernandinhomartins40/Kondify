/*
 * Web Push no service worker (importado pelo SW que o Workbox gera).
 * Conteúdo enviado pelo worker: { titulo, corpo, url, tag }. O texto já vem neutro de lá.
 * Só abre telas conhecidas da própria origem: qualquer outro endereço vira a tela inicial.
 * Nada aqui usa cache.
 */
/* global self */

const ROTAS_CONHECIDAS = /^\/(inicio|m|portaria|gestao|p)(\/|$)/;

/** Caminho sem query nem âncora. O `URL` resolve `..`, barra invertida e `//` antes do teste. */
function rotaConhecida(url) {
  try {
    const u = new URL(String(url), self.location.origin);
    if (u.origin === self.location.origin && ROTAS_CONHECIDAS.test(u.pathname)) return u.pathname;
  } catch {
    /* endereço inválido */
  }
  return '/inicio';
}

const texto = (valor, padrao, maximo) =>
  typeof valor === 'string' && valor.trim() ? valor.trim().slice(0, maximo) : padrao;

self.addEventListener('push', (evento) => {
  let dados = {};
  try {
    dados = (evento.data && evento.data.json()) || {};
  } catch {
    /* conteúdo inválido: usa o texto padrão (o navegador exige mostrar algo) */
  }
  evento.waitUntil(
    self.registration.showNotification(texto(dados.titulo, 'Kondify', 80), {
      body: texto(dados.corpo, 'Você tem um novo aviso.', 200),
      tag: texto(dados.tag, undefined, 100),
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      lang: 'pt-BR',
      data: { url: rotaConhecida(dados.url) },
    }),
  );
});

self.addEventListener('notificationclick', (evento) => {
  evento.notification.close();
  const url = rotaConhecida(evento.notification.data && evento.notification.data.url);
  evento.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
      const janela = janelas.find((j) => new URL(j.url).origin === self.location.origin);
      if (!janela) return self.clients.openWindow(url);
      // `navigate` falha em janela que este SW não controla: abre outra.
      return janela
        .focus()
        .then((j) => j.navigate(url))
        .catch(() => self.clients.openWindow(url));
    }),
  );
});
