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

test('codes d’accès : le propriétaire génère et régénère le code d’un employé', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-access-codes-'));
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
  const login = (name, pin) => request('/api/auth/login', { method: 'POST', body: { name, pin } });

  const setup = await request('/api/setup', {
    method: 'POST',
    body: {
      businessName: 'Boutique Équipe', ownerName: 'Awa', pin: '739264',
      phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI',
      alertsChannel: 'app', currency: 'FCFA',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const ownerToken = setup.data.token;

  /* Le propriétaire crée les comptes des autres rôles. */
  const magasinierRes = await request('/api/users', {
    method: 'POST', token: ownerToken,
    body: { name: 'Koffi Mag', pin: '135790', role: 'magasinier', phone: '0707070707' },
  });
  assert.equal(magasinierRes.status, 201, JSON.stringify(magasinierRes.data));
  const magasinier = magasinierRes.data;
  assert.equal(magasinier.role, 'magasinier');
  assert.equal(magasinier.pinHash, undefined, 'le code n’est jamais renvoyé en clair par la liste');

  const caissierRes = await request('/api/users', {
    method: 'POST', token: ownerToken,
    body: { name: 'Aïcha', pin: '246810', role: 'caissier' },
  });
  assert.equal(caissierRes.status, 201, JSON.stringify(caissierRes.data));

  const gerantRes = await request('/api/users', {
    method: 'POST', token: ownerToken,
    body: { name: 'Gérante Fatou', pin: '112358', role: 'gerant' },
  });
  assert.equal(gerantRes.status, 201, JSON.stringify(gerantRes.data));
  const gerantLogin = await login('Gérante Fatou', '112358');
  assert.equal(gerantLogin.status, 200, JSON.stringify(gerantLogin.data));
  /* Le gérant voit désormais la couverture de stock de sa boutique… */
  const inventory = await request('/api/stats/inventory?days=30', { token: gerantLogin.data.token });
  assert.equal(inventory.status, 200, JSON.stringify(inventory.data));
  /* …mais il ne peut ni gérer l’équipe ni régénérer de codes. */
  const gerantUsers = await request('/api/users', { token: gerantLogin.data.token });
  assert.equal(gerantUsers.status, 403, JSON.stringify(gerantUsers.data));

  /* L’employé se connecte avec son nom + son code. */
  const firstLogin = await login('Koffi Mag', '135790');
  assert.equal(firstLogin.status, 200, JSON.stringify(firstLogin.data));
  assert.equal(firstLogin.data.user.role, 'magasinier');

  /* Régénération : nouveau code à 6 chiffres, l’ancien ne fonctionne plus. */
  const regenerated = await request(`/api/users/${magasinier.id}/access-code`, {
    method: 'POST', token: ownerToken, body: {},
  });
  assert.equal(regenerated.status, 200, JSON.stringify(regenerated.data));
  assert.match(regenerated.data.code, /^\d{6}$/);
  assert.ok(!['123456', '654321', '111111', '123123'].includes(regenerated.data.code));

  const oldCodeLogin = await login('Koffi Mag', '135790');
  assert.equal(oldCodeLogin.status, 401, JSON.stringify(oldCodeLogin.data));
  const newCodeLogin = await login('Koffi Mag', regenerated.data.code);
  assert.equal(newCodeLogin.status, 200, JSON.stringify(newCodeLogin.data));

  /* Code choisi par le propriétaire. */
  const custom = await request(`/api/users/${magasinier.id}/access-code`, {
    method: 'POST', token: ownerToken, body: { pin: '975310' },
  });
  assert.equal(custom.status, 200, JSON.stringify(custom.data));
  assert.equal(custom.data.code, '975310');
  assert.equal((await login('Koffi Mag', '975310')).status, 200);

  /* Code invalide refusé. */
  const invalid = await request(`/api/users/${magasinier.id}/access-code`, {
    method: 'POST', token: ownerToken, body: { pin: '12a45' },
  });
  assert.equal(invalid.status, 400, JSON.stringify(invalid.data));

  /* Un employé ne peut pas régénérer le code d’un autre. */
  const caissierLogin = await login('Aïcha', '246810');
  assert.equal(caissierLogin.status, 200, JSON.stringify(caissierLogin.data));
  const forbidden = await request(`/api/users/${magasinier.id}/access-code`, {
    method: 'POST', token: caissierLogin.data.token, body: {},
  });
  assert.equal(forbidden.status, 403, JSON.stringify(forbidden.data));

  /* Le propriétaire ne régénère pas son propre code ici (écran « Changer mon code »). */
  const users = await request('/api/users', { token: ownerToken });
  const owner = users.data.find((u) => u.role === 'owner');
  assert.ok(owner);
  const selfReset = await request(`/api/users/${owner.id}/access-code`, {
    method: 'POST', token: ownerToken, body: {},
  });
  assert.equal(selfReset.status, 400, JSON.stringify(selfReset.data));
});
