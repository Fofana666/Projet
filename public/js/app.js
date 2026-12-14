import {
  api, state, setToken, setStore, switchStore, setUnauthorizedHandler, connectEvents,
  loadSettings, loadNotifications,
} from './api.js';
import { icon, toast, esc, initials, money, fmtDate, todayLabel, openModal } from './ui.js';
import { storage } from './storage.js';
import { offline, startOfflineSync } from './offline.js';
import { renderLogin } from './views/auth.js';
import { renderDashboard } from './views/dashboard.js';
import { renderLive } from './views/live.js';
import { renderTeamSales } from './views/team.js';
import { renderPos } from './views/pos.js';
import { renderProducts } from './views/products.js';
import { renderSales } from './views/sales.js';
import { renderNotifications } from './views/notifications.js';
import { renderClients } from './views/clients.js';
import { renderPurchases } from './views/purchases.js';
import { renderTransfers } from './views/transfers.js';
import { renderReports } from './views/reports.js';
import { renderSettings } from './views/settings.js';
import { renderAI } from './views/ai.js';
import { renderSecurity } from './views/security.js';
import { renderFinance } from './views/finance.js';
import { renderCashSessions } from './views/cash.js';
import { renderLoyalty } from './views/loyalty.js';
import { renderStockCount } from './views/stockcount.js';
import { renderPromotions } from './views/promotions.js';
import { renderExpenses } from './views/expenses.js';
import { renderAccounting } from './views/accounting.js';
import { renderSupport } from './views/support.js';

/* ------------------------------------------------------------------ */
/*  Définition des écrans                                              */
/* ------------------------------------------------------------------ */
const VIEWS = {
  dashboard: { label: 'Tableau de bord', short: 'Accueil', icon: 'dashboard', perm: 'reports.view', render: renderDashboard, group: '1 · Vue d’ensemble' },
  live: { label: 'Caisse en direct', short: 'Direct', icon: 'eye', perm: 'reports.view', render: renderLive, group: '1 · Vue d’ensemble' },
  team: { label: 'Ventes par caissier', short: 'Équipe', icon: 'users', perm: 'reports.store', render: renderTeamSales, group: '1 · Vue d’ensemble' },
  products: { label: 'Produits & stock', short: 'Stock', icon: 'box', perm: 'products.view', render: renderProducts, group: '2 · Stock' },
  stockcount: { label: 'Inventaire', short: 'Inventaire', icon: 'barcode', perm: 'stock.view', render: renderStockCount, group: '2 · Stock' },
  purchases: { label: 'Achats / Réception', short: 'Achats', icon: 'truck', perm: 'stock.view', render: renderPurchases, group: '2 · Stock' },
  transfers: { label: 'Transferts inter-boutiques', short: 'Transferts', icon: 'truck', perm: 'stores.manage', render: renderTransfers, group: '2 · Stock' },
  pos: { label: 'Caisse', short: 'Caisse', icon: 'cart', perm: 'pos.use', render: renderPos, group: '3 · Caisse & ventes' },
  sales: { label: 'Ventes & reçus', short: 'Ventes', icon: 'bill', perm: 'sales.view.own', render: renderSales, group: '3 · Caisse & ventes' },
  cash: { label: 'Caisse du jour', short: 'Caisse journée', icon: 'wallet', perm: 'pos.use', render: renderCashSessions, group: '3 · Caisse & ventes' },
  promotions: { label: 'Promotions', short: 'Promos', icon: 'tag', perm: 'sales.view.own', render: renderPromotions, group: '3 · Caisse & ventes' },
  clients: { label: 'Clients & crédits', short: 'Clients', icon: 'users', perm: 'clients.manage', render: renderClients, group: '4 · Clients & comptabilité' },
  loyalty: { label: 'Fidélité', short: 'Fidélité', icon: 'spark', perm: 'clients.manage', render: renderLoyalty, group: '4 · Clients & comptabilité' },
  accounting: { label: 'Comptabilité & factures', short: 'Compta', icon: 'file', perm: 'reports.view', render: renderAccounting, group: '4 · Clients & comptabilité' },
  finance: { label: 'Finance & marges', short: 'Finance', icon: 'chart', perm: 'reports.view', render: renderFinance, group: '4 · Clients & comptabilité' },
  expenses: { label: 'Dépenses', short: 'Dépenses', icon: 'bill', perm: 'reports.view', render: renderExpenses, group: '4 · Clients & comptabilité' },
  reports: { label: 'Rapports', short: 'Rapports', icon: 'chart', perm: 'reports.view', render: renderReports, group: '4 · Clients & comptabilité' },
  ai: { label: 'Intelligence', short: 'IA', icon: 'spark', perm: null, render: renderAI, group: '5 · Alertes & réglages' },
  notifications: { label: 'Notifications', short: 'Alertes', icon: 'bell', perm: null, render: renderNotifications, group: '5 · Alertes & réglages' },
  security: { label: 'Sécurité', short: 'Sécurité', icon: 'shield', perm: 'reports.view', render: renderSecurity, group: '5 · Alertes & réglages' },
  settings: { label: 'Paramètres', short: 'Réglages', icon: 'settings', perm: null, render: renderSettings, group: '5 · Alertes & réglages' },
  support: { label: 'Aide & support', short: 'Aide', icon: 'phone', perm: null, render: renderSupport, group: '5 · Alertes & réglages' },
};

