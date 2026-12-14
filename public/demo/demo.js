/* ===================================================================
   GestiStock — démo publique (GitHub Pages)
   -------------------------------------------------------------------
   Cette page n'est PAS la version boutique : c'est une démonstration
   statique, sans serveur. Toutes les réponses de l'API ont été
   enregistrées depuis une vraie instance (tools/demo-snapshot.mjs)
   et sont rejouées ici, à l'identique, pour chaque profil.
   Aucune modification n'est enregistrée : on visite, on ne casse rien.
   =================================================================== */
import { state, setToken, setStore, setUnauthorizedHandler, ApiError } from '../js/api.js';
import { toast, openModal } from '../js/ui.js';
import { renderLogin } from '../js/views/auth.js';

/* ------------------------------------------------------------------ */
/*  1. Données enregistrées                                            */
/* ------------------------------------------------------------------ */
import { demoData as boot } from './api-data.js';
window.__gsCurrency = boot.accounts?.owner?.settings?.currency || 'FCFA';

const ACCOUNTS = [
  { key: 'owner', label: 'Propriétaire', pin: '1234', hint: 'Tout voir : caisse en direct, marges, comptabilité' },
  { key: 'gerant', label: 'Gérant', pin: '5555', hint: 'Encaisse et suit les ventes de sa boutique' },
  { key: 'caissier', label: 'Caissier', pin: '1111', hint: 'Encaissement et ventes du jour' },
  { key: 'magasinier', label: 'Magasinier', pin: '2222', hint: 'Stock, réception, inventaire' },
];

/* ------------------------------------------------------------------ */
/*  2. Un « serveur » qui rejoue les réponses enregistrées             */
/* ------------------------------------------------------------------ */
function score(endpoint, candidate) {
  const [epPath, epQuery] = endpoint.split('?');
  const [cPath, cQuery] = candidate.split('?');
  if (epPath !== cPath) return -1;
  let s = cQuery ? 1 : 0;
  if (cQuery) {
    const want = new URLSearchParams(epQuery || '');
    const have = new URLSearchParams(cQuery);
    let allPresent = true;
    for (const [k, v] of have) {
      if (want.get(k) === v) s += 5;
      else if (want.get(k) === null) s -= 1;
      else if (allPresent) allPresent = false;
    }
    if (!allPresent) s = -1;
  }
  return s;
}

function findRecorded(roleKey, endpoint) {
  const table = boot.users[roleKey] || {};
  const entries = Object.entries(table);
  let best = null;
  let bestScore = -1;
  for (const [key, value] of entries) {
    const s = score(endpoint, key);
    if (s > bestScore) { bestScore = s; best = value; }
  }
  if (bestScore >= 0) return best;
  /* Repli : même chemin, paramètres différents (limit, filtres) — on sert la
     réponse enregistrée la plus proche, pour que l'écran reste lisible. */
  const pathOnly = endpoint.split('?')[0];
  const samePath = entries.filter(([key]) => key.split('?')[0] === pathOnly);
  if (samePath.length) {
    samePath.sort((a, b) => b[0].length - a[0].length);
    return samePath[0][1];
  }
  return undefined;
}

const demo = {
  accountKey: 'owner',
  dayOffset: 0,          // 0 = jour de l'enregistrement ; -1 = veille
};

/* Décale les dates d'une réponse (la démo reste toujours « aujourd'hui ») */
function shiftDates(node) {
  if (demo.dayOffset === 0) return node;
  const now = Date.now();
  const recorded = new Date(boot.generatedAt).getTime();
  const delta = now - recorded + demo.dayOffset * 86400000;
  const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v);
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = walk(v);
      return out;
    }
    if (isDate(value)) return new Date(new Date(value).getTime() + delta).toISOString();
    return value;
  };
  return walk(node);
}

/* Endpoints jamais enregistrés : on renvoie une réponse vide cohérente
   (l'écran s'affiche avec un état vide, au lieu d'une erreur). */
const EMPTY = {
  '/api/autocomplete': [],
  '/api/invoices/settings': {},
  '/api/ai/settings': {},
  '/api/loyalty/settings': { loyaltyEnabled: true, loyaltyPointPerAmount: 500, loyaltyPointValue: 5, loyaltyMinRedeem: 500 },
  '/api/security/sessions': [],
  '/api/security/audit-integrity': { ok: true, entries: 0 },
};

