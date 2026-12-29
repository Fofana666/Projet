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

test('magasinier : la facture fournisseur photographiée entre dans le stock sans ressaisie', {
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
  for (const name of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'CustomEvent', 'Event', 'File']) {
    if (window[name]) defineGlobal(name, window[name]);
  }
  window.scrollTo = () => {};
  t.after(() => {
    for (const timer of timers) realClearTimeout(timer);
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    window.close();
  });

  let products = [
    { id: 'p1', name: 'Riz parfumé 5 kg', price: 15000, cost: 10000, stock: 3, active: true },
  ];
  const suppliers = [];
  const calls = [];
  let savedPurchase = null;

  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method, path, body });
    let data = [];
    let status = method === 'POST' ? 201 : 200;
    if (route === '/api/purchases' && method === 'GET') data = savedPurchase ? [savedPurchase] : [];
    else if (route === '/api/purchases' && method === 'POST') {
      savedPurchase = {
        id: 'pur_1',
        number: 'AC-0001',
        supplierName: body.supplierName || '',
        items: body.items.map((i) => ({ ...i, name: products.find((p) => p.id === i.productId)?.name || i.name })),
        total: body.items.reduce((s, i) => s + i.qty * i.unitCost, 0),
        paid: body.paid ?? body.items.reduce((s, i) => s + i.qty * i.unitCost, 0),
        createdAt: new Date().toISOString(),
        ...body,
      };
      data = savedPurchase;
    } else if (route === '/api/products' && method === 'GET') data = products;
    else if (route === '/api/products' && method === 'POST') {
      const created = { id: 'p-new', active: true, stock: 0, ...body };
      products = [...products, created];
      data = created;
    } else if (route === '/api/suppliers') data = suppliers;
    else if (route === '/api/categories') data = [];
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const api = await import('../public/js/api.js');
  api.state.token = 'dom-token';
  api.state.store = 'store-1';
  api.state.user = { id: 'mag1', name: 'Magasinier Test', role: 'magasinier' };
  api.state.suppliers = [];
  api.state.categories = [];
  api.state.products = [];

  const { renderPurchases } = await import('../public/js/views/purchases.js');

  const root = document.createElement('div');
  document.body.appendChild(root);

  let recognizeFile = null;
  await renderPurchases(root, {
    recognizeInvoice: async (file) => {
      recognizeFile = file;
      return {
        supplierName: 'Grossiste Yopougon',
        supplierPhone: '0707070707',
        number: 'FAC-2026-0142',
        date: '12/01/2026',
        items: [
          { name: 'Riz parfumé 5kg', qty: 2, unitCost: 10000 },
          { name: 'Savon nouveau', qty: 3, unitCost: 500 },
        ],
        rawText: 'Grossiste Yopougon\nRiz parfumé 5kg 2 x 10000\nSavon nouveau 3 x 500',
      };
    },
  });

  await until(() => root.querySelector('#new-btn'), 'bouton Nouvelle réception');
  root.querySelector('#new-btn').click();
  await until(() => document.querySelector('#modal-root .modal'), 'formulaire de réception');
  assert.ok(document.querySelector('[data-pu-mode="capture"]'), 'le choix capture est proposé');

  document.querySelector('[data-pu-mode="capture"]').click();
  await until(() => document.querySelector('#pu-capture-file'), 'zone de capture');
  assert.equal(document.querySelector('#pu-manual').hidden, true);

  const fakeFile = { name: 'facture-fournisseur.jpg', type: 'image/jpeg' };
  const fileInput = document.querySelector('#pu-capture-file');
  Object.defineProperty(fileInput, 'files', { configurable: true, value: [fakeFile] });
  fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));

  await until(() => document.querySelectorAll('[data-ci-name]').length === 2, 'articles lus sur la facture');
  assert.equal(recognizeFile, fakeFile);
  assert.equal(document.querySelector('[data-ci-name="0"]').value, 'Riz parfumé 5kg');
  assert.equal(document.querySelector('[data-ci-qty="0"]').value, '2');
  assert.equal(document.querySelector('[data-ci-cost="0"]').value, '10000');
  assert.equal(
    document.querySelector('[data-ci-prod="0"]').value, 'p1',
    'l’article lu est rattaché au produit existant du stock',
  );
  assert.equal(document.querySelector('[data-ci-prod="1"]').value, '', 'le nouvel article reste à créer');
  assert.ok(document.querySelector('#pu-capture-suppliername'));
  assert.equal(document.querySelector('#pu-capture-number').value, 'FAC-2026-0142');

  const newPrice = document.querySelector('#pu-capture-newprice');
  assert.ok(newPrice, 'prix de vente demandé pour le nouvel article');
  newPrice.value = '900';
  newPrice.dispatchEvent(new window.Event('input', { bubbles: true }));

  document.querySelector('#pu-save').click();
  await until(
    () => calls.some((c) => c.path === '/api/purchases' && c.method === 'POST'),
    'réception enregistrée',
  );

  const createProduct = calls.find((c) => c.path === '/api/products' && c.method === 'POST');
  assert.ok(createProduct, 'le nouvel article est créé au catalogue');
  assert.equal(createProduct.body.name, 'Savon nouveau');
  assert.equal(createProduct.body.price, 900);
  assert.equal(createProduct.body.cost, 500);

  const purchase = calls.find((c) => c.path === '/api/purchases' && c.method === 'POST');
  assert.equal(purchase.body.source, 'capture');
  assert.equal(purchase.body.sourceRef, 'FAC-2026-0142');
  assert.equal(purchase.body.supplierName, 'Grossiste Yopougon');
  assert.deepEqual(
    purchase.body.items.map((i) => ({ productId: i.productId, qty: i.qty, unitCost: i.unitCost })),
    [
      { productId: 'p1', qty: 2, unitCost: 10000 },
      { productId: 'p-new', qty: 3, unitCost: 500 },
    ],
  );
});
