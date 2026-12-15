import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ACTIVITY_IDS, DEFAULT_ACTIVITY, activityOf, canMovePressingStatus, isSimpleShop, nextPressingStatus, normalizeActivity } from '../public/js/activities.js';
import { APP_VERSION } from '../public/js/version.js';

const require = createRequire(import.meta.url);
let expressAvailable = true;
try { require.resolve('express'); } catch { expressAvailable = false; }
const root = fileURLToPath(new URL('../', import.meta.url));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(base, child, logs) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`Serveur arrêté (${child.exitCode}) : ${logs()}`);
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* démarrage */ }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error(`Serveur non prêt : ${logs()}`);
}

test('activity catalog, store precedence and manager simplification', () => {
  assert.deepEqual(ACTIVITY_IDS, ['commercant', 'boutique', 'pressing']);
  assert.equal(DEFAULT_ACTIVITY, 'boutique');
  assert.equal(normalizeActivity('unknown'), 'boutique');
  assert.equal(normalizeActivity('unknown', 'pressing'), 'pressing');
  assert.equal(activityOf({ activity: 'commercant' }, [{ id: 'one', activity: 'pressing' }, { id: 'two', activity: 'boutique' }], 'one'), 'pressing');
  assert.equal(activityOf({ activity: 'commercant' }, [{ id: 'one' }], 'one'), 'commercant');
  assert.equal(isSimpleShop({ user: { role: 'gerant' }, settings: { activity: 'boutique' } }), true);
  assert.equal(isSimpleShop({ user: { role: 'gerant' }, settings: { activity: 'pressing' } }), false);
  assert.equal(isSimpleShop({ user: { role: 'owner' }, settings: { activity: 'boutique' } }), false);
  assert.equal(nextPressingStatus('received'), 'washing');
  assert.equal(nextPressingStatus('ready'), 'delivered');
  assert.equal(nextPressingStatus('delivered'), '');
  assert.equal(canMovePressingStatus('received', 'ready'), true);
  assert.equal(canMovePressingStatus('ready', 'washing'), false);
  assert.equal(canMovePressingStatus('delivered', 'ready'), false);
});

