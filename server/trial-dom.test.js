import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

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
  for (let i = 0; i < 120; i++) {
    if (predicate()) return;
    await wait(20);
  }
  assert.fail(`Timeout DOM : ${label}`);
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const owner = { id: 'owner', name: 'Awa', role: 'owner', perms: ['*'] };
const settings = { businessName: 'Pressing Awa', currency: 'FCFA', activity: 'pressing', defaultActivity: 'pressing' };

function makeWindow(url, { width } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div><div id="toasts"></div><div id="modal-root"></div></body></html>', { url });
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
  defineGlobal('sessionStorage', window.sessionStorage);
  for (const name of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'CustomEvent', 'Event', 'FormData']) defineGlobal(name, window[name]);
  window.scrollTo = () => {};
  window.__gsCurrency = 'FCFA';
  class EventSourceMock { addEventListener() {} close() {} }
  defineGlobal('EventSource', EventSourceMock); window.EventSource = EventSourceMock;
  const cleanup = () => {
    for (const timer of timers) realClearTimeout(timer);
    for (const timer of intervals) realClearInterval(timer);
    window.close();
  };
  return { window, document, cleanup, ...(width ? {} : {}) };
}

test('console concepteur sur le portail privé : clé secrète échangée contre une session, code d’essai de la durée choisie', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const { document, cleanup } = makeWindow('https://gestistock.test/developpeur');
  /* Modules importés UNE seule fois pour tout le fichier : l’état partagé est
     remis à zéro entre les scénarios ci-dessous. */
  const api = await import('../public/js/api.js');
  const auth = await import('../public/js/views/auth.js');
  api.state.token = '';
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.getElementById('modal-root').innerHTML = '';
  const calls = [];
  let configured = true;
  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ route, method, body, headers: init.headers || {} });
    if (route === '/api/setup/status') return json({ needsSetup: false, ...settings });
    if (route === '/api/subscription/trial/status') return json({ configured, maxDays: 3650, codeTtlDays: 30 });
    if (route === '/api/subscription/trial/session' && method === 'POST') {
      if (body.key !== 'cle-secrete-concepteur') return json({ error: 'Clé concepteur incorrecte' }, 403);
      return json({ token: 'editeur.jeton-signe', expiresAt: new Date(Date.now() + 7200000).toISOString(), configured: true, maxDays: 3650, codeTtlDays: 30 });
    }
    if (route === '/api/subscription/trial/code' && method === 'POST') {
      const days = Number(body.days);
      if (!Number.isInteger(days) || days < 1 || days > 3650) return json({ error: 'Durée invalide' }, 400);
      return json({
        code: 'gse_code_genere_pour_' + days,
        grant: { id: 'gr_' + days, days, label: body.label || '', issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() },
      }, 201);
    }
    if (route === '/api/subscription/trial/redeem') throw new Error('un concepteur ne saisit pas de code ici');
    return json({});
  };
  t.after(cleanup);

  const root = document.createElement('div');
  document.body.appendChild(root);
  auth.renderLogin(root, {});
  await until(() => root.querySelector('#editor-login') && !root.querySelector('#editor-login').hidden, 'bouton espace concepteur');
  assert.ok(calls.some((c) => c.route === '/api/subscription/trial/status'));
  /* Console configurée : le bouton « Espace concepteur » est mis en avant et
     aucune fenêtre ne le masque au chargement de /developpeur. */
  assert.equal(document.querySelector('#modal-root .overlay'), null, 'aucune fenêtre ne masque le bouton concepteur');
  assert.match(root.querySelector('#editor-login').className, /btn-primary/);

  /* La fenêtre du code support reste accessible (bouton dédié) mais un code
     d’essai gse_… y est refusé avec une explication, sans appel réseau. */
  root.querySelector('#support-login').click();
  await until(() => document.querySelector('#support-code-input'), 'fenêtre code support');
  assert.ok(document.querySelector('#support-to-editor'), 'raccourci vers l’Espace concepteur dans la fenêtre support');
  document.querySelector('#support-code-input').value = 'gse_code_essai_valide';
  document.querySelector('#support-code-submit').click();
  await until(() => document.querySelector('#modal-root .modal-error')?.textContent.includes('code d’essai'), 'explication pour un code gse_');
  assert.equal(calls.some((c) => c.route === '/api/support/redeem'), false, 'aucun appel support inutile');
  /* Le raccourci ouvre directement la saisie de la clé concepteur */
  document.querySelector('#support-to-editor').click();
  await until(() => document.querySelector('#editor-key-input'), 'modale de la clé via le raccourci');
  document.querySelector('#modal-root [data-close]').click();
  await until(() => !document.querySelector('#modal-root .overlay'), 'modale fermée');
  root.querySelector('#editor-login').click();
  await until(() => document.querySelector('#editor-key-input'), 'modale de la clé concepteur');

  /* Mauvaise clé : refus affiché, aucun accès à la console */
  document.querySelector('#editor-key-input').value = 'mauvaise-cle';
  document.querySelector('#editor-key-submit').click();
  await until(() => document.querySelector('#modal-root .modal-error')?.textContent.includes('incorrecte'), 'refus de la mauvaise clé');
  assert.equal(root.querySelector('#editor-days'), null);

  /* Bonne clé : session courte, jamais la clé en stockage, puis console */
  document.querySelector('#editor-key-input').value = 'cle-secrete-concepteur';
  document.querySelector('#editor-key-submit').click();
  await until(() => root.querySelector('#editor-days'), 'console concepteur ouverte');
  assert.equal(document.querySelector('#modal-root .overlay'), null);
  assert.equal(JSON.stringify({ ...window.sessionStorage }).includes('cle-secrete-concepteur'), false, 'la clé n’est pas conservée');
  assert.equal(JSON.stringify({ ...window.localStorage }).includes('cle-secrete-concepteur'), false);
  assert.ok(window.sessionStorage.getItem('gestistock.editor.session'));

  /* Durée invalide refusée côté interface */
  root.querySelector('#editor-days').value = '0';
  root.querySelector('#editor-generate').click();
  await until(() => root.querySelector('#editor-error').textContent.includes('entre 1'), 'durée invalide refusée');
  assert.equal(calls.some((c) => c.route === '/api/subscription/trial/code' && c.body.days === 0), false);

  /* Durée libre : 45 jours, libellé personnalisé → code affiché, copiable */
  root.querySelector('#editor-days').value = '45';
  root.querySelector('#editor-label').value = 'Boutique Awa — essai';
  root.querySelector('#editor-generate').click();
  await until(() => root.querySelector('#editor-code'), 'code généré');
  const codeCall = calls.find((c) => c.route === '/api/subscription/trial/code');
  assert.deepEqual(codeCall.body, { days: 45, label: 'Boutique Awa — essai' });
  assert.equal(codeCall.headers['X-Editor-Token'], 'editeur.jeton-signe');
  assert.equal(JSON.stringify(codeCall.headers).includes('cle-secrete-concepteur'), false, 'la clé secrète ne circule plus après l’ouverture de session');
  assert.equal(root.querySelector('#editor-code').textContent, 'gse_code_genere_pour_45');
  assert.match(root.querySelector('#editor-result').textContent, /45 jour\(s\)/);
  assert.match(root.querySelector('#editor-result').textContent, /usage unique/);

  /* Un autre octroi, autre durée : la durée varie à chaque fois */
  root.querySelector('#editor-days').value = '7';
  root.querySelector('#editor-generate').click();
  await until(() => root.querySelector('#editor-code')?.textContent === 'gse_code_genere_pour_7', 'second code');
  assert.equal(calls.filter((c) => c.route === '/api/subscription/trial/code').map((c) => c.body.days).join(','), '45,7');

  /* Session expirée / refusée par le serveur : retour à la saisie de la clé */
  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    if (route === '/api/subscription/trial/code' && method === 'POST') return json({ error: 'Session concepteur invalide ou expirée : saisissez à nouveau la clé.' }, 403);
    return json({});
  };
  root.querySelector('#editor-days').value = '10';
  root.querySelector('#editor-generate').click();
  await until(() => document.querySelector('#editor-key-input'), 'retour à la clé après expiration');
  assert.equal(window.sessionStorage.getItem('gestistock.editor.session'), null);
});

