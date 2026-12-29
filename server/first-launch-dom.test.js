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

async function mount(t, fetchImpl) {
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
  globalThis.fetch = fetchImpl;
  t.after(() => {
    for (const timer of timers) realClearTimeout(timer);
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    window.close();
  });
  const { renderLogin } = await import('../public/js/views/auth.js');
  const root = document.createElement('div');
  document.body.appendChild(root);
  return { dom, document, root, renderLogin };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

/* Premier démarrage sur un serveur neuf : création du compte/commerce,
   jamais un écran de connexion sans compte possible. */
test('premier démarrage (installation neuve) : écran de création du commerce', {
  skip: JSDOM ? false : 'jsdom requis : npm install (dépendance de développement)',
}, async (t) => {
  const { document, root, renderLogin } = await mount(t, async (input) => {
    const path = String(typeof input === 'string' ? input : input.url).split('?')[0];
    if (path === '/api/setup/status') {
      return jsonResponse({ needsSetup: true, businessName: 'Ma Boutique', activity: 'boutique' });
    }
    return jsonResponse([]);
  });

  renderLogin(root, { onDone: () => {} });
  await until(() => document.querySelector('#setup-form'), 'formulaire de création');
  assert.match(document.body.textContent, /Créons votre commerce/);
  assert.match(document.body.textContent, /Première utilisation/);
  assert.ok(document.querySelector('input[name="ownerName"]'), 'champ nom du propriétaire présent');
  assert.equal(document.querySelector('[data-auth-tab="create"]'), null, 'pas d’onglets sur l’installation neuve : la création vient en premier');
});

/* Premier démarrage sur un appareil nouveau alors que des comptes existent :
   accueil explicite avec création de compte OU connexion. */
test('premier démarrage sur l’appareil (comptes existants) : bienvenue, création ou connexion', {
  skip: JSDOM ? false : 'jsdom requis : npm install (dépendance de développement)',
}, async (t) => {
  const { document, root, renderLogin } = await mount(t, async (input) => {
    const path = String(typeof input === 'string' ? input : input.url).split('?')[0];
    if (path === '/api/setup/status') return jsonResponse({ needsSetup: false, businessName: 'Boutique Test' });
    if (path === '/api/auth/users-public') {
      return jsonResponse({ users: [{ id: 'o1', name: 'Awa', role: 'owner', roleLabel: 'Propriétaire' }] });
    }
    return jsonResponse([]);
  });

  renderLogin(root, { onDone: () => {} });
  await until(() => document.querySelector('[data-auth-tab="create"]'), 'onglets d’accueil');
  assert.match(document.body.textContent, /Bienvenue sur GestiStock/);
  assert.match(document.body.textContent, /créer un compte propriétaire/i);
  assert.match(document.body.textContent, /vous connecter/i);
  assert.ok(document.querySelector('[data-auth-tab="login"]'), 'choix connexion présent');
  assert.match(document.querySelector('[data-auth-tab="login"]').textContent, /Se connecter/);
  assert.match(document.querySelector('[data-auth-tab="create"]').textContent, /Créer un compte propriétaire/);

  /* Bascule vers la création : le panneau s’affiche */
  document.querySelector('[data-auth-tab="create"]').click();
  const pane = document.querySelector('#auth-create-pane');
  assert.ok(pane && !pane.hidden, 'panneau de création visible après bascule');
  assert.ok(document.querySelector('#co-name'), 'formulaire de création présent');

  /* Et retour à la connexion */
  document.querySelector('[data-auth-tab="login"]').click();
  assert.equal(document.querySelector('#auth-create-pane').hidden, true, 'retour au panneau de connexion');
});

/* Aucun compte accessible (serveur qui démarre, liste vide) : pas d’impasse,
   un message guide vers la création ou le rechargement. */
test('premier démarrage sans compte accessible : message guidé, pas de page morte', {
  skip: JSDOM ? false : 'jsdom requis : npm install (dépendance de développement)',
}, async (t) => {
  const { document, root, renderLogin } = await mount(t, async (input) => {
    const path = String(typeof input === 'string' ? input : input.url).split('?')[0];
    if (path === '/api/setup/status') return jsonResponse({ needsSetup: false, businessName: 'Boutique Test' });
    if (path === '/api/auth/users-public') return jsonResponse({ users: [] });
    return jsonResponse([]);
  });

  renderLogin(root, { onDone: () => {} });
  await until(() => /première utilisation/i.test(document.body.textContent), 'message première utilisation');
  assert.match(document.body.textContent, /Créer un compte propriétaire/);
  assert.match(document.body.textContent, /Recharger/);
});
