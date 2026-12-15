import {
  api, state, setToken, setStore, switchStore, setUnauthorizedHandler, setSubscriptionBlockedHandler,
  connectEvents, loadSettings, loadNotifications,
} from './api.js';
import { icon, toast, esc, initials, money, fmtDate, todayLabel, openModal } from './ui.js';
import { storage } from './storage.js';
import { offline, startOfflineSync } from './offline.js';
import { startAppUpdates } from './updates.js';
import { supportPortal } from './support-access.js';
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
import { renderDeveloper, renderSupportInstance } from './views/developer.js';
import { renderShopHome, renderShopProducts, renderShopSales } from './views/shop.js';
import { renderPressing, renderPressingServices } from './views/pressing.js';
import { renderPayments } from './views/payments.js';
import { renderReplenish } from './views/replenish.js';
import { renderLots } from './views/lots.js';
import { renderInventory } from './views/inventory.js';
import { renderSubscription } from './views/subscription.js';
import { ACTIVITIES, ACTIVITY_IDS, PRESSING_MOBILE_TABS, SHOP_MANAGER_VIEWS, SHOP_MOBILE_TABS, activityOf, isSimpleShop } from './activities.js';

/* ------------------------------------------------------------------ */
/*  Définition des écrans                                              */
/* ------------------------------------------------------------------ */
const VIEWS = {
  'shop-home': { label: 'Accueil', short: 'Accueil', icon: 'home', perm: 'reports.store', render: renderShopHome, group: '1 · Ma boutique' },
  pressing: { label: 'Commandes du pressing', short: 'Commandes', icon: 'box', perm: 'pressing.manage', render: renderPressing, group: '1 · Pressing' },
  dashboard: { label: 'Tableau de bord', short: 'Accueil', icon: 'dashboard', perm: 'reports.view', render: renderDashboard, group: '1 · Vue d’ensemble' },
  live: { label: 'Caisse en direct', short: 'Direct', icon: 'eye', perm: 'reports.view', render: renderLive, group: '1 · Vue d’ensemble' },
  team: { label: 'Ventes par caissier', short: 'Équipe', icon: 'users', perm: 'reports.store', render: renderTeamSales, group: '1 · Vue d’ensemble' },
  products: { label: 'Produits & stock', short: 'Stock', icon: 'box', perm: 'products.view', render: renderProductsView, group: '2 · Stock' },
  stockcount: { label: 'Inventaire', short: 'Inventaire', icon: 'barcode', perm: 'stock.view', render: renderStockCount, group: '2 · Stock' },
  purchases: { label: 'Achats / Réception', short: 'Achats', icon: 'truck', perm: 'stock.view', render: renderPurchases, group: '2 · Stock' },
  transfers: { label: 'Transferts inter-boutiques', short: 'Transferts', icon: 'truck', perm: 'stores.manage', render: renderTransfers, group: '2 · Stock' },
  replenish: { label: 'Réassort inter-boutiques', short: 'Réassort', icon: 'refresh', perm: 'stores.manage', render: renderReplenish, group: '2 · Stock' },
  lots: { label: 'Lots & péremption', short: 'Lots', icon: 'clock', perm: 'stock.view', render: renderLots, group: '2 · Stock' },
  inventory: { label: 'Couverture & rotation', short: 'Couverture', icon: 'chart', perm: 'reports.stock', render: renderInventory, group: '2 · Stock' },
  pos: { label: 'Caisse', short: 'Caisse', icon: 'cart', perm: 'pos.use', render: renderPos, group: '3 · Caisse & ventes' },
  sales: { label: 'Ventes & reçus', short: 'Ventes', icon: 'bill', perm: 'sales.view.own', render: renderSalesView, group: '3 · Caisse & ventes' },
  cash: { label: 'Caisse du jour', short: 'Caisse journée', icon: 'wallet', perm: 'pos.use', render: renderCashSessions, group: '3 · Caisse & ventes' },
  promotions: { label: 'Promotions', short: 'Promos', icon: 'tag', perm: 'sales.view.own', render: renderPromotions, group: '3 · Caisse & ventes' },
  payments: { label: 'Paiements en ligne', short: 'En ligne', icon: 'credit', perm: 'sales.view.own', render: renderPayments, group: '3 · Caisse & ventes' },
  clients: { label: 'Clients & crédits', short: 'Clients', icon: 'users', perm: 'clients.manage', render: renderClients, group: '4 · Clients & comptabilité' },
  loyalty: { label: 'Fidélité', short: 'Fidélité', icon: 'spark', perm: 'clients.manage', render: renderLoyalty, group: '4 · Clients & comptabilité' },
  accounting: { label: 'Comptabilité & factures', short: 'Compta', icon: 'file', perm: 'reports.view', render: renderAccounting, group: '4 · Clients & comptabilité' },
  finance: { label: 'Finance & marges', short: 'Finance', icon: 'chart', perm: 'reports.view', render: renderFinance, group: '4 · Clients & comptabilité' },
  expenses: { label: 'Dépenses', short: 'Dépenses', icon: 'bill', perm: 'reports.view', render: renderExpenses, group: '4 · Clients & comptabilité' },
  reports: { label: 'Rapports', short: 'Rapports', icon: 'chart', perm: 'reports.view', render: renderReports, group: '4 · Clients & comptabilité' },
  ai: { label: 'Intelligence', short: 'IA', icon: 'spark', perm: null, render: renderAI, group: '5 · Alertes & réglages' },
  notifications: { label: 'Notifications', short: 'Alertes', icon: 'bell', perm: null, render: renderNotifications, group: '5 · Alertes & réglages' },
  security: { label: 'Sécurité', short: 'Sécurité', icon: 'shield', perm: 'reports.view', render: renderSecurity, group: '5 · Alertes & réglages' },
  developer: { label: 'Espace développeur', short: 'Développeur', icon: 'code', perm: 'support.view', render: renderDeveloper, group: '5 · Alertes & réglages' },
  'support-instance': { label: 'Instance autorisée', short: 'Instance', icon: 'home', perm: 'support.instance', render: renderSupportInstance, group: '5 · Alertes & réglages' },
  subscription: { label: 'Abonnement', short: 'Abonnement', icon: 'credit', perm: 'settings.manage', render: renderSubscription, group: '5 · Alertes & réglages' },
  settings: { label: 'Paramètres', short: 'Réglages', icon: 'settings', perm: null, render: renderSettings, group: '5 · Alertes & réglages' },
};

