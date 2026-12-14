import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DEVELOPER_PATH, OWNER_SUPPORT_PATH, developerUrl, isSupportToken, ownerSupportUrl, supportPortal } from '../public/js/support-access.js';

const require = createRequire(import.meta.url);
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch { /* dépendance de développement facultative */ }
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
const wait = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));
const defineGlobal = (name, value) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });

async function until(predicate, label) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await wait(20);
  }
  assert.fail(`Timeout DOM : ${label}`);
}

const fakeSupportToken = (id = 'test') => `${Buffer.from(JSON.stringify({ kind: 'support', role: 'developer', sub: id })).toString('base64url')}.signature`;

function response(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }

const owner = { id: 'owner', name: 'Awa', role: 'owner', perms: ['*'] };
const employee = { id: 'employee', name: 'Adama', role: 'caissier', perms: ['pos.use', 'products.view', 'sales.view.own'] };
const developer = { id: 'dev', name: 'Développeur', role: 'developer', support: true, supportScope: 'instance', supportExpiresAt: '2099-01-01T12:00:00Z', perms: ['support.view', 'support.instance'] };
const store = { id: 's1', name: 'Boutique Test', activity: 'commercant' };
const settings = { businessName: 'Commerce Test', currency: 'FCFA', activity: 'commercant', defaultActivity: 'commercant' };
const diagnostics = { app: 'GestiStock', version: 'test', runtime: 'node', sourceUrl: 'https://github.com/Fofana666/Projet', backups: {}, audit: {}, firewall: {} };
const invite = { id: 'inv1', createdAt: '2026-12-14T12:00:00Z', expiresAt: '2026-12-15T12:00:00Z', sessionMinutes: 60, scope: 'diagnostic', status: 'waiting' };
const code = 'gs_12345678901234567890123456789012';

const dashboard = { today: { revenue: 0, count: 0, items: 0, averageTicket: 0, collected: 0 }, yesterday: { revenue: 0, count: 0 }, month: { revenue: 0, margin: 0, sales: 0 }, stock: { value: 0, products: 0, units: 0, alerts: 0 }, creditDue: 0, series: [], alerts: [], topProducts: [], recentSales: [], business: { ownerName: 'Awa' }, online: 0, unreadNotifications: 0 };

test('private portal routing is distinct and legacy support tokens are recognized', () => {
  assert.equal(supportPortal({ pathname: '/' }), '');
  assert.equal(supportPortal({ pathname: '/', search: '?view=developer' }), '');
  assert.equal(supportPortal({ pathname: '/settings' }), '');
  assert.equal(supportPortal({ pathname: '/Projet/public/demo/', search: '?support=1' }), '');
  assert.equal(supportPortal({ pathname: DEVELOPER_PATH }), 'developer');
  assert.equal(supportPortal({ pathname: '/developpeur/' }), 'developer');
  assert.equal(supportPortal({ pathname: OWNER_SUPPORT_PATH }), 'owner');
  assert.equal(supportPortal({ pathname: '/developer/authorize/' }), 'owner');
  assert.equal(supportPortal({ pathname: '/', search: '?support=1' }), 'developer');
  assert.equal(supportPortal({ pathname: '/index.html', search: '?support=owner' }), 'owner');
  assert.equal(developerUrl('https://gestistock.test'), 'https://gestistock.test/developpeur');
  assert.equal(ownerSupportUrl('https://gestistock.test'), 'https://gestistock.test/developpeur/autorisation');
  assert.equal(isSupportToken(fakeSupportToken()), true);
  assert.equal(isSupportToken('invalid'), false);
  assert.equal(isSupportToken(`${Buffer.from(JSON.stringify({ role: 'owner' })).toString('base64url')}.signature`), false);
});

