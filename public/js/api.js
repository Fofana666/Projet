/* =================================================================
   Client API + état partagé
   ================================================================= */

const TOKEN_KEY = 'gestistock.token';

const STORE_KEY = 'gestistock.store';

export const state = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  user: null,
  stores: [],
  store: localStorage.getItem(STORE_KEY) || '',   // boutique active
  settings: {},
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
  state.store = id || '';
  if (id) localStorage.setItem(STORE_KEY, id);
  else localStorage.removeItem(STORE_KEY);
}

export function setToken(token) {
  state.token = token || '';
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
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

async function request(method, path, body, opts = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  if (state.store) headers['X-Store-Id'] = state.store;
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
    if (res.status === 401) onUnauthorized();
    throw new ApiError(data?.error || `Erreur ${res.status}`, res.status, data);
  }
  return data;
}

export const api = {
  get: (path, opts) => request('GET', path, undefined, opts),
  post: (path, body, opts) => request('POST', path, body ?? {}, opts),
  put: (path, body, opts) => request('PUT', path, body ?? {}, opts),
  del: (path, opts) => request('DELETE', path, undefined, opts),
};

/* ------------------------------------------------------------------ */
/*  Chargements partagés                                               */
/* ------------------------------------------------------------------ */
export async function loadSettings() {
  try {
    state.settings = await api.get('/api/settings');
  } catch { /* le caissier a des droits limités */ }
  return state.settings;
}

export async function loadProducts() {
  state.products = await api.get('/api/products');
  return state.products;
}

export async function loadCategories() {
  state.categories = await api.get('/api/categories');
  return state.categories;
}

export async function loadClients() {
  state.clients = await api.get('/api/clients');
  return state.clients;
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
  await api.post(`/api/stores/${encodeURIComponent(id)}/switch`);
  setStore(id);
  state.products = [];
  state.categories = [];
  state.clients = [];
  state.notifications = [];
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
