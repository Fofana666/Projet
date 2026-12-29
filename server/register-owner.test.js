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

test('écran de connexion : création d’un nouveau propriétaire autorisée par le propriétaire actuel', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-register-owner-'));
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
  const register = (body) => request('/api/auth/register-owner', { method: 'POST', body });
  const login = (name, pin) => request('/api/auth/login', { method: 'POST', body: { name, pin } });

  const setup = await request('/api/setup', {
    method: 'POST',
    body: {
      businessName: 'Boutique Proprios', ownerName: 'Awa', pin: '739264',
      phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI',
      alertsChannel: 'app', currency: 'FCFA',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));

  /* Sans autorisation du propriétaire actuel : refus. */
  const missing = await register({ name: 'Koné Aya', pin: '975311' });
  assert.equal(missing.status, 400, JSON.stringify(missing.data));

  const wrong = await register({ name: 'Koné Aya', pin: '975311', ownerPin: '000000' });
  assert.equal(wrong.status, 403, JSON.stringify(wrong.data));
  assert.match(wrong.data.error, /propriétaire actuel/i);

  /* Avec le code du propriétaire actuel : compte créé et connecté aussitôt. */
  const created = await register({
    name: 'Koné Aya', phone: '0711111111', pin: '975311', ownerPin: '739264',
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.user.role, 'owner');
  assert.equal(created.data.user.name, 'Koné Aya');
  assert.equal(created.data.code, '975311');
  assert.ok(created.data.token, 'session du nouveau propriétaire ouverte');

  const loginNew = await login('Koné Aya', '975311');
  assert.equal(loginNew.status, 200, JSON.stringify(loginNew.data));
  assert.equal(loginNew.data.user.role, 'owner');

  /* Code généré par le serveur si aucun code n’est fourni. */
  const generated = await register({ name: 'Touré Moussa', ownerPin: '975311' });
  assert.equal(generated.status, 201, JSON.stringify(generated.data));
  assert.match(generated.data.code, /^\d{6}$/);
  assert.equal((await login('Touré Moussa', generated.data.code)).status, 200);

  /* Un employé ne peut pas autoriser la création d’un propriétaire. */
  const employee = await request('/api/users', {
    method: 'POST', token: created.data.token,
    body: { name: 'Employé Test', pin: '135790', role: 'caissier' },
  });
  assert.equal(employee.status, 201, JSON.stringify(employee.data));
  const byEmployee = await register({ name: 'Intrus', pin: '246810', ownerPin: '135790' });
  assert.equal(byEmployee.status, 403, JSON.stringify(byEmployee.data));

  /* Nom déjà pris : refusé, pas de doublon. */
  const duplicate = await register({ name: 'Awa', pin: '112233', ownerPin: '739264' });
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.data));
});
