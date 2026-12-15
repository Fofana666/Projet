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
import { toast, openModal, esc } from '../js/ui.js';
import { ACTIVITIES, ACTIVITY_IDS, DEFAULT_ACTIVITY, canMovePressingStatus, isActivity } from '../js/activities.js';
import { renderLogin } from '../js/views/auth.js';
import { APP_VERSION } from '../js/version.js';

/* ------------------------------------------------------------------ */
/*  1. Données enregistrées                                            */
/* ------------------------------------------------------------------ */
import { demoData as boot } from './api-data.js';
window.__GESTISTOCK_DEMO__ = true;
window.__gsCurrency = boot.accounts?.owner?.settings?.currency || 'FCFA';

const ACCOUNTS = [
  { key: 'owner', label: 'Propriétaire', pin: '1234', hint: 'Tout voir : caisse en direct, marges, comptabilité' },
  { key: 'gerant', label: 'Gérant', pin: '5555', hint: 'Boutique simple : vendre, produits et ventes' },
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
  dayOffset: 0,          // 0 = aujourd’hui ; -1 = veille
  activity: DEFAULT_ACTIVITY,
  storeActivities: {},
};

/* Décale les dates d'une réponse (la démo reste toujours « aujourd'hui ») */
function shiftDates(node) {
  const now = new Date(); const recorded = new Date(boot.generatedAt);
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(recorded.getUTCFullYear(), recorded.getUTCMonth(), recorded.getUTCDate())) / 86400000) + demo.dayOffset;
  const delta = days * 86400000;
  const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}|$)/.test(v);
  const walk = (value) => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = walk(v);
      return out;
    }
    if (isDate(value)) { const shifted = new Date(new Date(value).getTime() + delta); return value.length === 10 ? shifted.toISOString().slice(0, 10) : shifted.toISOString(); }
    return value;
  };
  return walk(node);
}

/* Endpoints jamais enregistrés : on renvoie une réponse vide cohérente
   (l'écran s'affiche avec un état vide, au lieu d'une erreur). */
/* Nouveaux endpoints de la démo (lots, retours, couverture, paiements en ligne,
   réassort) : réponse vide typée quand l'instantané ne les contient pas. */
const NEW_ENDPOINTS = {
  '/api/lots': { lots: [], counts: { active: 0, expiring: 0, expired: 0, disposed: 0 } },
  '/api/returns': { returns: [], counts: {} },
  '/api/payment-orders': { orders: [], counts: { total: 0, pending: 0, paid: 0, failed: 0, expired: 0, refunded: 0 } },
  '/api/payments/providers': {
    provider: 'demo', label: 'Démonstration', ready: true, enabled: true, missing: [], country: 'FR', currency: 'FCFA',
    webhookUrls: {}, patterns: [],
  },
  '/api/payments/reconciliation': { day: new Date().toISOString().slice(0, 10), counts: {}, totals: {}, byProvider: [], orders: [], inconsistent: [], lastRunAt: null },
  '/api/replenishments': { requests: [], counts: { total: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 } },
  '/api/replenishments/suggestions': { products: [], others: [] },
  '/api/stats/inventory': {
    days: 30, generatedAt: new Date().toISOString(),
    totals: { products: 0, stockValue: 0, stockSaleValue: 0, costOfGoodsSold: 0, soldQty: 0, revenue: 0 },
    kpi: { coverageDays: null, rotation: null, rotationAnnualized: null, ruptureRate: 0, outOfStock: 0, lowStock: 0, trackedWithSales: 0, avgCoverageDays: null, leadDays: 7, toOrder: 0 },
    products: [], stockouts: [], risky: [],
  },
};

