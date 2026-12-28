import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { APP_VERSION } from '../public/js/version.js';
import { createAppUpdates } from '../public/js/updates.js';

const require = createRequire(import.meta.url);
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch { /* optional DOM dev dependency */ }
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const origin = 'https://gestistock.test';
const cacheKey = (key) => typeof key === 'string' ? new URL(key, origin).pathname : new URL(key.url).pathname;

function workerHarness() {
  const handlers = {};
  const stores = new Map();
  const network = new Map();
  let offline = false;
  let skipped = 0;
  let claimed = 0;
  const cache = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const items = stores.get(name);
    return {
      async addAll(requests) {
        const entries = await Promise.all(requests.map(async (request) => { const response = await fetch(request); if (!response.ok) throw new Error(`precache failed: ${response.status}`); return [cacheKey(request), response.clone()]; }));
        for (const [key, response] of entries) items.set(key, response);
      },
      async put(key, response) { items.set(cacheKey(key), response.clone()); },
      async match(key) { return items.get(cacheKey(key))?.clone(); },
    };
  };
  const self = {
    location: { origin },
    registration: {},
    skipWaiting: async () => { skipped += 1; },
    clients: { claim: async () => { claimed += 1; } },
    addEventListener: (name, fn) => { handlers[name] = fn; },
  };
  const caches = {
    open: async (name) => cache(name), keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
  const fetch = async (request) => {
    if (offline) throw new TypeError('offline');
    const key = cacheKey(request);
    if (network.has(key)) return network.get(key).clone();
    return new Response(`network:${key}`, { status: 200 });
  };
  vm.runInNewContext(read('public/sw.js'), { self, caches, fetch, URL, Request, Response });
  const event = (name, request) => {
    let response = null; let wait = null;
    handlers[name]({ request, respondWith(value) { response = value; }, waitUntil(value) { wait = value; } });
    return { response, wait };
  };
  return { event, stores, network, cache, fetch, setOffline(value) { offline = value; }, get skipped() { return skipped; }, get claimed() { return claimed; } };
}

function request(path, mode = 'cors', method = 'GET') { const value = new Request(new URL(path, origin).href, { mode: mode === 'navigate' ? 'cors' : mode, method }); if (mode === 'navigate') Object.defineProperty(value, 'mode', { value: 'navigate' }); return value; }

function target() {
  const listeners = new Map();
  return {
    addEventListener(name, callback) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(callback); },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback); },
    emit(name) { for (const callback of listeners.get(name) || []) callback(); },
  };
}

async function tick() { await new Promise((resolve) => setTimeout(resolve, 15)); }

test('installed release and service worker shell stay in sync', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(APP_VERSION, pkg.version);
  assert.equal(APP_VERSION, lock.version);
  assert.equal(APP_VERSION, lock.packages[''].version);
  assert.ok(read('public/sw.js').includes(`gestistock-v${APP_VERSION}`));
  assert.ok(read('public/index.html').includes(`name="application-version" content="${APP_VERSION}"`));
  assert.equal(read('public/index.html').includes('navigator.serviceWorker.register'), false);
  const shell = read('public/sw.js').match(/const SHELL = \[([\s\S]*?)\];/)[1];
  const files = [...shell.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.equal(new Set(files).size, files.length);
  for (const file of files) assert.ok(fs.existsSync(path.join(root, 'public', file === '/' ? 'index.html' : file)), file);
  for (const file of fs.readdirSync(path.join(root, 'public/js'))) if (file.endsWith('.js')) assert.ok(files.includes(`/js/${file}`), file);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.start_url, '/?source=pwa');
  assert.equal(manifest.scope, '/');
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
});