test('normal screens hide support while separate owner and developer portals stay protected', { skip: JSDOM ? false : 'jsdom requis : npm install (dépendance de développement)' }, async (t) => {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div><div id="toasts"></div><div id="modal-root"></div></body></html>', { url: 'https://gestistock.test/' });
  const window = dom.window;
  const document = window.document;
  const timers = new Set(); const intervals = new Set(); const calls = []; const copied = [];
  globalThis.setTimeout = (fn, ms, ...args) => { const id = realSetTimeout(fn, ms, ...args); timers.add(id); return id; };
  globalThis.clearTimeout = (id) => { timers.delete(id); realClearTimeout(id); };
  globalThis.setInterval = (fn, ms, ...args) => { const id = realSetInterval(fn, ms, ...args); intervals.add(id); return id; };
  globalThis.clearInterval = (id) => { intervals.delete(id); realClearInterval(id); };
  defineGlobal('window', window); defineGlobal('document', document); defineGlobal('location', window.location);
  defineGlobal('navigator', window.navigator); defineGlobal('localStorage', window.localStorage);
  for (const name of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'CustomEvent', 'Event', 'FormData']) defineGlobal(name, window[name]);
  window.scrollTo = () => {};
  Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied.push(text); } } });
  class EventSourceMock { addEventListener() {} close() {} }
  defineGlobal('EventSource', EventSourceMock); window.EventSource = EventSourceMock;
  const changePath = (path) => window.history.replaceState({}, '', path);

  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?'); const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ route, method, body, token: init.headers?.Authorization || '' });
    if (route === '/api/setup/status') return response({ needsSetup: false, ...settings, sourceUrl: 'https://github.com/Fofana666/Projet', technical: { version: 'private-only', runtime: 'node' } });
    if (route === '/api/auth/users-public') return response({ users: [owner, employee] });
    if (route === '/api/auth/me') return response({ user: owner, stores: [store], currentStore: 's1' });
    if (route === '/api/settings') return response(settings);
    if (route === '/api/stores') return response({ stores: [store], current: 's1' });
    if (route === '/api/users') return response([owner, employee]);
    if (route === '/api/categories' || route === '/api/products' || route === '/api/clients' || route === '/api/sales') return response([]);
    if (route === '/api/stats/dashboard') return response(dashboard);
    if (route === '/api/notifications') return response({ items: [], unread: 0 });
    if (route === '/api/support/diagnostics') return response(diagnostics);
    if (route === '/api/support/invites') return method === 'POST'
      ? response({ code, invite }, 201) : response({ invites: [] });
    if (route === '/api/support/redeem') return body.code === code
      ? response({ token: fakeSupportToken(), user: developer, stores: [], settings: { businessName: 'Commerce Test' } })
      : response({ error: 'Code invalide' }, 400);
    if (route === '/api/support/instance') return response({ section: 'overview', store, stores: [store], totals: { products: 0, sales: 0, clients: 0 }, rows: [] });
    return response({});
  };

  t.after(() => {
    for (const timer of timers) realClearTimeout(timer);
    for (const timer of intervals) realClearInterval(timer);
    window.close();
  });

  const api = await import('../public/js/api.js');
  const app = await import('../public/js/app.js');
  const auth = await import('../public/js/views/auth.js');
  const views = await import('../public/js/views/developer.js');
  await until(() => document.querySelector('.user-option'), 'connexion publique');
  assert.equal(document.querySelector('#support-login'), null);
  assert.equal(document.querySelector('a[href*="github.com"]'), null);
  assert.doesNotMatch(document.querySelector('#app').textContent, /développeur|diagnostic|private-only/i);
  assert.equal(document.querySelectorAll('.user-option').length, 2);

  api.setToken('owner-token'); api.state.user = owner; api.state.stores = [store]; api.state.settings = settings;
  api.setStore('s1'); app.renderShell({ reset: true });
  app.navigate('settings');
  await until(() => document.querySelector('#shop-form'), 'paramètres du propriétaire');
  assert.equal(document.querySelector('#open-developer'), null);
  assert.equal(document.querySelector('#main-nav [data-view="developer"]'), null);
  assert.doesNotMatch(document.querySelector('#view-root').textContent, /espace développeur|diagnostic technique/i);
  calls.length = 0;
  app.navigate('developer');
  await wait(30);
  assert.notEqual(document.querySelector('#view-root').dataset.view, 'developer');
  assert.equal(calls.some((call) => call.route.startsWith('/api/support')), false);
  document.querySelector('[data-sheet]').click();
  assert.equal(document.querySelector('#modal-root [data-go="developer"]'), null);
  document.querySelector('#modal-root [data-close]').click();

  api.setToken('employee-token'); api.state.user = employee; app.renderShell({ reset: true });
  assert.equal(document.querySelector('#main-nav [data-view="developer"]'), null);
  app.navigate('developer');
  assert.notEqual(document.querySelector('#view-root').dataset.view, 'developer');

  changePath(OWNER_SUPPORT_PATH);
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#app .user-option'), 'refus du portail propriétaire à un employé');
  assert.equal(window.localStorage.getItem('gestistock.token'), 'employee-token');
  assert.equal(document.querySelectorAll('#app .user-option').length, 1);
  assert.match(document.querySelector('#app .user-option').textContent, /Awa/);
  const ownerLogin = document.createElement('div'); document.body.appendChild(ownerLogin);
  auth.renderLogin(ownerLogin, {});
  await until(() => ownerLogin.querySelector('.user-option'), 'connexion propriétaire séparée');
  assert.match(ownerLogin.textContent, /Autorisation développeur/);
  assert.equal(ownerLogin.querySelectorAll('.user-option').length, 1);
  assert.match(ownerLogin.querySelector('.user-option').textContent, /Awa/);
  assert.equal(ownerLogin.querySelector('#support-login'), null);
  ownerLogin.remove();

  api.setToken('owner-token'); api.state.user = owner; api.state.stores = [store]; api.state.settings = settings;
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#developer-invite'), 'portail propriétaire');
  assert.deepEqual([...document.querySelectorAll('#main-nav [data-view]')].map((button) => button.dataset.view), ['developer']);
  assert.equal(document.querySelector('#main-nav [data-view="settings"]'), null);
  assert.equal(document.querySelector('#activity-btn'), null);
  assert.ok(document.querySelector('#view-root a[href="/"]'));
  document.querySelector('#developer-invite').click();
  document.querySelector('#support-owner-pin').value = '739264';
  document.querySelector('#support-create').click();
  await until(() => document.querySelector('#support-code'), 'code privé');
  assert.equal(document.querySelector('#support-code').textContent, code);
  const inviteCall = calls.find((call) => call.route === '/api/support/invites' && call.method === 'POST');
  assert.deepEqual(inviteCall.body, { pin: '739264', minutes: 60, scope: 'diagnostic' });
  document.querySelector('#support-copy-link').click();
  await until(() => copied.length, 'copie du lien privé');
  assert.equal(copied[0], 'https://gestistock.test/developpeur');
  assert.equal(copied[0].includes(code), false);
  document.querySelector('#modal-root [data-close]')?.click();
  document.querySelector('#modal-root .overlay')?.remove();

  changePath(DEVELOPER_PATH);
  api.state.user = null; api.state.stores = []; api.state.settings = {}; api.state.store = ''; api.state.token = '';
  calls.length = 0;
  let done = false;
  const devLogin = document.createElement('div'); document.body.appendChild(devLogin);
  auth.renderLogin(devLogin, { onDone: () => { done = true; } });
  await until(() => document.querySelector('#support-code-input'), 'portail développeur');
  assert.equal(calls.some((call) => call.route === '/api/auth/users-public'), false);
  assert.equal(devLogin.querySelector('a[href*="github.com"]'), null);
  assert.equal(devLogin.querySelector('#user-pick').hidden, true);
  document.querySelector('#support-code-input').value = 'invalid';
  document.querySelector('#support-code-submit').click();
  await until(() => document.querySelector('#modal-root .modal-error')?.textContent.includes('Code invalide'), 'refus du code invalide');
  document.querySelector('#support-code-input').value = code;
  document.querySelector('#support-code-submit').click();
  await until(() => done, 'connexion développeur');
  devLogin.remove();
  assert.equal(window.localStorage.getItem('gestistock.token'), 'owner-token');
  assert.equal(window.localStorage.getItem('gestistock.support.token'), fakeSupportToken());
  assert.equal(api.state.store, '');
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#developer-instance'), 'diagnostic développeur');
  assert.deepEqual([...document.querySelectorAll('#main-nav [data-view]')].map((button) => button.dataset.view), ['developer', 'support-instance']);
  assert.equal(document.querySelector('#main-nav [data-view="settings"]'), null);
  assert.equal(document.querySelector('#main-nav [data-view="products"]'), null);
  assert.ok(document.querySelector('#view-root a[href="https://github.com/Fofana666/Projet"]'));
  assert.equal(document.querySelector('#activity-btn'), null);
  document.querySelector('#developer-instance').click();
  await until(() => document.querySelector('#instance-back'), 'instance autorisée');
  assert.equal(document.querySelector('#view-root').dataset.view, 'support-instance');
  api.state.user = { ...developer, supportScope: 'diagnostic', perms: ['support.view'] };
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#developer-refresh'), 'diagnostic seul');
  assert.equal(document.querySelector('#main-nav [data-view="support-instance"]'), null);
  app.navigate('support-instance');
  assert.equal(document.querySelector('#view-root').dataset.view, 'developer');
  const privateView = document.createElement('div');
  changePath('/');
  await views.renderSupportInstance(privateView);
  assert.match(privateView.textContent, /n’a pas autorisé/);
  app.renderShell({ reset: true });
  await until(() => document.querySelector('#app .user-option'), 'retour à la connexion normale pour un jeton support');
  assert.equal(document.querySelector('#support-login'), null);
  assert.equal(window.localStorage.getItem('gestistock.token'), 'owner-token');
  assert.equal(window.localStorage.getItem('gestistock.support.token'), fakeSupportToken());
  changePath(DEVELOPER_PATH);
  api.setToken('');
  assert.equal(window.localStorage.getItem('gestistock.support.token'), null);
  assert.equal(window.localStorage.getItem('gestistock.token'), 'owner-token');

  window.localStorage.clear();
  window.localStorage.setItem('gestistock.token', fakeSupportToken('legacy'));
  window.localStorage.setItem('gestistock.store', 's1');
  changePath('/');
  const legacyRoot = await import('../public/js/api.js?legacy-root');
  assert.equal(legacyRoot.state.token, '');
  assert.equal(window.localStorage.getItem('gestistock.token'), null);
  assert.equal(window.localStorage.getItem('gestistock.support.token'), fakeSupportToken('legacy'));
  changePath(DEVELOPER_PATH);
  const legacyDev = await import('../public/js/api.js?legacy-dev');
  assert.equal(legacyDev.state.token, fakeSupportToken('legacy'));
  assert.equal(legacyDev.state.store, '');
  assert.equal(window.localStorage.getItem('gestistock.store'), 's1');
  window.localStorage.setItem('gestistock.token', 'owner-token');
  changePath('/');
  const normal = await import('../public/js/api.js?normal');
  assert.equal(normal.state.token, 'owner-token');
  changePath(DEVELOPER_PATH);
  const separate = await import('../public/js/api.js?separate');
  assert.equal(separate.state.token, fakeSupportToken('legacy'));
  assert.equal(window.localStorage.getItem('gestistock.token'), 'owner-token');
});