const EMPTY = {
  '/api/autocomplete': [],
  '/api/invoices/settings': {},
  '/api/ai/settings': {},
  '/api/loyalty/settings': { loyaltyEnabled: true, loyaltyPointPerAmount: 500, loyaltyPointValue: 5, loyaltyMinRedeem: 500 },
  '/api/security/sessions': [],
  '/api/security/audit-integrity': { ok: true, entries: 0 },
  '/api/support/invites': { invites: [] },
  '/api/support/instance': { section: 'overview', stores: [], store: null, totals: { products: 0, sales: 0, clients: 0 }, rows: [] },
  '/api/support/diagnostics': {
    app: 'GestiStock', version: APP_VERSION, runtime: 'demo', nodeVersion: '', storage: 'Démonstration statique',
    dataDir: '—', sourceUrl: 'https://github.com/Fofana666/Projet', backups: { count: 0, lastAt: null, automaticHours: 0 },
    audit: { integrity: true, checked: 0, serverErrors24h: 0, loginFailures24h: 0 },
    firewall: { blocked: 0, watched: 0 }, session: null, demo: true,
  },
};

function emptyFor(clean) {
  const pathOnly = clean.split('?')[0];
  if (EMPTY[clean] !== undefined) return EMPTY[clean];
  if (EMPTY[pathOnly] !== undefined) return EMPTY[pathOnly];
  if (NEW_ENDPOINTS[pathOnly] !== undefined) {
    const blank = NEW_ENDPOINTS[pathOnly];
    /* Couverture : si un instantané existe, on le sert même pour un autre filtre */
    if (pathOnly === '/api/stats/inventory') {
      const nearInv = Object.keys(boot.users[demo.accountKey] || {})
        .filter((k) => k.split('?')[0] === pathOnly)
        .sort((a, b) => b.length - a.length)[0];
      if (nearInv) return boot.users[demo.accountKey][nearInv];
    }
    return blank;
  }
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

const demoServices = [
  { id: 'demo-service-1', name: 'Lavage et repassage', price: 1500, kind: 'service', stock: 0, state: 'ok', active: true, unit: 'service' },
  { id: 'demo-service-2', name: 'Repassage', price: 750, kind: 'service', stock: 0, state: 'ok', active: true, unit: 'service' },
  { id: 'demo-service-3', name: 'Couverture', price: 3000, kind: 'service', stock: 0, state: 'ok', active: true, unit: 'service' },
];
const demoOrders = [];
const demoSales = [];
function currentDemoStore() { return state.store || boot.accounts[demo.accountKey]?.store || ''; }
function demoActivity(storeId = currentDemoStore()) { return demo.storeActivities[storeId] || demo.activity; }
function demoStore(store) {
  const activity = demoActivity(store.id);
  const original = boot.accounts.owner.stores?.find((item) => item.id === store.id)?.name;
  const name = activity === 'pressing' ? String(store.name || '').replace(/^(Boutique|Dépôt|Commerce)/, 'Pressing') : activity === 'commercant' ? String(store.name || '').replace(/^(Boutique|Dépôt|Pressing)/, 'Commerce') : /^(Pressing|Commerce)/.test(String(store.name || '')) && original ? original : store.name;
  return { ...store, name, activity };
}
function demoSettings() {
  const base = boot.users[demo.accountKey]?.['/api/settings'] || {};
  return { ...base, businessName: demo.activity === 'pressing' ? 'Pressing Awa' : demo.activity === 'commercant' ? 'Commerce Awa' : 'Boutique Awa', activity: demoActivity(), defaultActivity: demo.activity };
}
function demoMe() {
  const base = boot.users[demo.accountKey]?.['/api/auth/me'] || {};
  const user = { ...(base.user || {}), perms: [...(base.user?.perms || [])] };
  if (user.role === 'gerant' && !user.perms.includes('pressing.manage')) user.perms.push('pressing.manage');
  const stores = (base.stores || boot.accounts[demo.accountKey]?.stores || []).map(demoStore);
  return { ...base, user, stores, subscription: { ...demoSubscription }, activity: demoActivity(base.currentStore || stores[0]?.id) };
}
function demoStores() {
  const base = boot.users.owner?.['/api/stores'] || { stores: boot.accounts.owner.stores, stats: [] };
  const allowed = demo.accountKey === 'owner' ? null : (boot.users[demo.accountKey]?.['/api/auth/me']?.stores || []).map((store) => store.id);
  return { ...base, stores: (base.stores || []).filter((store) => !allowed || allowed.includes(store.id)).map(demoStore), current: currentDemoStore() };
}
function seedOrders(storeId) {
  if (demoOrders.some((order) => order.storeId === storeId)) return;
  const now = new Date(); const due = new Date(now); due.setDate(due.getDate() + 1);
  const date = due.toISOString().slice(0, 10);
  const samples = [['Awa Koné', 'Lavage et repassage', 3, 4500, 'received'], ['Mariam Diaby', 'Couverture', 1, 3000, 'washing'], ['Yao Kouadio', 'Repassage', 4, 3000, 'ready']];
  samples.forEach(([clientName, service, qty, price, status], i) => demoOrders.push({ id: `demo-order-${storeId}-${i}`, number: `PR-${String(i + 1).padStart(4, '0')}`, storeId, storeName: demoStores().stores.find((store) => store.id === storeId)?.name || '', clientName, clientPhone: i === 0 ? '07 00 00 00 00' : '', service, qty, price, status, dueDate: date, notes: '', createdAt: now.toISOString(), updatedAt: now.toISOString() }));
}
function activityButtons() {
  return `<div class="demo-activities" aria-label="Choisir une activité">${ACTIVITY_IDS.map((id) => `<button type="button" data-activity="${id}" class="${demo.activity === id ? 'active' : ''}" aria-pressed="${demo.activity === id}"><span aria-hidden="true">${ACTIVITIES[id].icon}</span><strong>${esc(ACTIVITIES[id].label)}</strong></button>`).join('')}</div>`;
}
function bindActivities(root, after) {
  root.querySelectorAll('[data-activity]').forEach((button) => button.addEventListener('click', () => {
    demo.activity = button.dataset.activity; demo.storeActivities = {};
    if (state.user) { state.settings = demoSettings(); state.stores = state.stores.map(demoStore); }
    after?.();
  }));
}

/* Abonnement en démonstration : instance abonnée (offre annuelle) pour que
   la vue « Abonnement » soit lisible sans calculatrice ; tout achat est
   simulé côté navigateur, rien n'est envoyé. */
const demoSubscriptionPayments = [
  { id: 'demo-pay-sub-1', number: `ABO-${boot.year}-0001`, purpose: 'subscription', planId: 'annual', planName: 'Abonnement annuel', period: 'year', periodDays: 365, total: 50000, currency: 'FCFA', status: 'paid', statusLabel: 'Payée', provider: 'demo', providerLabel: 'Démonstration', createdAt: new Date(Date.now() - 40 * 86400000).toISOString(), paidAt: new Date(Date.now() - 40 * 86400000).toISOString(), subscriptionUntil: new Date(Date.now() + 325 * 86400000).toISOString() },
];
const demoSubscription = {
  enabled: true, status: 'active', statusLabel: 'Abonnement actif', active: true, blocked: false, grace: false,
  daysLeft: 325, planId: 'annual', planName: 'Abonnement annuel', period: 'year',
  paidUntil: new Date(Date.now() + 325 * 86400000).toISOString(),
  trialEndsAt: new Date(Date.now() - 26 * 86400000).toISOString(), graceEndsAt: null,
  cancelAtPeriodEnd: false, autoRenew: true, startedAt: new Date(Date.now() - 40 * 86400000).toISOString(),
  lastPaidAt: new Date(Date.now() - 40 * 86400000).toISOString(), lastPaymentNumber: `ABO-${boot.year}-0001`,
  currency: 'FCFA', trialDays: 0, graceDays: 3, reminderDays: 7, editable: true,
};
function demoSubscriptionPayload() {
  const currency = state.settings.currency || 'FCFA';
  const monthly = 5000; const annual = 50000;
  const planFeatures = [
    'Caisse, ventes, stock et clients sans limite',
    'Multi-boutiques, équipe, transferts et réassort',
    'Rapports, comptabilité, dépenses et intelligence locale',
    'Paiements en ligne, notifications push et sauvegardes',
  ];
  const plans = [
    { id: 'monthly', name: 'Mensuel', label: 'Abonnement mensuel', period: 'month', periodLabel: 'mois', days: 30, price: monthly, currency, perMonth: monthly, savingsPercent: 0, description: 'Toutes les fonctions de GestiStock, sans engagement, renouvelable chaque mois.', features: planFeatures },
    { id: 'annual', name: 'Annuel', label: 'Abonnement annuel', period: 'year', periodLabel: 'an', days: 365, price: annual, currency, perMonth: Math.round(annual / 12), savingsPercent: Math.round((1 - annual / (monthly * 12)) * 100), description: 'Douze mois d’accès en un seul paiement : 17 % économisés par rapport au mensuel.', features: planFeatures },
  ];
  const owner = demo.accountKey === 'owner';
  return {
    ...demoSubscription, currency, plans, editable: true,
    provider: { provider: 'demo', label: 'Démonstration', ready: true, enabled: true, missing: [] },
    ...(owner ? {
      payments: demoSubscriptionPayments,
      settings: {
        subscriptionEnabled: true, subscriptionGraceDays: 3,
        subscriptionReminderDays: 7, subscriptionMonthlyPrice: monthly, subscriptionAnnualPrice: annual,
      },
    } : {}),
  };
}

async function demoRequest(method, path, body) {
  await new Promise((r) => setTimeout(r, 90));   // petit délai, comme en vrai
  const clean = path.replace(/^https?:\/\/[^/]+/, '');
  const route = clean.split('?')[0];
  const query = new URLSearchParams(clean.split('?')[1] || '');
  if (method === 'GET' && route === '/api/auth/me') return demoMe();
  if (method === 'GET' && route === '/api/settings') return demoSettings();
  if (method === 'GET' && route === '/api/subscription') return demoSubscriptionPayload();
  if (method === 'POST' && route === '/api/subscription/trial/redeem') {
    throw new ApiError('Démonstration : les codes d’essai du concepteur s’utilisent sur une installation réelle.', 403);
  }
  if (method === 'POST' && route === '/api/subscription/resume') {
    demoSubscription.cancelAtPeriodEnd = false; demoSubscription.autoRenew = true;
    return { ...demoSubscription, subscription: demoSubscription };
  }
  if (method === 'POST' && route === '/api/subscription/cancel') {
    demoSubscription.cancelAtPeriodEnd = true; demoSubscription.autoRenew = false;
    return { ...demoSubscription, subscription: demoSubscription };
  }
  if (method === 'POST' && route === '/api/subscription/checkout') {
    const plan = String(body?.planId || body?.plan || 'monthly');
    if (!['monthly', 'annual'].includes(plan)) throw new ApiError('Offre inconnue : choisissez l’abonnement mensuel ou annuel.', 400);
    const now = new Date();
    const days = plan === 'annual' ? 365 : 30;
    const order = {
      id: `demo-pay-sub-${Date.now()}`, number: `ABO-${boot.year}-${String(demoSubscriptionPayments.length + 1).padStart(4, '0')}`,
      purpose: 'subscription', planId: plan, planName: plan === 'annual' ? 'Abonnement annuel' : 'Abonnement mensuel',
      period: plan === 'annual' ? 'year' : 'month', periodDays: days, total: plan === 'annual' ? 50000 : 5000,
      currency: state.settings.currency || 'FCFA', status: 'pending', statusLabel: 'En attente',
      provider: 'demo', providerLabel: 'Démonstration', createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 30 * 60000).toISOString(), subscriptionUntil: null,
      publicUrl: '', checkoutUrl: '',
    };
    demoSubscriptionPayments.unshift(order);
    return { order, publicUrl: '', checkoutUrl: '', subscription: demoSubscriptionPayload() };
  }
  if (method === 'POST' && /^\/api\/subscription\/payments\/[^/]+\/verify$/.test(route)) {
    const id = route.split('/')[4];
    const order = demoSubscriptionPayments.find((p) => p.id === id);
    if (!order) throw new ApiError('Paiement d’abonnement introuvable.', 404);
    if (order.status === 'pending') {
      const now = new Date(); const days = Number(order.periodDays || 30);
      order.status = 'paid'; order.statusLabel = 'Payée'; order.paidAt = now.toISOString();
      const base = Math.max(Date.now(), Date.parse(demoSubscription.paidUntil || 0) || 0);
      order.subscriptionUntil = new Date(base + days * 86400000).toISOString();
      demoSubscription.status = 'active'; demoSubscription.statusLabel = 'Abonnement actif'; demoSubscription.blocked = false; demoSubscription.active = true;
      demoSubscription.planId = order.planId; demoSubscription.planName = order.planName; demoSubscription.period = order.period;
      demoSubscription.paidUntil = order.subscriptionUntil;
      demoSubscription.daysLeft = Math.ceil((Date.parse(order.subscriptionUntil) - Date.now()) / 86400000);
      demoSubscription.lastPaidAt = order.paidAt; demoSubscription.lastPaymentNumber = order.number;
    }
    return { order, subscription: demoSubscriptionPayload() };
  }
  if (method === 'POST' && /^\/api\/subscription\/payments\/[^/]+\/cancel$/.test(route)) {
    const id = route.split('/')[4];
    const order = demoSubscriptionPayments.find((p) => p.id === id);
    if (!order) throw new ApiError('Paiement d’abonnement introuvable.', 404);
    if (order.status !== 'pending') throw new ApiError(`Ce paiement est déjà « ${order.statusLabel || order.status} »`, 409);
    order.status = 'expired'; order.statusLabel = 'Expirée';
    return { order, subscription: demoSubscriptionPayload() };
  }
  if (method === 'PUT' && route === '/api/settings' && body && (body.subscriptionEnabled !== undefined || body.subscriptionMonthlyPrice !== undefined || body.subscriptionAnnualPrice !== undefined || body.subscriptionGraceDays !== undefined || body.subscriptionReminderDays !== undefined)) {
    if (body.subscriptionEnabled !== undefined) demoSubscription.enabled = !!body.subscriptionEnabled;
    return { ...demoSettings(), ...body };
  }
  if (method === 'GET' && route === '/api/stores') return demoStores();
  if (method === 'GET' && route === '/api/pressing-orders') {
    const storeId = currentDemoStore(); seedOrders(storeId);
    return demoOrders.filter((order) => order.storeId === storeId && (!query.get('status') || order.status === query.get('status')));
  }
  if (method === 'GET' && route === '/api/products' && demoActivity() === 'pressing') return query.get('active') === '0' || query.get('state') || query.get('kind') === 'product' ? [] : demoServices.map((service) => ({ ...service }));
  if (method === 'GET' && route === '/api/products' && query.get('kind') === 'service') return [];
  if (method === 'GET' && route === '/api/products' && query.get('state') === 'low') {
    const rows = findRecorded(demo.accountKey, '/api/products') || [];
    return rows.filter((product) => product.state !== 'ok');
  }
  if (method === 'GET' && route === '/api/sales') {
    const recorded = findRecorded(demo.accountKey, '/api/sales?limit=200') || [];
    const recordedRows = shiftDates(recorded);
    const rows = [...demoSales.filter((sale) => sale.storeId === currentDemoStore()), ...recordedRows.filter((sale) => !sale.storeId || sale.storeId === currentDemoStore())];
    const from = query.get('from'); const to = query.get('to');
    const today = query.get('today') === '1' ? new Date().toISOString().slice(0, 10) : '';
    const cashier = query.get('cashierId');
    return rows.filter((sale) => (!today || sale.createdAt.slice(0, 10) === today) && (!from || sale.createdAt >= from) && (!to || sale.createdAt <= to) && (!cashier || sale.cashierId === cashier)).slice(0, Number(query.get('limit') || 100));
  }
  if (method === 'PUT' && route === '/api/settings' && body?.activity) {
    if (!isActivity(body.activity)) throw new ApiError('Activité inconnue.', 400);
    demo.activity = body.activity; demo.storeActivities = {};
    state.settings = demoSettings(); state.stores = state.stores.map(demoStore);
    return demoSettings();
  }
  if (method === 'POST' && /^\/api\/stores\/[^/]+\/switch$/.test(route)) {
    const id = route.split('/')[3]; const store = demoStores().stores.find((item) => item.id === id);
    if (!store) throw new ApiError('Boutique introuvable.', 404);
    setStore(id); return { ok: true, store };
  }
  if (method === 'PUT' && /^\/api\/stores\/[^/]+$/.test(route)) {
    const id = route.split('/')[3]; const store = demoStores().stores.find((item) => item.id === id);
    if (!store) throw new ApiError('Boutique introuvable.', 404);
    if (body?.activity && isActivity(body.activity)) {
      demo.storeActivities[id] = body.activity;
      if (id === boot.accounts.owner.stores?.[0]?.id) demo.activity = body.activity;
    }
    return demoStore({ ...store, ...body });
  }
  if (method === 'POST' && route === '/api/pressing-orders') {
    const storeId = currentDemoStore(); seedOrders(storeId);
    if (String(body?.clientName || '').trim().length < 2 || String(body?.service || '').trim().length < 2) throw new ApiError('Indiquez le nom du client et le service.', 400);
    const order = { ...body, id: `demo-order-${Date.now()}`, number: `PR-${String(demoOrders.filter((item) => item.storeId === storeId).length + 1).padStart(4, '0')}`, storeId, qty: Number(body.qty || 1), price: Number(body.price || 0), status: 'received', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    demoOrders.unshift(order); return order;
  }
  if (method === 'PATCH' && /^\/api\/pressing-orders\/[^/]+$/.test(route)) {
    const order = demoOrders.find((item) => item.id === route.split('/')[3] && item.storeId === currentDemoStore());
    if (!order) throw new ApiError('Commande introuvable.', 404);
    if (body?.status && !canMovePressingStatus(order.status, body.status)) throw new ApiError('Changement impossible.', 400);
    if (body?.status) order.status = body.status;
    order.updatedAt = new Date().toISOString(); return order;
  }
  if (method === 'GET' && route === '/api/returns') {
    const recorded = findRecorded(demo.accountKey, '/api/returns');
    if (recorded) return shiftDates(recorded);
    return { returns: [], counts: {} };
  }
  if (method === 'POST' && route === '/api/returns') {
    throw new ApiError('Démonstration : enregistrez un retour depuis une vente réelle dans l’application serveur.', 403);
  }
  if (method === 'GET' && route === '/api/payment-orders') {
    const recorded = findRecorded(demo.accountKey, clean);
    if (recorded) return shiftDates(recorded);
    return NEW_ENDPOINTS['/api/payment-orders'];
  }
  if (method === 'GET' && route === '/api/payments/providers') {
    const recorded = findRecorded(demo.accountKey, clean);
    return recorded ? shiftDates(recorded) : NEW_ENDPOINTS['/api/payments/providers'];
  }
  if (method === 'POST' && route === '/api/payments/reconcile') {
    const recorded = findRecorded(demo.accountKey, '/api/payments/reconciliation');
    if (recorded) return shiftDates(recorded);
    return { ...NEW_ENDPOINTS['/api/payments/reconciliation'], lastRunAt: new Date().toISOString() };
  }
  if (method === 'POST' && route === '/api/replenishments') {
    throw new ApiError('Démonstration : les demandes de réassort sont enregistrées uniquement dans l’application serveur.', 403);
  }
  if (method === 'POST' && route === '/api/products' && body?.kind === 'service') {
    const service = { ...body, id: `demo-service-${Date.now()}`, stock: 0, state: 'ok', active: true }; demoServices.push(service); return service;
  }
  if (method === 'PUT' && /^\/api\/products\/[^/]+$/.test(route) && body?.kind === 'service') {
    const service = demoServices.find((item) => item.id === route.split('/')[3]);
    if (!service) throw new ApiError('Service introuvable.', 404);
    Object.assign(service, body); return service;
  }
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
    items, subtotal, discount, tax: 0, total, paid, change: Math.max(0, Number(body.cashReceived ?? paid) - total),
    ...(body.cashReceived !== undefined ? { cashReceived: Number(body.cashReceived) } : {}),
    paymentMethod: body.paymentMethod || 'espèces', clientId: body.clientId || '',
    clientName: body.clientName || '', cashierId: state.user?.id || '', cashierName: state.user?.name || '',
    note: '', cancelled: false, createdAt: now.toISOString(), due: Math.max(0, total - paid),
  };
  demoSales.unshift(sale);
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
  const adapted = demoMe();
  state.user = adapted.user?.id ? adapted.user : (me?.user || { id: key, name: acc.name, role: acc.role, roleLabel: acc.roleLabel });
  state.stores = adapted.stores || me?.stores || acc.stores || [];
  state.roles = adapted.roles || me?.roles || {};
  state.online = true;
  setStore(me?.currentStore || acc.store || state.stores[0]?.id || '');
  state.settings = demoSettings();
  window.__gsCurrency = state.settings.currency || 'FCFA';
  const { renderShell } = await import('../js/app.js');
  renderShell({ reset: true });
  toast(`Bienvenue ${acc.name} — vous êtes en mode démonstration`, { type: 'info', title: 'Démo' });
  startDemoLive();
}