const PERMS = {
  owner: ['*'],
  caissier: ['pos.use', 'sales.create', 'sales.view.own', 'products.view',
    'stock.view', 'clients.manage', 'notifications.view.own', 'reports.daily'],
  gerant: ['pos.use', 'sales.create', 'sales.view.own', 'products.view',
    'stock.view', 'clients.manage', 'notifications.view.own', 'reports.daily', 'reports.store'],
  magasinier: ['products.view', 'stock.view', 'stock.manage',
    'purchases.manage', 'suppliers.manage', 'reports.stock', 'notifications.view.own'],
};

function allowed(viewKey) {
  const v = VIEWS[viewKey];
  if (!v) return false;
  const perms = state.user?.perms || PERMS[state.user?.role] || [];
  if (perms.includes('*')) return true;
  if (!v.perm) return true;
  return perms.includes(v.perm);
}

function visibleViews() {
  return Object.entries(VIEWS).filter(([k]) => allowed(k));
}

const MOBILE_TABS = ['dashboard', 'pos', 'products', 'notifications', 'settings'];

/* ------------------------------------------------------------------ */
/*  État de navigation                                                 */
/* ------------------------------------------------------------------ */
const nav = {
  current: 'dashboard',
  cleanup: null,
  timer: null,
  els: {},
};

const app = document.getElementById('app');

/* ------------------------------------------------------------------ */
/*  Installation (téléphone / ordinateur)                              */
/* ------------------------------------------------------------------ */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__deferredInstall = e;   // proposé depuis Paramètres → Installation
});
window.addEventListener('appinstalled', () => {
  window.__deferredInstall = null;
  toast('GestiStock est installé sur cet appareil', { type: 'success' });
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* hors ligne indisponible */ });
  });
}

/* ------------------------------------------------------------------ */
/*  Démarrage                                                          */
/* ------------------------------------------------------------------ */
setUnauthorizedHandler(() => {
  setToken('');
  state.user = null;
  stopLive();
  renderAuth();
});

/* ------------------------------------------------------------------ */
/*  Hors connexion : bandeau + file d'attente des ventes               */
/* ------------------------------------------------------------------ */
let netBanner = null;
function renderNetBanner() {
  const pending = offline.count();
  const online = navigator.onLine;
  if (!netBanner) {
    netBanner = document.createElement('div');
    document.body.appendChild(netBanner);
  }
  if (online && !pending) { netBanner.className = ''; netBanner.innerHTML = ''; netBanner.hidden = true; return; }
  netBanner.hidden = false;
  netBanner.className = `net-banner${online ? ' online' : ''}`;
  netBanner.innerHTML = online
    ? `<span>✅ ${pending} vente(s) en attente, envoi en cours…</span>
       <button id="net-sync">Envoyer maintenant</button>`
    : `<span>📴 Hors connexion — les ventes sont enregistrées sur l'appareil${pending ? ` (${pending} en attente)` : ''}.</span>
       ${pending ? '<button id="net-try">Réessayer</button>' : ''}`;
  netBanner.querySelector('#net-sync')?.addEventListener('click', () => offline.flush().then((n) => {
    toast(n ? `${n} vente(s) envoyée(s)` : 'Rien à envoyer', { type: n ? 'success' : 'info' });
    renderNetBanner();
  }));
  netBanner.querySelector('#net-try')?.addEventListener('click', () => offline.flush().then(() => renderNetBanner()));
}