test('service worker updates caches atomically and never caches API or public receipts', async () => {
  const harness = workerHarness();
  harness.stores.set('unrelated-cache', new Map());
  harness.stores.set('gestistock-v1.9.3', new Map());
  await harness.event('install').wait;
  assert.equal(harness.skipped, 1);
  await harness.event('activate').wait;
  assert.equal(harness.claimed, 1);
  assert.deepEqual([...harness.stores.keys()], ['unrelated-cache', `gestistock-v${APP_VERSION}`]);
  for (const path of ['/api/health', '/api', '/r/abc', '/demo/', '/public/demo/', '/sw.js', 'https://other.test/js/app.js']) assert.equal(harness.event('fetch', request(path, 'navigate')).response, null, path);
  assert.equal(harness.event('fetch', request('/js/app.js', 'cors', 'POST')).response, null);
  const nav = harness.event('fetch', request('/?source=pwa', 'navigate')).response;
  assert.equal(await (await nav).text(), 'network:/');
  const old = harness.cache(`gestistock-v${APP_VERSION}`);
  assert.equal(await (await old.match('/index.html')).text(), 'network:/');
  harness.network.set('/developpeur', new Response('private portal', { headers: { 'Cache-Control': 'no-store' } }));
  assert.equal(await (await harness.event('fetch', request('/developpeur', 'navigate')).response).text(), 'private portal');
  assert.equal(await (await old.match('/index.html')).text(), 'network:/');
  assert.equal(await old.match('/developpeur'), undefined);
  harness.network.set('/', new Response('legacy portal'));
  assert.equal(await (await harness.event('fetch', request('/?support=1', 'navigate')).response).text(), 'legacy portal');
  assert.equal(await (await old.match('/index.html')).text(), 'network:/');
  harness.network.set('/js/app.js', new Response('new app'));
  assert.equal(await (await harness.event('fetch', request('/js/app.js')).response).text(), 'new app');
  harness.setOffline(true);
  assert.equal(await (await harness.event('fetch', request('/js/app.js')).response).text(), 'new app');
  assert.equal(await (await harness.event('fetch', request('/index.html', 'navigate')).response).text(), 'network:/');
  assert.equal(await (await harness.event('fetch', request('/developpeur/autorisation', 'navigate')).response).text(), 'network:/');
  harness.setOffline(false);
  harness.network.set('/index.html', new Response('maintenance', { status: 503 }));
  assert.equal(await (await harness.event('fetch', request('/index.html', 'navigate')).response).text(), 'network:/');
});

test('a failed service worker precache leaves the old worker untouched', async () => {
  const harness = workerHarness();
  harness.network.set('/js/updates.js', new Response('missing', { status: 404 }));
  // The cache fake mirrors Cache.addAll: a failed response must reject the whole operation.
  const handler = harness.event('install');
  await assert.rejects(handler.wait, /404|failed/i);
  assert.equal(harness.skipped, 0);
});

test('installed clients update automatically once and defer an active cart', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const dom = new JSDOM('<!doctype html><body><div id="app"></div><div id="modal-root"></div></body>', { url: origin });
  const win = dom.window; const doc = win.document;
  const sw = target(); sw.controller = { name: 'old' };
  const reg = target(); reg.active = { name: 'old' }; reg.installing = null; reg.waiting = null;
  let registrations = 0; let updates = 0; let reloads = 0;
  sw.register = async (path, options) => { registrations += 1; assert.equal(path, '/sw.js'); assert.equal(options.scope, '/'); return reg; };
  reg.update = async () => { updates += 1; };
  Object.defineProperty(win.navigator, 'serviceWorker', { configurable: true, value: sw });
  const fakeWin = { navigator: win.navigator, location: { protocol: 'https:', reload: () => { reloads += 1; } }, setTimeout: win.setTimeout.bind(win), clearTimeout: win.clearTimeout.bind(win), setInterval: win.setInterval.bind(win), clearInterval: win.clearInterval.bind(win), addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win), confirm: () => true };
  const updater = createAppUpdates({ win: fakeWin, doc, reloadDelay: 10, checkInterval: 0 });
  t.after(() => { updater.dispose(); win.close(); });
  assert.equal(await updater.check(), 'checked');
  assert.equal(registrations, 1); assert.equal(updates, 1);
  /* Panier en cours : la mise à jour est téléchargée mais le rechargement attend. */
  doc.querySelector('#app').innerHTML = '<div id="cart-items"><div class="cart-line"></div></div>';
  sw.controller = { name: 'new' }; sw.emit('controllerchange');
  const banner = doc.querySelector('#app-update');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /automatique/i);
  assert.equal(doc.querySelector('#app-update-now'), null, 'aucun bouton : l’application est automatique');
  assert.equal(doc.querySelector('#app-update-later'), null, 'aucun report manuel possible');
  await tick(); assert.equal(reloads, 0, 'pas de rechargement pendant le panier');
  assert.equal(await updater.check(true), 'available');
  await tick(); assert.equal(reloads, 0, 'la vérification manuelle ne force pas le rechargement pendant le panier');
  /* Panier terminé : rechargement automatique, une seule fois. */
  doc.querySelector('#app').innerHTML = '';
  await tick(); await tick(); await tick();
  assert.equal(reloads, 1);
  sw.emit('controllerchange'); await tick(); assert.equal(reloads, 1);
});

