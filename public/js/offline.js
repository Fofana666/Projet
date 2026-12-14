/* =================================================================
   Ventes hors connexion
   -----------------------------------------------------------------
   Le serveur n'est pas joignable ? La vente est enregistrée sur
   l'appareil (file d'attente) et repart automatiquement dès que la
   boutique retrouve le réseau. Chaque vente porte une clé unique :
   même si elle est renvoyée 3 fois, elle n'est comptée qu'une fois.
   ================================================================= */
import { api, state } from './api.js';

const QUEUE_KEY = 'gestistock.offline_sales';
const CACHE_PRODUCTS = 'gestistock.cache_products';
const CACHE_CLIENTS = 'gestistock.cache_clients';
const scopeKey = (key) => state.store ? `${key}:${state.store}` : '';
const belongsToUser = (entry) => (!entry.storeId || entry.storeId === state.store) && (!entry.userId || entry.userId === state.user?.id);

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ }
}

export const offline = {
  /** Une panne réseau (et non un refus du serveur) ? */
  isNetworkError(err) {
    if (!err) return false;
    if (err.name === 'AbortError') return false;
    return err instanceof TypeError || err.status === 0 || /fetch|network|réseau/i.test(err.message || '');
  },

  list() { return read(QUEUE_KEY, []); },
  count() { return state.user ? this.list().filter(belongsToUser).length : 0; },

  /** Mémorise la vente localement (retourne son reçu local). */
  enqueue(payload) {
    const queue = this.list();
    const key = payload.idempotencyKey;
    const sale = {
      id: `local_${key}`,
      storeId: state.store || '',
      number: `HORS-LIGNE-${queue.length + 1}`,
      items: payload.items.map((i) => ({ ...i, lineTotal: Math.round(i.qty * i.price) })),
      subtotal: Math.round(payload.items.reduce((s, i) => s + i.qty * i.price, 0)),
      discount: Number(payload.discount || 0),
      total: payload.total,
      paid: payload.paid,
      change: Math.max(0, Number(payload.cashReceived ?? payload.paid ?? 0) - payload.total),
      ...(payload.cashReceived !== undefined ? { cashReceived: payload.cashReceived } : {}),
      paymentMethod: payload.paymentMethod,
      clientName: payload.clientName || '',
      cashierName: payload.cashierName || '',
      createdAt: new Date().toISOString(),
      pending: true,
    };
    queue.push({ ...payload, storeId: state.store || '', userId: state.user?.id || '', queuedAt: sale.createdAt, local: sale });
    write(QUEUE_KEY, queue);
    window.dispatchEvent(new CustomEvent('gestistock:offline'));
    return sale;
  },

  /** Envoie les ventes en attente. Retourne le nombre synchronisé. */
  async flush() {
    if (state.user?.role === 'developer' || !navigator.onLine) return 0;
    const queue = this.list();
    if (!queue.length) return 0;
    const remaining = [];
    let sent = 0;
    for (const entry of queue) {
      if (!belongsToUser(entry)) { remaining.push(entry); continue; }
      try {
        await api.post('/api/sales', {
          items: entry.items,
          discount: entry.discount,
          paymentMethod: entry.paymentMethod,
          paid: entry.paid,
          cashReceived: entry.cashReceived,
          clientId: entry.clientId,
          redeemPoints: entry.redeemPoints,
          idempotencyKey: entry.idempotencyKey,
          offline: true,
          clientCreatedAt: entry.queuedAt,
        });
        sent += 1;
      } catch (err) {
        /* Refus définitif (stock, code…) : on garde la vente pour examen.
           Panne réseau : on s'arrête et on réessaiera plus tard. */
        if (this.isNetworkError(err)) {
          remaining.push(entry, ...queue.slice(queue.indexOf(entry) + 1));
          break;
        }
        remaining.push({ ...entry, error: err.message });
      }
    }
    write(QUEUE_KEY, remaining);
    window.dispatchEvent(new CustomEvent('gestistock:offline'));
    return sent;
  },

  /** Garde une copie du catalogue pour vendre sans réseau. */
  cacheCatalog(products, clients) {
    if (Array.isArray(products) && scopeKey(CACHE_PRODUCTS)) write(scopeKey(CACHE_PRODUCTS), products);
    if (Array.isArray(clients) && scopeKey(CACHE_CLIENTS)) write(scopeKey(CACHE_CLIENTS), clients);
  },
  cachedProducts() { return scopeKey(CACHE_PRODUCTS) ? read(scopeKey(CACHE_PRODUCTS), []) : []; },
  cachedClients() { return scopeKey(CACHE_CLIENTS) ? read(scopeKey(CACHE_CLIENTS), []) : []; },

  clear() { write(QUEUE_KEY, state.user ? this.list().filter((entry) => !belongsToUser(entry)) : []); },
};

/* Synchronisation automatique : au retour du réseau, au démarrage, et
   toutes les 45 secondes tant qu'il reste des ventes en attente. */
let timer = null;
export function startOfflineSync(onSynced) {
  const run = async () => {
    if (!state.user || state.user.role === 'developer') return;
    const n = await offline.flush();
    if (n && onSynced) onSynced(n);
  };
  window.addEventListener('online', run);
  window.addEventListener('load', run);
  if (timer) clearInterval(timer);
  timer = setInterval(() => { if (offline.count()) run(); }, 45000);
  setTimeout(run, 1500);
}