window.addEventListener('online', renderNetBanner);
window.addEventListener('offline', renderNetBanner);
window.addEventListener('gestistock:offline', renderNetBanner);
startOfflineSync((n) => {
  toast(`${n} vente(s) hors connexion envoyée(s) au serveur`, { type: 'success', title: 'Synchronisé' });
  renderNetBanner();
  if (state.user) loadNotifications();
});
setTimeout(renderNetBanner, 400);

async function boot() {
  if (!state.token) return renderAuth();
  try {
    const me = await api.get('/api/auth/me');
    state.user = me.user;
    state.stores = me.stores || [];
    if (!state.store || !state.stores.some((st) => st.id === state.store)) {
      state.store = me.currentStore || me.stores?.[0]?.id || '';
      if (state.store) setStore(state.store);
    }
    await loadSettings();
    window.__gsCurrency = state.settings.currency || 'FCFA';
    renderShell();
  } catch {
    setToken('');
    renderAuth();
  }
}

function renderAuth() {
  document.documentElement.removeAttribute('data-theme');
  renderLogin(app, { onDone: async () => {
    const me = await api.get('/api/auth/me');
    state.user = me.user;
    state.stores = me.stores || [];
    if (!state.stores.some((st) => st.id === state.store)) {
      state.store = me.currentStore || me.stores?.[0]?.id || '';
      if (state.store) setStore(state.store);
    }
    await loadSettings();
    window.__gsCurrency = state.settings.currency || 'FCFA';
    renderShell();
  } });
}

