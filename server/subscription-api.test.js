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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-sub-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), GESTISTOCK_DATA_DIR: dataDir, GESTISTOCK_RUNTIME: 'node', ...extraEnv };
  if (!('GESTISTOCK_BILLING' in extraEnv)) delete env.GESTISTOCK_BILLING;
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
  return { base, request };
}

const SETUP_BODY = {
  businessName: 'Pressing Awa', ownerName: 'Awa', pin: '739264', phone: '0700000000',
  ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app',
};

test('abonnement = paiement avant l’accès : propriétaire bloqué, paiement, ouverture, remboursement', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const { base, request } = await launchServer(t, { GESTISTOCK_EDITOR_KEY: 'cle-concepteur-de-test-1234567890', GESTISTOCK_DEMO_PAYMENTS: '1' });

  const setup = await request('/api/setup', { method: 'POST', body: SETUP_BODY });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  /* ---- Juste après l’installation : aucun essai gratuit, l’abonnement est à payer ---- */
  const initial = await request('/api/subscription', { token });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.equal(initial.data.enabled, true);
  assert.equal(initial.data.status, 'expired');
  assert.equal(initial.data.statusLabel, 'Abonnement requis');
  assert.equal(initial.data.blocked, true);
  assert.equal(initial.data.active, false);
  assert.equal(initial.data.trialDays, 0);
  assert.equal(initial.data.editable, true);
  assert.deepEqual(initial.data.plans.map((p) => p.id), ['monthly', 'annual']);
  assert.deepEqual(initial.data.plans.map((p) => [p.price, p.days]), [[5000, 30], [50000, 365]]);
  assert.equal(initial.data.plans[1].savingsPercent, 17);
  assert.ok(Array.isArray(initial.data.payments));
  assert.equal('subscriptionTrialDays' in initial.data.settings, false, 'aucun réglage d’essai côté propriétaire');
  /* L’abonnement s’encaisse sur la page de démonstration tant que l’éditeur n’a pas de clés */
  assert.equal(initial.data.provider.provider, 'demo');
  assert.equal(initial.data.provider.ready, true);

  /* ---- Tant que l’abonnement n’est pas payé, AUCUN menu métier n’est accessible, propriétaire compris ---- */
  for (const route of ['/api/products', '/api/stores', '/api/sales?limit=5', '/api/users', '/api/clients', '/api/stats/dashboard', '/api/events']) {
    const denied = await request(route, { token });
    assert.equal(denied.status, 402, `${route} → ${denied.status} ${JSON.stringify(denied.data).slice(0, 160)}`);
    assert.equal(denied.data.code, 'SUBSCRIPTION_REQUIRED');
    assert.equal(denied.data.subscription.blocked, true);
  }
  /* Seuls restent ouverts : santé, session, abonnement et lecture des réglages */
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  const me = await request('/api/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.data.subscription.status, 'expired');
  assert.equal(me.data.subscription.blocked, true);
  assert.equal((await request('/api/subscription', { token })).status, 200);
  assert.equal((await request('/api/settings', { token })).status, 200);
  /* Impossible de contourner le péage par les réglages : ni désactivation, ni prix à 1 */
  const lock = await request('/api/settings', {
    method: 'PUT', token, body: { subscriptionEnabled: false, subscriptionMonthlyPrice: 1 },
  });
  assert.equal(lock.status, 200);
  assert.equal(lock.data.subscriptionEnabled, true);
  const still = await request('/api/subscription', { token });
  assert.equal(still.data.blocked, true);
  assert.equal(still.data.plans[0].price, 5000);

  /* ---- Demande d’abonnement : validations ---- */
  const badPlan = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'lifetime' } });
  assert.equal(badPlan.status, 400);
  assert.match(badPlan.data.error, /Offre inconnue/);

  /* ---- Offre mensuelle → page publique de paiement → paiement démo → accès ouvert ---- */
  const checkout = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'monthly', customerName: 'Awa' } });
  assert.equal(checkout.status, 201, JSON.stringify(checkout.data));
  const order = checkout.data.order;
  assert.match(order.number, /^ABO-\d{4}-0001$/);
  assert.equal(order.purpose, 'subscription');
  assert.equal(order.status, 'pending');
  assert.equal(order.total, 5000);
  assert.equal(order.periodDays, 30);
  assert.equal(order.provider, 'demo');
  assert.match(checkout.data.publicUrl, /^\/p\/[A-Za-z0-9_-]+$/);

  /* Le paiement d’abonnement n’apparaît pas dans les commandes boutique */
  const page = await fetch(base + checkout.data.publicUrl);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Abonnement mensuel/);
  assert.match(html, /30 jours d’accès à GestiStock/);
  assert.match(html, /Abonnement GestiStock/);

  /* Pendant l’attente, l’accès reste fermé */
  assert.equal((await request('/api/products', { token })).status, 402);

  const tokenInUrl = checkout.data.publicUrl.split('/').pop();
  const paid = await request(`/api/payment-orders/public/${tokenInUrl}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } });
  assert.equal(paid.status, 200, JSON.stringify(paid.data));
  assert.equal(paid.data.status, 'paid');

  const afterPay = await request('/api/subscription', { token });
  assert.equal(afterPay.data.status, 'active');
  assert.equal(afterPay.data.statusLabel, 'Abonnement actif');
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
  /* L’application est ouverte */
  assert.equal((await request('/api/products', { token })).status, 200);
  assert.equal((await request('/api/stores', { token })).status, 200);

  /* Rejouer le paiement sur la même commande → 409 */
  const replay = await request(`/api/payment-orders/public/${tokenInUrl}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } });
  assert.equal(replay.status, 409);

  /* ---- Retour après paiement : vérifie la demande par son jeton ---- */
  const ret = await request(`/api/subscription/return/${tokenInUrl}`, { token });
  assert.equal(ret.status, 200, JSON.stringify(ret.data));
  assert.equal(ret.data.order.status, 'paid');
  assert.equal((await request('/api/subscription/return/inconnu', { token })).status, 404);

  /* ---- Un employé voit l’état (sans paiements ni réglages) et ne peut pas payer ---- */
  const staff = await request('/api/users', { method: 'POST', token, body: { name: 'Koffi', pin: '123456', role: 'caissier', phone: '0700000001' } });
  assert.equal(staff.status, 201, JSON.stringify(staff.data));
  const login = await request('/api/auth/login', { method: 'POST', body: { name: 'Koffi', pin: '123456' } });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const staffToken = login.data.token;
  const staffSub = await request('/api/subscription', { token: staffToken });
  assert.equal(staffSub.status, 200, JSON.stringify(staffSub.data));
  assert.equal(staffSub.data.status, 'active');
  assert.equal(staffSub.data.payments, undefined);
  assert.equal(staffSub.data.settings, undefined);
  assert.equal((await request('/api/products', { token: staffToken })).status, 200);
  const staffCheckout = await request('/api/subscription/checkout', { method: 'POST', token: staffToken, body: { planId: 'monthly' } });
  assert.equal(staffCheckout.status, 403, JSON.stringify(staffCheckout.data));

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

  /* ---- Remboursement du dernier paiement → suspension immédiate et blocage general ---- */
  const refund = await request(`/api/payment-orders/${annual.data.order.id}/refund`, { method: 'POST', token, body: { reason: 'Erreur de test' } });
  assert.equal(refund.status, 200, JSON.stringify(refund.data));
  const afterRefund = await request('/api/subscription', { token });
  assert.equal(afterRefund.data.status, 'cancelled');
  assert.equal(afterRefund.data.blocked, true);

  /* Blocage : toutes les routes métier sont fermées (402) — propriétaire COMPRIS —,
     sauf l’abonnement et les réglages (sans pouvoir toucher à l’abonnement). */
  const ownerBlocked = await request('/api/products', { token });
  assert.equal(ownerBlocked.status, 402, JSON.stringify(ownerBlocked.data));
  assert.equal(ownerBlocked.data.code, 'SUBSCRIPTION_REQUIRED');
  assert.equal((await request('/api/stores', { token })).status, 402, 'les boutiques aussi sont fermées');
  assert.equal((await request('/api/stats/dashboard', { token })).status, 402);
  assert.equal((await request('/api/settings', { token })).status, 200, 'le propriétaire garde la lecture des réglages');
  assert.equal((await request('/api/subscription', { token })).status, 200, 'le propriétaire garde l’écran Abonnement');
  const reEnable = await request('/api/settings', { method: 'PUT', token, body: { subscriptionEnabled: false, subscriptionMonthlyPrice: 1 } });
  assert.equal(reEnable.status, 200);
  assert.equal(reEnable.data.subscriptionEnabled, true, 'impossible de désactiver le péage tant qu’il est dû');
  assert.equal((await request('/api/subscription', { token })).data.plans[0].price, 5000);
  const staffBlocked = await request('/api/products', { token: staffToken });
  assert.equal(staffBlocked.status, 402, JSON.stringify(staffBlocked.data));
  assert.equal(staffBlocked.data.code, 'SUBSCRIPTION_REQUIRED');
  assert.equal(staffBlocked.data.subscription.status, 'cancelled');
  assert.equal((await request('/api/sales?limit=5', { token: staffToken })).status, 402);
  /* Routes publiques / de connexion toujours ouvertes */
  assert.equal((await request('/api/auth/me', { token: staffToken })).status, 200);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);

  /* support (developer) jamais bloqué ni exposé à l’abonnement */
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
        assert.equal(devSub.status, 200);
        assert.equal(devSub.data.enabled, false);
        assert.equal(devSub.data.plans.length, 0);
      }
    }
  }

  /* ---- Code d’essai accordé par le SEUL concepteur : durée libre, usage
     unique par installation, ouverture immédiate puis blocage à l’échéance ---- */
  const status = await request('/api/subscription/trial/status');
  assert.equal(status.status, 200);
  assert.equal(status.data.configured, true);
  assert.equal(status.data.maxDays, 3650);
  /* Sans clé concepteur, impossible de fabriquer un code (même connecté propriétaire) */
  const noKey = await request('/api/subscription/trial/code', { method: 'POST', token, body: { days: 30 } });
  assert.equal(noKey.status, 403);
  const wrongKey = await request('/api/subscription/trial/session', { method: 'POST', body: { key: 'mauvaise-cle' } });
  assert.equal(wrongKey.status, 403);
  /* Le concepteur ouvre sa session puis émet deux codes de durées différentes */
  const editorSession = await request('/api/subscription/trial/session', { method: 'POST', body: { key: 'cle-concepteur-de-test-1234567890' } });
  assert.equal(editorSession.status, 200, JSON.stringify(editorSession.data));
  assert.ok(editorSession.data.token);
  assert.equal(editorSession.data.configured, true);
  assert.equal(JSON.stringify(editorSession.data).includes('cle-concepteur-de-test'), false, 'la clé n’est jamais renvoyée');
  const editorToken = editorSession.data.token;
  const badDays = await request('/api/subscription/trial/code', {
    method: 'POST', token: editorToken, body: { days: 0 },
  });
  assert.equal(badDays.status, 400);
  const tooLong = await request('/api/subscription/trial/code', {
    method: 'POST', token: editorToken, body: { days: 5000 },
  });
  assert.equal(tooLong.status, 400);
  const codeShort = await request('/api/subscription/trial/code', {
    method: 'POST', token: editorToken, body: { days: 12, label: 'Boutique Awa — essai court' },
  });
  assert.equal(codeShort.status, 201, JSON.stringify(codeShort.data));
  assert.match(codeShort.data.code, /^gse_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(codeShort.data.grant.days, 12);
  const codeLong = await request('/api/subscription/trial/code', {
    method: 'POST', token: editorToken, body: { days: 400 },
  });
  assert.equal(codeLong.status, 201);
  assert.equal(codeLong.data.grant.days, 400);
  assert.notEqual(codeLong.data.code, codeShort.data.code);
  /* Un code modifié est refusé */
  const tampered = `${codeShort.data.code.slice(0, -2)}xx`;
  const refusedTamper = await request('/api/subscription/trial/redeem', { method: 'POST', token, body: { code: tampered } });
  assert.equal(refusedTamper.status, 400);
  /* Un employé ne peut pas activer de code : seul le propriétaire le saisit */
  const staffRedeem = await request('/api/subscription/trial/redeem', { method: 'POST', token: staffToken, body: { code: codeShort.data.code } });
  assert.equal(staffRedeem.status, 403);
  assert.equal((await request('/api/subscription/trial/redeem', { method: 'POST', body: { code: codeShort.data.code } })).status, 401);
  /* Remboursement en cours : le propriétaire est bloqué, saisit le code → accès rouvert */
  const redeemed = await request('/api/subscription/trial/redeem', { method: 'POST', token, body: { code: codeShort.data.code } });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
  assert.equal(redeemed.data.grant.days, 12);
  assert.equal(redeemed.data.subscription.status, 'trial');
  assert.equal(redeemed.data.subscription.statusLabel, 'Période d’essai');
  assert.equal(redeemed.data.subscription.blocked, false);
  assert.ok(redeemed.data.subscription.daysLeft >= 11 && redeemed.data.subscription.daysLeft <= 12);
  assert.equal(redeemed.data.subscription.trialLabel, 'Boutique Awa — essai court');
  assert.equal((await request('/api/products', { token })).status, 200, 'l’essai du concepteur rouvre les menus');
  assert.equal((await request('/api/products', { token: staffToken })).status, 200);
  const meTrial = await request('/api/auth/me', { token });
  assert.equal(meTrial.data.subscription.status, 'trial');
  assert.equal((await request('/api/subscription', { token })).data.trialGrants.length, 1);
  /* Le même code est refusé une seconde fois sur l’installation */
  const codeReplay = await request('/api/subscription/trial/redeem', { method: 'POST', token, body: { code: codeShort.data.code } });
  assert.equal(codeReplay.status, 409);
  assert.match(codeReplay.data.error, /déjà été utilisé/);
  /* Un autre code, plus long, s’ajoute à la période d’essai en cours */
  const before = Date.parse(redeemed.data.subscription.trialEndsAt);
  const extended = await request('/api/subscription/trial/redeem', { method: 'POST', token, body: { code: codeLong.data.code } });
  assert.equal(extended.status, 200, JSON.stringify(extended.data));
  assert.equal(extended.data.subscription.trialEndsAt, new Date(before + 400 * 86400000).toISOString());
  assert.equal(extended.data.subscription.trialGrants.length, 2);
  /* Le concepteur peut aussi agir par en-tête X-Editor-Key (script) */
  const headerCode = await fetch(`${base}/api/subscription/trial/code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Editor-Key': 'cle-concepteur-de-test-1234567890' },
    body: JSON.stringify({ days: 21 }),
  });
  assert.equal(headerCode.status, 201);
  assert.equal((await headerCode.json()).grant.days, 21);
  /* Un jeton de session concepteur falsifié ou expiré est refusé */
  const forgedToken = await request('/api/subscription/trial/code', {
    method: 'POST', token: `${editorToken.split('.')[0]}.fausse-signature`, body: { days: 30 },
  });
  assert.equal(forgedToken.status, 403);
  assert.equal((await request('/api/subscription/nope')).status, 404);

  /* Nouvelle souscription → l’accès s’ouvre à nouveau pour tous */
  const renew = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'monthly' } });
  assert.equal(renew.status, 201, JSON.stringify(renew.data));
  const renewToken = renew.data.publicUrl.split('/').pop();
  assert.equal((await request(`/api/payment-orders/public/${renewToken}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } })).status, 200);
  assert.equal((await request('/api/subscription', { token })).data.status, 'active');
  assert.equal((await request('/api/products', { token: staffToken })).status, 200);
  assert.equal((await request('/api/stores', { token })).status, 200);

  /* ---- Réglages (mode local, abonnement payé) : prix, grâce, rappels ----
     Aucun réglage d’essai n’existe côté propriétaire : une tentative
     d’enregistrer subscriptionTrialDays est ignorée. */
  const putSettings = await request('/api/settings', {
    method: 'PUT', token,
    body: {
      subscriptionMonthlyPrice: 7500, subscriptionAnnualPrice: 72000,
      subscriptionTrialDays: 7, subscriptionGraceDays: 5, subscriptionReminderDays: 10,
    },
  });
  assert.equal(putSettings.status, 200, JSON.stringify(putSettings.data));
  assert.equal(putSettings.data.subscriptionTrialDays, undefined);
  const sub2 = await request('/api/subscription', { token });
  assert.equal(sub2.data.plans[0].price, 7500);
  assert.equal(sub2.data.plans[1].price, 72000);
  assert.equal('subscriptionTrialDays' in sub2.data.settings, false);
  assert.equal(sub2.data.settings.subscriptionGraceDays, 5);
  assert.equal(sub2.data.settings.subscriptionReminderDays, 10);
  const stored = await request('/api/settings', { token });
  assert.equal('subscriptionTrialDays' in stored.data, false);
  /* Modifier les réglages ne relance pas d’essai : l’échéance en cours reste */
  assert.equal(sub2.data.status, 'active');

  const over = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'monthly' } });
  assert.equal(over.status, 201);
  assert.equal(over.data.order.total, 7500);

  /* ---- Désactivation (mode local) : application gratuite, aucune route bloquée ---- */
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

