/* AppFácil Livros — service worker do PWA.
   Estratégia segura:
   - Nunca cacheia /api/, Supabase, InfinitePay nem requisições que não sejam GET.
   - Navegação: rede primeiro (site sempre atual), cache como reserva offline.
   - JS/CSS com hash do Vite: cache primeiro (são imutáveis).
   - Capas/imagens: cache primeiro com atualização em segundo plano.
   Atualização: nova versão fica "waiting"; a página avisa e, ao confirmar,
   manda SKIP_WAITING e recarrega uma vez. */
const VERSION = 'appfacil-livros-pwa-v3';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const IMAGE_CACHE = `${VERSION}-images`;
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/logo-appfacil-livros.png',
  '/logo-appfacil-livros-clara.png',
  '/capa-fallback.jpg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const isPrivateOrApi = (url) =>
  url.pathname.startsWith('/api/') ||
  url.hostname.endsWith('.supabase.co') ||
  url.hostname.includes('infinitepay') ||
  url.hostname.includes('mercadopago');

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put('/index.html', response.clone());
    return response;
  } catch {
    return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === 'opaque')) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (isPrivateOrApi(url)) return; // pagamento/dados: sempre rede, sem cache
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.pathname.startsWith('/capas/') || /\.(?:png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(request, IMAGE_CACHE));
    return;
  }
  if (url.pathname.startsWith('/assets/') || /\.(?:js|css|woff2?)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
  }
});

// Lembrete de leitura (Web Push opt-in): abre direto no livro, onde parou.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() }; }
  const title = data.title || 'Seu livro está te esperando 📖';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || 'Continue de onde parou na sua biblioteca.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'lembrete-leitura',
    renotify: false,
    data: { url: data.url || '/minha-biblioteca' },
    actions: [{ action: 'ler', title: 'Continuar lendo' }, { action: 'depois', title: 'Depois' }],
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'depois') return;
  const url = event.notification.data?.url || '/minha-biblioteca';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const client of list) {
      if ('focus' in client) { client.navigate?.(url); return client.focus(); }
    }
    return clients.openWindow(url);
  }));
});