function emptyFor(clean) {
  const pathOnly = clean.split('?')[0];
  if (EMPTY[clean] !== undefined) return EMPTY[clean];
  if (EMPTY[pathOnly] !== undefined) return EMPTY[pathOnly];
  if (pathOnly.startsWith('/api/cash-sessions')) return { items: [], open: null };
  /* Filtres exotiques : on sert l'enregistrement le plus proche du même chemin */
  const near = Object.keys(boot.users[demo.accountKey] || {})
    .filter((k) => k.split('?')[0] === pathOnly)
    .sort((a, b) => b.length - a.length)[0];
  if (near) return boot.users[demo.accountKey][near];
  if (pathOnly.startsWith('/api/users')) return boot.users.owner?.['/api/users'] || [];
  if (pathOnly.startsWith('/api/public-data/')) {
    const barcode = pathOnly.split('/').pop() || '';
    return {
      barcode,
      generatedAt: new Date().toISOString(),
      product: { available: false, found: false, error: 'Les sources publiques ne sont pas connectées dans la démo statique.' },
      prices: { available: false, barcode, countryCode: '', total: 0, observations: [], error: 'La comparaison de prix est disponible sur la version serveur de GestiStock.' },
    };
  }
  if (pathOnly.startsWith('/api/sales/')) return { ok: true, demo: true };
  return [];
}

async function demoRequest(method, path, body) {
  await new Promise((r) => setTimeout(r, 90));   // petit délai, comme en vrai
  const clean = path.replace(/^https?:\/\/[^/]+/, '');
  if (method === 'GET') {
    const found = findRecorded(demo.accountKey, clean);
    if (found !== undefined) return shiftDates(found);
    return emptyFor(clean);
  }
  if (/^\/api\/sales$/.test(clean)) {
    return demoCheckout(body || {});
  }
  if (/^\/api\/sales\/[^/]+\/share$/.test(clean)) {
    const id = clean.split('/')[3];
    return { url: `#recu-${id}`, demo: true };
  }
  if (/^\/api\/sales\/[^/]+\/cancel$/.test(clean)) {
    throw new ApiError('Démonstration : l’annulation d’une vente est réservée au propriétaire dans la vraie application.', 403);
  }
  if (/^\/api\/notifications\/read/.test(clean)) return { ok: true, demo: true };
  throw new ApiError('Démonstration en lecture seule : cette action n’est pas enregistrée.', 403);
}

/* Une vente passée dans la démo : le reçu s'affiche, rien n'est conservé */
let demoReceiptCounter = 0;
function demoCheckout(body) {
  const items = (body.items || []).map((it) => ({
    productId: it.productId, name: it.name || 'Article',
    qty: Number(it.qty || 0), price: Number(it.price || 0),
    cost: Number(it.cost || 0), lineTotal: Number(it.qty || 0) * Number(it.price || 0),
  }));
  const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
  const discount = Number(body.discount || 0);
  const total = Math.max(0, subtotal - discount);
  const paid = Math.min(Number(body.paid ?? total), total);
  const now = new Date();
  demoReceiptCounter += 1;
  const sale = {
    id: `demo-${Date.now()}`, storeId: state.store, storeName: state.stores.find((s) => s.id === state.store)?.name || '',
    number: `VT-DEMO${String(demoReceiptCounter).padStart(2, '0')}`,
    items, subtotal, discount, tax: 0, total, paid, change: paid - total,
    paymentMethod: body.paymentMethod || 'espèces', clientId: body.clientId || '',
    clientName: body.clientName || '', cashierId: state.user?.id || '', cashierName: state.user?.name || '',
    note: '', cancelled: false, createdAt: now.toISOString(), due: Math.max(0, total - paid),
  };
  // la caisse en direct du propriétaire voit la vente arriver
  emitEvent('sale', { ...sale, at: sale.createdAt, payment: sale.paymentMethod, itemCount: items.reduce((a, i) => a + i.qty, 0) });
  return {
    sale, currency: state.settings.currency || 'FCFA',
    business: {
      name: state.settings.businessName || 'Ma boutique',
      address: state.settings.address || '',
      phone: state.settings.phone || '',
    },
  };
}

