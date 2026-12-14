import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { APP_VERSION } from '../public/js/version.js';

const require = createRequire(import.meta.url);
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch { /* optional DOM dev dependency */ }

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
const wait = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));
async function until(predicate, label) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await wait(20);
  }
  assert.fail(`Timeout DOM : ${label}`);
}

function defineGlobal(name, value) { Object.defineProperty(globalThis, name, { configurable: true, writable: true, value }); }

const product = { id: 'p1', name: 'Savon', price: 500, stock: 3, state: 'low', active: true, kind: 'product', unit: 'pièce' };
const service = { id: 's1', name: 'Lavage', price: 1500, stock: 0, state: 'ok', active: true, kind: 'service', unit: 'service' };

test('activity interfaces: simple manager checkout, pressing commands and owner selection', {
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
  window.print = () => {};
  window.__gsCurrency = 'FCFA';
  window.localStorage.setItem('gestistock.token', 'dom-token');
  window.localStorage.setItem('gestistock.store', 'store-1');
  class EventSourceMock { addEventListener() {} close() {} }
  defineGlobal('EventSource', EventSourceMock);
  window.EventSource = EventSourceMock;

  let activity = 'boutique';
  let role = 'gerant';
  let setupMode = false;
  let offlineBoot = true;
  const calls = [];
  const sales = [];
  let orders = [];
  const stores = [{ id: 'store-1', name: 'Boutique Test', address: 'Marché', activity: 'boutique' }];
  const user = () => ({ id: role === 'owner' ? 'owner' : 'manager', name: role === 'owner' ? 'Awa' : 'Adama', role, perms: role === 'owner' ? ['*'] : ['pos.use', 'sales.create', 'sales.view.own', 'products.view', 'stock.view', 'clients.manage', 'reports.store', 'pressing.manage'] });
  const settings = () => ({ businessName: 'Commerce Test', currency: 'FCFA', activity, defaultActivity: activity, allowNegativeStock: false, maxDiscountPercent: 20, thermalEnabled: false });
  const dashboard = { today: { revenue: 0, count: 0, items: 0, averageTicket: 0, collected: 0 }, yesterday: { revenue: 0, count: 0 }, month: { revenue: 0, margin: 0, sales: 0 }, stock: { value: 0, products: 0, units: 0, alerts: 0 }, creditDue: 0, series: [], alerts: [], topProducts: [], recentSales: [], business: { ownerName: 'Awa' }, online: 0, unreadNotifications: 0 };
  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method, path, body });
    if (route === '/api/auth/me' && offlineBoot) throw new TypeError('network offline');
    let data = [];
    if (route === '/api/setup/status') data = { needsSetup: setupMode, businessName: 'Commerce Test', currency: 'FCFA', activity };
    else if (route === '/api/auth/me') data = { user: user(), stores, currentStore: 'store-1', activity, roles: {} };
    else if (route === '/api/settings') { if (method === 'PUT' && body.activity) { activity = body.activity; stores[0].activity = activity; } data = settings(); }
    else if (route === '/api/stores') data = { stores, current: 'store-1', stats: [] };
    else if (route.startsWith('/api/stores/')) { if (method === 'PUT' && body.activity) { activity = body.activity; stores[0].activity = activity; } data = stores[0]; }
    else if (route === '/api/notifications') data = { items: [], unread: 0 };
    else if (route === '/api/products') data = path.includes('active=0') ? [] : path.includes('kind=service') ? [service] : [product, service];
    else if (route === '/api/pressing-orders') {
      if (method === 'POST') { const order = { ...body, id: 'order-1', number: 'PR-0001', status: 'received', createdAt: new Date().toISOString() }; orders = [order]; data = order; }
      else if (method === 'GET') data = orders;
    } else if (route.startsWith('/api/pressing-orders/')) {
      if (method === 'PATCH') { orders = orders.map((order) => order.id === route.split('/')[3] ? { ...order, ...body } : order); data = orders[0]; }
    } else if (route === '/api/sales') {
      if (method === 'POST') {
        const items = body.items.map((item) => ({ ...item, lineTotal: item.price * item.qty }));
        const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
        const sale = { id: 'sale-1', number: 'VT-0001', cashierId: user().id, cashierName: user().name, createdAt: new Date().toISOString(), items, subtotal: total, discount: 0, tax: 0, total, paid: body.paid, change: Math.max(0, Number(body.cashReceived ?? body.paid) - total), paymentMethod: body.paymentMethod };
        sales.unshift(sale); data = { sale, currency: 'FCFA', business: { name: 'Commerce Test' } };
      } else data = sales;
    } else if (route === '/api/sales/mine') data = { count: sales.length, revenue: 0, credit: 0, items: 0, sales };
    else if (route === '/api/stats/dashboard') data = dashboard;
    else if (route === '/api/insights') data = { insights: [] };
    else if (route === '/api/loyalty') data = { enabled: false };
    else if (route === '/api/clients' || route === '/api/categories' || route === '/api/users' || route === '/api/movements') data = [];
    return new Response(JSON.stringify(data), { status: method === 'POST' ? 201 : 200, headers: { 'Content-Type': 'application/json' } });
  };

  t.after(() => {
    for (const timer of timers) realClearTimeout(timer);
    for (const timer of intervals) realClearInterval(timer);
    window.close();
  });

  const api = await import('../public/js/api.js');
  const app = await import('../public/js/app.js');
  await until(() => document.querySelector('#boot-offline'), 'session conservée hors connexion');
  assert.equal(api.state.token, 'dom-token');
  assert.equal(window.localStorage.getItem('gestistock.token'), 'dom-token');
  offlineBoot = false;
  document.querySelector('#boot-retry').click();
  await until(() => document.querySelector('.simple-shell #shop-today-total'), 'accueil du gérant');
  assert.equal(document.querySelector('.shell').dataset.activity, 'boutique');
  assert.deepEqual([...document.querySelectorAll('#main-nav [data-view]')].map((button) => button.dataset.view), ['shop-home', 'pos', 'products', 'sales', 'settings', 'notifications']);
  assert.equal(document.querySelector('#main-nav [data-view="dashboard"]'), null);
  assert.equal(document.querySelector('#main-nav [data-view="team"]'), null);
  assert.equal(document.querySelectorAll('.mobile-nav [data-view]').length, 5);
  assert.deepEqual([...document.querySelectorAll('.shop-action strong')].map((element) => element.textContent), ['Vendre', 'Mes produits', 'Ventes']);

  document.querySelector('.shop-action[data-action="pos"]').click();
  await until(() => document.querySelector('#checkout-btn'), 'caisse simple');
  assert.ok(document.querySelector('.simple-pos'));
  assert.equal(document.querySelector('#scan-btn'), null);
  assert.equal(document.querySelector('#checkout-btn').disabled, true);
  assert.equal(document.querySelector('[data-pay="espèces"]').getAttribute('aria-pressed'), 'true');
  assert.ok(document.querySelector('[data-pay="mobile money"]'));
  assert.equal(document.querySelector('[data-pay="carte"]'), null);
  document.querySelector('[data-pid="p1"]').click();
  assert.equal(document.querySelector('#checkout-btn').disabled, false);
  assert.match(document.querySelector('#cart-count').textContent, /1 article/);
  const cash = document.querySelector('#paid-input'); cash.value = '1000'; cash.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.match(document.querySelector('#change-box').textContent, /500/);
  document.querySelector('#simple-more').click();
  assert.ok(document.querySelector('[data-pay="carte"]'));
  assert.ok(document.querySelector('[data-pay="crédit"]'));
  document.querySelector('#checkout-btn').click();
  await until(() => document.querySelector('#modal-root .modal'), 'reçu du gérant');
  assert.match(document.querySelector('#modal-root').textContent, /Vente enregistrée/);
  assert.match(document.querySelector('#modal-root').textContent, /Rendu/);
  assert.equal(calls.find((call) => call.path === '/api/sales' && call.method === 'POST').body.cashReceived, 1000);
  document.querySelector('#modal-root [data-close]').click();

  app.navigate('products');
  await until(() => document.querySelector('#shop-product-list'), 'produits simples');
  assert.match(document.querySelector('#shop-product-list').textContent, /Savon/);
  document.querySelector('[data-filter="low"]').click();
  assert.match(document.querySelector('#shop-product-list').textContent, /Bientôt fini/);
  document.querySelector('[data-filter="out"]').click();
  assert.match(document.querySelector('#shop-product-list').textContent, /Aucun produit/);
  document.querySelector('#shop-product-advanced').click();
  await until(() => document.querySelector('#product-simple-back'), 'retour de la liste avancée');
  document.querySelector('#product-simple-back').click();
  await until(() => document.querySelector('#shop-product-list'), 'retour aux produits simples');

  app.navigate('sales');
  await until(() => document.querySelector('.shop-sale'), 'ventes simples');
  document.querySelector('.shop-sale').click();
  assert.match(document.querySelector('#modal-root').textContent, /Savon/);
  document.querySelector('#modal-root [data-close]').click();

  role = 'owner'; activity = 'pressing'; stores[0].activity = activity; api.state.user = user(); api.state.stores = [...stores]; api.state.settings = settings();
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#press-new'), 'commandes pressing');
  assert.equal(document.querySelector('.shell').dataset.activity, 'pressing');
  assert.equal(document.querySelector('.simple-shell'), null);
  assert.equal(document.querySelector('#main-nav [data-view="stockcount"]'), null);
  assert.ok(document.querySelector('#main-nav [data-view="pressing"]'));
  assert.ok(document.querySelector('#main-nav [data-view="clients"]'));
  document.querySelector('#press-new').click();
  const form = document.querySelector('#press-form');
  form.querySelector('#press-client').value = 'Mariam';
  form.querySelector('#press-service').value = 'Lavage';
  form.querySelector('#press-service').dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(form.querySelector('#press-price').value, '1500');
  document.querySelector('#press-save').click();
  await until(() => document.querySelector('[data-next]'), 'commande créée');
  assert.match(document.querySelector('.pressing-order').textContent, /Mariam/);
  document.querySelector('[data-next]').click();
  await until(() => document.querySelector('[data-status="ready"]'), 'statut en lavage');
  assert.match(document.querySelector('.pressing-status').textContent, /En lavage/);

  app.navigate('products');
  await until(() => document.querySelector('#service-new'), 'services du pressing');
  assert.match(document.querySelector('.pressing-service').textContent, /Lavage/);
  app.navigate('pos');
  await until(() => document.querySelector('[data-pid]'), 'caisse pressing');
  assert.ok(document.querySelector('[data-pid="s1"]'));
  assert.equal(document.querySelector('[data-pid="p1"]'), null);
  assert.equal(document.querySelector('[data-cat]'), null);

  role = 'gerant'; api.state.user = user(); app.renderShell({ reset: true });
  await until(() => document.querySelector('#press-new'), 'gérant pressing');
  assert.equal(document.querySelector('.simple-shell'), null);
  app.navigate('products');
  await until(() => document.querySelector('.pressing-service'), 'services en lecture pour gérant');
  assert.equal(document.querySelector('#service-new'), null);

  role = 'owner'; activity = 'boutique'; stores[0].activity = activity; api.state.user = user(); api.state.stores = [...stores]; api.state.settings = settings();
  app.renderShell({ reset: true });
  app.navigate('settings');
  await until(() => document.querySelector('#shop-form'), 'paramètres propriétaire');
  assert.deepEqual([...document.querySelectorAll('#shop-form [name="activity"]')].map((input) => input.value), ['commercant', 'boutique', 'pressing']);
  assert.equal(document.querySelector('#shop-form [name="activity"]:checked').value, 'boutique');
  assert.ok(document.querySelector('#check-updates'));
  assert.ok(document.querySelector('#view-root').textContent.includes(`version ${APP_VERSION}`));
  document.querySelector('#shop-form [name="activity"][value="pressing"]').click();
  document.querySelector('#shop-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => document.querySelector('#press-new'), 'changement d’activité');
  assert.equal(document.querySelector('.shell').dataset.activity, 'pressing');
  assert.equal(calls.find((call) => call.path === '/api/settings' && call.method === 'PUT').body.activity, 'pressing');

  document.querySelector('#activity-btn').click();
  document.querySelector('#modal-root [name="switch-activity"][value="commercant"]').click();
  document.querySelector('#activity-save').click();
  await until(() => document.querySelector('.shell[data-activity="commercant"]'), 'sélecteur rapide d’activité');
  assert.equal(calls.find((call) => call.path === '/api/stores/store-1' && call.method === 'PUT').body.activity, 'commercant');
  document.querySelector('#activity-btn').click();
  document.querySelector('#modal-root [name="switch-activity"][value="pressing"]').click();
  document.querySelector('#activity-save').click();
  await until(() => document.querySelector('.shell[data-activity="pressing"] #press-new'), 'retour au pressing depuis le sélecteur rapide');

  const auth = await import('../public/js/views/auth.js');
  setupMode = true;
  const setupRoot = document.createElement('div'); document.body.appendChild(setupRoot);
  auth.renderLogin(setupRoot, {});
  await until(() => setupRoot.querySelector('#setup-form'), 'choix d’activité à l’installation');
  assert.deepEqual([...setupRoot.querySelectorAll('#setup-form [name="activity"]')].map((input) => input.value), ['commercant', 'boutique', 'pressing']);
  assert.equal(setupRoot.querySelector('#setup-form [name="activity"]:checked').value, 'pressing');

  await import('../public/demo/demo.js');
  await until(() => document.querySelector('.demo-card'), 'démonstration publique');
  assert.deepEqual([...document.querySelectorAll('.demo-activities [data-activity]')].map((button) => button.dataset.activity), ['commercant', 'boutique', 'pressing']);
  document.querySelector('.demo-activities [data-activity="pressing"]').click();
  document.querySelector('[data-account="owner"]').click();
  await until(() => document.querySelector('#press-new'), 'pressing dans la démonstration');
  await until(() => document.querySelectorAll('.pressing-order').length === 3, 'commandes de démonstration');
  document.querySelector('#demo-switch').click();
  document.querySelector('[data-switch="gerant"]').click();
  await until(() => document.querySelector('.shell[data-role="gerant"][data-activity="pressing"] #press-new'), 'gérant pressing en démo');
  document.querySelector('#demo-switch').click();
  document.querySelector('#modal-root [data-activity="boutique"]').click();
  await until(() => document.querySelector('.simple-shell #shop-today-total'), 'gérant boutique en démo');
  assert.equal(document.querySelector('.shell').dataset.activity, 'boutique');
});
