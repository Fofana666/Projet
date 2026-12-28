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
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* démarrage */ }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error(`Serveur non prêt : ${logs()}`);
}

test('mises à jour en ligne : le serveur publie sa version sans cache', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-online-update-'));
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

  /* /api/version : publique, jamais mise en cache — c’est le signal
     « nouvelle version en ligne » interrogé par les postes ouverts. */
  const versionRes = await fetch(`${base}/api/version`);
  assert.equal(versionRes.status, 200);
  assert.match(versionRes.headers.get('cache-control') || '', /no-cache/);
  const version = await versionRes.json();
  assert.equal(version.version, APP_VERSION);
  assert.equal(version.swVersion, `gestistock-v${APP_VERSION}`);

  /* Le service worker lui-même est servi sans cache pour être détecté. */
  const swRes = await fetch(`${base}/sw.js`);
  assert.equal(swRes.status, 200);
  assert.match(swRes.headers.get('cache-control') || '', /no-cache/);
  assert.match(await swRes.text(), new RegExp(`gestistock-v${APP_VERSION.replace(/\./g, '\\.')}`));

  /* La page servie annonce la même version que le serveur. */
  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, new RegExp(`name="application-version" content="${APP_VERSION.replace(/\./g, '\\.')}"`));
});