/* Faux flux temps réel : la caisse en direct « bouge » toute seule */
const subscribers = new Map();
function emitEvent(name, payload) {
  for (const fn of subscribers.get(name) || []) {
    try { fn(payload); } catch { /* ignore */ }
  }
}

/* ------------------------------------------------------------------ */
/*  3. Écran de connexion de la démo                                   */
/* ------------------------------------------------------------------ */
const app = document.getElementById('app');

function accountByKey(key) { return boot.accounts[key]; }

async function enterDemo(key) {
  const acc = accountByKey(key);
  if (!acc) return;
  demo.accountKey = key;
  demo.dayOffset = 0;
  setToken(`demo-${key}`);
  const table = boot.users[key] || {};
  const me = table['/api/auth/me'];
  state.user = me?.user || { id: key, name: acc.name, role: acc.role, roleLabel: acc.roleLabel };
  state.stores = me?.stores || acc.stores || [];
  state.roles = me?.roles || {};
  state.online = true;
  setStore(me?.currentStore || acc.store || state.stores[0]?.id || '');
  state.settings = table['/api/settings'] || { businessName: 'Ma Boutique', currency: 'FCFA' };
  window.__gsCurrency = state.settings.currency || 'FCFA';
  const { renderShell } = await import('../js/app.js');
  renderShell();
  toast(`Bienvenue ${acc.name} — vous êtes en mode démonstration`, { type: 'info', title: 'Démo' });
  startDemoLive();
}

function renderDemoLogin() {
  document.documentElement.removeAttribute('data-theme');
  app.innerHTML = `
    <div class="boot-splash demo-splash">
      <div class="boot-logo">📦</div>
      <div class="boot-title">GestiStock</div>
      <div class="boot-sub">Démonstration en ligne — choisissez un profil</div>
      <div class="demo-cards">
        ${ACCOUNTS.map((a) => {
          const acc = accountByKey(a.key);
          if (!acc) return '';
          return `<button class="demo-card" data-account="${a.key}">
            <div class="demo-card-role">${a.label}</div>
            <div class="demo-card-name">${acc.name}</div>
            <div class="demo-card-hint">${a.hint}</div>
            <div class="demo-card-go">Entrer →</div>
          </button>`;
        }).join('')}
      </div>
      <div class="demo-note">
        Lecture seule : vous pouvez tout parcourir, rien n'est enregistré.<br>
        Les données sont celles d'une vraie boutique de démonstration (Cocody / Yopougon).
      </div>
      <button class="btn demo-real" id="demo-real">Écran de connexion réel</button>
    </div>`;
  app.querySelectorAll('[data-account]').forEach((btn) => {
    btn.addEventListener('click', () => enterDemo(btn.dataset.account));
  });
  app.querySelector('#demo-real')?.addEventListener('click', renderRealLogin);
}

async function renderRealLogin() {
  // L'écran de connexion réel, avec des comptes de test : la démo montre
  // exactement le parcours d'un vrai caissier.
  renderLogin(app, {
    onDone: async () => {
      const data = await demoRequest('GET', '/api/auth/me');
      state.user = data.user;
      state.stores = data.stores || [];
      state.roles = data.roles || {};
      setStore(data.currentStore || data.stores?.[0]?.id || '');
      const { renderShell } = await import('../js/app.js');
      renderShell();
    },
    demoCredentials: ACCOUNTS.map((a) => ({ key: a.key, name: accountByKey(a.key)?.name, pin: a.pin, role: a.label })),
    onDemoPick: (key) => enterDemo(key),
  });
}

/* ------------------------------------------------------------------ */
/*  4. Caisse en direct animée (le propriétaire voit « sa » boutique)  */
/* ------------------------------------------------------------------ */
let liveTimer = null;
function startDemoLive() {
  if (liveTimer) clearInterval(liveTimer);
  const live = findRecorded(demo.accountKey, '/api/live/sales');
  if (!live) return;
  let tick = 0;
  liveTimer = setInterval(() => {
    tick += 1;
    const feeds = live.feed || [];
    if (!feeds.length) return;
    const sale = feeds[tick % feeds.length];
    const fresh = { ...sale, at: new Date().toISOString(), createdAt: new Date().toISOString() };
    emitEvent('sale', fresh);
    emitEvent('live', { at: fresh.at, storeId: sale.storeId, count: (live.total?.count || 0) + tick, revenue: (live.total?.revenue || 0) + Number(sale.total || 0) });
  }, 9000);
}

