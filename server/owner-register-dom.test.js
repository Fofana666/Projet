import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch { JSDOM = null; }

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const wait = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms));
async function until(predicate, label) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await wait(20);
  }
  assert.fail(`Timeout DOM : ${label}`);
}
function defineGlobal(name, value) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

test('écran de connexion : onglets Se connecter / Créer un compte propriétaire', {
  skip: JSDOM ? false : 'jsdom requis : npm install (dépendance de développement)',
}, async (t) => {
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body><div id="app"></div><div id="toasts"></div><div id="modal-root"></div></body></html>',
    { url: 'https://gestistock.test/' },
  );
  const { window } = dom;
  const { document } = window;
  const timers = new Set();
  globalThis.setTimeout = (fn, ms, ...args) => {
    const id = realSetTimeout(fn, ms, ...args);
    timers.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => { timers.delete(id); realClearTimeout(id); };
  defineGlobal('window', window);
  defineGlobal('document', document);
  defineGlobal('location', window.location);
  defineGlobal('navigator', window.navigator);
  defineGlobal('localStorage', window.localStorage);
  for (const name of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'CustomEvent', 'Event']) {
    if (window[name]) defineGlobal(name, window[name]);
  }
  window.scrollTo = () => {};
  t.after(() => {
    for (const timer of timers) realClearTimeout(timer);
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    window.close();
  });

  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method, path, body });
    let data = [];
    let status = method === 'POST' ? 201 : 200;
    if (route === '/api/setup/status') data = { needsSetup: false, businessName: 'Boutique Test' };
    else if (route === '/api/auth/users-public') {
      data = { users: [{ id: 'o1', name: 'Awa', role: 'owner', roleLabel: 'Propriétaire' }] };
    } else if (route === '/api/auth/register-owner') {
      data = {
        code: body.pin,
        token: 'owner-token',
        user: { id: 'o2', name: body.name, role: 'owner', active: true },
      };
    }
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const { renderLogin } = await import('../public/js/views/auth.js');
  const root = document.createElement('div');
  document.body.appendChild(root);

  let done = false;
  renderLogin(root, { onDone: () => { done = true; } });

  await until(() => document.querySelector('[data-auth-tab="create"]'), 'onglet création');
  assert.ok(document.querySelector('[data-auth-tab="login"]'), 'onglet connexion présent');
  assert.match(document.querySelector('[data-auth-tab="login"]').textContent, /Se connecter/);
  assert.match(document.querySelector('[data-auth-tab="create"]').textContent, /Créer un compte propriétaire/);
  assert.equal(document.querySelector('#auth-create-pane').hidden, true);
  assert.equal(document.querySelector('#auth-login-pane').hidden, false);

  /* Bascule vers la création : le panneau de connexion se masque. */
  document.querySelector('[data-auth-tab="create"]').click();
  assert.equal(document.querySelector('#auth-create-pane').hidden, false);
  assert.equal(document.querySelector('#auth-login-pane').hidden, true);
  assert.equal(document.querySelector('#auth-title').textContent, 'Nouveau compte propriétaire');

  document.querySelector('#co-name').value = 'Koné Aya';
  document.querySelector('#co-gen').click();
  const generated = document.querySelector('#co-pin').value;
  assert.match(generated, /^\d{6}$/, 'un code d’accès est généré en un clic');
  document.querySelector('#co-ownerpin').value = '739264';
  document.querySelector('#co-submit').click();

  await until(() => calls.some((c) => c.path === '/api/auth/register-owner'), 'création envoyée');
  const call = calls.find((c) => c.path === '/api/auth/register-owner');
  assert.equal(call.body.name, 'Koné Aya');
  assert.equal(call.body.pin, generated);
  assert.equal(call.body.ownerPin, '739264');
  await until(() => done, 'nouveau propriétaire connecté à la fin');
});
