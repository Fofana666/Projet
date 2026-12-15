/* =================================================================
   Client API + état partagé
   ================================================================= */
import { storage } from './storage.js';
import { normalizeActivity } from './activities.js';
import { isSupportToken, supportPortal } from './support-access.js';

const TOKEN_KEY = 'gestistock.token';
const SUPPORT_TOKEN_KEY = 'gestistock.support.token';
const STORE_KEY = 'gestistock.store';

function portal() { return typeof location === 'undefined' ? '' : supportPortal(location); }
function initialToken() {
  const normal = storage.get(TOKEN_KEY) || '';
  const support = storage.get(SUPPORT_TOKEN_KEY) || '';
  if (isSupportToken(normal)) {
    if (!support) storage.set(SUPPORT_TOKEN_KEY, normal);
    storage.remove(TOKEN_KEY);
    return portal() === 'developer' ? (support || normal) : '';
  }
  return portal() === 'developer' ? support : normal;
}

export const state = {
  token: initialToken(),
  user: null,
  stores: [],
  store: portal() === 'developer' ? '' : (storage.get(STORE_KEY) || ''),   // boutique active
  settings: {},
  subscription: null,
  roles: {},
  products: [],
  categories: [],
  clients: [],
  suppliers: [],
  users: [],
  notifications: [],
  unread: 0,
  online: false,
  lastSale: null,
};

export function setStore(id) {
  if (portal() === 'developer') { state.store = ''; return; }
  state.store = id || '';
  if (id) storage.set(STORE_KEY, id);
  else storage.remove(STORE_KEY);
}

export function setToken(token) {
  const key = portal() === 'developer' || isSupportToken(token || state.token) ? SUPPORT_TOKEN_KEY : TOKEN_KEY;
  state.token = token || '';
  if (token) storage.set(key, token);
  else storage.remove(key);
}

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data || {};
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

/* Abonnement requis (402) : prévient l'application pour afficher l'écran
   de paiement sans attendre le prochain rechargement. */
let onSubscriptionBlocked = () => {};
export function setSubscriptionBlockedHandler(fn) { onSubscriptionBlocked = fn; }

async function request(method, path, body, opts = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (state.store) headers['X-Store-Id'] = state.store;
  /* En-têtes ponctuels (ex. session concepteur) fournis par l’appelant */
  if (opts.headers && typeof opts.headers === 'object') {
    for (const [name, value] of Object.entries(opts.headers)) {
      if (value !== undefined && value !== null && value !== '') headers[name] = String(value);
    }
  }
  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (err) {
    throw new ApiError('Impossible de joindre le serveur. Vérifiez votre connexion.', 0);
  }
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && state.token && !['/api/auth/login', '/api/setup', '/api/support/redeem'].includes(path)) onUnauthorized();
    if (res.status === 402 && data?.code?.startsWith('SUBSCRIPTION')) onSubscriptionBlocked(data.subscription || null);
    throw new ApiError(data?.error || `Erreur ${res.status}`, res.status, data);
  }
  return data;
}

export const api = {
  get: (path, opts) => request('GET', path, undefined, opts),
  post: (path, body, opts) => request('POST', path, body ?? {}, opts),
  put: (path, body, opts) => request('PUT', path, body ?? {}, opts),
  patch: (path, body, opts) => request('PATCH', path, body ?? {}, opts),
  del: (path, opts) => request('DELETE', path, opts?.body, opts),
};

/* ------------------------------------------------------------------ */
/*  Chargements partagés                                               */
/* ------------------------------------------------------------------ */
export async function loadSettings() {
  try {
    const data = await api.get('/api/settings');
    state.settings = { ...data, activity: normalizeActivity(data?.activity) };
  } catch { /* le caissier a des droits limités */ }
  return state.settings;
}

export async function loadProducts() {
  try {
    state.products = await api.get('/api/products');
    try { (await import('./offline.js')).offline.cacheCatalog(state.products); } catch { /* cache facultatif */ }
    return state.products;
  } catch (err) {
    /* Hors connexion : on sert le dernier catalogue connu. */
    const { offline } = await import('./offline.js');
    if (offline.isNetworkError(err)) {
      const cached = offline.cachedProducts();
      if (cached.length) { state.products = cached; return cached; }
    }
    throw err;
  }
}

export async function loadCategories() {
  state.categories = await api.get('/api/categories');
  return state.categories;
}

export async function loadClients() {
  try {
    state.clients = await api.get('/api/clients');
    try { (await import('./offline.js')).offline.cacheCatalog(undefined, state.clients); } catch { /* cache facultatif */ }
    return state.clients;
  } catch (err) {
    const { offline } = await import('./offline.js');
    if (offline.isNetworkError(err)) {
      const cached = offline.cachedClients();
      if (cached.length) { state.clients = cached; return cached; }
    }
    throw err;
  }
}

export async function loadSuppliers() {
  state.suppliers = await api.get('/api/suppliers');
  return state.suppliers;
}

export async function loadNotifications() {
  const data = await api.get('/api/notifications?limit=100');
  state.notifications = data.items;
  state.unread = data.unread;
  return data;
}

/* Bascule vers une autre boutique puis recharge les référentiels */
export async function switchStore(id) {
  const data = await api.post(`/api/stores/${encodeURIComponent(id)}/switch`);
  setStore(id);
  if (data?.store) {
    state.stores = state.stores.map((store) => store.id === id ? { ...store, ...data.store } : store);
  }
  state.products = [];
  state.categories = [];
  state.clients = [];
  state.notifications = [];
  await loadSettings();
}

/* Abonnement temps réel */
export function connectEvents({ onNotification, onReady, onStatus } = {}) {
  let es = null;
  let closed = false;
  let retry = 0;

  const connect = () => {
    if (closed) return;
    const url = `/api/events?token=${encodeURIComponent(state.token)}`;
    es = new EventSource(url);
    es.addEventListener('ready', () => {
      retry = 0;
      state.online = true;
      onStatus?.(true);
      onReady?.();
    });
    es.addEventListener('notification', (ev) => {
      try {
        const notif = JSON.parse(ev.data);
        state.notifications.unshift(notif);
        state.unread += 1;
        onNotification?.(notif);
      } catch { /* ignore */ }
    });
    es.onerror = () => {
      state.online = false;
      onStatus?.(false);
      es?.close();
      if (closed) return;
      retry = Math.min(retry + 1, 8);
      setTimeout(connect, 1000 * retry);
    };
  };
  connect();
  return () => { closed = true; es?.close(); };
}