/* ------------------------------------------------------------------ */
/*  5. Bandeau « démonstration » permanent                             */
/* ------------------------------------------------------------------ */
function mountBanner() {
  if (document.getElementById('demo-banner')) return;
  const bar = document.createElement('div');
  bar.id = 'demo-banner';
  bar.innerHTML = `
    <span class="demo-badge">DÉMO</span>
    <span class="demo-banner-text">Données de démonstration · lecture seule</span>
    <button id="demo-switch">Changer de profil</button>`;
  document.body.appendChild(bar);
  bar.querySelector('#demo-switch').addEventListener('click', () => {
    const m = openModal({
      title: 'Changer de profil',
      narrow: true,
      body: `<div class="stack" style="gap:8px">${ACCOUNTS.map((a) => {
        const acc = accountByKey(a.key);
        const active = a.key === demo.accountKey;
        return `<button class="btn ${active ? 'btn-primary' : ''}" data-switch="${a.key}" style="justify-content:flex-start;text-align:left">
          <strong>${a.label}</strong> &nbsp;<span class="muted">${acc?.name || ''}</span>
        </button>`;
      }).join('')}
      <p class="help" style="margin-top:6px">Chaque profil ouvre les mêmes écrans que dans la vraie application, avec ses droits.</p></div>`,
    });
    m.overlay.querySelectorAll('[data-switch]').forEach((b) => b.addEventListener('click', () => {
      m.close();
      enterDemo(b.dataset.switch);
    }));
  });
}

/* ------------------------------------------------------------------ */
/*  6. Démarrage                                                       */
/* ------------------------------------------------------------------ */
/* En démo, la déconnexion ne doit pas se transformer en erreur d'accès */
setUnauthorizedHandler(() => {
  if (state.user) renderDemoLogin();
  setToken('');
});

/* Filet de sécurité : si la démo n'a pas démarré, l'expliquer lisiblement */
setTimeout(() => {
  if (document.querySelector('.demo-card') || document.querySelector('.shell')) return;
  const box = document.getElementById('app');
  if (!box) return;
  box.innerHTML = `
    <div class="boot-splash" style="max-width:520px">
      <div class="boot-logo">📦</div>
      <div class="boot-title">GestiStock</div>
      <div class="boot-sub">La démonstration n'a pas pu démarrer sur ce navigateur.</div>
      <p class="muted" style="font-size:.85rem;line-height:1.55">
        Ouvrez cette page dans Chrome, Safari ou Firefox récent.
        Si vous êtes sur un réseau d'entreprise, essayez depuis votre téléphone en 4G.
      </p>
      <button class="btn btn-primary" onclick="location.reload()">Réessayer</button>
    </div>`;
}, 9000);

/* Déconnexion : on revient au choix des profils (et on vide la démo) */
window.addEventListener('gestistock:logout', (event) => {
  event.preventDefault();
  setToken('');
  state.user = null;
  if (liveTimer) clearInterval(liveTimer);
  renderDemoLogin();
});

/* Toutes les requêtes de l'application passent par ce « serveur » enregistré */
const demoFetch = async (input, init = {}) => {
  const path = typeof input === 'string' ? input : input.url;
  const method = (init.method || 'GET').toUpperCase();
  let body;
  try { body = init.body ? JSON.parse(init.body) : undefined; } catch { body = undefined; }
  try {
    const data = await demoRequest(method, path, body);
    return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: err.status || 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
window.fetch = demoFetch;
globalThis.fetch = demoFetch;

/* Flux temps réel simulé (l'application écoute /api/events) */
class DemoEventSource {
  constructor(url) {
    this.url = url;
    this.listeners = {};
    setTimeout(() => this.dispatch('ready', { at: new Date().toISOString(), online: true }), 300);
  }
  addEventListener(name, fn) {
    if (!subscribers.has(name)) subscribers.set(name, new Set());
    subscribers.get(name).add(fn);
    this.listeners[name] = fn;
  }
  dispatch(name, payload) {
    const fn = this.listeners[name];
    if (fn) fn({ data: JSON.stringify(payload) });
  }
  close() {}
}
window.EventSource = DemoEventSource;
globalThis.EventSource = DemoEventSource;   // certains modules résolvent le global

mountBanner();
renderDemoLogin();
