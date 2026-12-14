/* =================================================================
   GestiStock — Service Worker
   Coquille de l'application hors ligne + démarrage rapide.
   Les appels /api/* ne sont JAMAIS mis en cache (données en direct).
   ================================================================= */
const VERSION = 'gestistock-v1.9.4';
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/manifest.webmanifest',
  '/js/app.js',
  '/js/api.js',
  '/js/ui.js',
  '/js/storage.js',
  '/js/views/auth.js',
  '/js/views/dashboard.js',
  '/js/views/live.js',
  '/js/views/pos.js',
  '/js/views/products.js',
  '/js/views/sales.js',
  '/js/views/notifications.js',
  '/js/views/clients.js',
  '/js/views/purchases.js',
  '/js/views/transfers.js',
  '/js/views/reports.js',
  '/js/views/settings.js',
  '/js/views/ai.js',
  '/js/views/security.js',
  '/js/views/support.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/js/offline.js',
  '/js/views/finance.js',
  '/js/views/cash.js',
  '/js/views/loyalty.js',
  '/js/views/stockcount.js',
  '/js/views/promotions.js',
  '/js/views/expenses.js',
  '/js/views/accounting.js',
  '/js/views/team.js',
  '/js/views/live.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  // Jamais de cache pour l'API ni pour le flux temps réel
  if (url.pathname.startsWith('/api/')) return;

  // Le portail administrateur du support (page et ressources) ne doit jamais être mis en cache.
  if (url.pathname.startsWith('/support-admin')) {
    if (request.mode === 'navigate') event.respondWith(fetch(request));
    return;
  }

  // Navigation : réseau d'abord, sinon la coquille (fonctionne hors ligne)
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('/index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('/index.html').then((r) => r || caches.match('/'))),
    );
    return;
  }

  // Ressources : cache d'abord (rapide), mise à jour en arrière-plan
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    }),
  );
});

/* Notification locale quand une alerte arrive et que l'app est en arrière-plan */
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'notify' && self.registration.showNotification) {
    self.registration.showNotification(data.title || 'GestiStock', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data.tag || 'gestistock',
      data: { url: data.url || '/' },
    });
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((list) => {
      for (const c of list) {
        if (c.url.includes(self.location.origin)) return c.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
