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
const HOUR = 3600000;

/* Régression : fermer les pages puis revenir doit reprendre la session
   ouverte (sans renvoyer à la connexion/création de compte). Avant, la
   session expirait au bout de 12 h fixes, quelle que soit l’utilisation. */
test('sessions coulissantes : chaque utilisation prolonge la session, seul l’abandon durable ou la révocation la ferme', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-session-'));
  const previous = process.env.GESTISTOCK_DATA_DIR;
  process.env.GESTISTOCK_DATA_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.GESTISTOCK_DATA_DIR;
    else process.env.GESTISTOCK_DATA_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const store = await import('./store.js');
  const db = store.getDb();
  assert.equal(db.settings.sessionHours, 168, 'nouveau défaut : 7 jours d’inactivité (renouvelés à chaque utilisation)');

  const user = { id: 'usr_test_session', name: 'Testeur', role: 'owner', active: true, tokenVersion: 0, pinHash: 'x' };
  db.users.push(user);
  store.save();

  const sec = await import('./security.js');
  const auth = await import('./auth.js');

  const ses = sec.createSession(user, { hours: 24 });
  assert.ok(sec.sessionValid(ses.id, user), 'session fraîche valide');

  /* Utilisation après 2 h : l’échéance est repoussée d’un plein délai
     d’inactivité — la session ne meurt plus à heure fixe après la connexion. */
  db.settings.sessionHours = 24;
  const record = db.sessions.find((s) => s.id === ses.id);
  record.lastSeenAt = new Date(Date.now() - 2 * HOUR).toISOString();
  record.expiresAt = new Date(Date.now() + HOUR).toISOString();
  const beforeTouch = Date.parse(record.expiresAt);
  sec.touchSession(ses.id);
  assert.ok(Date.parse(record.expiresAt) > beforeTouch + 20 * HOUR, 'touchSession prolonge l’échéance');
  assert.ok(Date.parse(record.expiresAt) > Date.now() + 23 * HOUR, 'échéance repoussée d’un délai complet');

  /* Jeton dont la date intégrée est dépassée mais session active :
     il reste acceptable (l’expiration est portée par la session serveur). */
  const oldToken = auth.issueToken(user, 1, { sessionId: ses.id, expiresAt: new Date(Date.now() - 60000) });
  assert.ok(auth.readToken(oldToken), 'jeton de session accepté au-delà de sa date intégrée tant que la session vit');
  const noSessionToken = auth.issueToken(user, 1, { expiresAt: new Date(Date.now() - 60000) });
  assert.equal(auth.readToken(noSessionToken), null, 'un jeton sans session garde son expiration intégrée');

  /* Abandon durable (au-delà du délai sans utilisation) : la session se ferme */
  record.expiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(sec.sessionValid(ses.id, user), null, 'session expirée par inactivité refusée');
  record.expiresAt = new Date(Date.now() + HOUR).toISOString();
  assert.ok(sec.sessionValid(ses.id, user));

  /* Révocation explicite (appareil perdu, déconnexion) : fermée immédiatement */
  sec.revokeSession(ses.id, user.id);
  assert.equal(sec.sessionValid(ses.id, user), null, 'session révoquée refusée');

  /* Migration des anciennes bases : l’ancien défaut fixe de 12 h est relevé
     et les sessions ouvertes sont prolongées (aucune reconnexion exigée). */
  const ses2 = sec.createSession(user, { hours: 12 });
  const rec2 = db.sessions.find((s) => s.id === ses2.id);
  rec2.expiresAt = new Date(Date.now() + HOUR).toISOString();
  db.settings.sessionHours = 12;
  delete db.meta.sessionSliding;
  store.migrate(db);
  assert.equal(db.settings.sessionHours, 168, 'ancien défaut 12 h relevé à 168 h');
  assert.equal(db.meta.sessionSliding, 1);
  assert.ok(Date.parse(rec2.expiresAt) > Date.now() + 100 * HOUR, 'session ouverte prolongée par la migration');
  db.settings.sessionHours = 24;
  store.migrate(db);
  assert.equal(db.settings.sessionHours, 24, 'un réglage choisi ensuite n’est plus écrasé');
});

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

test('retour dans l’application : le jeton conservé rouvre la session, la déconnexion la ferme', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-session-http-'));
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
      method, headers,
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
      businessName: 'Session Persistante', ownerName: 'Awa', pin: '739264', phone: '0700000000',
      ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));

  const login = await request('/api/auth/login', { method: 'POST', body: { name: 'Awa', pin: '739264' } });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const token = login.data.token;
  assert.ok(token, 'jeton de session émis');
  const expiresIn = (new Date(login.data.session.expiresAt).getTime() - Date.now()) / HOUR;
  assert.ok(expiresIn > 160, `session longue par défaut (reçu : ${expiresIn.toFixed(1)} h)`);

  /* « Fermeture des pages puis retour » : avec le même jeton conservé,
     l’application reprend la session sans repasser par la connexion. */
  assert.equal((await request('/api/auth/me', { token })).status, 200);
  assert.equal((await request('/api/auth/me', { token })).status, 200);
  assert.equal((await request('/api/setup/status')).data.needsSetup, false, 'jamais renvoyé à la création de compte');

  /* Déconnexion explicite : le même jeton ne rouvre plus rien */
  assert.equal((await request('/api/auth/logout', { method: 'POST', token })).status, 200);
  assert.equal((await request('/api/auth/me', { token })).status, 401);
});