/* ------------------------------------------------------------------ */
/*  Coquille de l'application                                          */
/* ------------------------------------------------------------------ */
export function renderShell() {
  const views = visibleViews();
  if (!views.find(([k]) => k === nav.current)) nav.current = views[0]?.[0] || 'settings';
  const roleLabel = { owner: 'Propriétaire', caissier: 'Caissier', gerant: 'Gérant', magasinier: 'Magasinier' }[state.user.role] || state.user.role;
  const isOwner = state.user.role === 'owner';

  const navGroups = {};
  for (const [key, v] of views) {
    navGroups[v.group] = navGroups[v.group] || [];
    navGroups[v.group].push([key, v]);
  }

  app.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-logo">📦</div>
          <div>
            <div class="brand-name">GestiStock</div>
            <div class="brand-sub">${esc(state.settings.businessName || 'Ma boutique')}</div>
          </div>
        </div>
        <nav class="nav" id="main-nav">
          ${Object.entries(navGroups).map(([group, items]) => `
            <div class="nav-group">${esc(group)}</div>
            ${items.map(([key, v]) => `
              <button class="nav-item" data-view="${key}">
                ${icon(v.icon)}<span>${esc(v.label)}</span>
                ${key === 'notifications' ? '<span class="badge-count" data-notif-badge hidden>0</span>' : ''}
              </button>`).join('')}
          `).join('')}
        </nav>
        <div class="sidebar-foot">
          <button class="user-chip" id="user-chip">
            <div class="avatar">${esc(initials(state.user.name))}</div>
            <div style="flex:1;min-width:0">
              <div class="u-name truncate">${esc(state.user.name)}</div>
              <div class="u-role">${esc(roleLabel)}</div>
            </div>
            ${icon('logout')}
          </button>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <div>
            <h1 id="page-title">Tableau de bord</h1>
            <div class="sub" id="page-sub">${esc(todayLabel())}</div>
          </div>
          <div class="topbar-actions">
            ${state.stores.length > 1 ? `
              <button class="btn btn-sm hide-mobile" id="store-btn" title="Changer de boutique" style="max-width:230px">
                ${icon('home')}<span class="truncate">${esc(currentStoreName())}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 9l6 6 6-6"/></svg>
              </button>` : ''}
            <button class="pill" id="live-pill" title="Voir la caisse en direct, où que vous soyez"
              style="border:0;cursor:pointer;font:inherit;background:var(--green-50,#ecfdf5);color:var(--green-700,#047857)">
              <span class="dot-live"></span> <span class="hide-mobile">Caisse en direct</span>
            </button>
            <button class="btn btn-icon" id="theme-btn" title="Mode sombre / clair">${icon('moon')}</button>
            <button class="btn btn-icon" id="bell-btn" title="Notifications" style="position:relative">
              ${icon('bell')}
              <span class="badge-count" data-notif-badge hidden style="position:absolute;top:-4px;right:-4px">0</span>
            </button>
            ${allowed('pos') ? `<button class="btn btn-primary" id="new-sale-btn">${icon('plus')}<span class="hide-mobile">Nouvelle vente</span><span class="only-mobile">Vendre</span></button>` : ''}
          </div>
        </header>
        <main class="content" id="view-root"></main>
      </div>

      <nav class="mobile-nav">
        ${MOBILE_TABS.filter((k) => allowed(k)).slice(0, 5).map((k) => {
          const v = VIEWS[k];
          return `<button data-view="${k}">
            ${icon(v.icon)}<span>${esc(v.short)}</span>
            ${k === 'notifications' ? '<span class="badge-count" data-notif-badge hidden>0</span>' : ''}
          </button>`;
        }).join('')}
        ${!MOBILE_TABS.some((k) => allowed(k)) ? views.slice(0, 4).map(([k, v]) =>
          `<button data-view="${k}">${icon(v.icon)}<span>${esc(v.short)}</span></button>`).join('') : ''}
        <button data-sheet="1">
          ${icon('menu')}<span>Plus</span>
        </button>
      </nav>
    </div>`;

  if (!isOwner) {
    // Les caissiers/magasiniers n'ont pas tous les écrans : le menu s'adapte déjà.
  }

  nav.els.title = app.querySelector('#page-title');
  nav.els.sub = app.querySelector('#page-sub');
  nav.els.root = app.querySelector('#view-root');
  nav.els.nav = app.querySelector('#main-nav');
  nav.els.badges = () => app.querySelectorAll('[data-notif-badge]');

  app.querySelectorAll('[data-view]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.view));
  });
  app.querySelector('#new-sale-btn')?.addEventListener('click', () => navigate('pos', { focus: true }));
  app.querySelector('#store-btn')?.addEventListener('click', openStoreSwitcher);
  app.querySelector('#bell-btn')?.addEventListener('click', () => navigate('notifications'));
  /* Le bandeau « Caisse en direct » reste visible sur tous les écrans. */
  app.querySelector('#live-pill')?.addEventListener('click', () => navigate('live'));
  app.querySelector('#user-chip')?.addEventListener('click', () => navigate('settings'));
  app.querySelector('[data-sheet]')?.addEventListener('click', openMenuSheet);

  const themeBtn = app.querySelector('#theme-btn');
  const savedTheme = storage.get('gestistock.theme') || 'light';
  applyTheme(savedTheme);
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    storage.set('gestistock.theme', next);
  });

  startLive();
  navigate(nav.current);
}

export function currentStoreName() {
  return state.stores.find((st) => st.id === state.store)?.name
    || state.settings.businessName || 'Ma boutique';
}

/* Changement de boutique */
export async function openStoreSwitcher() {
  const m = openModal({
    title: 'Changer de boutique',
    narrow: true,
    body: `<div class="user-pick">
      ${state.stores.map((st) => `
        <button class="user-option ${st.id === state.store ? 'selected' : ''}" data-pick="${esc(st.id)}">
          <div class="avatar" style="background:linear-gradient(135deg,#0d9488,#064e3b)">${icon('home')}</div>
          <div style="flex:1;min-width:0">
            <div class="strong" style="font-size:.9rem">${esc(st.name)}</div>
            <div class="small muted truncate">${esc(st.address || 'Boutique')}</div>
          </div>
          ${st.id === state.store ? '<span class="pill pill-success">active</span>' : ''}
        </button>`).join('')}
    </div>
    <p class="small muted" style="margin-top:12px">Les ventes, le stock et les notifications affichés correspondent à la boutique sélectionnée.</p>`,
    footer: `<button class="btn" data-close>Fermer</button>`,
  });
  m.overlay.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.pick;
    m.close();
    if (id === state.store) return;
    try {
      await switchStore(id);
      document.getElementById('app').innerHTML = '<div class="center"><div class="spinner"></div></div>';
      renderShell();
      toast(`Boutique : ${currentStoreName()}`, { type: 'info' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }));
}

/* Menu complet sur téléphone */
function openMenuSheet() {
  const views = visibleViews();
  const roleLabel = { owner: 'Propriétaire', caissier: 'Caissier', gerant: 'Gérant', magasinier: 'Magasinier' }[state.user.role] || state.user.role;
  const m = openModal({
    title: 'Tous les écrans',
    body: `
      <div class="user-option" style="margin-bottom:14px;cursor:default">
        <div class="avatar">${esc(initials(state.user.name))}</div>
        <div style="flex:1">
          <div class="strong" style="font-size:.9rem">${esc(state.user.name)}</div>
          <div class="small muted">${esc(roleLabel)} · ${esc(state.settings.businessName || '')}</div>
        </div>
      </div>
      ${state.stores.length > 1 ? `
        <div class="field">
          <label>Boutique active</label>
          <select class="select" id="sheet-store">
            ${state.stores.map((st) => `<option value="${esc(st.id)}" ${st.id === state.store ? 'selected' : ''}>${esc(st.name)}</option>`).join('')}
          </select>
        </div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:9px">
        ${views.map(([k, v]) => `
          <button class="product-tile" data-go="${k}" style="min-height:82px;align-items:flex-start">
            <span style="color:var(--brand-600)">${icon(v.icon)}</span>
            <span class="pname">${esc(v.label)}</span>
            ${k === 'notifications' && state.unread ? `<span class="badge-count">${state.unread}</span>` : ''}
          </button>`).join('')}
      </div>`,
    footer: `<button class="btn" data-close>Fermer</button>
      <button class="btn btn-danger" data-logout>${icon('logout')} Se déconnecter</button>`,
  });
  m.overlay.querySelector('#sheet-store')?.addEventListener('change', async (e) => {
    const id = e.target.value;
    m.close();
    try {
      await switchStore(id);
      document.getElementById('app').innerHTML = '<div class="center"><div class="spinner"></div></div>';
      renderShell();
      toast(`Boutique : ${currentStoreName()}`, { type: 'info' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });
  m.overlay.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
    m.close();
    navigate(b.dataset.go);
  }));
  m.overlay.querySelector('[data-logout]').addEventListener('click', () => {
    m.close();
    setToken('');
    state.user = null;
    location.reload();
  });
}

