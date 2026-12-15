import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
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
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch { /* démarrage */ }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error(`Serveur non prêt : ${logs()}`);
}

test('support API enforces owner consent, single use, read-only access and revocation', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-support-api-'));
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

  async function request(route, { method = 'GET', token = '', body, extraHeaders = {} } = {}) {
    const headers = { Accept: 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json();
    return { status: res.status, data };
  }

  const publicSetup = await request('/api/setup/status');
  assert.equal(publicSetup.data.sourceUrl, undefined);
  assert.equal(publicSetup.data.technical, undefined);
  assert.equal(publicSetup.data.needsSetup, true);
  for (const route of ['/api/support/source', '/api/support/invites', '/api/support/diagnostics', '/api/support/instance']) {
    assert.equal((await request(route)).status, 401, route);
  }
  const normalPage = await fetch(base + '/');
  assert.equal(normalPage.status, 200);
  assert.equal(normalPage.headers.get('x-robots-tag'), null);
  assert.equal((await normalPage.text()).includes('Espace développeur'), false);
  for (const route of ['/developpeur', '/developpeur/autorisation', '/developpeur/', '/developer', '/developer/authorize', '/?support=1', '/?support=owner']) {
    const page = await fetch(base + route);
    assert.equal(page.status, 200, route);
    assert.match(page.headers.get('content-type'), /text\/html/, route);
    assert.equal(page.headers.get('cache-control'), 'no-store', route);
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow', route);
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer', route);
    assert.equal((await page.text()).includes('id="app"'), true, route);
  }
  const setup = await request('/api/setup', { method: 'POST', body: {
    businessName: 'Support Client', ownerName: 'Propriétaire Test', pin: '739264',
    phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app', currency: 'FCFA',
  } });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const ownerToken = setup.data.token;
  const ownerSource = await request('/api/support/source', { token: ownerToken });
  assert.equal(ownerSource.status, 200);
  assert.deepEqual(Object.keys(ownerSource.data).sort(), ['app', 'runtime', 'sourceUrl', 'version']);
  assert.equal(ownerSource.data.version, APP_VERSION);
  const ownerDiagnostics = await request('/api/support/diagnostics', { token: ownerToken });
  assert.equal(ownerDiagnostics.status, 200);
  assert.equal(ownerDiagnostics.data.session, null);

  const wrongPin = await request('/api/support/invites', { method: 'POST', token: ownerToken, body: { pin: '0000', minutes: 60 } });
  assert.equal(wrongPin.status, 403);
  const created = await request('/api/support/invites', { method: 'POST', token: ownerToken, body: { pin: '739264', minutes: 60 } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.match(created.data.code, /^gs_[A-Za-z0-9_-]{32}$/);
  assert.equal(created.data.invite.tokenHash, undefined);
  const invitation = created.data.invite.id;

  const ownerList = await request('/api/support/invites', { token: ownerToken });
  assert.equal(ownerList.status, 200);
  assert.equal(ownerList.data.invites[0].id, invitation);
  assert.equal(ownerList.data.invites[0].status, 'waiting');
  assert.equal(ownerList.data.invites[0].scope, 'diagnostic');

  const employee = await request('/api/users', { method: 'POST', token: ownerToken, body: { name: 'Caissier Test', pin: '583926', role: 'caissier' } });
  assert.equal(employee.status, 201);
  const employeeLogin = await request('/api/auth/login', { method: 'POST', body: { name: 'Caissier Test', pin: '583926' } });
  assert.equal(employeeLogin.status, 200);
  const employeeInvite = await request('/api/support/invites', { method: 'POST', token: employeeLogin.data.token, body: { pin: '739264', minutes: 60 } });
  assert.equal(employeeInvite.status, 403);
  const employeeSource = await request('/api/support/source', { token: employeeLogin.data.token });
  assert.equal(employeeSource.status, 403);
  const employeeDiagnostics = await request('/api/support/diagnostics', { token: employeeLogin.data.token });
  assert.equal(employeeDiagnostics.status, 403);

  const invalid = await request('/api/support/redeem', { method: 'POST', body: { code: 'gs_invalid' } });
  assert.equal(invalid.status, 400);
  for (let attempt = 0; attempt < 5; attempt++) {
    const hit = await request('/api/support/redeem', { method: 'POST', body: { code: 'gs_invalid' }, extraHeaders: { 'X-Forwarded-For': '203.0.113.12' } });
    assert.equal(hit.status, 400);
  }
  const blocked = await request('/api/support/redeem', { method: 'POST', body: { code: 'gs_invalid' }, extraHeaders: { 'X-Forwarded-For': '203.0.113.12' } });
  assert.equal(blocked.status, 429);
  const redeemed = await request('/api/support/redeem', { method: 'POST', body: { code: created.data.code } });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
  assert.equal(redeemed.data.user.role, 'developer');
  assert.equal(redeemed.data.user.support, true);
  assert.equal(redeemed.data.user.supportScope, 'diagnostic');
  assert.deepEqual(redeemed.data.stores, []);
  const supportToken = redeemed.data.token;

  const me = await request('/api/auth/me', { token: supportToken });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'developer');
  assert.deepEqual(me.data.stores, []);
  assert.equal(me.data.currentStore, '');
  assert.deepEqual(me.data.user.perms, ['support.view']);

  const settings = await request('/api/settings', { token: supportToken });
  assert.equal(settings.status, 200);
  assert.deepEqual(settings.data, { businessName: 'Support Client', currency: 'FCFA' });

  const developerSource = await request('/api/support/source', { token: supportToken });
  assert.equal(developerSource.status, 200);
  assert.equal(developerSource.data.sourceUrl, 'https://github.com/Fofana666/Projet');
  const diagnostics = await request('/api/support/diagnostics', { token: supportToken });
  assert.equal(diagnostics.status, 200, JSON.stringify(diagnostics.data));
  assert.equal(diagnostics.data.sourceUrl, 'https://github.com/Fofana666/Projet');
  assert.equal(diagnostics.data.session.readOnly, true);
  assert.equal(diagnostics.data.dataDir, dataDir);
  assert.equal(JSON.stringify(diagnostics.data).includes('739264'), false);

  for (const route of ['/api/products', '/api/clients', '/api/users', '/api/security/state', '/api/events', '/api/support/instance']) {
    const denied = await request(route, { token: supportToken });
    assert.equal(denied.status, 403, route);
  }
  const publicUsers = await request('/api/auth/users-public');
  assert.equal(publicUsers.data.users.some((user) => user.role === 'developer'), false);
  const reused = await request('/api/support/redeem', { method: 'POST', body: { code: created.data.code } });
  assert.equal(reused.status, 400);

  const revoked = await request(`/api/support/invites/${invitation}`, { method: 'DELETE', token: ownerToken });
  assert.equal(revoked.status, 200);
  assert.equal(revoked.data.invite.status, 'revoked');
  const afterRevoke = await request('/api/support/diagnostics', { token: supportToken });
  assert.equal(afterRevoke.status, 401);

  const invalidScope = await request('/api/support/invites', { method: 'POST', token: ownerToken, body: { pin: '739264', minutes: 15, scope: 'owner' } });
  assert.equal(invalidScope.status, 400);
  const second = await request('/api/support/invites', { method: 'POST', token: ownerToken, body: { pin: '739264', minutes: 15, scope: 'instance' } });
  assert.equal(second.status, 201);
  assert.equal(second.data.invite.scope, 'instance');
  const secondSession = await request('/api/support/redeem', { method: 'POST', body: { code: second.data.code } });
  assert.equal(secondSession.status, 200);
  assert.equal(secondSession.data.user.supportScope, 'instance');
  assert.equal(secondSession.data.user.perms.includes('support.instance'), true);
  const product = await request('/api/products', { method: 'POST', token: ownerToken, body: { name: 'Produit test', price: 500, stock: 2 } });
  assert.equal(product.status, 201, JSON.stringify(product.data));
  const client = await request('/api/clients', { method: 'POST', token: ownerToken, body: { name: 'Client test', phone: '0700000000' } });
  assert.equal(client.status, 201, JSON.stringify(client.data));
  const instance = await request('/api/support/instance?section=products', { token: secondSession.data.token });
  assert.equal(instance.status, 200, JSON.stringify(instance.data));
  assert.equal(instance.data.rows[0].name, 'Produit test');
  const clientData = await request('/api/support/instance?section=clients', { token: secondSession.data.token });
  assert.equal(clientData.status, 200);
  assert.equal(clientData.data.rows[0].phone, '0700000000');
  const instanceWrite = await request('/api/support/instance', { method: 'POST', token: secondSession.data.token, body: {} });
  assert.equal(instanceWrite.status, 403);
  const productWrite = await request('/api/products', { method: 'POST', token: secondSession.data.token, body: { name: 'Interdit' } });
  assert.equal(productWrite.status, 403);
  const settingsWrite = await request('/api/settings', { method: 'PUT', token: secondSession.data.token, body: { businessName: 'Interdit' } });
  assert.equal(settingsWrite.status, 403);
  const logout = await request('/api/auth/logout', { method: 'POST', token: secondSession.data.token });
  assert.equal(logout.status, 200);
  const afterLogout = await request('/api/support/diagnostics', { token: secondSession.data.token });
  assert.equal(afterLogout.status, 401);

  const audit = await request('/api/audit?limit=100', { token: ownerToken });
  assert.equal(audit.status, 200);
  const actions = audit.data.entries.map((entry) => entry.action);
  for (const action of ['support_invite_created', 'support_invite_used', 'support_invite_revoked', 'support_session_ended', 'support_diagnostics', 'support_instance_view']) {
    assert.equal(actions.includes(action), true, action);
  }
  assert.equal(JSON.stringify(audit.data).includes(created.data.code), false);
  assert.equal(JSON.stringify(audit.data).includes(second.data.code), false);
});
