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

test('écran retour : modes retour, échange et correction sans effet stock/argent', {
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

  const catalogue = [
    { id: 'p-savon', name: 'Savon', price: 500, cost: 300, stock: 8, active: true, kind: 'product' },
    { id: 'p-huile', name: 'Huile 1 L', price: 1500, cost: 1000, stock: 9, active: true, kind: 'product' },
  ];
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const path = typeof input === 'string' ? input : input.url;
    const [route] = path.split('?');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method, path, body });
    let data = [];
    let status = method === 'POST' ? 201 : 200;
    if (route === '/api/returns' && method === 'GET') data = { returns: [], counts: { total: 0, refunded: 0 } };
    else if (route === '/api/returns' && method === 'POST') {
      data = { id: 'ret_1', number: 'RT-2026-0001', ...body, refundAmount: Number(body.refundAmount || 0) };
    } else if (route === '/api/products') data = catalogue;
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const api = await import('../public/js/api.js');
  api.state.token = 'dom-token';
  api.state.store = 'store-1';
  api.state.user = { id: 'cash1', name: 'Magasinier Test', role: 'caissier' };
  api.state.settings = { currency: 'FCFA' };
  api.state.products = [];

  const { openReturnModal } = await import('../public/js/return-modal.js');

  const sale = {
    id: 'sale1', number: 'VT-0001', paymentMethod: 'espèces', cashierId: 'cash1',
    total: 1000, paid: 1000,
    items: [{ productId: 'p-savon', name: 'Savon', qty: 2, price: 500, lineTotal: 1000, kind: 'product' }],
  };

  await openReturnModal(sale);
  await until(() => document.querySelector('#modal-root .modal'), 'modale retour');
  assert.deepEqual(
    [...document.querySelectorAll('[data-ret-mode]')].map((b) => b.dataset.retMode),
    ['retour', 'echange', 'correction'],
  );

  /* Mode correction : ni stock ni argent */
  document.querySelector('[data-ret-mode="correction"]').click();
  const restockBox = document.querySelector('.ret-restock');
  assert.equal(restockBox.checked, false);
  assert.equal(restockBox.disabled, true);
  assert.equal(document.querySelector('#ret-refund').value, '0');
  assert.equal(document.querySelector('#ret-refund').disabled, true);
  assert.match(document.querySelector('#ret-submit').textContent, /correction/i);

  const qtyInput = document.querySelector('.ret-qty');
  qtyInput.value = '1';
  qtyInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  document.querySelector('#ret-reason').value = 'Magasinier a validé 2 savons au lieu de 1';
  document.querySelector('#ret-submit').click();

  await until(() => calls.some((c) => c.path === '/api/returns' && c.method === 'POST'), 'correction envoyée');
  const correctionCall = calls.find((c) => c.path === '/api/returns' && c.method === 'POST');
  assert.equal(correctionCall.body.type, 'correction');
  assert.equal(correctionCall.body.refundAmount, 0);
  assert.equal(correctionCall.body.items[0].qty, 1);
  assert.equal(correctionCall.body.items[0].restock, false);
  assert.match(correctionCall.body.reason, /2 savons/);

  /* Mode échange : bon article + solde affiché */
  await until(() => !document.querySelector('#modal-root .modal'), 'modale fermée après correction');
  await openReturnModal(sale);
  await until(() => document.querySelector('[data-ret-mode="echange"]'), 'modale échange');
  document.querySelector('[data-ret-mode="echange"]').click();
  assert.equal(document.querySelector('#ret-exchange-zone').hidden, false);

  const qty2 = document.querySelector('.ret-qty');
  qty2.value = '1';
  qty2.dispatchEvent(new window.Event('input', { bubbles: true }));
  const exProduct = document.querySelector('#ret-ex-product');
  exProduct.value = 'p-huile';
  exProduct.dispatchEvent(new window.Event('change', { bubbles: true }));
  document.querySelector('#ret-ex-qty').value = '1';
  document.querySelector('#ret-ex-add').click();
  await until(() => document.querySelector('[data-ex-rm]'), 'article d’échange ajouté');
  assert.match(document.querySelector('#ret-max').textContent, /client doit payer/);
  assert.match(document.querySelector('#ret-ex-lines').textContent, /Huile 1 L/);

  document.querySelector('#ret-submit').click();
  await until(
    () => calls.filter((c) => c.path === '/api/returns' && c.method === 'POST').length === 2,
    'échange envoyé',
  );
  const exchangeCall = calls.filter((c) => c.path === '/api/returns' && c.method === 'POST')[1];
  assert.equal(exchangeCall.body.type, 'echange');
  assert.equal(exchangeCall.body.exchangeItems[0].productId, 'p-huile');
  assert.equal(exchangeCall.body.exchangeItems[0].qty, 1);
  assert.equal(exchangeCall.body.refundAmount, 0);
});