function applyTheme(theme) {
  if (theme === 'dark') document.documentElement.dataset.theme = 'dark';
  else document.documentElement.removeAttribute('data-theme');
  const btn = app.querySelector('#theme-btn');
  if (btn) btn.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
}

/* ------------------------------------------------------------------ */
/*  Navigation                                                         */
/* ------------------------------------------------------------------ */
export function navigate(key, params = {}) {
  if (!VIEWS[key] || !allowed(key)) {
    key = visibleViews()[0]?.[0] || 'settings';
  }
  nav.current = key;
  const view = VIEWS[key];
  nav.els.title.textContent = view.label;
  nav.els.sub.textContent = key === 'dashboard' ? todayLabel() : subtitleFor(key);

  app.querySelectorAll('.nav-item, .mobile-nav button').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === key);
  });

  if (nav.cleanup) { try { nav.cleanup(); } catch { /* ignore */ } nav.cleanup = null; }
  if (nav.timer) { clearInterval(nav.timer); nav.timer = null; }
  nav.els.root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  const api2 = {
    params,
    navigate,
    refreshShell: () => refreshBadges(),
    user: state.user,
    setTimer: (fn, ms) => { nav.timer = setInterval(fn, ms); },
    setCleanup: (fn) => { nav.cleanup = fn; },
    go: (key) => navigate(key),
    setSub: (txt) => { nav.els.sub.textContent = txt; },
    setTitle: (txt) => { nav.els.title.textContent = txt; },
  };
  try {
    view.render(nav.els.root, api2);
  } catch (err) {
    console.error(err);
    nav.els.root.innerHTML = `<div class="card card-pad"><div class="insight danger">Erreur d'affichage : ${esc(err.message)}</div></div>`;
  }
  window.scrollTo({ top: 0 });
}

