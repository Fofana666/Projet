import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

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

test('réception capturée depuis la facture fournisseur : stock augmenté et provenance conservée', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-purchase-capture-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      GESTISTOCK_DATA_DIR: dataDir,
      GESTISTOCK_RUNTIME: 'node',
      GESTISTOCK_BILLING: 'off',
    },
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

  async function request(route, { method = 'GET', token = '', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + route, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* HTML/JS */ }
    return { status: res.status, data, text };
  }

  const setup = await request('/api/setup', {
    method: 'POST',
    body: {
      businessName: 'Boutique Réception', ownerName: 'Awa', pin: '739264',
      phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI',
      alertsChannel: 'app', currency: 'FCFA',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  /* L'écran des réceptions propose bien la capture de la facture fournisseur */
  const view = await fetch(`${base}/js/views/purchases.js`);
  assert.equal(view.status, 200);
  const viewJs = await view.text();
  assert.match(viewJs, /Capture de la facture fournisseur/);
  assert.match(viewJs, /data-pu-mode="capture"/);
  assert.match(viewJs, /recognizeInvoiceImage/);

  const productRes = await request('/api/products', {
    method: 'POST', token,
    body: { name: 'Riz parfumé 5 kg', price: 15000, cost: 10000, stock: 3 },
  });
  assert.equal(productRes.status, 201, JSON.stringify(productRes.data));
  const product = productRes.data;

  const supplierRes = await request('/api/suppliers', {
    method: 'POST', token,
    body: { name: 'Grossiste Yopougon', phone: '0707070707' },
  });
  assert.equal(supplierRes.status, 201, JSON.stringify(supplierRes.data));
  const supplier = supplierRes.data;

  const purchase = await request('/api/purchases', {
    method: 'POST', token,
    body: {
      ownerPin: '739264',
      supplierId: supplier.id,
      supplierName: 'Nom lu ignoré au profit du fournisseur du stock',
      items: [{ productId: product.id, qty: 5, unitCost: 11000 }],
      source: 'capture',
      sourceRef: 'FAC-2026-0142',
      sourceDate: '12/01/2026',
      sourceFileName: 'facture-fournisseur.jpg',
    },
  });
  assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
  assert.equal(purchase.data.source, 'capture');
  assert.equal(purchase.data.sourceRef, 'FAC-2026-0142');
  assert.equal(purchase.data.sourceDate, '12/01/2026');
  assert.equal(purchase.data.sourceFileName, 'facture-fournisseur.jpg');
  assert.equal(purchase.data.supplierName, 'Grossiste Yopougon');
  assert.equal(purchase.data.total, 55000);

  const products = await request('/api/products', { token });
  const updated = products.data.find((p) => p.id === product.id);
  assert.equal(updated.stock, 8, 'le stock augmente de la quantité lue sur la facture');
  assert.equal(updated.cost, 11000, 'le prix d’achat lu met à jour le coût');

  const list = await request('/api/purchases', { token });
  assert.equal(list.status, 200, JSON.stringify(list.data));
  assert.ok(Array.isArray(list.data));
  assert.equal(list.data[0].id, purchase.data.id);
  assert.equal(list.data[0].source, 'capture');

  /* Une réception manuelle classique ne porte pas de provenance capture */
  const manual = await request('/api/purchases', {
    method: 'POST', token,
    body: {
      ownerPin: '739264',
      items: [{ productId: product.id, qty: 1, unitCost: 11000 }],
    },
  });
  assert.equal(manual.status, 201, JSON.stringify(manual.data));
  assert.equal(manual.data.source, undefined);
});