const PERMS = {
  owner: ['*'],
  caissier: ['pos.use', 'sales.create', 'sales.view.own', 'products.view',
    'stock.view', 'clients.manage', 'notifications.view.own', 'reports.daily'],
  gerant: ['pos.use', 'sales.create', 'sales.view.own', 'products.view',
    'stock.view', 'clients.manage', 'notifications.view.own', 'reports.daily', 'reports.store', 'pressing.manage'],
  magasinier: ['products.view', 'stock.view', 'stock.manage',
    'purchases.manage', 'suppliers.manage', 'reports.stock', 'notifications.view.own'],
  developer: ['support.view'],
};

function currentActivity() { return activityOf(state.settings, state.stores, state.store); }

function renderProductsView(root, ctx) {
  if (isSimpleShop(state) && !ctx.params?.advanced) return renderShopProducts(root, ctx);
  if (currentActivity() === 'pressing') return renderPressingServices(root, ctx);
  return renderProducts(root, ctx);
}

function renderSalesView(root, ctx) {
  if (isSimpleShop(state)) return renderShopSales(root, ctx);
  return renderSales(root, ctx);
}

function portal() { return supportPortal(location); }

function allowed(viewKey) {
  const v = VIEWS[viewKey];
  if (!v) return false;
  if (viewKey === 'support-instance') return portal() === 'developer' && state.user?.role === 'developer' && state.user.supportScope === 'instance';
  if (viewKey === 'developer') return (portal() === 'developer' && state.user?.role === 'developer')
    || (portal() === 'owner' && state.user?.role === 'owner');
  if (portal() === 'developer') return false;
  if (portal() === 'owner') return false;
  if (state.user?.role === 'developer') return false;
  if (viewKey === 'shop-home' && !isSimpleShop(state)) return false;
  if (viewKey === 'pressing' && currentActivity() !== 'pressing') return false;
  if (currentActivity() === 'pressing' && ['stockcount', 'purchases', 'transfers', 'replenish', 'lots', 'inventory'].includes(viewKey)) return false;
  if (isSimpleShop(state) && !SHOP_MANAGER_VIEWS.includes(viewKey)) return false;
  const perms = state.user?.perms || PERMS[state.user?.role] || [];
  if (perms.includes('*')) return true;
  if (!v.perm) return true;
  return perms.includes(v.perm);
}

function viewFor(key) {
  const view = VIEWS[key];
  if (!view) return view;
  if (isSimpleShop(state)) {
    const names = { 'shop-home': ['Accueil', 'Accueil'], pos: ['Vendre', 'Vendre'], products: ['Mes produits', 'Produits'], sales: ['Ventes', 'Ventes'], settings: ['Mon compte', 'Mon compte'], notifications: ['Messages', 'Messages'] };
    if (names[key]) return { ...view, label: names[key][0], short: names[key][1], group: '1 · Ma boutique' };
  }
  if (currentActivity() === 'pressing') {
    const names = { products: ['Services & tarifs', 'Services'], clients: ['Clients du pressing', 'Clients'], pos: ['Paiement / caisse', 'Caisse'], dashboard: ['Résumé général', 'Résumé'] };
    if (names[key]) return { ...view, label: names[key][0], short: names[key][1] };
  }
  if (currentActivity() === 'boutique') {
    const names = { products: ['Mes produits', 'Produits'], pos: ['Vendre / caisse', 'Vendre'], sales: ['Ventes & reçus', 'Ventes'], team: ['Équipe de vente', 'Équipe'] };
    if (names[key]) return { ...view, label: names[key][0], short: names[key][1] };
  }
  return view;
}

