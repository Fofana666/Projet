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

test('abonnement mensuel et annuel : essai, paiement, échéance, blocage et réactivation', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-sub-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), GESTISTOCK_DATA_DIR: dataDir, GESTISTOCK_RUNTIME: 'node' },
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

  async function request(route, { method = 'GET', token = '', body, extraHeaders = {} } = {}) {
    const headers = { Accept: 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + route, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* page HTML */ }
    return { status: res.status, data };
  }

  const setup = await request('/api/setup', {
    method: 'POST',
    body: { businessName: 'Boutique Abonnement', ownerName: 'Awa', pin: '739264', phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app' },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  /* ---- État initial : abonnement actif par défaut, essai gratuit en cours ---- */
  const initial = await request('/api/subscription', { token });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.equal(initial.data.enabled, true);
  assert.equal(initial.data.status, 'trial');
  assert.equal(initial.data.blocked, false);
  assert.equal(initial.data.trialDays, 14);
  assert.ok(initial.data.daysLeft > 13 && initial.data.daysLeft <= 14, `daysLeft=${initial.data.daysLeft}`);
  assert.deepEqual(initial.data.plans.map((p) => p.id), ['monthly', 'annual']);
  assert.deepEqual(initial.data.plans.map((p) => [p.price, p.days]), [[5000, 30], [50000, 365]]);
  assert.equal(initial.data.plans[1].savingsPercent, 17);
  assert.ok(Array.isArray(initial.data.payments));
  assert.equal(initial.data.settings.subscriptionTrialDays, 14);

  /* Prestataire de démonstration pour encaisser l’abonnement dans le test */
  const payCfg = await request('/api/settings', {
    method: 'PUT', token, body: { onlinePaymentsEnabled: true, paymentProvider: 'demo' },
  });
  assert.equal(payCfg.status, 200, JSON.stringify(payCfg.data));

  /* /api/auth/me expose l’état abonnement */
  const me = await request('/api/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.data.subscription.status, 'trial');
  assert.equal(me.data.subscription.enabled, true);

  /* ---- Un employé voit l’état (sans liste des paiements ni réglages) et ne peut pas payer ---- */
  const staff = await request('/api/users', {
    method: 'POST', token,
    body: { name: 'Koffi', pin: '123456', role: 'caissier', phone: '0700000001' },
  });
  assert.equal(staff.status, 201, JSON.stringify(staff.data));
  const login = await request('/api/auth/login', { method: 'POST', body: { name: 'Koffi', pin: '123456' } });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const staffToken = login.data.token;
  const staffSub = await request('/api/subscription', { token: staffToken });
  assert.equal(staffSub.status, 200, JSON.stringify(staffSub.data));
  assert.equal(staffSub.data.status, 'trial');
  assert.equal(staffSub.data.payments, undefined);
  assert.equal(staffSub.data.settings, undefined);
  const staffCheckout = await request('/api/subscription/checkout', { method: 'POST', token: staffToken, body: { planId: 'monthly' } });
  assert.equal(staffCheckout.status, 403, JSON.stringify(staffCheckout.data));

  /* ---- Demande d’abonnement : validations ---- */
  const badPlan = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'lifetime' } });
  assert.equal(badPlan.status, 400);
  assert.match(badPlan.data.error, /Offre inconnue/);

  /* ---- Demande mensuelle → page de paiement publique → paiement démo ---- */
  const checkout = await request('/api/subscription/checkout', {
    method: 'POST', token, body: { planId: 'monthly', customerName: 'Awa' },
  });
  assert.equal(checkout.status, 201, JSON.stringify(checkout.data));
  const order = checkout.data.order;
  assert.match(order.number, /^ABO-\d{4}-0001$/);
  assert.equal(order.purpose, 'subscription');
  assert.equal(order.status, 'pending');
  assert.equal(order.total, 5000);
  assert.equal(order.periodDays, 30);
  assert.match(checkout.data.publicUrl, /^\/p\/[A-Za-z0-9_-]+$/);

  /* Le paiement d’abonnement n’apparaît pas dans les commandes boutique */
  const shopOrders = await request('/api/payment-orders', { token });
  assert.equal(shopOrders.status, 200);
  assert.equal(shopOrders.data.orders.length, 0, JSON.stringify(shopOrders.data));

  /* Page publique HTML : présentation de l’abonnement */
  const page = await fetch(base + checkout.data.publicUrl);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Abonnement mensuel/);
  assert.match(html, /30 jours d’accès à GestiStock/);

  /* Paiement de démonstration : l’abonnement passe en actif pour 30 jours */
  const tokenInUrl = checkout.data.publicUrl.split('/').pop();
  const paid = await request(`/api/payment-orders/public/${tokenInUrl}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } });
  assert.equal(paid.status, 200, JSON.stringify(paid.data));
  assert.equal(paid.data.status, 'paid');

  const afterPay = await request('/api/subscription', { token });
  assert.equal(afterPay.data.status, 'active');
  assert.equal(afterPay.data.planId, 'monthly');
  assert.equal(afterPay.data.planName, 'Abonnement mensuel');
  assert.equal(afterPay.data.blocked, false);
  assert.ok(afterPay.data.daysLeft >= 29 && afterPay.data.daysLeft <= 30, `daysLeft=${afterPay.data.daysLeft}`);
  assert.equal(afterPay.data.payments.length, 1);
  assert.equal(afterPay.data.payments[0].status, 'paid');
  assert.ok(afterPay.data.payments[0].subscriptionUntil);
  /* Une vente caisse ne doit pas avoir été créée */
  const sales = await request('/api/sales?limit=5', { token });
  assert.equal(sales.status, 200);
  assert.equal(Array.isArray(sales.data) ? sales.data.length : 0, 0, JSON.stringify(sales.data).slice(0, 200));

  /* Rejouer le paiement sur la même commande → 409 */
  const replay = await request(`/api/payment-orders/public/${tokenInUrl}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } });
  assert.equal(replay.status, 409);

  /* ---- Retour après paiement : vérifie la demande par son jeton ---- */
  const ret = await request(`/api/subscription/return/${tokenInUrl}`, { token });
  assert.equal(ret.status, 200, JSON.stringify(ret.data));
  assert.equal(ret.data.order.status, 'paid');
  assert.equal((await request('/api/subscription/return/inconnu', { token })).status, 404);

  /* ---- Offre annuelle : la période s’ajoute à l’échéance en cours ---- */
  const annual = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'annual' } });
  assert.equal(annual.status, 201, JSON.stringify(annual.data));
  assert.equal(annual.data.order.total, 50000);
  assert.match(annual.data.order.number, /^ABO-\d{4}-0002$/);
  const annualToken = annual.data.publicUrl.split('/').pop();
  const paidAnnual = await request(`/api/payment-orders/public/${annualToken}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } });
  assert.equal(paidAnnual.status, 200);
  const stacked = await request('/api/subscription', { token });
  assert.equal(stacked.data.status, 'active');
  assert.equal(stacked.data.planId, 'annual');
  assert.ok(stacked.data.daysLeft >= 394 && stacked.data.daysLeft <= 395, `daysLeft=${stacked.data.daysLeft}`);

  /* ---- Annulation d’une demande en attente ---- */
  const pending = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'monthly' } });
  assert.equal(pending.status, 201);
  const cancelled = await request(`/api/subscription/payments/${pending.data.order.id}/cancel`, { method: 'POST', token, body: {} });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
  assert.equal(cancelled.data.order.status, 'expired');
  const cancelTwice = await request(`/api/subscription/payments/${pending.data.order.id}/cancel`, { method: 'POST', token, body: {} });
  assert.equal(cancelTwice.status, 409);

  /* ---- Désactiver puis réactiver le renouvellement ---- */
  const noRenew = await request('/api/subscription/cancel', { method: 'POST', token, body: {} });
  assert.equal(noRenew.status, 200, JSON.stringify(noRenew.data));
  assert.equal(noRenew.data.cancelAtPeriodEnd, true);
  const resumed = await request('/api/subscription/resume', { method: 'POST', token, body: {} });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.data.cancelAtPeriodEnd, false);

  /* ---- Remboursement du dernier paiement… puis nouvelle souscription ---- */
  const refund = await request(`/api/payment-orders/${annual.data.order.id}/refund`, {
    method: 'POST', token, body: { reason: 'Erreur de test' },
  });
  assert.equal(refund.status, 200, JSON.stringify(refund.data));
  const afterRefund = await request('/api/subscription', { token });
  assert.equal(afterRefund.data.status, 'cancelled');
  assert.equal(afterRefund.data.blocked, true);

  /* Blocage : toutes les routes métier sont fermées (402), sauf l’abonnement
     et les réglages du propriétaire pour régulariser. */
  const ownerBlocked = await request('/api/products', { token });
  assert.equal(ownerBlocked.status, 402, JSON.stringify(ownerBlocked.data));
  assert.equal(ownerBlocked.data.code, 'SUBSCRIPTION_EXPIRED');
  assert.equal((await request('/api/settings', { token })).status, 200, 'le propriétaire garde les réglages');
  assert.equal((await request('/api/subscription', { token })).status, 200, 'le propriétaire garde l’écran Abonnement');
  assert.equal((await request('/api/stores', { token })).status, 200, 'les boutiques restent lisibles');
  const staffBlocked = await request('/api/products', { token: staffToken });
  assert.equal(staffBlocked.status, 402, JSON.stringify(staffBlocked.data));
  assert.equal(staffBlocked.data.code, 'SUBSCRIPTION_EXPIRED');
  assert.equal(staffBlocked.data.subscription.status, 'cancelled');
  const staffSalesBlocked = await request('/api/sales?limit=5', { token: staffToken });
  assert.equal(staffSalesBlocked.status, 402);
  /* Routes publiques / de connexion toujours ouvertes */
  assert.equal((await request('/api/auth/me', { token: staffToken })).status, 200);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  /* support (developer) jamais bloqué ni exposé */
  const invite = await request('/api/support/invites', { method: 'POST', token, body: {} });
  if (invite.status === 201 || invite.status === 200) {
    const code = invite.data.code || invite.data.invite?.code || '';
    if (code) {
      const dev = await request('/api/support/login', { method: 'POST', body: { code } });
      if (dev.status === 200 && dev.data.token) {
        const devSettings = await request('/api/settings', { token: dev.data.token });
        assert.equal(devSettings.status, 200);
        assert.deepEqual(Object.keys(devSettings.data).sort(), ['businessName', 'currency']);
        const devSub = await request('/api/subscription', { token: dev.data.token });
        assert.ok([200, 403].includes(devSub.status), `status=${devSub.status}`);
        if (devSub.status === 200) assert.equal(devSub.data.enabled, false);
      }
    }
  }

  /* Nouvelle souscription → l’accès s’ouvre à nouveau */
  const renew = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'monthly' } });
  assert.equal(renew.status, 201, JSON.stringify(renew.data));
  const renewToken = renew.data.publicUrl.split('/').pop();
  assert.equal((await request(`/api/payment-orders/public/${renewToken}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } })).status, 200);
  assert.equal((await request('/api/subscription', { token })).data.status, 'active');
  assert.equal((await request('/api/products', { token: staffToken })).status, 200);

  /* ---- Réglages : prix, essai, grâce, rappels, désactivation ---- */
  const putSettings = await request('/api/settings', {
    method: 'PUT', token,
    body: {
      subscriptionMonthlyPrice: 7500, subscriptionAnnualPrice: 72000,
      subscriptionTrialDays: 7, subscriptionGraceDays: 5, subscriptionReminderDays: 10,
    },
  });
  assert.equal(putSettings.status, 200, JSON.stringify(putSettings.data));
  const sub2 = await request('/api/subscription', { token });
  assert.equal(sub2.data.plans[0].price, 7500);
  assert.equal(sub2.data.plans[1].price, 72000);
  assert.equal(sub2.data.settings.subscriptionTrialDays, 7);
  assert.equal(sub2.data.settings.subscriptionGraceDays, 5);
  assert.equal(sub2.data.settings.subscriptionReminderDays, 10);
  /* Modifier les réglages ne relance pas d’essai : l’offre annuelle de 365 jours reste l’échéance */
  assert.equal(sub2.data.status, 'active');

  const over = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'monthly' } });
  assert.equal(over.status, 201);
  assert.equal(over.data.order.total, 7500);

  /* ---- Désactivation : application gratuite, aucune route bloquée ---- */
  const disable = await request('/api/settings', { method: 'PUT', token, body: { subscriptionEnabled: false } });
  assert.equal(disable.status, 200);
  const disabled = await request('/api/subscription', { token });
  assert.equal(disabled.data.enabled, false);
  assert.equal(disabled.data.status, 'free');
  assert.equal(disabled.data.blocked, false);
  assert.equal((await request('/api/products', { token: staffToken })).status, 200);
  const checkoutOff = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'monthly' } });
  assert.equal(checkoutOff.status, 400);
  assert.match(checkoutOff.data.error, /pas activé/);

  /* ---- Réactivation : la période payée en cours est conservée ---- */
  const enable = await request('/api/settings', { method: 'PUT', token, body: { subscriptionEnabled: true } });
  assert.equal(enable.status, 200);
  const reenabled = await request('/api/subscription', { token });
  assert.equal(reenabled.data.enabled, true);
  assert.equal(reenabled.data.status, 'active');
  assert.ok(reenabled.data.daysLeft >= 29, `daysLeft=${reenabled.data.daysLeft}`);
});

