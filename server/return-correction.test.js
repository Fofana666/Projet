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

test('correction d’erreur de saisie : ni stock ni argent ne bougent ; l’échange calcule le solde', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-return-correction-'));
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
    try { data = JSON.parse(text); } catch { /* HTML */ }
    return { status: res.status, data };
  }

  const setup = await request('/api/setup', {
    method: 'POST',
    body: {
      businessName: 'Boutique Correction', ownerName: 'Awa', pin: '739264',
      phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI',
      alertsChannel: 'app', currency: 'FCFA',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  const savonRes = await request('/api/products', {
    method: 'POST', token,
    body: { name: 'Savon', price: 500, cost: 300, stock: 10 },
  });
  assert.equal(savonRes.status, 201, JSON.stringify(savonRes.data));
  const savon = savonRes.data;
  const huileRes = await request('/api/products', {
    method: 'POST', token,
    body: { name: 'Huile 1 L', price: 1500, cost: 1000, stock: 10 },
  });
  assert.equal(huileRes.status, 201, JSON.stringify(huileRes.data));
  const huile = huileRes.data;

  async function stockOf(id) {
    const res = await request('/api/products', { token });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data.find((p) => p.id === id).stock;
  }
  async function sell(productId, qty, paid) {
    const res = await request('/api/sales', {
      method: 'POST', token,
      body: { items: [{ productId, qty }], paymentMethod: 'espèces', paid },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.sale;
  }

  /* Le magasinier a validé 2 savons alors que le client n’en a pris qu’un.
     La marchandise et l’argent réels sont corrects : correction sans effet. */
  const sale1 = await sell(savon.id, 2, 1000);
  assert.equal(await stockOf(savon.id), 8);

  const noReason = await request('/api/returns', {
    method: 'POST', token,
    body: {
      saleId: sale1.id, type: 'correction',
      items: [{ productId: savon.id, qty: 1 }],
      refundAmount: 500,
    },
  });
  assert.equal(noReason.status, 400, JSON.stringify(noReason.data));
  assert.match(noReason.data.error, /motif/i);

  const correction = await request('/api/returns', {
    method: 'POST', token,
    body: {
      saleId: sale1.id, type: 'correction',
      /* Même si l’écran envoyait restock et un remboursement, le serveur les annule. */
      items: [{ productId: savon.id, qty: 1, restock: true }],
      refundAmount: 500,
      reason: 'Magasinier a validé 2 savons au lieu de 1',
    },
  });
  assert.equal(correction.status, 201, JSON.stringify(correction.data));
  assert.equal(correction.data.type, 'correction');
  assert.equal(correction.data.typeLabel, 'Correction de saisie');
  assert.equal(correction.data.refundAmount, 0);
  assert.equal(correction.data.restocked, 0);
  assert.equal(correction.data.items[0].restock, false);
  assert.equal(correction.data.balanceDue, 0);
  assert.equal(await stockOf(savon.id), 8, 'le stock ne bouge pas');

  const sales = await request('/api/sales?today=1', { token });
  const sale1After = sales.data.find((s) => s.id === sale1.id);
  assert.equal(sale1After.correctedQty, 1);
  assert.equal(Number(sale1After.returnedTotal || 0), 0);
  assert.equal(Number(sale1After.returnedQty || 0), 0);

  /* Une correction ne peut pas contenir d’article d’échange. */
  const mixed = await request('/api/returns', {
    method: 'POST', token,
    body: {
      saleId: sale1.id, type: 'correction',
      items: [{ productId: savon.id, qty: 1 }],
      exchangeItems: [{ productId: huile.id, qty: 1 }],
      reason: 'Test',
    },
  });
  assert.equal(mixed.status, 400, JSON.stringify(mixed.data));

  /* Échange vers un article moins cher : seul le solde est remboursé. */
  const sale2 = await sell(huile.id, 1, 1500);
  assert.equal(await stockOf(huile.id), 9);
  const exchangeDown = await request('/api/returns', {
    method: 'POST', token,
    body: {
      saleId: sale2.id, type: 'echange',
      items: [{ productId: huile.id, qty: 1, restock: true }],
      exchangeItems: [{ productId: savon.id, qty: 1 }],
      reason: 'Le client préfère le savon',
    },
  });
  assert.equal(exchangeDown.status, 201, JSON.stringify(exchangeDown.data));
  assert.equal(exchangeDown.data.refundAmount, 1000);
  assert.equal(exchangeDown.data.balanceDue, 0);
  assert.equal(await stockOf(huile.id), 10, 'l’huile rendue réintègre le stock');
  assert.equal(await stockOf(savon.id), 7, 'le savon échangé sort du stock');

  /* Échange vers un article plus cher : aucun remboursement, un reste à payer. */
  const sale3 = await sell(savon.id, 1, 500);
  assert.equal(await stockOf(savon.id), 6);
  const exchangeUp = await request('/api/returns', {
    method: 'POST', token,
    body: {
      saleId: sale3.id, type: 'echange',
      items: [{ productId: savon.id, qty: 1, restock: true }],
      exchangeItems: [{ productId: huile.id, qty: 1 }],
      reason: 'Le client prend finalement l’huile',
    },
  });
  assert.equal(exchangeUp.status, 201, JSON.stringify(exchangeUp.data));
  assert.equal(exchangeUp.data.refundAmount, 0);
  assert.equal(exchangeUp.data.balanceDue, 1000);
  assert.equal(await stockOf(savon.id), 7);
  assert.equal(await stockOf(huile.id), 9);

  /* Le retour classique garde son comportement habituel. */
  const sale4 = await sell(savon.id, 2, 1000);
  assert.equal(await stockOf(savon.id), 5);
  const classic = await request('/api/returns', {
    method: 'POST', token,
    body: {
      saleId: sale4.id,
      items: [{ productId: savon.id, qty: 1, restock: true }],
      reason: 'Article défectueux',
    },
  });
  assert.equal(classic.status, 201, JSON.stringify(classic.data));
  assert.equal(classic.data.type, 'retour');
  assert.equal(classic.data.refundAmount, 500);
  assert.equal(await stockOf(savon.id), 6);
});