function visibleViews() {
  let keys = Object.keys(VIEWS).filter(allowed);
  if (isSimpleShop(state)) keys = SHOP_MANAGER_VIEWS.filter((key) => keys.includes(key));
  else if (currentActivity() === 'pressing') {
    const order = ['pressing', 'products', 'clients', 'pos', 'sales', 'dashboard'];
    keys = [...order.filter((key) => keys.includes(key)), ...keys.filter((key) => !order.includes(key))];
  } else if (currentActivity() === 'boutique') {
    const order = ['dashboard', 'pos', 'products', 'sales', 'team'];
    keys = [...order.filter((key) => keys.includes(key)), ...keys.filter((key) => !order.includes(key))];
  }
  return keys.map((key) => [key, viewFor(key)]);
}

function defaultView() {
  if (portal() === 'developer' || portal() === 'owner') return 'developer';
  if (isSimpleShop(state)) return 'shop-home';
  if (currentActivity() === 'pressing' && allowed('pressing')) return 'pressing';
  if (currentActivity() === 'pressing' && allowed('pos')) return 'pos';
  return visibleViews()[0]?.[0] || 'settings';
}

function mobileTabs() {
  if (portal() === 'developer' || portal() === 'owner') return ['developer', 'support-instance'];
  if (isSimpleShop(state)) return SHOP_MOBILE_TABS;
  if (currentActivity() === 'pressing' && allowed('pressing')) return PRESSING_MOBILE_TABS;
  return MOBILE_TABS;
}

const MOBILE_TABS = ['dashboard', 'pos', 'products', 'notifications', 'settings'];