test('online server version triggers automatic reload, deferred during a cart', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const dom = new JSDOM('<!doctype html><head><meta name="application-version" content="1.0.0" /></head><body><div id="app"><div id="cart-items"><div class="cart-line"></div></div></div><div id="modal-root"></div></body>', { url: origin });
  const win = dom.window; const doc = win.document;
  const sw = target(); sw.controller = { name: 'old' };
  const reg = target(); reg.active = { name: 'old' }; reg.installing = null; reg.waiting = null; reg.update = async () => {};
  sw.register = async () => reg;
  let reloads = 0; const fetched = [];
  win.fetch = async (path) => { fetched.push(path); return { ok: true, json: async () => ({ version: '2.0.0' }) }; };
  Object.defineProperty(win.navigator, 'serviceWorker', { configurable: true, value: sw });
  const fakeWin = { navigator: win.navigator, fetch: win.fetch, location: { protocol: 'https:', reload: () => { reloads += 1; } }, setTimeout: win.setTimeout.bind(win), clearTimeout: win.clearTimeout.bind(win), setInterval: win.setInterval.bind(win), clearInterval: win.clearInterval.bind(win), addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) };
  const updater = createAppUpdates({ win: fakeWin, doc, reloadDelay: 10, checkInterval: 0, versionCheckInterval: 0 });
  t.after(() => { updater.dispose(); win.close(); });
  await tick(); await tick();
  assert.ok(fetched.includes('/api/version'), 'la version en ligne est interrogée');
  assert.equal(doc.querySelector('#app-update').hidden, false, 'bandeau d’information automatique');
  assert.equal(reloads, 0, 'panier en cours : pas de rechargement');
  assert.equal(await updater.check(true), 'available');
  await tick(); assert.equal(reloads, 0);
  doc.querySelector('#cart-items').innerHTML = '';
  await tick(); await tick(); await tick();
  assert.equal(reloads, 1, 'rechargement automatique dès la saisie terminée');
});

test('online server on the same version does not reload', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const dom = new JSDOM('<!doctype html><head><meta name="application-version" content="2.0.0" /></head><body><div id="app"></div></body>', { url: origin });
  const win = dom.window; const doc = win.document;
  const sw = target(); sw.controller = { name: 'current' };
  const reg = target(); reg.active = { name: 'current' }; reg.installing = null; reg.waiting = null; reg.update = async () => {};
  sw.register = async () => reg;
  let reloads = 0;
  win.fetch = async () => ({ ok: true, json: async () => ({ version: '2.0.0' }) });
  Object.defineProperty(win.navigator, 'serviceWorker', { configurable: true, value: sw });
  const fakeWin = { navigator: win.navigator, fetch: win.fetch, location: { protocol: 'https:', reload: () => { reloads += 1; } }, setTimeout: win.setTimeout.bind(win), clearTimeout: win.clearTimeout.bind(win), setInterval: win.setInterval.bind(win), clearInterval: win.clearInterval.bind(win), addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) };
  const updater = createAppUpdates({ win: fakeWin, doc, reloadDelay: 10, checkInterval: 0, versionCheckInterval: 0 });
  t.after(() => { updater.dispose(); win.close(); });
  assert.equal(await updater.check(true), 'checked');
  await tick(); await tick();
  assert.equal(reloads, 0);
  assert.equal(doc.querySelector('#app-update').hidden, true);
});

test('first installation does not reload and demo or unsupported browsers do not register', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const dom = new JSDOM('<!doctype html><body></body>', { url: origin });
  const win = dom.window; const doc = win.document;
  const sw = target(); sw.controller = null;
  const reg = target(); reg.active = null; reg.installing = null; reg.waiting = null; reg.update = async () => {};
  sw.register = async () => reg;
  let reloads = 0;
  const fakeWin = { navigator: { serviceWorker: sw, onLine: true }, location: { protocol: 'https:', reload: () => { reloads += 1; } }, setTimeout: win.setTimeout.bind(win), clearTimeout: win.clearTimeout.bind(win), addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) };
  assert.equal(createAppUpdates({ win: { ...fakeWin, __GESTISTOCK_DEMO__: true }, doc }), null);
  assert.equal(createAppUpdates({ win: { ...fakeWin, navigator: {} }, doc }), null);
  const updater = createAppUpdates({ win: fakeWin, doc, reloadDelay: 10, checkInterval: 0 });
  t.after(() => { updater.dispose(); win.close(); });
  await updater.check();
  sw.controller = { name: 'first' }; sw.emit('controllerchange'); await tick();
  assert.equal(reloads, 0);
  assert.equal(doc.querySelector('#app-update').hidden, true);
});
