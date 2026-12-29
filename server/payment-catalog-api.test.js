import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { verifyStripeSignature, verifyPaystackSignature, parseWebhook, minorUnits, isoCurrency, isZeroDecimal } from './payments.js';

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
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error(`Serveur arrêté (${child.exitCode}) : ${logs()}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch { /* démarrage */ }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error(`Serveur non prêt : ${logs()}`);
}

test('signatures et montants des paiements en ligne', () => {
  const secret = 'whsec_test';
  const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  assert.equal(verifyStripeSignature(body, `t=${t},v1=${sig}`, secret), true);
  assert.equal(verifyStripeSignature(body, `t=${t},v1=deadbeef`, secret), false);
  assert.equal(verifyStripeSignature(body, `t=${t - 1000},v1=${sig}`, secret), false);
  assert.equal(verifyStripeSignature(body, `t=${t},v1=${sig}`, ''), false);

  const paySig = crypto.createHmac('sha512', 'sk_test').update(body).digest('hex');
  assert.equal(verifyPaystackSignature(body, paySig, 'sk_test'), true);
  assert.equal(verifyPaystackSignature(body, 'abc', 'sk_test'), false);

  const stripe = parseWebhook('stripe', {
    id: 'evt_1', type: 'checkout.session.completed',
    data: { object: { id: 'cs_1', metadata: { orderId: 'pay_1' }, amount_total: 5000, currency: 'xof' } },
  });
  assert.deepEqual([stripe.type, stripe.orderId, stripe.providerId], ['paid', 'pay_1', 'cs_1']);
  const paystack = parseWebhook('paystack', {
    event: 'charge.success', data: { id: 9, reference: 'gs_abc', metadata: { orderId: 'pay_2' }, amount: 5000 },
  });
  assert.deepEqual([paystack.type, paystack.orderId, paystack.providerId], ['paid', 'pay_2', 'gs_abc']);
  const mollie = parseWebhook('mollie', { id: 'tr_1', resource: 'payment' });
  assert.equal(mollie.type, 'refresh');
  assert.equal(mollie.providerId, 'tr_1');

  assert.equal(isoCurrency('FCFA'), 'XOF');
  assert.equal(isZeroDecimal('FCFA'), true);
  assert.equal(isZeroDecimal('EUR'), false);
  assert.equal(minorUnits(12.5, 'EUR'), 1250);
  assert.equal(minorUnits(5000, 'FCFA'), 5000);
});

test('paiement en ligne, réassort, variantes, lots, retours et KPI de stock', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-catalog-'));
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

  async function request(route, { method = 'GET', token = '', body, extraHeaders = {}, raw = false } = {}) {
    const headers = { Accept: 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined && !raw) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + route, {
      method, headers,
      body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* page HTML */ }
    return { status: res.status, data, headers: res.headers };
  }

  const setup = await request('/api/setup', {
    method: 'POST',
    body: {
      businessName: 'Boutique Test', ownerName: 'Awa', pin: '739264',
      phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;
  const store = setup.data.store;

  /* Une seconde boutique pour le réassort */
  const second = await request('/api/stores', { method: 'POST', token, body: { name: 'Dépôt', address: 'Yopougon' } });
  assert.equal(second.status, 201, JSON.stringify(second.data));
  const secondStoreId = second.data.store?.id || second.data.id;
  assert.ok(secondStoreId && secondStoreId !== store.id);

  /* Produits : un avec variantes et stock dans la boutique principale, un dans le dépôt */
  const p1 = await request('/api/products', {
    method: 'POST', token, body: { name: 'T-shirt', price: 5000, cost: 2500, stock: 20 },
  });
  assert.equal(p1.status, 201, JSON.stringify(p1.data));
  const product1 = p1.data;

  const v1 = await request(`/api/products/${product1.id}/variants`, {
    method: 'POST', token, body: { name: 'M', price: 5500, stock: 8 },
  });
  assert.equal(v1.status, 201, JSON.stringify(v1.data));
  const variantM = v1.data.variant;
  const v2 = await request(`/api/products/${product1.id}/variants`, {
    method: 'POST', token, body: { name: 'L', price: 6000, stock: 4 },
  });
  assert.equal(v2.status, 201, JSON.stringify(v2.data));

  /* Vente avec variante : le stock de la variante et du produit diminuent */
  const sale1 = await request('/api/sales', {
    method: 'POST', token,
    body: { items: [{ productId: product1.id, qty: 2, variantId: variantM.id }], paymentMethod: 'espèces', paid: 11000 },
  });
  assert.equal(sale1.status, 201, JSON.stringify(sale1.data));
  assert.equal(sale1.data.sale.items[0].variantId, variantM.id);
  assert.match(sale1.data.sale.items[0].name, /T-shirt — M/);
  assert.equal(sale1.data.sale.total, 11000);
  const afterSale = await request('/api/products', { token });
  const prodAfter = afterSale.data.find((p) => p.id === product1.id);
  assert.equal(prodAfter.stock, 18, 'stock global décrémenté');
  assert.equal(prodAfter.variants.find((v) => v.id === variantM.id).stock, 6, 'stock variante décrémenté');

  /* Retour partiel : 1 article remis en stock, remboursement plafonné */
  const ret = await request('/api/returns', {
    method: 'POST', token,
    body: {
      saleId: sale1.data.sale.id,
      items: [{ productId: product1.id, variantId: variantM.id, qty: 1, reason: 'Taille trop petite' }],
      refundAmount: 5500, refundMethod: 'espèces', ownerPin: '739264', reason: 'Échange de taille',
    },
  });
  assert.equal(ret.status, 201, JSON.stringify(ret.data));
  assert.ok(ret.data.number.startsWith('RT-'));
  assert.equal(ret.data.refundAmount, 5500);
  const afterReturn = await request('/api/products', { token });
  const prodReturn = afterReturn.data.find((p) => p.id === product1.id);
  assert.equal(prodReturn.variants.find((v) => v.id === variantM.id).stock, 7, 'variante revenue en stock');
  assert.equal(prodReturn.stock, 19);
  /* Impossible de retourner plus que la quantité vendue */
  const over = await request('/api/returns', {
    method: 'POST', token,
    body: { saleId: sale1.data.sale.id, items: [{ productId: product1.id, variantId: variantM.id, qty: 2 }], ownerPin: '739264' },
  });
  assert.equal(over.status, 409, JSON.stringify(over.data));

  /* Lots : réception d’achat avec lot + péremption, puis retrait du lot périmé */
  const purchase = await request('/api/purchases', {
    method: 'POST', token,
    body: {
      ownerPin: '739264',
      items: [{ productId: product1.id, qty: 10, unitCost: 2600, lotNumber: 'LOT-A', expiresAt: '2020-01-01' }],
    },
  });
  assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
  assert.ok(purchase.data.items[0].lotId, 'lot créé par la réception');
  const lots = await request('/api/lots?filter=expired', { token });
  assert.equal(lots.status, 200, JSON.stringify(lots.data));
  assert.equal(lots.data.lots.length, 1);
  assert.equal(lots.data.lots[0].status, 'expired');
  const dispose = await request(`/api/lots/${purchase.data.items[0].lotId}/dispose`, {
    method: 'POST', token, body: { qty: 4, ownerPin: '739264', reason: 'Lot périmé' },
  });
  assert.equal(dispose.status, 200, JSON.stringify(dispose.data));
  assert.equal(dispose.data.remainingQty, 6);
  const afterDispose = await request('/api/products', { token });
  assert.equal(afterDispose.data.find((p) => p.id === product1.id).stock, 25, 'retrait du lot sorti du stock');

  /* KPI d’inventaire */
  const kpi = await request('/api/stats/inventory?days=30', { token });
  assert.equal(kpi.status, 200, JSON.stringify(kpi.data));
  assert.equal(kpi.data.storeId, store.id);
  assert.ok(kpi.data.kpi && typeof kpi.data.kpi.ruptureRate === 'number');
  assert.ok(kpi.data.products.some((p) => p.productId === product1.id && p.soldQty >= 2));

  /* Réassort : le dépôt reçoit un T-shirt, la boutique principale en demande */
  const secondProducts = async () => (await request('/api/products', { token, extraHeaders: { 'X-Store-Id': secondStoreId } })).data;
  await request('/api/products', {
    method: 'POST', token, extraHeaders: { 'X-Store-Id': secondStoreId },
    body: { name: 'T-shirt', price: 5000, cost: 2500, stock: 12, sku: 'TS-001' },
  });
  const mainProd = (await request('/api/products', { token })).data.find((p) => p.id === product1.id);
  // même SKU côté boutique principale pour l'appariement
  await request(`/api/products/${product1.id}`, { method: 'PUT', token, body: { sku: 'TS-001' } });
  const suggestions = await request('/api/replenishments/suggestions?all=1', { token });
  assert.equal(suggestions.status, 200, JSON.stringify(suggestions.data));
  const row = suggestions.data.products.find((r) => r.productId === product1.id);
  assert.ok(row && row.sources.some((s) => s.storeId === secondStoreId && s.surplus >= 5), JSON.stringify(suggestions.data));
  const mainStockBeforeTransfer = mainProd.stock;
  /* La boutique principale (demandeuse) demande 5 T-shirts au dépôt (fournisseur) */
  const rpl = await request('/api/replenishments', {
    method: 'POST', token,
    body: { fromStoreId: secondStoreId, toStoreId: store.id, items: [{ productId: mainProd.id, qty: 5 }], priority: 'urgente', note: 'Rupture prévue' },
  });
  assert.equal(rpl.status, 201, JSON.stringify(rpl.data));
  assert.match(rpl.data.number, /^RA-/);
  const approve = await request(`/api/replenishments/${rpl.data.id}/approve`, { method: 'POST', token, body: { quantities: { [product1.id]: 4 } } });
  assert.equal(approve.status, 200, JSON.stringify(approve.data));
  assert.ok(approve.data.transferId);
  assert.equal(approve.data.transfer.items[0].quantity, 4);
  assert.equal(approve.data.transfer.items[0].sentQty, 0);
  const dep = await request(`/api/transfers/${approve.data.transferId}/dispatch`, { method: 'POST', token, body: {} });
  assert.equal(dep.status, 200, JSON.stringify(dep.data));
  assert.equal(dep.data.status, 'in_transit');
  const lineId = dep.data.items[0].id;
  const depStockAfterDispatch = (await secondProducts()).find((p) => p.name === 'T-shirt').stock;
  assert.equal(depStockAfterDispatch, 8, 'stock du dépôt diminué à l’expédition');
  const rec = await request(`/api/transfers/${approve.data.transferId}/receive`, {
    method: 'POST', token, body: { items: [{ lineId, acceptedQty: 4, damagedQty: 0, missingQty: 0 }] },
  });
  assert.equal(rec.status, 200, JSON.stringify(rec.data));
  const mainProdAfterRec = (await request('/api/products', { token })).data.find((p) => p.id === product1.id);
  assert.equal(mainProdAfterRec.stock, mainStockBeforeTransfer + 4, 'stock principal augmenté à la réception');
  /* Refus d’une demande */
  const rpl2 = await request('/api/replenishments', {
    method: 'POST', token,
    body: { fromStoreId: secondStoreId, toStoreId: store.id, items: [{ productId: mainProd.id, qty: 1 }] },
  });
  const reject = await request(`/api/replenishments/${rpl2.data.id}/reject`, { method: 'POST', token, body: { reason: 'Pas de stock' } });
  assert.equal(reject.status, 200, JSON.stringify(reject.data));
  assert.equal(reject.data.status, 'rejected');

  /* ---------- Paiement en ligne (mode démonstration) ---------- */
  const providers0 = await request('/api/payments/providers', { token });
  assert.equal(providers0.status, 200, JSON.stringify(providers0.data));
  assert.equal(providers0.data.enabled, false);
  const disabled = await request('/api/payment-orders', {
    method: 'POST', token,
    body: { items: [{ productId: product1.id, qty: 1 }], customerName: 'Client Test' },
  });
  assert.equal(disabled.status, 400);

  const settings = await request('/api/settings', {
    method: 'PUT', token,
    body: { onlinePaymentsEnabled: true, paymentProvider: 'demo', demoPaymentsEnabled: true, paymentAutoExpireMinutes: 30, paymentReserveStock: true },
  });
  assert.equal(settings.status, 200, JSON.stringify(settings.data));
  assert.equal(settings.data.onlinePaymentsEnabled, true);

  const stockBefore = (await request('/api/products', { token })).data.find((p) => p.id === product1.id).stock;
  const created = await request('/api/payment-orders', {
    method: 'POST', token,
    body: {
      items: [{ productId: product1.id, qty: 3 }, { productId: product1.id, variantId: v2.data.variant.id, qty: 1 }],
      customerName: 'Koffi Client', customerPhone: '0500000000', note: 'Retrait demain',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const order = created.data;
  assert.equal(order.status, 'pending');
  assert.match(order.number, /^CMD-\d{4}-0001$/);
  assert.equal(order.total, 3 * 5000 + 6000);
  assert.match(order.checkoutUrl, /\/p\//);

  /* Stock réservé : une seconde commande au-delà du disponible est refusée */
  const blocked = await request('/api/payment-orders', {
    method: 'POST', token, body: { items: [{ productId: product1.id, qty: 999 }] },
  });
  assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
  assert.equal(blocked.data.code, 'STOCK_INSUFFICIENT');

  /* Page publique */
  const page = await request(`/p/${order.token}`);
  assert.equal(page.status, 200);
  assert.match(String(page.data), /Payer 21[\s\u202f\u00a0]?000 FCFA/);
  const pub = await request(`/api/payment-orders/public/${order.token}`);
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  assert.equal(pub.data.order.status, 'pending');
  assert.equal(pub.data.order.items.length, 2);

  /* Paiement simulé → vente créée, stock sorti, comptabilité */
  const paid = await request(`/api/payment-orders/public/${order.token}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } });
  assert.equal(paid.status, 200, JSON.stringify(paid.data));
  assert.equal(paid.data.status, 'paid');
  const detail = await request(`/api/payment-orders/${order.id}`, { token });
  assert.equal(detail.data.status, 'paid');
  assert.ok(detail.data.saleId, 'vente créée');
  assert.equal(detail.data.statusLabel, 'Payée');
  const sales = await request('/api/sales?limit=10', { token });
  const onlineSale = sales.data.find((s) => s.id === detail.data.saleId);
  assert.ok(onlineSale, 'vente visible dans les ventes');
  /* Commande passée par la démo (explicitement autorisée pour ce test) :
     la vente est marquée simulée, jamais comme un encaissement réel. */
  assert.equal(onlineSale.paymentMethod, 'en ligne (simulé)');
  assert.equal(onlineSale.simulated, true);
  assert.equal(onlineSale.onlineOrderNumber, order.number);
  assert.equal(onlineSale.total, order.total);
  const stockAfter = (await request('/api/products', { token })).data.find((p) => p.id === product1.id).stock;
  assert.equal(stockAfter, stockBefore - 4, 'stock sorti à la confirmation (3 + 1 variante)');
  const detailAfter = await request(`/api/products`, { token });
  const pAfter = detailAfter.data.find((p) => p.id === product1.id);
  assert.equal(pAfter.variants.find((v) => v.id === v2.data.variant.id).stock, 3, 'stock variante sorti');

  /* Idempotence : rejouer le paiement ne crée pas de seconde vente */
  const replay = await request(`/api/payment-orders/public/${order.token}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } });
  assert.equal(replay.status, 409);
  const sales2 = await request('/api/sales?limit=50', { token });
  assert.equal(sales2.data.filter((s) => s.onlineOrderId === order.id).length, 1);

  /* Remboursement : stock réintégré, commande remboursée */
  const refund = await request(`/api/payment-orders/${order.id}/refund`, { method: 'POST', token, body: { reason: 'Client absent' } });
  assert.equal(refund.status, 200, JSON.stringify(refund.data));
  assert.equal(refund.data.status, 'refunded');
  const stockRefund = (await request('/api/products', { token })).data.find((p) => p.id === product1.id).stock;
  assert.equal(stockRefund, stockBefore, 'stock réintégré après remboursement');
  const refundAgain = await request(`/api/payment-orders/${order.id}/refund`, { method: 'POST', token, body: {} });
  assert.equal(refundAgain.status, 409);

  /* Commande échouée puis expirée */
  const order2 = await request('/api/payment-orders', {
    method: 'POST', token, body: { items: [{ productId: product1.id, qty: 1 }], customerName: 'Autre' },
  });
  assert.equal(order2.status, 201, JSON.stringify(order2.data));
  const expired = await request(`/api/payment-orders/${order2.data.id}/cancel`, { method: 'POST', token, body: {} });
  assert.equal(expired.status, 200, JSON.stringify(expired.data));
  assert.equal(expired.data.status, 'expired');
  const order3 = await request('/api/payment-orders', {
    method: 'POST', token, body: { items: [{ productId: product1.id, qty: 1 }] },
  });
  const failed = await request(`/api/payment-orders/public/${order3.data.token}/demo-pay`, { method: 'POST', body: { outcome: 'fail' } });
  assert.equal(failed.status, 200, JSON.stringify(failed.data));
  assert.equal(failed.data.status, 'failed');

  /* Rapprochement */
  const today = new Date().toISOString().slice(0, 10);
  const reco = await request(`/api/payments/reconciliation?date=${today}`, { token });
  assert.equal(reco.status, 200, JSON.stringify(reco.data));
  assert.equal(reco.data.day, today);
  assert.ok(reco.data.counts.total >= 3);
  assert.ok(Array.isArray(reco.data.inconsistent));
  assert.ok(reco.data.byProvider.some((p) => p.provider === 'demo' && p.count >= 3));
  const list = await request('/api/payment-orders?status=paid', { token });
  assert.equal(list.status, 200);

  /* ---------- Webhook signé Stripe (idempotent) ---------- */
  const signed = await request('/api/settings', {
    method: 'PUT', token,
    body: { paymentProvider: 'stripe', stripeSecretKey: 'sk_test_123', stripeWebhookSecret: 'whsec_test_123', paystackSecretKey: 'sk_test_123' },
  });
  assert.equal(signed.status, 200, JSON.stringify(signed.data));
  const whSecret = 'whsec_test_123';
  const sendStripe = async (payload) => {
    const raw = JSON.stringify(payload);
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', whSecret).update(`${ts}.${raw}`).digest('hex');
    return request('/api/payments/webhook/stripe', {
      method: 'POST', raw: true, body: raw,
      extraHeaders: { 'Stripe-Signature': `t=${ts},v1=${sig}`, 'Content-Type': 'application/json' },
    });
  };
  /* Commande créée avec un faux lien Stripe : on simule l’ordre payé via le webhook */
  const fakeOrder = await request('/api/payment-orders', { method: 'POST', token, body: { items: [{ productId: product1.id, qty: 1 }] } });
  // En mode Stripe, l’appel sortant échoue (pas de réseau/clé test) → 502 attendu
  assert.equal(fakeOrder.status, 502, JSON.stringify(fakeOrder.data));

  /* On repasse en démo pour créer une commande puis on envoie un webhook Stripe sur cette commande */
  await request('/api/settings', { method: 'PUT', token, body: { paymentProvider: 'demo', demoPaymentsEnabled: true } });
  const order4 = await request('/api/payment-orders', { method: 'POST', token, body: { items: [{ productId: product1.id, qty: 1 }] } });
  assert.equal(order4.status, 201, JSON.stringify(order4.data));
  const event = {
    id: 'evt_test_1', type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_1', metadata: { orderId: order4.data.id }, amount_total: 5000, currency: 'xof' } },
  };
  const badWebhook = await request('/api/payments/webhook/stripe', {
    method: 'POST', raw: true, body: JSON.stringify(event),
    extraHeaders: { 'Stripe-Signature': 't=1,v1=bad', 'Content-Type': 'application/json' },
  });
  assert.equal(badWebhook.status, 400);
  const wh1 = await sendStripe(event);
  assert.equal(wh1.status, 200, JSON.stringify(wh1.data));
  assert.equal(wh1.data.duplicate, false);
  assert.equal(wh1.data.outcome, 'paid');
  const wh2 = await sendStripe(event);
  assert.equal(wh2.status, 200, JSON.stringify(wh2.data));
  assert.equal(wh2.data.duplicate, true, 'webhook rejoué ignoré');
  const order4After = await request(`/api/payment-orders/${order4.data.id}`, { token });
  assert.equal(order4After.data.status, 'paid');

  /* Webhook Paystack signé */
  const payBody = JSON.stringify({
    event: 'charge.success',
    data: { id: 77, reference: order4.data.providerRef, metadata: { orderId: order4.data.id }, amount: 5000 },
  });
  const badPay = await request('/api/payments/webhook/paystack', {
    method: 'POST', raw: true, body: payBody,
    extraHeaders: { 'X-Paystack-Signature': 'bad', 'Content-Type': 'application/json' },
  });
  assert.equal(badPay.status, 401);
  const paySig = crypto.createHmac('sha512', 'sk_test_123').update(payBody).digest('hex');
  const payHook = await request('/api/payments/webhook/paystack', {
    method: 'POST', raw: true, body: payBody,
    extraHeaders: { 'X-Paystack-Signature': paySig, 'Content-Type': 'application/json' },
  });
  assert.equal(payHook.status, 200, JSON.stringify(payHook.data));
  assert.equal(payHook.data.duplicate, false);
  assert.equal(payHook.data.outcome, 'already_paid', 'seconde notification sans double vente');

  /* ---------- Push PWA ---------- */
  const key = await request('/api/push/public-key', { token });
  assert.equal(key.status, 200, JSON.stringify(key.data));
  assert.ok(key.data.publicKey && key.data.publicKey.length > 60, 'clé VAPID générée');
  const badSub = await request('/api/push/subscribe', { method: 'POST', token, body: { endpoint: 'https://push.example/sub', keys: { p256dh: 'x', auth: 'y' } } });
  assert.equal(badSub.status, 400);
  const pushTest = await request('/api/push/test', { method: 'POST', token, body: {} });
  assert.equal(pushTest.status, 200, JSON.stringify(pushTest.data));

  /* ---------- Droits : un gérant de boutique ne gère pas les réassorts ---------- */
  const user = await request('/api/users', {
    method: 'POST', token,
    body: { name: 'Koffi', role: 'gerant', pin: '44556677' },
  });
  assert.equal(user.status, 201, JSON.stringify(user.data));
  const login = await request('/api/auth/login', { method: 'POST', body: { name: 'Koffi', pin: '44556677' } });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const gerantToken = login.data.token;
  const forbidden = await request('/api/replenishments', {
    method: 'POST', token: gerantToken,
    body: { fromStoreId: store.id, toStoreId: secondStoreId, items: [{ productId: product1.id, qty: 1 }] },
  });
  assert.equal(forbidden.status, 403);
  const returnsWithoutPin = await request('/api/returns', {
    method: 'POST', token: gerantToken,
    body: { saleId: sale1.data.sale.id, items: [{ productId: product1.id, variantId: variantM.id, qty: 1 }] },
  });
  assert.equal(returnsWithoutPin.status, 403, 'retour refusé sans le code du propriétaire');
  assert.equal(returnsWithoutPin.data.needsOwnerPin, true);
});