/* ------------------------------------------------------------------ */
/*  État de navigation                                                 */
/* ------------------------------------------------------------------ */
const nav = {
  current: '',
  cleanup: null,
  timer: null,
  wallTimer: null,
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

if (!window.__GESTISTOCK_DEMO__) startAppUpdates();

/* ------------------------------------------------------------------ */
/*  Démarrage                                                          */
/* ------------------------------------------------------------------ */
/* Abonnement requis (402) pendant l'utilisation : on bascule aussitôt
   sur l'écran de paiement, sans perdre la session. */
if (!window.__GESTISTOCK_DEMO__) setSubscriptionBlockedHandler((subscription) => {
  if (!subscription || portal() || state.user?.role === 'developer') return;
  state.subscription = subscription;
  if (!state.user || app.querySelector('#sub-wall')) return;
  renderShell({ reset: true });
});

if (!window.__GESTISTOCK_DEMO__) setUnauthorizedHandler(() => {
  setToken('');
  state.user = null;
  state.stores = [];
  state.settings = {};
  nav.current = '';
  stopLive();
  if (nav.timer) { clearInterval(nav.timer); nav.timer = null; }
  if (nav.cleanup) { try { nav.cleanup(); } catch { /* ignore */ } nav.cleanup = null; }
  renderAuth();
});

/* ------------------------------------------------------------------ */
/*  Hors connexion : bandeau + file d'attente des ventes               */
/* ------------------------------------------------------------------ */
let netBanner = null;
function renderNetBanner() {
  if (state.user?.role === 'developer' || portal()) { if (netBanner) netBanner.hidden = true; return; }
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
if (!portal()) startOfflineSync((n) => {
  toast(`${n} vente(s) hors connexion envoyée(s) au serveur`, { type: 'success', title: 'Synchronisé' });
  renderNetBanner();
  if (state.user && state.user.role !== 'developer') loadNotifications();
});
setTimeout(renderNetBanner, 400);

function acceptsPortal(user) {
  if (portal() === 'developer') return user?.role === 'developer';
  if (portal() === 'owner') return user?.role === 'owner';
  return user?.role !== 'developer';
}

function discardPortalToken(user) {
  if (portal() === 'owner' || (!portal() && user?.role === 'developer')) state.token = '';
  else setToken('');
}

async function boot() {
  if (!state.token) return renderAuth();
  if (app.querySelector('#boot-offline')) app.innerHTML = '<div class="center"><div class="spinner"></div></div>';
  try {
    const me = await api.get('/api/auth/me');
    if (!acceptsPortal(me.user)) {
      discardPortalToken(me.user);
      state.user = null;
      return renderAuth();
    }
    state.user = me.user;
    state.stores = me.stores || [];
    state.subscription = me.subscription || null;
    if (state.user?.role === 'developer') setStore('');
    if (!state.store || !state.stores.some((st) => st.id === state.store)) {
      state.store = me.currentStore || me.stores?.[0]?.id || '';
      if (state.store) setStore(state.store);
    }
    await loadSettings();
    window.__gsCurrency = state.settings.currency || 'FCFA';
    renderShell();
  } catch (err) {
    if (err.status === 401) { if (state.token) { setToken(''); renderAuth(); } return; }
    renderOfflineBoot(err);
  }
}

function renderOfflineBoot(err) {
  app.innerHTML = `<div class="center" id="boot-offline"><div class="card card-pad" style="max-width:460px;text-align:center"><div style="font-size:2rem">📴</div><h2 style="margin:8px 0">Connexion interrompue</h2><p class="soft small">${esc(err?.message || 'Le serveur est momentanément indisponible.')}</p><p class="small muted" style="margin-top:10px">Votre session et vos ventes en attente restent conservées sur cet appareil. Réessayez lorsque le réseau revient.</p><button class="btn btn-primary btn-block" id="boot-retry" style="margin-top:14px">Réessayer</button></div></div>`;
  app.querySelector('#boot-retry').addEventListener('click', boot);
}

window.addEventListener('online', () => { if (app.querySelector('#boot-offline')) boot(); });

function renderAuth() {
  if (nav.timer) { clearInterval(nav.timer); nav.timer = null; }
  if (nav.cleanup) { try { nav.cleanup(); } catch { /* ignore */ } nav.cleanup = null; }
  nav.current = '';
  stopLive();
  document.documentElement.removeAttribute('data-theme');
  renderLogin(app, { onDone: async () => {
    const me = await api.get('/api/auth/me');
    if (!acceptsPortal(me.user)) {
      discardPortalToken(me.user);
      state.user = null;
      return renderAuth();
    }
    state.user = me.user;
    state.stores = me.stores || [];
    state.subscription = me.subscription || null;
    if (state.user?.role === 'developer') setStore('');
    if (!state.stores.some((st) => st.id === state.store)) {
      state.store = me.currentStore || me.stores?.[0]?.id || '';
      if (state.store) setStore(state.store);
    }
    await loadSettings();
    window.__gsCurrency = state.settings.currency || 'FCFA';
    renderShell({ reset: true });
  } });
}

/* ------------------------------------------------------------------ */
/*  Coquille de l'application                                          */
/* ------------------------------------------------------------------ */
/* Écran de péage de l’abonnement.
   L’abonnement est un prérequis d’accès : tant qu’il n’est pas réglé
   (jamais payé, essai terminé, expiré ou résilié), l’application n’affiche
   QUE cet écran — pour tous les rôles, propriétaire compris. Le
   propriétaire y choisit l’offre mensuelle ou annuelle et paie ; les
   employés voient un message et se déconnectent. Aucun menu n’est
   accessible avant le paiement. */
function subscriptionWall() {
  const sub = state.subscription || {};
  const blockedSub = !!(state.subscription && sub.enabled && sub.blocked) && !portal();
  if (!blockedSub) return false;
  if (nav.timer) { clearInterval(nav.timer); nav.timer = null; }
  if (nav.cleanup) { try { nav.cleanup(); } catch { /* ignore */ } nav.cleanup = null; }
  stopLive();
  const isOwner = state.user?.role === 'owner';
  const business = sub.businessName || state.settings.businessName || 'votre commerce';
  const moneyIn = (amount, cur) => `${Math.round(Number(amount) || 0).toLocaleString('fr-FR')} ${cur || sub.currency || state.settings.currency || 'FCFA'}`;
  const label = sub.statusLabel || (sub.status === 'expired' ? 'Abonnement requis' : 'Abonnement à régler');
  app.innerHTML = `<div class="paywall" id="sub-wall">
    <div class="paywall-card">
      <div class="paywall-brand">
        <div class="brand-logo">📦</div>
        <div><div class="brand-name">GestiStock</div><div class="small muted">${esc(business)}</div></div>
      </div>
      <span class="pill pill-danger" id="sub-wall-pill">⛔ ${esc(label)}</span>
      <h1 id="sub-wall-title">${isOwner ? 'Activez votre abonnement pour ouvrir l’application' : 'Abonnement à régler'}</h1>
      <p class="soft small" id="sub-wall-lead">${isOwner
    ? 'Les menus de GestiStock s’ouvrent dès que l’abonnement est payé. Choisissez l’offre mensuelle ou annuelle ci-dessous : le paiement se fait sur une page sécurisée. Vous avez reçu un code d’essai du concepteur ? Utilisez « J’ai un code d’essai ».'
    : `L’abonnement GestiStock de « ${esc(business)} » n’est pas réglé : les menus sont fermés. Seul le propriétaire peut payer l’abonnement. Vos ventes et données restent enregistrées.`}</p>
      <div id="sub-wall-body"><div class="center"><div class="spinner"></div></div></div>
      <p class="small muted" id="sub-wall-status" aria-live="polite" style="margin-top:10px"></p>
      <div class="paywall-actions">
        <button class="btn" id="sub-wall-check">${icon('refresh')} ${isOwner ? 'Vérifier le paiement' : 'Vérifier à nouveau'}</button>
        ${isOwner ? `<button class="btn btn-ghost" id="sub-wall-trial">🎁 J’ai un code d’essai</button>` : ''}
        <button class="btn btn-ghost" id="sub-wall-logout">${icon('logout')} Se déconnecter</button>
      </div>
    </div>
  </div>`;
  let pendingToken = '';
  let busy = false;
  const say = (msg) => { const el = app.querySelector('#sub-wall-status'); if (el) el.textContent = msg || ''; };
  const logout = async () => {
    try { await api.post('/api/auth/logout'); } catch { /* session déjà fermée */ }
    setToken('');
    state.user = null;
    state.subscription = null;
    if (nav.wallTimer) { clearInterval(nav.wallTimer); nav.wallTimer = null; }
    const ev = new CustomEvent('gestistock:logout', { cancelable: true });
    if (!window.dispatchEvent(ev)) location.reload();
  };

  function renderBody(data) {
    const body = app.querySelector('#sub-wall-body');
    if (!body) return;
    if (!isOwner) {
      body.innerHTML = `<div class="insight danger" style="text-align:left"><span class="ii">🔒</span><div>
        <strong>${esc(data?.statusLabel || label)}</strong>
        <div class="small" style="margin-top:4px">Connecté(e) en tant que ${esc(state.user?.name || '')}. Dès que le propriétaire règle l’abonnement, l’application se rouvre automatiquement.</div>
      </div></div>`;
      return;
    }
    const plans = data?.plans || [];
    const provider = data?.provider || {};
    body.innerHTML = `
      <div class="plans-grid">
        ${plans.map((p) => `<div class="plan-card ${p.id === 'annual' ? 'featured' : ''}" data-plan="${esc(p.id)}">
          <div class="plan-head">
            <div><div class="plan-name">${esc(p.name)}</div><div class="small muted">${esc(p.description)}</div></div>
            ${p.savingsPercent > 0 ? `<span class="pill pill-success">-${Number(p.savingsPercent).toLocaleString('fr-FR')} %</span>` : ''}
          </div>
          <div class="plan-price">${moneyIn(p.price, p.currency)}<span class="plan-period"> / ${esc(p.periodLabel)}</span></div>
          <div class="small muted">${Number(p.days).toLocaleString('fr-FR')} jours d’accès${p.id === 'annual' ? ` · ${moneyIn(p.perMonth, p.currency)} par mois` : ''}</div>
          <ul class="plan-features">${(p.features || []).slice(0, 4).map((f) => `<li>${icon('check')} ${esc(f)}</li>`).join('')}</ul>
          <button class="btn ${p.id === 'annual' ? 'btn-primary' : ''} btn-block" data-buy="${esc(p.id)}" ${busy ? 'disabled' : ''}>Payer ${moneyIn(p.price, p.currency)}</button>
        </div>`).join('')}
      </div>
      <p class="small muted" style="margin-top:10px;text-align:left">Paiement via <strong>${esc(provider.label || 'Démonstration')}</strong>${provider.ready === false ? ' — prestataire non configuré, contactez l’éditeur de GestiStock.' : ''}. L’accès s’ouvre automatiquement dès la confirmation du paiement.</p>`;
    body.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => buy(b.dataset.buy)));
  }

  async function loadPlans() {
    try {
      const data = await api.get('/api/subscription');
      renderBody(data);
    } catch (err) { say(err.message); }
  }

  async function buy(planId) {
    if (busy) return;
    busy = true;
    app.querySelectorAll('[data-buy]').forEach((b) => { b.disabled = true; });
    say('Création du paiement…');
    try {
      const res = await api.post('/api/subscription/checkout', { planId });
      const order = res.order || {};
      pendingToken = String(res.publicUrl || '').split('/').pop() || order.id || '';
      const target = res.checkoutUrl || res.publicUrl || '';
      if (target) window.open(target, '_blank', 'noopener');
      say(order.provider === 'demo'
        ? 'Finalisez le paiement de démonstration sur la page ouverte, puis cliquez sur « Vérifier le paiement ».'
        : 'Terminez le paiement sur la page sécurisée ouverte, puis cliquez sur « Vérifier le paiement ».');
    } catch (err) { say(err.message); }
    finally {
      busy = false;
      app.querySelectorAll('[data-buy]').forEach((b) => { b.disabled = false; });
    }
  }

  async function check() {
    try {
      let stillBlocked = true;
      if (pendingToken && isOwner) {
        const res = await api.get(`/api/subscription/return/${encodeURIComponent(pendingToken)}`);
        if (res.subscription) state.subscription = res.subscription;
        if (res.order && res.order.status !== 'paid') {
          const labels = { pending: 'en attente de paiement', failed: 'paiement refusé', expired: 'demande expirée' };
          say(`Paiement ${labels[res.order.status] || res.order.status}.`);
        }
        stillBlocked = !!res.subscription?.blocked;
      } else {
        const me = await api.get('/api/auth/me');
        state.subscription = me.subscription || state.subscription;
        stillBlocked = !!state.subscription?.blocked;
      }
      if (!stillBlocked) {
        say('Paiement confirmé : ouverture de l’application…');
        if (nav.wallTimer) { clearInterval(nav.wallTimer); nav.wallTimer = null; }
        renderShell({ reset: true });
        return;
      }
      say(`Toujours bloqué (${state.subscription?.statusLabel || state.subscription?.status || ''}).`);
    } catch (err) { say(err.message); }
  }

  /* Code d’essai accordé par le concepteur de GestiStock : le propriétaire
     le saisit ici sans quitter l’écran de péage ; l’application se rouvre
     aussitôt jusqu’au terme de la période accordée. */
  function openTrialCode() {
    const m = openModal({
      title: 'Code d’essai', narrow: true,
      body: `<div class="insight info" style="margin-bottom:12px"><span class="ii">🎁</span><div>Le concepteur de GestiStock peut accorder une période d’essai d’une durée choisie. Saisissez le code reçu : l’application s’ouvre aussitôt jusqu’au terme de l’essai.</div></div>
        <div class="field"><label>Code d’essai</label><input class="input mono" id="sub-wall-trial-code" maxlength="400" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="gse_…" /></div>`,
      footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="sub-wall-trial-go">Activer l’essai</button>',
    });
    const input = m.overlay.querySelector('#sub-wall-trial-code');
    const button = m.overlay.querySelector('#sub-wall-trial-go');
    const submit = async () => {
      const code = input.value.trim();
      if (!code) return m.setError('Saisissez le code d’essai reçu.');
      button.disabled = true;
      try {
        const res = await api.post('/api/subscription/trial/redeem', { code });
        m.close();
        state.subscription = res.subscription || state.subscription;
        toast(`Période d’essai activée jusqu’au ${fmtDate(state.subscription?.trialEndsAt, false)}`, { type: 'success' });
        if (nav.wallTimer) { clearInterval(nav.wallTimer); nav.wallTimer = null; }
        renderShell({ reset: true });
      } catch (err) { m.setError(err.message); button.disabled = false; }
    };
    button.addEventListener('click', submit);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
    input.focus();
  }

  app.querySelector('#sub-wall-logout')?.addEventListener('click', logout);
  app.querySelector('#sub-wall-check')?.addEventListener('click', check);
  app.querySelector('#sub-wall-trial')?.addEventListener('click', openTrialCode);
  if (nav.wallTimer) clearInterval(nav.wallTimer);
  nav.wallTimer = setInterval(async () => {
    if (!app.querySelector('#sub-wall') || busy) return;
    try {
      const me = await api.get('/api/auth/me');
      const next = me.subscription || null;
      if (next && !next.blocked) {
        state.subscription = next;
        if (nav.wallTimer) { clearInterval(nav.wallTimer); nav.wallTimer = null; }
        renderShell({ reset: true });
      }
    } catch { /* silencieux */ }
  }, 15000);
  loadPlans();
  return true;
}

