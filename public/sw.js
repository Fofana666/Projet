/* =================================================================
   GestiStock — Service Worker
   Coquille hors ligne seulement ; jamais d'API, de reçu public ni de démo.
   ================================================================= */
const VERSION = 'gestistock-v1.13.0';
const CACHE_PREFIX = 'gestistock-v';
const SHELL = [
  '/', '/index.html', '/styles.css', '/manifest.webmanifest',
  '/js/app.js', '/js/api.js', '/js/ui.js', '/js/storage.js', '/js/activities.js',
  '/js/version.js', '/js/updates.js', '/js/offline.js', '/js/support-access.js',
  '/js/views/auth.js', '/js/views/dashboard.js', '/js/views/live.js', '/js/views/pos.js',
  '/js/views/products.js', '/js/views/sales.js', '/js/views/notifications.js',
  '/js/views/clients.js', '/js/views/purchases.js', '/js/views/transfers.js',
  '/js/views/reports.js', '/js/views/settings.js', '/js/views/ai.js', '/js/views/security.js',
  '/js/views/developer.js', '/js/views/finance.js', '/js/views/cash.js', '/js/views/loyalty.js',
  '/js/views/stockcount.js', '/js/views/promotions.js', '/js/views/expenses.js',
  '/js/views/accounting.js', '/js/views/team.js', '/js/views/shop.js', '/js/views/pressing.js',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png',
];

function shellCache() { return caches.open(VERSION); }
function match(cache, key) { return cache.match(key, { ignoreVary: true, ignoreSearch: true }); }
function isShellNavigation(path) { return path === '/' || path === '/index.html'; }
function isPrivateNavigation(url) {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return ['/developpeur', '/developpeur/autorisation', '/developer', '/developer/authorize'].includes(path)
    || (isShellNavigation(path) && ['1', 'owner'].includes(url.searchParams.get('support')));
}
function isAppAsset(path) {
  return path === '/styles.css' || path === '/manifest.webmanifest' || path.startsWith('/js/') || path.startsWith('/icons/');
}
function save(cache, key, response) {
  if (response.ok) return cache.put(key, response.clone()).catch(() => {});
  return Promise.resolve();
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await shellCache();
    // Atomicité : si un fichier essentiel manque, l'ancien worker reste actif.
    await cache.addAll(SHELL.map((path) => new Request(new URL(path, self.location.origin).href, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys().catch(() => []);
    await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== VERSION)
      .map((key) => caches.delete(key).catch(() => false)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname.startsWith('/r/') || url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    const privatePortal = isPrivateNavigation(url);
    if (!isShellNavigation(url.pathname) && !privatePortal) return;
    event.respondWith((async () => {
      const cache = await shellCache();
      try {
        const response = await fetch(request, { cache: 'no-cache' });
        if (response.ok) {
          if (!privatePortal) await save(cache, '/index.html', response);
          return response;
        }
        return (await match(cache, '/index.html')) || (await match(cache, '/')) || response;
      } catch {
        return (await match(cache, '/index.html')) || (await match(cache, '/')) || Response.error();
      }
    })());
    return;
  }

  if (!isAppAsset(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await shellCache();
    if (url.pathname.startsWith('/icons/')) {
      const cached = await match(cache, request);
      if (cached) return cached;
    }
    try {
      const response = await fetch(request, { cache: 'no-cache' });
      if (response.ok) {
        await save(cache, request, response);
        return response;
      }
      return (await match(cache, request)) || response;
    } catch {
      return (await match(cache, request)) || Response.error();
    }
  })());
});

/* Notification locale quand une alerte arrive et que l'app est en arrière-plan. */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'GET_VERSION') event.source?.postMessage?.({ type: 'GESTISTOCK_VERSION', version: VERSION });
  if (data.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
  if (data.type === 'notify' && self.registration.showNotification) {
    self.registration.showNotification(data.title || 'GestiStock', {
      body: data.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
      tag: data.tag || 'gestistock', data: { url: data.url || '/' },
    });
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/';
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const client of list) {
      if (client.url.includes(self.location.origin)) return client.focus();
    }
    return self.clients.openWindow(target);
  }));
});