test('mode éditeur : GESTISTOCK_BILLING=1 impose l’abonnement et ses réglages au commerçant', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const { request } = await launchServer(t, {
    GESTISTOCK_BILLING: '1',
    GESTISTOCK_BILLING_SELLER: 'Éditeur GestiStock SARL',
    GESTISTOCK_BILLING_MONTHLY_PRICE: '9900',
    GESTISTOCK_BILLING_ANNUAL_PRICE: '99000',
    GESTISTOCK_BILLING_TRIAL_DAYS: '0',
    GESTISTOCK_BILLING_GRACE_DAYS: '2',
    GESTISTOCK_BILLING_PROVIDER: 'demo',
    GESTISTOCK_DEMO_PAYMENTS: '1',
  });

  const setup = await request('/api/setup', { method: 'POST', body: SETUP_BODY });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  const sub = await request('/api/subscription', { token });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.equal(sub.data.enforced, true);
  assert.equal(sub.data.editable, false, 'les réglages d’abonnement sont verrouillés par l’éditeur');
  assert.equal(sub.data.seller, 'Éditeur GestiStock SARL');
  assert.equal(sub.data.status, 'expired');
  assert.equal(sub.data.blocked, true);
  assert.equal(sub.data.trialDays, 0);
  assert.deepEqual(sub.data.plans.map((p) => p.price), [9900, 99000]);

  /* Le commerçant ne peut ni désactiver, ni changer les prix, ni s’offrir un essai */
  const cheat = await request('/api/settings', {
    method: 'PUT', token,
    body: { subscriptionEnabled: false, subscriptionMonthlyPrice: 1, subscriptionAnnualPrice: 2, subscriptionTrialDays: 90 },
  });
  assert.equal(cheat.status, 200, JSON.stringify(cheat.data));
  const after = await request('/api/subscription', { token });
  assert.equal(after.data.enabled, true);
  assert.equal(after.data.trialDays, 0);
  assert.equal(after.data.trialEndsAt, null);
  assert.equal('subscriptionTrialDays' in after.data.settings, false);
  assert.deepEqual(after.data.plans.map((p) => p.price), [9900, 99000]);
  assert.equal((await request('/api/products', { token })).status, 402);
  /* Sans clé GESTISTOCK_EDITOR_KEY, aucun code d’essai ne peut être fabriqué
     ni utilisé : le propriétaire ne peut pas s’accorder d’essai lui-même. */
  const noEditor = await request('/api/subscription/trial/status');
  assert.equal(noEditor.data.configured, false);
  const forge = await request('/api/subscription/trial/code', { method: 'POST', body: { days: 30 } });
  assert.equal(forge.status, 403);
  const redeemOff = await request('/api/subscription/trial/redeem', { method: 'POST', token, body: { code: 'gse_faux.signature' } });
  assert.equal(redeemOff.status, 403);
  assert.equal((await request('/api/products', { token })).status, 402);

  /* Les menus s’ouvrent uniquement après paiement au prix de l’éditeur */
  const checkout = await request('/api/subscription/checkout', { method: 'POST', token, body: { planId: 'annual' } });
  assert.equal(checkout.status, 201, JSON.stringify(checkout.data));
  assert.equal(checkout.data.order.total, 99000);
  const orderToken = checkout.data.publicUrl.split('/').pop();
  assert.equal((await request(`/api/payment-orders/public/${orderToken}/demo-pay`, { method: 'POST', body: { outcome: 'paid' } })).status, 200);
  const active = await request('/api/subscription', { token });
  assert.equal(active.data.status, 'active');
  assert.equal(active.data.planId, 'annual');
  assert.equal(active.data.editable, false);
  assert.equal((await request('/api/products', { token })).status, 200);
});