export function renderShell({ reset = false } = {}) {
  if (!state.user || !acceptsPortal(state.user)) {
    discardPortalToken(state.user);
    state.user = null;
    renderAuth();
    return;
  }
  if (subscriptionWall()) return;
  if (nav.wallTimer) { clearInterval(nav.wallTimer); nav.wallTimer = null; }
  const views = visibleViews();
  if (reset || !views.find(([k]) => k === nav.current)) nav.current = defaultView();
  const roleLabel = { owner: 'Propriétaire', caissier: 'Caissier', gerant: 'Gérant', magasinier: 'Magasinier', developer: 'Développeur (support)' }[state.user.role] || state.user.role;
  const isOwner = state.user.role === 'owner';
  const isSupport = state.user.role === 'developer';
  const privatePortal = !!portal();
  const simple = isSimpleShop(state);
  const activity = currentActivity();
  if (isSupport) setStore('');

  const navGroups = {};
  for (const [key, v] of views) {
    navGroups[v.group] = navGroups[v.group] || [];
    navGroups[v.group].push([key, v]);
  }

  app.innerHTML = `
    <div class="shell ${simple ? 'simple-shell' : ''}" data-activity="${activity}" data-role="${esc(state.user.role)}">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-logo">📦</div>
          <div>
            <div class="brand-name">GestiStock</div>
            <div class="brand-sub">${esc(state.settings.businessName || 'Ma boutique')} · ${ACTIVITIES[activity].icon} ${esc(ACTIVITIES[activity].label)}</div>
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
            ${isOwner && !privatePortal && state.store ? `<button class="btn btn-sm activity-switch-btn" id="activity-btn" title="Changer d’activité" aria-label="Changer d’activité"><span aria-hidden="true">${ACTIVITIES[activity].icon}</span><span class="hide-mobile">${esc(ACTIVITIES[activity].label)}</span></button>` : ''}
            ${!privatePortal && state.stores.length > 1 ? `
              <button class="btn btn-sm hide-mobile" id="store-btn" title="Changer de boutique" style="max-width:230px">
                ${icon('home')}<span class="truncate">${esc(currentStoreName())}</span>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 9l6 6 6-6"/></svg>
              </button>` : ''}
            ${!isSupport && !privatePortal && allowed('live') ? `<button class="pill" id="live-pill" title="Voir la caisse en direct, où que vous soyez"
              style="border:0;cursor:pointer;font:inherit;background:var(--green-50,#ecfdf5);color:var(--green-700,#047857)">
              <span class="dot-live"></span> <span class="hide-mobile">Caisse en direct</span>
            </button>` : ''}
            <button class="btn btn-icon" id="theme-btn" title="Mode sombre / clair">${icon('moon')}</button>
            ${!isSupport && !privatePortal && !simple ? `<button class="btn btn-icon" id="bell-btn" title="Notifications" style="position:relative">
              ${icon('bell')}
              <span class="badge-count" data-notif-badge hidden style="position:absolute;top:-4px;right:-4px">0</span>
            </button>` : ''}
            ${allowed('pos') ? `<button class="btn btn-primary" id="new-sale-btn">${icon('plus')}<span class="hide-mobile">${simple ? 'Vendre' : activity === 'pressing' ? 'Paiement / caisse' : 'Nouvelle vente'}</span><span class="only-mobile">${activity === 'pressing' && !simple ? 'Caisse' : 'Vendre'}</span></button>` : ''}
          </div>
        </header>
        <main class="content" id="view-root"></main>
      </div>

      <nav class="mobile-nav">
        ${mobileTabs().filter((k) => allowed(k)).slice(0, 5).map((k) => {
          const v = viewFor(k);
          return `<button data-view="${k}">
            ${icon(v.icon)}<span>${esc(v.short)}</span>
            ${k === 'notifications' ? '<span class="badge-count" data-notif-badge hidden>0</span>' : ''}
          </button>`;
        }).join('')}
        ${!mobileTabs().some((k) => allowed(k)) ? views.slice(0, 4).map(([k, v]) =>
          `<button data-view="${k}">${icon(v.icon)}<span>${esc(v.short)}</span></button>`).join('') : ''}
        ${!simple && !privatePortal ? `<button data-sheet="1">${icon('menu')}<span>Plus</span></button>` : ''}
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
  app.querySelector('#activity-btn')?.addEventListener('click', openActivitySwitcher);
  app.querySelector('#bell-btn')?.addEventListener('click', () => navigate('notifications'));
  /* Le bandeau « Caisse en direct » reste visible sur tous les écrans. */
  app.querySelector('#live-pill')?.addEventListener('click', () => navigate('live'));
  app.querySelector('#sub-nav-pill')?.addEventListener('click', () => navigate('subscription'));
  app.querySelector('#user-chip')?.addEventListener('click', () => navigate(isSupport ? 'developer' : 'settings'));
  app.querySelector('[data-sheet]')?.addEventListener('click', openMenuSheet);

  const themeBtn = app.querySelector('#theme-btn');
  const savedTheme = storage.get('gestistock.theme') || 'light';
  applyTheme(savedTheme);
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    storage.set('gestistock.theme', next);
  });

  if (!isSupport && !privatePortal) startLive();
  else stopLive();
  renderNetBanner();
  navigate(nav.current);
}

export function currentStoreName() {
  return state.stores.find((st) => st.id === state.store)?.name
    || state.settings.businessName || 'Ma boutique';
}

function openActivitySwitcher() {
  if (state.user?.role !== 'owner' || !state.store) return;
  const selected = currentActivity();
  const m = openModal({
    title: 'Changer d’activité',
    body: `<p class="help" style="margin-bottom:12px">L’interface change pour cette boutique. Vos ventes et produits restent enregistrés.</p><fieldset class="activity-fieldset"><legend>Quelle activité souhaitez-vous faire ?</legend><div class="activity-options">${ACTIVITY_IDS.map((id) => { const item = ACTIVITIES[id]; return `<label class="activity-option"><input type="radio" name="switch-activity" value="${id}" ${selected === id ? 'checked' : ''} /><span class="activity-icon" aria-hidden="true">${item.icon}</span><span><strong>${esc(item.label)}</strong><small>${esc(item.description)}</small></span></label>`; }).join('')}</div></fieldset>`,
    footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="activity-save">Changer</button>',
  });
  m.overlay.querySelector('#activity-save').addEventListener('click', async () => {
    const value = m.overlay.querySelector('[name="switch-activity"]:checked')?.value;
    if (!value || value === selected) { m.close(); return; }
    const button = m.overlay.querySelector('#activity-save'); button.disabled = true;
    try {
      const updated = await api.put(`/api/stores/${encodeURIComponent(state.store)}`, { activity: value });
      state.stores = state.stores.map((store) => store.id === state.store ? { ...store, activity: updated.activity || value } : store);
      await loadSettings();
      m.close(); renderShell({ reset: true });
      toast(`Interface ${ACTIVITIES[value].label} activée`, { type: 'success' });
    } catch (err) { m.setError(err.message); button.disabled = false; }
  });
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
      renderShell({ reset: true });
      toast(`Boutique : ${currentStoreName()}`, { type: 'info' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }));
}

/* Menu complet sur téléphone */
function openMenuSheet() {
  const views = visibleViews();
  const roleLabel = { owner: 'Propriétaire', caissier: 'Caissier', gerant: 'Gérant', magasinier: 'Magasinier', developer: 'Développeur (support)' }[state.user.role] || state.user.role;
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
      renderShell({ reset: true });
      toast(`Boutique : ${currentStoreName()}`, { type: 'info' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });
  m.overlay.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
    m.close();
    navigate(b.dataset.go);
  }));
  m.overlay.querySelector('[data-logout]').addEventListener('click', async () => {
    m.close();
    if (state.user?.role === 'developer') {
      try { await api.post('/api/auth/logout'); } catch { /* session déjà expirée */ }
    }
    setToken('');
    state.user = null;
    stopLive();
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
  if (!state.user || !acceptsPortal(state.user)) return renderShell();
  if (state.subscription?.enabled && state.subscription.blocked && !portal()) {
    renderShell();
    return;
  }
  if (!VIEWS[key] || !allowed(key)) key = defaultView();
  nav.current = key;
  const view = viewFor(key);
  nav.els.title.textContent = view.label;
  nav.els.sub.textContent = key === 'dashboard' ? todayLabel() : subtitleFor(key);

  app.querySelectorAll('.nav-item, .mobile-nav button').forEach((b) => {
    const active = b.dataset.view === key;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });

  if (nav.cleanup) { try { nav.cleanup(); } catch { /* ignore */ } nav.cleanup = null; }
  if (nav.timer) { clearInterval(nav.timer); nav.timer = null; }
  const previousRoot = nav.els.root;
  const root = document.createElement('main');
  root.id = 'view-root';
  root.className = 'content';
  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';
  root.dataset.view = key;
  if (previousRoot?.parentNode) previousRoot.replaceWith(root);
  else app.querySelector('.main')?.appendChild(root);
  nav.els.root = root;

  const api2 = {
    params,
    navigate,
    refreshShell: () => refreshBadges(),
    refreshActivity: (options = {}) => renderShell(options),
    user: state.user,
    setTimer: (fn, ms) => { if (nav.els.root === root) nav.timer = setInterval(fn, ms); },
    setCleanup: (fn) => { if (nav.els.root === root) nav.cleanup = fn; },
    go: (key) => navigate(key),
    setSub: (txt) => { if (nav.els.root === root) nav.els.sub.textContent = txt; },
    setTitle: (txt) => { if (nav.els.root === root) nav.els.title.textContent = txt; },
  };
  const showError = (err) => {
    if (nav.els.root !== root) return;
    console.error(err);
    root.innerHTML = `<div class="card card-pad"><div class="insight danger">Erreur d'affichage : ${esc(err.message)}</div></div>`;
  };
  try {
    Promise.resolve(view.render(root, api2)).catch(showError);
  } catch (err) { showError(err); }
  window.scrollTo({ top: 0 });
}