function renderDemoLogin() {
  document.documentElement.removeAttribute('data-theme');
  app.innerHTML = `
    <div class="boot-splash demo-splash">
      <div class="boot-logo">📦</div>
      <div class="boot-title">GestiStock</div>
      <div class="boot-sub">Démonstration en ligne — choisissez une activité puis un profil</div>
      ${activityButtons()}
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
        Lecture seule : les essais ne sont pas conservés après rechargement.<br>
        Les données sont celles d'une vraie boutique de démonstration (Cocody / Yopougon).
      </div>
      <button class="btn demo-real" id="demo-real">Écran de connexion réel</button>
    </div>`;
  bindActivities(app, renderDemoLogin);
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
    <span class="demo-banner-text">Données de démonstration · essais non conservés</span>
    <button id="demo-switch">Changer de profil</button>`;
  document.body.appendChild(bar);
  bar.querySelector('#demo-switch').addEventListener('click', () => {
    const m = openModal({
      title: 'Changer de profil',
      narrow: true,
      body: `<p class="help" style="margin-bottom:8px">Activité de démonstration</p>${activityButtons()}<div class="stack" style="gap:8px;margin-top:12px">${ACCOUNTS.map((a) => {
        const acc = accountByKey(a.key);
        const active = a.key === demo.accountKey;
        return `<button class="btn ${active ? 'btn-primary' : ''}" data-switch="${a.key}" style="justify-content:flex-start;text-align:left">
          <strong>${a.label}</strong> &nbsp;<span class="muted">${acc?.name || ''}</span>
        </button>`;
      }).join('')}
      <p class="help" style="margin-top:6px">Chaque profil ouvre les mêmes écrans que dans la vraie application, avec ses droits.</p></div>`,
    });
    bindActivities(m.overlay, async () => { m.close(); if (state.user) { const { renderShell } = await import('../js/app.js'); renderShell({ reset: true }); } else renderDemoLogin(); });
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