test('installation non configurée : le portail /developpeur ouvre quand même l’Espace concepteur au concepteur (clé éditeur configurée)', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const { document, cleanup } = makeWindow('https://gestistock.test/developpeur');
  const api = await import('../public/js/api.js');
  const auth = await import('../public/js/views/auth.js');
  api.state.token = '';
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.getElementById('modal-root').innerHTML = '';
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ route, method, body, headers: init.headers || {} });
    if (route === '/api/setup/status') return json({ needsSetup: true, businessName: 'Ma Boutique', currency: 'FCFA', activity: 'boutique', version: 1 });
    if (route === '/api/auth/users-public') throw new Error('aucun compte ne doit être chargé avant l’installation');
    if (route === '/api/subscription/trial/status') return json({ configured: true, maxDays: 3650, codeTtlDays: 30 });
    if (route === '/api/subscription/trial/session' && method === 'POST') {
      if (body.key !== 'cle-secrete-concepteur') return json({ error: 'Clé concepteur incorrecte' }, 403);
      return json({ token: 'editeur.jeton-signe', expiresAt: new Date(Date.now() + 7200000).toISOString(), configured: true, maxDays: 3650, codeTtlDays: 30 });
    }
    if (route === '/api/subscription/trial/code' && method === 'POST') {
      return json({ code: 'gse_code_avant_installation', grant: { id: 'gr_x', days: 30, label: '', issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() } }, 201);
    }
    return json({});
  };
  t.after(cleanup);
  const root = document.createElement('div');
  document.body.appendChild(root);
  auth.renderLogin(root, {});
  await until(() => root.querySelector('#editor-login'), 'bouton Espace concepteur avant installation');
  assert.match(root.textContent, /n’est pas encore installée/i);
  assert.equal(root.querySelector('#setup-form'), null, 'pas de formulaire d’installation sur le portail privé');
  root.querySelector('#editor-login').click();
  await until(() => document.querySelector('#editor-key-input'), 'clé concepteur');
  document.querySelector('#editor-key-input').value = 'cle-secrete-concepteur';
  document.querySelector('#editor-key-submit').click();
  await until(() => root.querySelector('#editor-days'), 'console concepteur ouverte');
  root.querySelector('#editor-days').value = '30';
  root.querySelector('#editor-generate').click();
  await until(() => root.querySelector('#editor-code')?.textContent === 'gse_code_avant_installation', 'code émis sans installation');
  assert.equal(calls.some((c) => c.route === '/api/auth/users-public'), false);
});

