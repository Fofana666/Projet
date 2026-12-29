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

async function launchServer(t, extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-demo-guard-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), GESTISTOCK_DATA_DIR: dataDir, GESTISTOCK_RUNTIME: 'node', ...extraEnv };
  if (!('GESTISTOCK_DEMO_PAYMENTS' in extraEnv)) delete env.GESTISTOCK_DEMO_PAYMENTS;
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* HTML */ }
    return { status: res.status, data };
  }
  return { base, request };
}

const SETUP_BODY = {
  businessName: 'Boutique Gardée', ownerName: 'Awa', pin: '739264', phone: '0700000000',
  ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app',
};

/* Régression : un « faux paiement » (page de démonstration) ne doit JAMAIS
   valider une vente ni un abonnement sans argent réel encaissé. */
test('paiements simulés interdits par défaut : ni vente ni abonnement ne peuvent être validés', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  /* Instance sans GESTISTOCK_DEMO_PAYMENTS : la démo est interdite partout. */
  const { base, request } = await launchServer(t, { GESTISTOCK_BILLING: 'off' });
  const setup = await request('/api/setup', { method: 'POST', body: SETUP_BODY });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  const prod = await request('/api/products', {
    method: 'POST', token, body: { name: 'Article gardé', price: 5000, cost: 2500, stock: 10 },
  });
  assert.equal(prod.status, 201, JSON.stringify(prod.data));
  const productId = prod.data.id;

  /* 1) Prestataire « auto » en CI/FCFA : jamais la démo en repli implicite */
  const on = await request('/api/settings', {
    method: 'PUT', token,
    body: { onlinePaymentsEnabled: true, paymentProvider: 'auto', paymentAutoExpireMinutes: 30, paymentReserveStock: true },
  });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  const providers = await request('/api/payments/providers', { token });
  assert.equal(providers.status, 200, JSON.stringify(providers.data));
  assert.notEqual(providers.data.provider, 'demo', 'le repli automatique ne doit jamais choisir la démo');
  assert.equal(providers.data.ready, false, 'sans clés, aucun prestataire n’est prêt');
  const autoOrder = await request('/api/payment-orders', {
    method: 'POST', token, body: { items: [{ productId, qty: 1 }] },
  });
  assert.equal(autoOrder.status, 400, JSON.stringify(autoOrder.data));

  /* 2) Prestataire « demo » explicite mais démo NON autorisée : création bloquée */
  const demoSel = await request('/api/settings', {
    method: 'PUT', token, body: { paymentProvider: 'demo' },
  });
  assert.equal(demoSel.status, 200, JSON.stringify(demoSel.data));
  assert.equal(demoSel.data.demoPaymentsEnabled, false);
  const providersDemo = await request('/api/payments/providers', { token });
  assert.equal(providersDemo.data.provider, 'demo');
  assert.equal(providersDemo.data.ready, false, 'la démo non autorisée n’est jamais « prête »');
  const blockedOrder = await request('/api/payment-orders', {
    method: 'POST', token, body: { items: [{ productId, qty: 1 }] },
  });
  assert.equal(blockedOrder.status, 409, JSON.stringify(blockedOrder.data));
  assert.equal(blockedOrder.data.code, 'demo_payments_not_allowed');

  /* 3) Démo explicitement autorisée par le réglage boutique : commande créée,
        marquée « simulée », mais pas encore payée */
  const allow = await request('/api/settings', {
    method: 'PUT', token, body: { demoPaymentsEnabled: true },
  });
  assert.equal(allow.status, 200, JSON.stringify(allow.data));
  const created = await request('/api/payment-orders', {
    method: 'POST', token, body: { items: [{ productId, qty: 1 }], customerName: 'Client Test' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.provider, 'demo');
  assert.equal(created.data.simulated, true);
  assert.equal(created.data.status, 'pending');
  const orderId = created.data.id;

  /* L’autorisation est retirée : le faux paiement ne doit plus rien valider */
  await request('/api/settings', { method: 'PUT', token, body: { demoPaymentsEnabled: false } });

  const fakePay = await request(`/api/payment-orders/public/${created.data.token}/demo-pay`, {
    method: 'POST', body: { outcome: 'paid' },
  });
  assert.equal(fakePay.status, 403, JSON.stringify(fakePay.data));

  const stillPending = await request(`/api/payment-orders/${orderId}`, { token });
  assert.equal(stillPending.data.status, 'pending', 'la commande ne doit pas passer « payée »');
  assert.ok(!stillPending.data.saleId, 'aucune vente ne doit être créée');

  /* Vérification authentifiée côté boutique : la démo ne confirme rien non plus */
  const verify = await request(`/api/payment-orders/${orderId}/verify`, { method: 'POST', token });
  assert.equal(verify.status, 200, JSON.stringify(verify.data));
  assert.equal(verify.data.status, 'pending');

  /* La page publique ne propose aucun bouton de paiement simulé */
  const page = await (await fetch(`${base}/p/${created.data.token}`)).text();
  assert.match(page, /Paiements simulés désactivés/);
  assert.doesNotMatch(page, /id="demo-pay"/);

  /* Stock intact, aucune vente en ligne */
  const productNow = (await request('/api/products', { token })).data.find((p) => p.id === productId);
  assert.equal(productNow.stock, 10);
  const sales = (await request('/api/sales?limit=20', { token })).data;
  const saleList = Array.isArray(sales) ? sales : sales.sales || [];
  assert.equal(saleList.some((s) => s.onlineOrderId === orderId), false);

  /* 4) Ré-autorisation explicite : le paiement simulé passe, mais il est
        marqué partout comme SIMULÉ (jamais confondu avec de l’argent réel) */
  await request('/api/settings', { method: 'PUT', token, body: { demoPaymentsEnabled: true } });
  const paid = await request(`/api/payment-orders/public/${created.data.token}/demo-pay`, {
    method: 'POST', body: { outcome: 'paid' },
  });
  assert.equal(paid.status, 200, JSON.stringify(paid.data));
  assert.equal(paid.data.status, 'paid');

  const paidOrder = await request(`/api/payment-orders/${orderId}`, { token });
  assert.equal(paidOrder.data.simulated, true);
  assert.ok(paidOrder.data.saleId, 'la vente simulée doit exister pour le test');
  const sales2 = (await request('/api/sales?limit=20', { token })).data;
  const saleList2 = Array.isArray(sales2) ? sales2 : sales2.sales || [];
  const sale = saleList2.find((s) => s.id === paidOrder.data.saleId);
  assert.ok(sale, 'vente retrouvée');
  assert.equal(sale.simulated, true);
  assert.equal(sale.paymentMethod, 'en ligne (simulé)');
  const productAfter = (await request('/api/products', { token })).data.find((p) => p.id === productId);
  assert.equal(productAfter.stock, 9, 'le stock ne bouge que dans le test explicitement autorisé');

  /* Le journal d’audit distingue le paiement simulé du paiement réel */
  const audit = await request('/api/audit?actions=payment_paid_simulated&limit=10', { token });
  assert.equal(audit.status, 200, JSON.stringify(audit.data).slice(0, 200));
  assert.ok(audit.data.entries.some((e) => e.action === 'payment_paid_simulated' && e.target === orderId));
});

test('abonnement : sans clés éditeur ni démo autorisée, la commande est bloquée (aucun faux abonnement actif)', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  /* Ni GESTISTOCK_BILLING, ni GESTISTOCK_DEMO_PAYMENTS, aucune clé éditeur :
     le péage est actif par défaut (subscriptionEnabled) mais rien ne peut
     valider l’abonnement gratuitement. */
  const { request } = await launchServer(t, {});
  const setup = await request('/api/setup', { method: 'POST', body: SETUP_BODY });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  const sub = await request('/api/subscription', { token });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.notEqual(sub.data.provider.provider, 'demo', 'l’abonnement ne doit pas retomber sur la démo');
  assert.equal(sub.data.provider.ready, false);

  const checkout = await request('/api/subscription/checkout', {
    method: 'POST', token, body: { planId: 'monthly', customerName: 'Awa' },
  });
  assert.notEqual(checkout.status, 201, 'aucune commande d’abonnement ne doit être créée');

  /* Le commerçant active les paiements simulés POUR SA BOUTIQUE : cela ne
     doit JAMAIS débloquer l’abonnement dû à l’éditeur. */
  const merchantDemo = await request('/api/settings', {
    method: 'PUT', token, body: { demoPaymentsEnabled: true, onlinePaymentsEnabled: true, paymentProvider: 'demo' },
  });
  assert.equal(merchantDemo.status, 200, JSON.stringify(merchantDemo.data));
  const sub2 = await request('/api/subscription', { token });
  assert.notEqual(sub2.data.provider.provider, 'demo', 'le réglage boutique ne débloque pas l’abonnement');
  assert.equal(sub2.data.provider.ready, false);
  const checkout2 = await request('/api/subscription/checkout', {
    method: 'POST', token, body: { planId: 'monthly', customerName: 'Awa' },
  });
  assert.notEqual(checkout2.status, 201, 'l’abonnement reste bloqué malgré la démo boutique');
  assert.ok([400, 409, 502].includes(checkout.status), `statut inattendu : ${checkout.status}`);

  /* L’accès reste fermé : aucun abonnement n’a été « payé » fictivement */
  assert.equal((await request('/api/products', { token })).status, 402);
  const subAfter = await request('/api/subscription', { token });
  assert.equal(subAfter.data.blocked, true);
  assert.equal(subAfter.data.active, false);
});

test('variable serveur GESTISTOCK_DEMO_PAYMENTS=1 : démo explicitement autorisée pour les tests', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const { request } = await launchServer(t, { GESTISTOCK_BILLING: 'off', GESTISTOCK_DEMO_PAYMENTS: '1' });
  const setup = await request('/api/setup', { method: 'POST', body: SETUP_BODY });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;
  await request('/api/settings', {
    method: 'PUT', token,
    body: { onlinePaymentsEnabled: true, paymentProvider: 'demo' },
  });
  const providers = await request('/api/payments/providers', { token });
  assert.equal(providers.data.provider, 'demo');
  assert.equal(providers.data.ready, true, 'l’opérateur a explicitement autorisé la démo');
});