function subtitleFor(key) {
  if (isSimpleShop(state)) return ({ 'shop-home': 'Choisissez ce que vous voulez faire', pos: 'Touchez un produit, puis appuyez sur Vendre', products: 'Prix et quantités, en un regard', sales: 'Les ventes de votre boutique', settings: 'Votre code et votre compte', notifications: 'Vos messages' })[key] || todayLabel();
  if (currentActivity() === 'pressing') return ({ pressing: 'À laver, en lavage, prêt et remis', products: 'Vos services et leurs prix', clients: 'Les clients de votre pressing', pos: 'Encaisser un service' })[key] || subtitleGeneric(key);
  return subtitleGeneric(key);
}

function subtitleGeneric(key) {
  switch (key) {
    case 'pos': return 'Encaissez et le stock se met à jour automatiquement';
    case 'live': return 'Les ventes du jour, à la seconde, où que vous soyez';
    case 'team': return 'Qui a vendu quoi : le détail par caissier';
    case 'products': return 'Catalogue, quantités et seuils d’alerte';
    case 'sales': return 'Historique et annulations';
    case 'clients': return 'Crédits en cours et règlements';
    case 'purchases': return 'Entrées de marchandises et fournisseurs';
    case 'transfers': return 'Suivre les envois, réceptions partielles et écarts de stock';
    case 'replenish': return 'Demander à une autre boutique de fournir les articles en rupture';
    case 'lots': return 'Dates de péremption, alertes et retrait des lots périmés';
    case 'inventory': return 'Jours de couverture, rotation et taux de rupture';
    case 'payments': return 'Liens de paiement, réservations de stock et rapprochement';
    case 'subscription': return 'Offres mensuelle et annuelle, échéances et paiements de l’abonnement';
    case 'notifications': return 'Tout ce qui se passe dans votre commerce';
    case 'reports': return 'Recettes, marges et performances';
    case 'ai': return 'Prévisions, réapprovisionnement et alertes intelligentes';
    case 'security': return 'Journal des modifications et protection du logiciel';
    case 'developer': return 'Code source et diagnostic technique en lecture seule';
    case 'support-instance': return 'Données du commerce autorisées, en lecture seule';
    case 'settings': return 'Boutique, équipe et alertes';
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
      if (['sale', 'large_sale', 'credit', 'cancel', 'low_stock', 'out_of_stock', 'expense', 'payment', 'purchase', 'transfer', 'online_payment', 'replenishment', 'return', 'expiry', 'daily_summary'].includes(notif.type)) {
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
  if (state.user?.role === 'developer' || portal()) return;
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

async function revalidateSupport() {
  if (state.user?.role !== 'developer') return;
  try { await api.get('/api/auth/me'); } catch { /* 401 : le gestionnaire global ferme la session */ }
}

/* Rafraîchissement périodique léger (filet de sécurité si SSE coupé) */
setInterval(() => {
  if (state.user) refreshBadges();
}, 60000);
setInterval(revalidateSupport, 15000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.user) return;
  if (state.user.role === 'developer') revalidateSupport();
  else refreshBadges();
});

if (!window.__GESTISTOCK_DEMO__) boot();