test('états d’abonnement calculés dans le temps : essai, grâce, expiration, rappels et cumul', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-sub-unit-'));
  const previous = process.env.GESTISTOCK_DATA_DIR;
  process.env.GESTISTOCK_DATA_DIR = dir;
  return (async () => {
    const { getDb, save } = await import('../server/store.js');
    const billing = await import('../server/billing.js');
    const db = getDb();
    const DAY = 86400000;
    const base = Date.parse('2026-03-01T10:00:00.000Z');

    /* Abonnement désactivé : gratuit, jamais bloqué */
    db.settings.subscriptionEnabled = false;
    db.subscription = null;
    assert.equal(billing.subscriptionSummary(db, base).status, 'free');
    assert.equal(billing.subscriptionSummary(db, base).blocked, false);

    /* Activation : essai gratuit de 14 jours */
    db.settings.subscriptionEnabled = true;
    db.settings.subscriptionTrialDays = 14;
    db.settings.subscriptionGraceDays = 3;
    db.settings.subscriptionReminderDays = 7;
    db.subscription = null;
    const rec = billing.ensureSubscription(db, base);
    assert.equal(rec.trialEndsAt, new Date(base + 14 * DAY).toISOString());
    assert.equal(billing.subscriptionSummary(db, base).status, 'trial');
    assert.equal(billing.subscriptionSummary(db, base + 13 * DAY).status, 'trial');
    const expired = billing.subscriptionSummary(db, base + 15 * DAY);
    assert.equal(expired.status, 'expired');
    assert.equal(expired.blocked, true);
    assert.equal(expired.daysLeft, 0);

    /* Réactivation après expiration : un nouvel essai repart */
    db.subscription = null;
    billing.startOrResumeSubscription(db, base + 15 * DAY);

    const resumed = billing.ensureSubscription(db, base + 15 * DAY);
    assert.equal(resumed.trialEndsAt, new Date(base + 29 * DAY).toISOString());

    /* Paiement confirmé : période active, fin de l’essai sans effet sur l’échéance */
    const monthlyOrder = {
      id: 'pay_test_1', purpose: 'subscription', number: 'ABO-2026-0001', planId: 'monthly', planName: 'Abonnement mensuel',
      period: 'month', periodDays: 30, total: 5000, currency: 'FCFA', status: 'paid',
    };
    assert.equal(billing.activateSubscription(monthlyOrder, { actorName: 'Test', nowMs: base + 15 * DAY }), true);
    assert.equal(billing.activateSubscription(monthlyOrder, { actorName: 'Test' }), false, 'idempotent');
    const active = billing.subscriptionSummary(db, base + 15 * DAY);
    assert.equal(active.status, 'active');
    assert.equal(active.planId, 'monthly');
    assert.equal(active.paidUntil, new Date(base + 15 * DAY + 30 * DAY).toISOString());
    assert.equal(active.blocked, false);

    /* Les paiements s’additionnent : un annuel ajoute 365 jours à l’échéance */
    const annualOrder = {
      id: 'pay_test_2', purpose: 'subscription', number: 'ABO-2026-0002', planId: 'annual', planName: 'Abonnement annuel',
      period: 'year', periodDays: 365, total: 50000, currency: 'FCFA', status: 'paid',
    };
    billing.activateSubscription(annualOrder, { actorName: 'Test', nowMs: base + 15 * DAY });
    const stacked = billing.subscriptionSummary(db, base + 15 * DAY);
    assert.equal(stacked.planId, 'annual');
    assert.equal(stacked.paidUntil, new Date(base + 15 * DAY + 395 * DAY).toISOString());
    assert.equal(db.subscription.totalPaid, 55000);

    /* Échéance dépassée : délai de grâce puis blocage */
    const end = Date.parse(stacked.paidUntil);
    assert.equal(billing.subscriptionSummary(db, end - 1000).status, 'active');
    const grace = billing.subscriptionSummary(db, end + DAY);
    assert.equal(grace.status, 'grace');
    assert.equal(grace.blocked, false);
    assert.equal(grace.grace, true);
    assert.equal(grace.daysLeft, 2);
    const over = billing.subscriptionSummary(db, end + 4 * DAY);
    assert.equal(over.status, 'expired');
    assert.equal(over.blocked, true);

    /* Tâche planifiée : rappels J-7/J-3/J-1 une seule fois, puis grâce et expiration */
    db.subscription = null;
    billing.ensureSubscription(db, base);
    const run1 = billing.runSubscriptionCheck(new Date(base + 7 * DAY + 3600e3));
    assert.ok(run1.changes.some((c) => c.startsWith('reminder:')), JSON.stringify(run1));
    const countNotifs = () => db.notifications.filter((n) => n.type === 'subscription').length;
    const n1 = countNotifs();
    const run2 = billing.runSubscriptionCheck(new Date(base + 7 * DAY + 7200e3));
    assert.equal(countNotifs(), n1, 'aucun rappel en double');
    assert.deepEqual(run2.changes, []);
    billing.runSubscriptionCheck(new Date(base + 11 * DAY + 3600e3));
    billing.runSubscriptionCheck(new Date(base + 13 * DAY + 3600e3));
    assert.ok(countNotifs() > n1);
    const runExpired = billing.runSubscriptionCheck(new Date(base + 15 * DAY));
    assert.ok(runExpired.changes.includes('expired'));
    const n2 = countNotifs();
    billing.runSubscriptionCheck(new Date(base + 16 * DAY));
    assert.equal(countNotifs(), n2, 'expiration annoncée une seule fois');

    /* Délai de grâce : un rappel unique, puis blocage */
    db.subscription = null;
    billing.ensureSubscription(db, base);
    billing.activateSubscription(monthlyOrder, { actorName: 'Test', nowMs: base });
    const paidEnd = Date.parse(db.subscription.paidUntil);
    const graceRun = billing.runSubscriptionCheck(new Date(paidEnd + DAY));
    assert.ok(graceRun.changes.includes('grace'), JSON.stringify(graceRun));
    assert.equal(billing.runSubscriptionCheck(new Date(paidEnd + 2 * DAY)).changes.length <= 1, true);
    const expiredRun = billing.runSubscriptionCheck(new Date(paidEnd + 4 * DAY));
    assert.ok(expiredRun.changes.includes('expired'));

    /* Remboursement du dernier paiement : suspension immédiate */
    assert.equal(billing.revokeSubscriptionForOrder(monthlyOrder, { actorName: 'Test', reason: 'Essai' }), true);
    const revoked = billing.subscriptionSummary(db, Date.now());
    assert.equal(revoked.status, 'cancelled');
    assert.equal(revoked.blocked, true);
    assert.equal(billing.revokeSubscriptionForOrder(annualOrder, { actorName: 'Test' }), false, 'seul le dernier paiement suspend');

    /* Contrôle d’accès par route */
    assert.equal(billing.isSubscriptionExempt('GET', '/api/auth/me'), true);
    assert.equal(billing.isSubscriptionExempt('POST', '/api/payment-orders/public/abc/demo-pay'), true);
    assert.equal(billing.isSubscriptionExempt('POST', '/api/products'), false);
    assert.equal(billing.isSubscriptionOwnerPath('PUT', '/api/settings', { role: 'owner' }), true);
    assert.equal(billing.isSubscriptionOwnerPath('PUT', '/api/settings', { role: 'caissier' }), false);
    assert.equal(billing.isSubscriptionOwnerPath('POST', '/api/settings', { role: 'owner' }), false);

    save();
    process.env.GESTISTOCK_DATA_DIR = previous ?? '';
    if (previous === undefined) delete process.env.GESTISTOCK_DATA_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  })();
});