function subtitleFor(key) {
  switch (key) {
    case 'pos': return 'Encaissez et le stock se met à jour automatiquement';
    case 'live': return 'Les ventes du jour, à la seconde, où que vous soyez';
    case 'team': return 'Qui a vendu quoi : le détail par caissier';
    case 'products': return 'Catalogue, quantités et seuils d’alerte';
    case 'sales': return 'Historique et annulations';
    case 'clients': return 'Crédits en cours et règlements';
    case 'purchases': return 'Entrées de marchandises et fournisseurs';
    case 'transfers': return 'Suivre les envois, réceptions partielles et écarts de stock';
    case 'notifications': return 'Tout ce qui se passe dans votre commerce';
    case 'reports': return 'Recettes, marges et performances';
    case 'ai': return 'Prévisions, réapprovisionnement et alertes intelligentes';
    case 'security': return 'Journal des modifications et protection du logiciel';
    case 'settings': return 'Boutique, équipe et alertes';
    case 'support': return 'Signalez un problème et suivez vos demandes';
    default: return todayLabel();
  }
}

/* ------------------------------------------------------------------ */
/*  Temps réel & badges                                                */
/* ------------------------------------------------------------------ */
let stopStream = null;

function startLive() {
  if (stopStream) stopStream();
  stopStream = connectEvents({
    onNotification: (notif) => {
      refreshBadges();
      // Le propriétaire est prévenu visuellement sur n'importe quel écran
      if (['sale', 'large_sale', 'credit', 'cancel', 'low_stock', 'out_of_stock', 'expense', 'payment', 'purchase', 'transfer'].includes(notif.type)) {
        const type = notif.severity === 'danger' ? 'danger'
          : notif.severity === 'warning' ? 'warning'
            : notif.severity === 'success' ? 'success' : 'info';
        toast(notif.message.split('\n')[0], { type, title: notif.title, duration: 6000 });
      }
      if (typeof window.__gsOnNotification === 'function') window.__gsOnNotification(notif);
    },
    onStatus: (online) => {
      const pill = app.querySelector('#live-pill');
      if (!pill) return;
      pill.style.opacity = online ? '1' : '.45';
      pill.title = online ? 'Notifications en direct activées' : 'Reconnexion…';
    },
  });
}

function stopLive() {
  if (stopStream) { stopStream(); stopStream = null; }
}

async function refreshBadges() {
  const badges = app.querySelectorAll('[data-notif-badge]');
  if (!badges.length) return;
  try {
    if (typeof state.unread !== 'number') state.unread = 0;
    const data = await api.get('/api/notifications?limit=1');
    state.unread = data.unread;
    badges.forEach((b) => {
      b.textContent = state.unread > 99 ? '99+' : String(state.unread);
      b.hidden = state.unread === 0;
    });
  } catch { /* silencieux */ }
}

export { refreshBadges };

/* Rafraîchissement périodique léger (filet de sécurité si SSE coupé) */
setInterval(() => {
  if (state.user) refreshBadges();
}, 60000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.user) refreshBadges();
});

boot();
