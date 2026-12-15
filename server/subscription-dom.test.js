import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch { /* optional DOM dev dependency */ }

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
const wait = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));
async function until(predicate, label) {
  for (let i = 0; i < 120; i++) {
    if (predicate()) return;
    await wait(20);
  }
  assert.fail(`Timeout DOM : ${label}`);
}
function defineGlobal(name, value) { Object.defineProperty(globalThis, name, { configurable: true, writable: true, value }); }

const DAY = 86400000;
const owner = { id: 'owner', name: 'Awa', role: 'owner', perms: ['*'] };
const cashier = { id: 'cashier', name: 'Koffi', role: 'caissier', perms: ['pos.use', 'sales.create', 'products.view', 'stock.view'] };

test('abonnement requis : l’écran de paiement remplace tous les menus, propriétaire compris, puis se débloque', {
  skip: JSDOM ? false : 'jsdom requis : npm install (dépendance de développement)',
}, async (t) => {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div><div id="toasts"></div><div id="modal-root"></div></body></html>', { url: 'https://gestistock.test/' });
  const window = dom.window;
  const document = window.document;
  const timers = new Set();
  const intervals = new Set();
  globalThis.setTimeout = (fn, ms, ...args) => { const id = realSetTimeout(fn, ms, ...args); timers.add(id); return id; };
  globalThis.clearTimeout = (id) => { timers.delete(id); realClearTimeout(id); };
  globalThis.setInterval = (fn, ms, ...args) => { const id = realSetInterval(fn, ms, ...args); intervals.add(id); return id; };
  globalThis.clearInterval = (id) => { intervals.delete(id); realClearInterval(id); };
  defineGlobal('window', window); defineGlobal('document', document); defineGlobal('location', window.location);
  defineGlobal('navigator', window.navigator); defineGlobal('localStorage', window.localStorage);
  for (const name of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'CustomEvent', 'Event', 'FormData']) defineGlobal(name, window[name]);
  window.scrollTo = () => {};
  window.open = (url) => { opened.push(String(url)); return null; };
  const opened = [];
  window.__gsCurrency = 'FCFA';
  window.localStorage.setItem('gestistock.token', 'dom-token');
  window.localStorage.setItem('gestistock.store', 'store-1');
  class EventSourceMock { addEventListener() {} close() {} }
  defineGlobal('EventSource', EventSourceMock); window.EventSource = EventSourceMock;

  const calls = [];
  let blocked = true;
  let role = 'owner';
  let trial = false;
  const userFor = () => (role === 'owner' ? owner : cashier);
  const settings = () => ({ businessName: 'Pressing Awa', currency: 'FCFA', activity: 'pressing', defaultActivity: 'pressing' });
  const summary = () => trial
    ? trialSummary()
    : blocked
    ? {
      enabled: true, editable: true, seller: 'GestiStock', businessName: 'Pressing Awa', currency: 'FCFA',
      status: 'expired', statusLabel: 'Abonnement requis', active: false, blocked: true, grace: false, daysLeft: 0,
      planId: null, planName: '', paidUntil: null, trialEndsAt: null, trialDays: 0, graceDays: 3, reminderDays: 7,
      monthlyPrice: 5000, annualPrice: 50000, cancelAtPeriodEnd: false, lastPaidAt: null, lastPaymentNumber: '',
    }
    : {
      enabled: true, editable: true, currency: 'FCFA', status: 'active', statusLabel: 'Abonnement actif',
      active: true, blocked: false, daysLeft: 30, planId: 'monthly', planName: 'Abonnement mensuel',
      paidUntil: new Date(Date.now() + 30 * DAY).toISOString(), trialDays: 0,
    };
  const trialSummary = () => ({
    enabled: true, editable: true, currency: 'FCFA', status: 'trial', statusLabel: 'Période d’essai',
    active: true, blocked: false, grace: false, daysLeft: 14, planId: null, planName: '', paidUntil: null,
    trialEndsAt: new Date(Date.now() + 14 * DAY).toISOString(), trialDays: 14, trialLabel: 'Boutique Awa — essai',
    trialGrants: [{ id: 'gr_1', days: 14, label: 'Boutique Awa — essai', grantedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 14 * DAY).toISOString() }],
    graceDays: 3, reminderDays: 7, monthlyPrice: 5000, annualPrice: 50000,
  });
  const plans = () => [
    { id: 'monthly', name: 'Mensuel', label: 'Abonnement mensuel', period: 'month', periodLabel: 'mois', days: 30, price: 5000, currency: 'FCFA', perMonth: 5000, savingsPercent: 0, description: 'Tous les mois', features: ['Caisse', 'Stock'] },
    { id: 'annual', name: 'Annuel', label: 'Abonnement annuel', period: 'year', periodLabel: 'an', days: 365, price: 50000, currency: 'FCFA', perMonth: 4167, savingsPercent: 17, description: 'À l’année', features: ['Caisse', 'Stock'] },
  ];
  const gates = ['/api/products', '/api/stores', '/api/users', '/api/clients', '/api/sales', '/api/stats/dashboard', '/api/notifications', '/api/events'];
  const order = { id: 'pay_sub_1', number: 'ABO-2026-0001', purpose: 'subscription', planId: 'monthly', planName: 'Abonnement mensuel', period: 'month', periodDays: 30, total: 5000, currency: 'FCFA', status: 'pending', provider: 'demo', providerLabel: 'Démonstration', publicUrl: '/p/tok_demo', checkoutUrl: '' };
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method, path, body });
    if (route === '/api/auth/me') return json({ user: userFor(), stores: [{ id: 'store-1', name: 'Pressing Awa', activity: 'pressing' }], currentStore: 'store-1', activity: 'pressing', roles: {}, subscription: summary() });
    if (route === '/api/setup/status') return json({ needsSetup: false, businessName: 'Pressing Awa', currency: 'FCFA', activity: 'pressing' });
    if (route === '/api/settings') return json(settings());
    if (route === '/api/subscription' && method === 'GET') {
      return json({ ...summary(), plans: plans(), provider: { provider: 'demo', label: 'Démonstration', ready: true, missing: [] }, ...(role === 'owner' ? { payments: [order].filter((o) => o.status !== 'pending' || true), settings: { subscriptionEnabled: true, subscriptionGraceDays: 3, subscriptionReminderDays: 7, subscriptionMonthlyPrice: 5000, subscriptionAnnualPrice: 50000 } } : {}) });
    }
    if (route === '/api/subscription/checkout' && method === 'POST') return json({ order, publicUrl: '/p/tok_demo', checkoutUrl: '', subscription: summary() }, 201);
    if (route === '/api/subscription/trial/redeem' && method === 'POST') {
      if (String(body.code || '') !== 'gse_code_essai_valide') return json({ error: 'Code d’essai invalide.' }, 400);
      trial = true;
      blocked = false;
      return json({ grant: { id: 'gr_1', days: 14, label: 'Boutique Awa — essai' }, subscription: trialSummary() });
    }
    if (route.startsWith('/api/subscription/return/')) {
      if (order.status === 'paid') blocked = false;
      return json({ order, subscription: summary() });
    }
    if (route === '/api/auth/logout') return json({ ok: true });
    if (gates.includes(route) && blocked && role !== 'developer') {
      return json({ error: 'Abonnement requis : réglez l’abonnement pour accéder à l’application.', code: 'SUBSCRIPTION_REQUIRED', subscription: summary() }, 402);
    }
    if (route === '/api/notifications') return json({ items: [], unread: 0 });
    if (route === '/api/products') return json([]);
    if (route === '/api/pressing-orders') return json([]);
    if (route === '/api/stores') return json({ stores: [{ id: 'store-1', name: 'Pressing Awa', activity: 'pressing' }], current: 'store-1' });
    if (route === '/api/users' || route === '/api/categories' || route === '/api/clients') return json([]);
    if (route === '/api/stats/dashboard') return json({ today: { revenue: 0, count: 0, items: 0 }, yesterday: { revenue: 0, count: 0 }, month: { revenue: 0, margin: 0, sales: 0 }, stock: { value: 0, products: 0, units: 0, alerts: 0 }, creditDue: 0, series: [], alerts: [], topProducts: [], recentSales: [], business: { ownerName: 'Awa' } });
    return json({});
  };

  t.after(() => {
    for (const timer of timers) realClearTimeout(timer);
    for (const timer of intervals) realClearInterval(timer);
    window.close();
  });

  const api = await import('../public/js/api.js');
  const app = await import('../public/js/app.js');

  /* ---- Propriétaire, abonnement non payé : l’écran de paiement remplace TOUTE la coquille ---- */
  await until(() => document.querySelector('#sub-wall'), 'écran de péage affiché au démarrage');
  assert.equal(document.querySelector('.shell'), null, 'aucune coquille (menus) avant paiement');
  assert.equal(document.querySelector('#main-nav'), null, 'aucun menu latéral avant paiement');
  assert.equal(document.querySelector('#view-root'), null, 'aucun écran métier avant paiement');
  assert.match(document.querySelector('#sub-wall-title').textContent, /Activez votre abonnement/);
  await until(() => document.querySelectorAll('#sub-wall [data-buy]').length === 2, 'offres mensuelle et annuelle');
  assert.deepEqual([...document.querySelectorAll('#sub-wall [data-buy]')].map((b) => b.dataset.buy), ['monthly', 'annual']);
  assert.ok(document.querySelector('#sub-wall-check'));
  assert.ok(document.querySelector('#sub-wall-logout'));
  assert.equal(calls.some((c) => gates.includes(c.path.split('?')[0])), false, 'aucun appel aux routes métier');

  /* Code d’essai accordé par le concepteur : saisi depuis l’écran de péage,
     il rouvre immédiatement les menus jusqu’au terme de la période accordée */
  assert.ok(document.querySelector('#sub-wall-trial'), 'bouton « J’ai un code d’essai » pour le propriétaire');
  document.querySelector('#sub-wall-trial').click();
  await until(() => document.querySelector('#sub-wall-trial-code'), 'modale du code d’essai');
  document.querySelector('#sub-wall-trial-code').value = 'gse_code_essai_valide';
  document.querySelector('#sub-wall-trial-go').click();
  await until(() => calls.some((c) => c.path === '/api/subscription/trial/redeem'), 'activation du code d’essai');
  assert.deepEqual(calls.find((c) => c.path === '/api/subscription/trial/redeem').body, { code: 'gse_code_essai_valide' });
  await until(() => document.querySelector('.shell #main-nav'), 'coquille ouverte après le code d’essai');
  assert.equal(document.querySelector('#sub-wall'), null);
  assert.equal(api.state.subscription.status, 'trial');
  assert.ok(document.querySelector('#main-nav [data-view="dashboard"]'), 'les menus sont accessibles après le code d’essai');
  /* Retour à l’état bloqué pour la suite du scénario (paiement) */
  trial = false;
  blocked = true;
  document.querySelector('#app').innerHTML = '';
  api.state.subscription = summary();
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#sub-wall'), 'écran de péage affiché à nouveau');
  await until(() => document.querySelectorAll('#sub-wall [data-buy]').length === 2, 'offres proposées à nouveau');

  /* Une navigation vers un menu est refusée et laisse l’écran de paiement */
  app.navigate('pos');
  await wait(30);
  assert.equal(document.querySelector('.shell'), null);
  assert.ok(document.querySelector('#sub-wall'));

  /* Paiement : la demande est créée et la page de paiement s’ouvre, l’accès reste fermé */
  document.querySelector('#sub-wall [data-buy="monthly"]').click();
  await until(() => calls.some((c) => c.path === '/api/subscription/checkout'), 'demande de paiement');
  assert.equal(calls.find((c) => c.path === '/api/subscription/checkout').body.planId, 'monthly');
  await until(() => opened.includes('/p/tok_demo'), 'page de paiement ouverte');
  assert.match(document.querySelector('#sub-wall-status').textContent, /paiement/i);

  /* Avant confirmation, « Vérifier le paiement » laisse l’accès fermé */
  document.querySelector('#sub-wall-check').click();
  await until(() => calls.some((c) => c.path.startsWith('/api/subscription/return/tok_demo')), 'vérification avant paiement');
  await wait(40);
  assert.ok(document.querySelector('#sub-wall'));
  assert.equal(document.querySelector('.shell'), null);

  /* Paiement confirmé : la vérification rouvre les menus (rechargement simulé → renderShell) */
  order.status = 'paid';
  document.querySelector('#sub-wall-check').click();
  await until(() => calls.filter((c) => c.path.startsWith('/api/subscription/return/tok_demo')).length >= 2, 'vérification après paiement');
  await wait(40);
  assert.equal(api.state.subscription.blocked, false);
  app.renderShell({ reset: true });
  await until(() => document.querySelector('.shell #main-nav'), 'coquille ouverte après paiement');
  assert.equal(document.querySelector('#sub-wall'), null);
  assert.ok(document.querySelector('#main-nav [data-view="dashboard"]'), 'les menus sont accessibles');
  assert.equal(document.querySelectorAll('#sub-wall [data-buy]').length, 0);

  /* ---- Un employé bloqué voit l’écran sans les offres ni le paiement ---- */
  blocked = true;
  role = 'caissier';
  document.querySelector('#app').innerHTML = '';
  api.state.user = cashier;
  api.state.subscription = summary();
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#sub-wall'), 'écran de péage pour l’employé');
  assert.equal(document.querySelector('.shell'), null);
  assert.equal(document.querySelectorAll('#sub-wall [data-buy]').length, 0, 'un employé ne peut pas payer');
  assert.match(document.querySelector('#sub-wall-lead').textContent, /propriétaire peut payer/);
  assert.equal(document.querySelector('#sub-wall-check').textContent.includes('Vérifier à nouveau'), true);

  /* ---- Abonnement expiré en cours de session : une réponse 402 bascule sur l’écran de paiement ---- */
  blocked = false;
  role = 'owner';
  api.state.user = owner;
  api.state.subscription = { ...summary(), status: 'active', blocked: false };
  document.querySelector('#app').innerHTML = '';
  app.renderShell({ reset: true });
  await until(() => document.querySelector('.shell #main-nav'), 'coquille ouverte (abonnement actif)');
  blocked = true;
  api.state.subscription = { ...summary(), status: 'active', blocked: false };
  await api.api.get('/api/products').catch(() => {});
  await until(() => document.querySelector('#sub-wall'), 'bascule immédiate sur l’écran de paiement après 402');
  assert.equal(document.querySelector('.shell'), null, 'la coquille disparaît dès que l’abonnement est requis');
});