test('activity API scopes stores, isolates pressing orders and keeps service sales out of stock', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-activities-api-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), GESTISTOCK_DATA_DIR: dataDir, GESTISTOCK_RUNTIME: 'node', GESTISTOCK_BILLING: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 180));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await waitForHealth(base, child, () => output);
  const health = await fetch(`${base}/api/health`);
  assert.equal((await health.json()).version, APP_VERSION);
  assert.match(health.headers.get('cache-control'), /no-store/);
  for (const route of ['/', '/index.html', '/js/app.js', '/js/updates.js', '/styles.css', '/sw.js', '/manifest.webmanifest']) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get('cache-control'), /no-cache/, route);
    if (route === '/manifest.webmanifest') assert.match(response.headers.get('content-type'), /application\/manifest\+json/);
    if (route === '/sw.js') assert.match(response.headers.get('content-type'), /javascript/);
  }

  async function request(route, { method = 'GET', token = '', store = '', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (store) headers['X-Store-Id'] = store;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  }

  const status = await request('/api/setup/status');
  assert.deepEqual(status.data.activities, ACTIVITY_IDS);
  assert.equal(status.data.activity, DEFAULT_ACTIVITY);
  const setupBody = { businessName: 'Commerce Test', ownerName: 'Propriétaire Test', pin: '739264', phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app', currency: 'FCFA' };
  const invalid = await request('/api/setup', { method: 'POST', body: { ...setupBody, activity: 'invalid' } });
  assert.equal(invalid.status, 400);
  const setup = await request('/api/setup', { method: 'POST', body: setupBody });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  assert.equal(setup.data.settings.activity, 'boutique');
  assert.equal(setup.data.store.activity, 'boutique');
  const owner = setup.data.token;
  const first = setup.data.store.id;

  const changed = await request('/api/settings', { method: 'PUT', token: owner, body: { activity: 'commercant' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.activity, 'commercant');
  assert.equal(changed.data.defaultActivity, 'commercant');
  const invalidUpdate = await request('/api/settings', { method: 'PUT', token: owner, body: { activity: 'invalid' } });
  assert.equal(invalidUpdate.status, 400);

  const pressing = await request('/api/stores', { method: 'POST', token: owner, body: { name: 'Pressing Test', activity: 'pressing' } });
  assert.equal(pressing.status, 201, JSON.stringify(pressing.data));
  assert.equal(pressing.data.activity, 'pressing');
  const second = pressing.data.id;
  const defaultStore = await request('/api/stores', { method: 'POST', token: owner, body: { name: 'Autre commerce' } });
  assert.equal(defaultStore.data.activity, 'commercant');
  const stores = await request('/api/stores', { token: owner });
  assert.equal(stores.data.stores.find((store) => store.id === first).activity, 'commercant');
  assert.equal(stores.data.stores.find((store) => store.id === second).activity, 'pressing');
  const selectedSettings = await request('/api/settings', { token: owner, store: second });
  assert.equal(selectedSettings.data.activity, 'pressing');
  assert.equal(selectedSettings.data.defaultActivity, 'commercant');

  const manager = await request('/api/users', { method: 'POST', token: owner, body: { name: 'Gérant Pressing', pin: '583926', role: 'gerant', storeIds: [second] } });
  assert.equal(manager.status, 201, JSON.stringify(manager.data));
  const managerLogin = await request('/api/auth/login', { method: 'POST', body: { name: 'Gérant Pressing', pin: '583926' } });
  assert.equal(managerLogin.status, 200);
  assert.equal(managerLogin.data.store.activity, 'pressing');
  assert.equal(managerLogin.data.settings.activity, 'pressing');
  assert.deepEqual(managerLogin.data.stores.map((store) => store.id), [second]);
  const managerToken = managerLogin.data.token;
  const managerMe = await request('/api/auth/me', { token: managerToken });
  assert.equal(managerMe.data.activity, 'pressing');
  assert.equal(managerMe.data.user.perms.includes('pressing.manage'), true);
  const managerSettings = await request('/api/settings', { token: managerToken });
  assert.equal(managerSettings.data.activity, 'pressing');
  assert.equal(managerSettings.data.ownerPhone, undefined);
  assert.equal(managerSettings.data.allowNegativeStock, false);
  assert.equal((await request('/api/settings', { method: 'PUT', token: managerToken, body: { activity: 'boutique' } })).status, 403);
  assert.equal((await request('/api/stores', { method: 'POST', token: managerToken, body: { name: 'Interdit', activity: 'boutique' } })).status, 403);
  assert.equal((await request('/api/pressing-orders', { token: managerToken, store: first })).status, 403);

  const product = await request('/api/products', { method: 'POST', token: owner, store: first, body: { name: 'Savon', price: 500, stock: 4 } });
  assert.equal(product.status, 201, JSON.stringify(product.data));
  const service = await request('/api/products', { method: 'POST', token: owner, store: second, body: { name: 'Lavage', kind: 'service', price: 1500, stock: 99 } });
  assert.equal(service.status, 201, JSON.stringify(service.data));
  assert.equal(service.data.kind, 'service');
  assert.equal(service.data.stock, 0);
  assert.equal(service.data.state, 'ok');
  assert.deepEqual((await request('/api/products?kind=service', { token: managerToken, store: second })).data.map((item) => item.id), [service.data.id]);
  assert.deepEqual((await request('/api/products?kind=product', { token: managerToken, store: second })).data, []);
  assert.equal((await request(`/api/products/${product.data.id}`, { method: 'PUT', token: managerToken, store: second, body: { name: 'Interdit', ownerPin: '739264' } })).status, 403);
  assert.equal((await request('/api/stock/adjust', { method: 'POST', token: owner, store: second, body: { productId: service.data.id, newQty: 5 } })).status, 400);
  assert.equal((await request('/api/stock/adjust', { method: 'POST', token: owner, store: first, body: { productId: product.data.id, newQty: 6 } })).status, 200);
  const physicalMovements = await request('/api/movements', { token: owner, store: first });
  assert.equal(physicalMovements.data.some((movement) => movement.productId === product.data.id && movement.storeId === first), true);

  const denied = await request('/api/pressing-orders', { method: 'POST', token: owner, store: first, body: { clientName: 'Client A', service: 'Lavage', qty: 1 } });
  assert.equal(denied.status, 403);
  const badOrder = await request('/api/pressing-orders', { method: 'POST', token: managerToken, body: { clientName: 'A', service: 'Lavage', qty: 1 } });
  assert.equal(badOrder.status, 400);
  const badDate = await request('/api/pressing-orders', { method: 'POST', token: managerToken, body: { clientName: 'Client A', service: 'Lavage', qty: 1, dueDate: '2026-02-30' } });
  assert.equal(badDate.status, 400);
  const order = await request('/api/pressing-orders', { method: 'POST', token: managerToken, body: { clientName: 'Client A', service: 'Lavage', qty: 2, price: 3000, dueDate: '2026-12-16' } });
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.equal(order.data.storeId, second);
  assert.equal(order.data.status, 'received');
  const listed = await request('/api/pressing-orders?q=client', { token: owner, store: second });
  assert.equal(listed.data.length, 1);
  assert.equal(listed.data[0].id, order.data.id);
  const statusChange = await request(`/api/pressing-orders/${order.data.id}`, { method: 'PATCH', token: managerToken, body: { status: 'ready' } });
  assert.equal(statusChange.status, 200);
  assert.equal(statusChange.data.status, 'ready');
  const badTransition = await request(`/api/pressing-orders/${order.data.id}`, { method: 'PATCH', token: managerToken, body: { status: 'received' } });
  assert.equal(badTransition.status, 400);
  const completed = await request(`/api/pressing-orders/${order.data.id}`, { method: 'PATCH', token: managerToken, body: { status: 'delivered' } });
  assert.equal(completed.status, 200);
  assert.ok(completed.data.deliveredAt);

  const foreignSale = await request('/api/sales', { method: 'POST', token: managerToken, store: second, body: { items: [{ productId: product.data.id, qty: 1 }] } });
  assert.equal(foreignSale.status, 400);
  const sale = await request('/api/sales', { method: 'POST', token: managerToken, store: second, body: { items: [{ productId: service.data.id, qty: 2 }], paymentMethod: 'espèces', paid: 3000, cashReceived: 4000 } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.equal(sale.data.sale.total, 3000);
  assert.equal(sale.data.sale.paid, 3000);
  assert.equal(sale.data.sale.change, 1000);
  assert.equal(sale.data.sale.storeId, second);
  assert.equal(sale.data.sale.items[0].kind, 'service');
  const serviceAfter = await request('/api/products?kind=service', { token: owner, store: second });
  assert.equal(serviceAfter.data[0].stock, 0);
  assert.deepEqual((await request('/api/movements', { token: owner, store: second })).data, []);
  const cancel = await request(`/api/sales/${sale.data.sale.id}/cancel`, { method: 'POST', token: owner, store: second, body: {} });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
  assert.deepEqual((await request('/api/movements', { token: owner, store: second })).data, []);
  const changedFirst = await request(`/api/stores/${first}`, { method: 'PUT', token: owner, body: { activity: 'boutique' } });
  assert.equal(changedFirst.status, 200);
  assert.equal(changedFirst.data.activity, 'boutique');
  assert.equal((await request('/api/settings', { token: owner, store: first })).data.defaultActivity, 'boutique');
  assert.equal((await request('/api/settings', { token: owner, store: second })).data.activity, 'pressing');
  const audit = await request('/api/audit?limit=100', { token: owner, store: second });
  assert.equal(audit.data.entries.some((entry) => entry.action === 'pressing_order_create'), true);
});