test('états d’abonnement calculés dans le temps : requis, essai du concepteur, grâce, expiration, rappels et cumul', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-sub-unit-'));
  const previous = process.env.GESTISTOCK_DATA_DIR;
  process.env.GESTISTOCK_DATA_DIR = dir;
  return (async () => {
    const { getDb, save } = await import('../server/store.js');
    const billing = await import('../server/billing.js');
    const payments = await import('../server/payments.js');
    const db = getDb();
    const DAY = 86400000;
    const base = Date.parse('2026-03-01T10:00:00.000Z');
    /* Boutique installée (la tâche planifiée n’agit pas avant l’installation) */
    db.users = [{ id: 'usr_unit', name: 'Awa', role: 'owner', active: true }];

    /* Abonnement désactivé : gratuit, jamais bloqué */
    db.settings.subscriptionEnabled = false;
    db.subscription = null;
    assert.equal(billing.subscriptionSummary(db, base).status, 'free');
    assert.equal(billing.subscriptionSummary(db, base).blocked, false);
    assert.equal(billing.isSubscriptionBlocked(db, base), false);

    /* Paywall actif : « Abonnement requis » dès le départ, bloqué.
       Aucun réglage d’essai (même une ancienne valeur restée dans les
       réglages) ne crée d’essai gratuit. */
    db.settings.subscriptionEnabled = true;
    db.settings.subscriptionTrialDays = 14;
    db.subscription = null;
    const required = billing.subscriptionSummary(db, base);
    assert.equal(required.status, 'expired');
    assert.equal(required.statusLabel, 'Abonnement requis');
    assert.equal(required.blocked, true);
    assert.equal(billing.isSubscriptionBlocked(db, base), true);
    assert.equal(required.trialEndsAt, null);
    /* ensureSubscription ne crée qu’un seul enregistrement, sans essai */
    const empty = billing.ensureSubscription(db, base);
    assert.equal(empty.trialEndsAt, '');
    assert.equal(empty.trialDays, 0);
    assert.equal(billing.subscriptionSummary(db, base).status, 'expired');
    assert.equal(billing.subscriptionSummary(db, base + 30 * DAY).status, 'expired');
    delete db.settings.subscriptionTrialDays;

    /* Réactivation après expiration : aucun essai ne repart automatiquement */
    db.subscription = null;
    billing.startOrResumeSubscription(db, base + 15 * DAY);
    const resumed = billing.ensureSubscription(db, base + 15 * DAY);
    assert.equal(resumed.trialEndsAt, '');
    assert.equal(billing.subscriptionSummary(db, base + 15 * DAY).status, 'expired');

    /* Période d’essai accordée par le concepteur (code signé) :
       durée libre, ouverture immédiate, puis expiration → blocage. */
    process.env.GESTISTOCK_EDITOR_KEY = 'cle-concepteur-de-test-1234567890';
    db.settings.subscriptionGraceDays = 3;
    db.settings.subscriptionReminderDays = 7;
    db.subscription = null;
    billing.ensureSubscription(db, base);
    const grantCode = billing.issueTrialGrant({ days: 14, label: 'Boutique Awa', now: base }).code;
    const redeemed = billing.redeemTrialGrant({ code: grantCode, actor: db.users[0], now: base + DAY });
    assert.equal(redeemed.grant.days, 14);
    assert.equal(redeemed.subscription.status, 'trial');
    assert.equal(redeemed.subscription.statusLabel, 'Période d’essai');
    assert.equal(redeemed.subscription.blocked, false);
    assert.equal(redeemed.subscription.trialEndsAt, new Date(base + 15 * DAY).toISOString());
    assert.equal(redeemed.subscription.trialLabel, 'Boutique Awa');
    assert.equal(billing.subscriptionSummary(db, base + DAY).status, 'trial');
    assert.equal(billing.subscriptionSummary(db, base + 14 * DAY).status, 'trial');
    const expired = billing.subscriptionSummary(db, base + 16 * DAY);
    assert.equal(expired.status, 'expired');
    assert.equal(expired.statusLabel, 'Abonnement expiré');
    assert.equal(expired.blocked, true);
    assert.equal(expired.daysLeft, 0);
    /* Le même code ne fonctionne qu’une fois par installation. */
    assert.throws(() => billing.redeemTrialGrant({ code: grantCode, actor: db.users[0], now: base + 2 * DAY }),
      (err) => err.status === 409 && /déjà été utilisé/.test(err.message));
    /* Un autre code d’une autre durée prolonge l’essai en cours (la durée
       est libre à chaque octroi : ici 100 jours). */
    db.subscription.trialEndsAt = new Date(base + 15 * DAY).toISOString();
    const longIssue = billing.issueTrialGrant({ days: 100, now: base });
    const extendedTrial = billing.redeemTrialGrant({ code: longIssue.code, actor: db.users[0], now: base + 2 * DAY });
    assert.equal(extendedTrial.subscription.trialEndsAt, new Date(base + 115 * DAY).toISOString());
    assert.equal(billing.subscriptionSummary(db, base + 114 * DAY).status, 'trial');
    assert.equal(billing.subscriptionSummary(db, base + 116 * DAY).status, 'expired');
    /* L’historique des octrois est conservé et reste lisible par le propriétaire. */
    const summaryWithGrants = billing.subscriptionSummary(db, base + 3 * DAY);
    assert.equal(summaryWithGrants.trialGrants.length, 2);
    assert.deepEqual(summaryWithGrants.trialGrants.map((g) => g.days), [100, 14]);
    /* startOrResumeSubscription conserve les codes déjà utilisés. */
    billing.startOrResumeSubscription(db, base + 116 * DAY);
    assert.equal(db.subscription.trialGrants.length, 2);
    const reuse = billing.issueTrialGrant({ days: 5, now: base + 116 * DAY });
    assert.equal(billing.redeemTrialGrant({ code: reuse.code, actor: db.users[0], now: base + 117 * DAY }).subscription.status, 'trial');
    assert.throws(() => billing.redeemTrialGrant({ code: reuse.code, actor: db.users[0], now: base + 118 * DAY }),
      (err) => err.status === 409 && /déjà été utilisé/.test(err.message));
    /* Un code non utilisé reste refusé une fois sa date de péremption passée. */
    const stale = billing.issueTrialGrant({ days: 5, now: base + 120 * DAY, ttlDays: 2 });
    assert.throws(() => billing.redeemTrialGrant({ code: stale.code, actor: db.users[0], now: base + 123 * DAY }),
      (err) => err.status === 400 && /expiré/.test(err.message));

    /* Paiement confirmé : période active, l’essai accordé est soldé et un
       remboursement ultérieur ne rouvre jamais l’accès par l’essai. */
    db.subscription.trialEndsAt = new Date(base + 15 * DAY).toISOString();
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
    assert.equal(active.trialEndsAt, null, 'paiement : l’essai accordé est soldé');
    assert.equal(billing.isSubscriptionBlocked(db, base + 15 * DAY), false);
    /* Tant que l’abonnement payé est actif, un code d’essai est refusé
       sans être consommé (il pourra servir plus tard). */
    const duringActive = billing.issueTrialGrant({ days: 9, now: base + 15 * DAY });
    assert.throws(() => billing.redeemTrialGrant({ code: duringActive.code, actor: db.users[0], now: base + 16 * DAY }),
      (err) => err.status === 409 && /déjà actif/.test(err.message));
    assert.equal(db.subscription.trialGrants.some((g) => g.id === duringActive.grant.id), false);
    assert.equal(billing.subscriptionSummary(db, base + 16 * DAY).status, 'active');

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
    assert.equal(billing.isSubscriptionBlocked(db, end + 4 * DAY), true);

    /* Tâche planifiée : rappels J-7/J-3/J-1 une seule fois, puis expiration
       (sur une période d’essai accordée par le concepteur) */
    db.subscription = null;
    billing.ensureSubscription(db, base);
    const reminderTrial = billing.issueTrialGrant({ days: 14, now: base });
    billing.redeemTrialGrant({ code: reminderTrial.code, actor: db.users[0], now: base });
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

    /* Sans utilisateur installé, la tâche planifiée ne crée pas d’abonnement */
    const savedUsers = db.users;
    db.users = [];
    db.subscription = null;
    assert.equal(billing.runSubscriptionCheck(new Date(base)).skipped, true);
    db.users = savedUsers;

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

    /* Contrôle d’accès : seules les routes de paiement/abonnement/session restent ouvertes */
    assert.equal(billing.isSubscriptionExempt('GET', '/api/auth/me'), true);
    assert.equal(billing.isSubscriptionExempt('POST', '/api/payment-orders/public/abc/demo-pay'), true);
    assert.equal(billing.isSubscriptionExempt('POST', '/api/products'), false);
    assert.equal(billing.isSubscriptionExempt('GET', '/api/stores'), false);
    assert.equal(billing.isSubscriptionExempt('GET', '/api/events'), false);
    assert.equal(billing.isSubscriptionOwnerPath('PUT', '/api/settings', { role: 'owner' }), true);
    assert.equal(billing.isSubscriptionOwnerPath('PUT', '/api/settings', { role: 'caissier' }), false);
    assert.equal(billing.isSubscriptionOwnerPath('GET', '/api/stores', { role: 'owner' }), false);
    assert.equal(billing.isSubscriptionOwnerPath('POST', '/api/settings', { role: 'owner' }), false);

    /* Réglages effectifs : les variables éditeur priment et l’abonnement s’encaisse avec SES clés */
    const settings = { ...db.settings, paymentProvider: 'paystack', paystackSecretKey: 'merchant-key', stripeSecretKey: 'merchant-stripe' };
    const editorEnv = {
      GESTISTOCK_BILLING: '1',
      GESTISTOCK_BILLING_MONTHLY_PRICE: '9900',
      GESTISTOCK_BILLING_ANNUAL_PRICE: '99000',
      GESTISTOCK_BILLING_GRACE_DAYS: '1',
      GESTISTOCK_BILLING_STRIPE_SECRET_KEY: 'sk_editor',
      GESTISTOCK_BILLING_STRIPE_WEBHOOK_SECRET: 'whsec_editor',
    };
    const eff = billing.billingSettings(settings, editorEnv);
    assert.equal(eff.stripeSecretKey, 'sk_editor');
    assert.equal(eff.paymentProvider, 'stripe');
    assert.equal(eff.subscriptionMonthlyPrice, 9900);
    assert.equal(eff.subscriptionTrialDays, undefined, 'plus de réglage d’essai global : seul un code du concepteur en ouvre un');
    assert.equal(billing.paywallEnabled({ subscriptionEnabled: false }, editorEnv), true, 'l’éditeur impose l’abonnement');
    assert.equal(billing.paywallEnabled({ subscriptionEnabled: true }, { GESTISTOCK_BILLING: 'off' }), false, 'mode local gratuit');
    const planPrices = billing.plans(settings, editorEnv).map((p) => p.price);
    assert.deepEqual(planPrices, [9900, 99000]);
    /* credentialsFor : une commande d’abonnement utilise les clés de l’éditeur, pas celles du commerçant */
    const prevEnv = { ...process.env };
    Object.assign(process.env, editorEnv);
    const creds = payments.credentialsFor({ purpose: 'subscription' }, settings);
    assert.equal(creds.stripeSecretKey, 'sk_editor');
    assert.equal(creds.stripeWebhookSecret, 'whsec_editor');
    assert.equal(creds.paymentProvider, 'stripe');
    const saleCreds = payments.credentialsFor({ storeId: 's1' }, settings);
    assert.equal(saleCreds.stripeSecretKey, 'merchant-stripe');
    assert.equal(saleCreds.paystackSecretKey, 'merchant-key');
    for (const key of Object.keys(editorEnv)) delete process.env[key];
    delete process.env.GESTISTOCK_EDITOR_KEY;
    Object.assign(process.env, prevEnv);
    /* Sans clé éditeur et sans démo explicitement autorisée, l’abonnement NE passe
       JAMAIS par la démonstration (un faux paiement validerait l’abonnement) ni par
       les clés du commerçant : prestataire réel non configuré, clés effacées. */
    const local = billing.billingSettings(settings, {});
    assert.equal(local.paymentProvider, 'stripe');
    assert.equal(local.stripeSecretKey, '', 'les clés du commerçant ne doivent jamais encaisser l’abonnement');
    assert.equal(local.paystackSecretKey, '');
    /* Le réglage « paiements simulés » du COMMERÇANT ne vaut que pour SES ventes :
       il ne doit jamais débloquer l’abonnement dû à l’éditeur. */
    const merchantDemo = billing.billingSettings({ ...settings, demoPaymentsEnabled: true }, {});
    assert.equal(merchantDemo.paymentProvider, 'stripe', 'le réglage boutique ne débloque pas l’abonnement');
    assert.equal(merchantDemo.demoPaymentsEnabled, false, 'la démo d’abonnement est neutralisée hors variable serveur');
    /* Seule la variable serveur de l’éditeur/opérateur (GESTISTOCK_DEMO_PAYMENTS=1,
       pour ses tests) autorise la page de démonstration pour l’abonnement. */
    const previousDemoEnv = process.env.GESTISTOCK_DEMO_PAYMENTS;
    process.env.GESTISTOCK_DEMO_PAYMENTS = '1';
    const demoLocal = billing.billingSettings(settings, {});
    assert.equal(demoLocal.paymentProvider, 'demo');
    assert.equal(demoLocal.demoPaymentsEnabled, true);
    if (previousDemoEnv === undefined) delete process.env.GESTISTOCK_DEMO_PAYMENTS;
    else process.env.GESTISTOCK_DEMO_PAYMENTS = previousDemoEnv;

    save();
    process.env.GESTISTOCK_DATA_DIR = previous ?? '';
    if (previous === undefined) delete process.env.GESTISTOCK_DATA_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  })();
});