test('sans clé éditeur sur le serveur, la console concepteur reste inaccessible sur le portail privé', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const { document, cleanup } = makeWindow('https://gestistock.test/developpeur');
  const api = await import('../public/js/api.js');
  const auth = await import('../public/js/views/auth.js');
  api.state.token = '';
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.getElementById('modal-root').innerHTML = '';
  globalThis.fetch = async (input) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    if (route === '/api/setup/status') return json({ needsSetup: false, ...settings });
    if (route === '/api/subscription/trial/status') return json({ configured: false, maxDays: 3650, codeTtlDays: 30 });
    return json({});
  };
  t.after(cleanup);
  const root = document.createElement('div');
  document.body.appendChild(root);
  auth.renderLogin(root, {});
  await until(() => document.querySelector('#support-code-input'), 'portail développeur');
  assert.ok(root.querySelector('#editor-login').hidden, 'bouton concepteur masqué sans clé éditeur');
  assert.equal(document.querySelector('#editor-key-input'), null);
});

test('écran Abonnement : code d’essai saisi par le propriétaire, aucun réglage d’essai propriétaire', { skip: JSDOM ? false : 'jsdom requis' }, async (t) => {
  const { document, cleanup } = makeWindow('https://gestistock.test/?view=subscription');
  const { state } = await import('../public/js/api.js');
  const { renderSubscription } = await import('../public/js/views/subscription.js');
  const calls = [];
  let status = 'expired';
  const summary = () => status === 'trial'
    ? {
      enabled: true, editable: true, seller: 'GestiStock', businessName: 'Pressing Awa', currency: 'FCFA',
      status: 'trial', statusLabel: 'Période d’essai', active: true, blocked: false, grace: false, daysLeft: 20,
      planId: null, planName: '', paidUntil: null, trialEndsAt: new Date(Date.now() + 20 * 86400000).toISOString(),
      trialDays: 20, trialLabel: 'Boutique Awa', trialGrants: [{ id: 'gr_1', days: 20, label: 'Boutique Awa', grantedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 20 * 86400000).toISOString() }],
      graceDays: 3, reminderDays: 7, monthlyPrice: 5000, annualPrice: 50000, cancelAtPeriodEnd: false, lastPaidAt: null, lastPaymentNumber: '',
    }
    : {
      enabled: true, editable: true, seller: 'GestiStock', businessName: 'Pressing Awa', currency: 'FCFA',
      status: 'expired', statusLabel: 'Abonnement requis', active: false, blocked: true, grace: false, daysLeft: 0,
      planId: null, planName: '', paidUntil: null, trialEndsAt: null, trialDays: 0, trialGrants: [],
      graceDays: 3, reminderDays: 7, monthlyPrice: 5000, annualPrice: 50000, cancelAtPeriodEnd: false, lastPaidAt: null, lastPaymentNumber: '',
    };
  const plans = () => [
    { id: 'monthly', name: 'Mensuel', label: 'Abonnement mensuel', period: 'month', periodLabel: 'mois', days: 30, price: 5000, currency: 'FCFA', perMonth: 5000, savingsPercent: 0, description: 'Tous les mois', features: ['Caisse'] },
    { id: 'annual', name: 'Annuel', label: 'Abonnement annuel', period: 'year', periodLabel: 'an', days: 365, price: 50000, currency: 'FCFA', perMonth: 4167, savingsPercent: 17, description: 'À l’année', features: ['Caisse'] },
  ];
  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ route, method, body });
    if (route === '/api/auth/me') return json({ user: owner, stores: [{ id: 's1', name: 'Pressing Awa', activity: 'pressing' }], currentStore: 's1', activity: 'pressing', roles: {}, subscription: summary() });
    if (route === '/api/settings') return json(settings);
    if (route === '/api/subscription' && method === 'GET') {
      return json({
        ...summary(), plans: plans(), provider: { provider: 'demo', label: 'Démonstration', ready: true, missing: [] },
        payments: [], settings: { subscriptionEnabled: true, subscriptionGraceDays: 3, subscriptionReminderDays: 7, subscriptionMonthlyPrice: 5000, subscriptionAnnualPrice: 50000 },
      });
    }
    if (route === '/api/subscription/trial/redeem' && method === 'POST') {
      if (body.code !== 'gse_essai_20_jours') return json({ error: 'Code d’essai invalide ou modifié.' }, 400);
      status = 'trial';
      return json({ grant: { id: 'gr_1', days: 20, label: 'Boutique Awa' }, subscription: summary() });
    }
    if (route === '/api/subscription/trial/status') return json({ configured: true, maxDays: 3650, codeTtlDays: 30 });
    return json({});
  };
  t.after(cleanup);

  state.user = owner; state.stores = [{ id: 's1', name: 'Pressing Awa', activity: 'pressing' }]; state.store = 's1';
  state.settings = { ...settings }; state.subscription = summary();
  const root = document.createElement('div');
  document.body.appendChild(root);
  await renderSubscription(root, { refreshShell: () => {} });
  await until(() => root.querySelector('#sub-trial-card'), 'carte code d’essai');

  /* Plus aucun réglage d’essai côté propriétaire : le champ a disparu */
  assert.equal(root.querySelector('#sub-trial-days'), null, 'aucun réglage d’essai propriétaire');
  assert.equal(root.querySelector('#sub-settings-card').textContent.includes('Essai gratuit'), false);
  assert.equal(root.querySelector('#sub-settings-card').innerHTML.includes('sub-trial-days'), false);

  /* Code reçu du concepteur : erreur affichée si invalide, accès ouvert si valide */
  root.querySelector('#sub-trial-code').value = 'gse_mauvais_code';
  root.querySelector('#sub-trial-redeem').click();
  await until(() => calls.some((c) => c.route === '/api/subscription/trial/redeem'), 'tentative avec un code invalide');
  await until(() => root.querySelector('#sub-trial-result').textContent.includes('invalide'), 'message d’erreur du code');
  assert.equal(root.querySelector('#sub-trial-card'), root.querySelector('#sub-trial-card'));

  root.querySelector('#sub-trial-code').value = 'gse_essai_20_jours';
  root.querySelector('#sub-trial-redeem').click();
  await until(() => root.textContent.includes('Période d’essai'), 'statut période d’essai affiché');
  assert.match(root.textContent, /accordée par le concepteur de GestiStock/);
  assert.match(root.textContent, /20 jour\(s\)/);
  /* L’enregistrement des réglages ne contient plus de clé d’essai */
  root.querySelector('#sub-settings-save')?.click();
  await until(() => calls.some((c) => c.route === '/api/settings' && c.method === 'PUT'), 'réglages enregistrés');
  const put = calls.find((c) => c.route === '/api/settings' && c.method === 'PUT');
  assert.equal('subscriptionTrialDays' in put.body, false);
  assert.equal(JSON.stringify(put.body).includes('trial'), false);
});
