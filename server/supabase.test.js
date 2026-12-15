import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSupabaseClient, SUPABASE_MAX_DOCUMENT_BYTES, supabaseConfig, supabaseRequested } from './supabase.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const key = 'test-secret-not-real';
const instance = 'primary';
const project = 'https://project.supabase.co';

function response(body, status = 200) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function client(fetchImpl, options = {}) {
  return createSupabaseClient({ url: project, key, instanceId: instance, fetchImpl, ...options });
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function fakeSupabase() {
  const state = new Map();
  const backups = new Map();
  const requests = [];
  const flags = { failReads: false, failWrites: false, conflict: false, sameConflict: false };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    requests.push({ method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body });
    const send = (status, value) => {
      res.statusCode = status;
      if (value !== undefined) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); }
      else res.end();
    };
    if (req.headers.apikey !== key || req.headers.authorization !== `Bearer ${key}`) return send(401, { message: 'Invalid key' });
    if (url.pathname === '/rest/v1/gestistock_state' && req.method === 'GET') {
      if (flags.failReads) return send(503, { message: 'unavailable' });
      const id = (url.searchParams.get('instance_id') || '').replace(/^eq\./, '');
      const row = state.get(id);
      return send(200, row ? [{ ...row }] : []);
    }
    if (url.pathname === '/rest/v1/rpc/gestistock_save_state' && req.method === 'POST') {
      if (flags.failWrites) return send(503, { message: 'unavailable' });
      const current = state.get(body.p_instance_id);
      if (flags.sameConflict && current && current.revision === body.p_expected_revision) {
        const revision = current.revision + 1;
        state.set(body.p_instance_id, { document: body.p_document, revision, updated_at: new Date().toISOString() });
        flags.sameConflict = false;
        return send(200, { conflict: true, revision });
      }
      if (flags.conflict) {
        if (current) state.set(body.p_instance_id, { ...current, revision: current.revision + 1, document: { ...current.document, external: true } });
        return send(200, { conflict: true, revision: current ? current.revision + 1 : 1 });
      }
      if ((!current && body.p_expected_revision !== 0) || (current && current.revision !== body.p_expected_revision)) {
        return send(200, { conflict: true, revision: current?.revision || 0 });
      }
      const revision = (current?.revision || 0) + 1;
      state.set(body.p_instance_id, { document: body.p_document, revision, updated_at: new Date().toISOString() });
      return send(200, { conflict: false, revision });
    }
    if (url.pathname === '/rest/v1/gestistock_backups' && req.method === 'GET') {
      const id = (url.searchParams.get('instance_id') || '').replace(/^eq\./, '');
      const file = (url.searchParams.get('file') || '').replace(/^eq\./, '');
      const rows = [...(backups.get(id) || new Map()).values()];
      if (file) return send(200, rows.filter((row) => row.file === file));
      const limit = Number(url.searchParams.get('limit') || 40);
      return send(200, rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit).map(({ file, size, created_at }) => ({ file, size, created_at })));
    }
    if (url.pathname === '/rest/v1/gestistock_backups' && req.method === 'POST') {
      if (flags.failWrites) return send(503, { message: 'unavailable' });
      const rows = backups.get(body.instance_id) || new Map();
      if (!rows.has(body.file)) rows.set(body.file, body);
      backups.set(body.instance_id, rows);
      return send(201);
    }
    return send(404, { message: 'not found' });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { url: `http://127.0.0.1:${server.address().port}`, state, backups, requests, flags, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function launch(fake, dataDir) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), GESTISTOCK_RUNTIME: 'node', GESTISTOCK_DATA_DIR: dataDir,
      GESTISTOCK_STORAGE: 'supabase', SUPABASE_URL: fake.url, SUPABASE_SERVICE_ROLE_KEY: key, SUPABASE_SECRET_KEY: '', GESTISTOCK_INSTANCE_ID: instance, GESTISTOCK_SUPABASE_IMPORT: '', GESTISTOCK_BILLING: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error(`Serveur arrêté (${child.exitCode}) : ${output}`);
    try { if ((await fetch(`${base}/api/health`)).ok) return { base, child, output: () => output }; } catch { /* démarrage */ }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  child.kill('SIGTERM');
  throw new Error(`Serveur non prêt : ${output}`);
}

async function stop(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 1000).unref(); });
}

async function request(base, route, { method = 'GET', token = '', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}

test('Supabase is opt-in, validates server configuration and never accepts browser credentials', () => {
  assert.equal(supabaseRequested({}), false);
  assert.equal(supabaseConfig({}), null);
  assert.equal(supabaseRequested({ SUPABASE_ANON_KEY: 'public' }), false);
  assert.equal(supabaseConfig({ GESTISTOCK_STORAGE: 'file', SUPABASE_URL: project, SUPABASE_SERVICE_ROLE_KEY: key }), null);
  assert.throws(() => supabaseConfig({ SUPABASE_URL: project }), /ensemble/);
  assert.throws(() => supabaseConfig({ GESTISTOCK_STORAGE: 'invalid' }), /file ou supabase/);
  assert.throws(() => supabaseConfig({ SUPABASE_URL: 'http://external.test', SUPABASE_SERVICE_ROLE_KEY: key }), /HTTPS/);
  assert.throws(() => supabaseConfig({ SUPABASE_URL: `${project}/rest/v1`, SUPABASE_SERVICE_ROLE_KEY: key }), /chemin/);
  assert.throws(() => supabaseConfig({ SUPABASE_URL: project, SUPABASE_SERVICE_ROLE_KEY: key, GESTISTOCK_INSTANCE_ID: '../bad' }), /identifiant|GESTISTOCK_INSTANCE_ID/i);
  assert.deepEqual(supabaseConfig({ SUPABASE_URL: project, SUPABASE_SECRET_KEY: 'sb_secret_example', GESTISTOCK_INSTANCE_ID: 'shop-2' }), { url: project, key: 'sb_secret_example', instanceId: 'shop-2' });
});

test('Supabase client scopes requests, sends only server headers and handles revisions', async () => {
  const calls = [];
  let mode = 'empty';
  const api = client(async (url, options) => {
    calls.push({ url, options });
    if (url.pathname.endsWith('/gestistock_state')) return response(mode === 'empty' ? [] : [{ document: { business: 'Awa' }, revision: 3, updated_at: '2026-01-01' }]);
    if (mode === 'conflict') return response({ conflict: true, revision: 4 });
    return response({ conflict: false, revision: 4 });
  });
  assert.equal(await api.loadState(), null);
  mode = 'existing';
  assert.deepEqual(await api.loadState(), { document: { business: 'Awa' }, revision: 3, updatedAt: '2026-01-01' });
  assert.deepEqual(await api.saveState({ business: 'Awa' }, 3), { revision: 4 });
  mode = 'conflict';
  await assert.rejects(api.saveState({ business: 'other' }, 3), (error) => error.code === 'GS_SUPABASE_CONFLICT' && error.status === 409);
  assert.equal(calls[0].url.searchParams.get('instance_id'), 'eq.primary');
  assert.equal(calls[0].options.headers.apikey, key);
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${key}`);
  assert.equal(calls[0].options.body, undefined);
  assert.equal(calls[0].options.redirect, 'error');
  assert.deepEqual(JSON.parse(calls[2].options.body), { p_instance_id: 'primary', p_expected_revision: 3, p_document: { business: 'Awa' } });
});

test('Supabase backups round-trip UTF-8, validate names and keep instance filters', async () => {
  const calls = [];
  let stored = null;
  const api = client(async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'POST') { stored = JSON.parse(options.body); return response(undefined, 201); }
    if (url.searchParams.has('file')) return response(stored ? [stored] : []);
    return response(stored ? [{ file: stored.file, size: stored.size, created_at: stored.created_at }] : []);
  });
  const document = { business: 'Café ☕', users: [{ name: 'Awa' }] };
  const backup = await api.createBackup({ file: 'db-test-2026.json', label: 'manuel', json: JSON.stringify(document, null, 2), createdAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(backup.size, Buffer.byteLength(JSON.stringify(document)));
  assert.deepEqual((await api.listBackups())[0], { file: 'db-test-2026.json', size: backup.size, date: '2026-01-01T00:00:00.000Z' });
  assert.deepEqual(JSON.parse((await api.loadBackup('db-test-2026.json')).json), document);
  assert.equal(calls[0].options.headers.Prefer, 'resolution=ignore-duplicates,return=minimal');
  assert.equal(calls[1].url.searchParams.get('instance_id'), 'eq.primary');
  assert.equal(calls[2].url.searchParams.get('file'), 'eq.db-test-2026.json');
  await assert.rejects(api.loadBackup('../db-secret.json'), (error) => error.status === 400);
});

test('Supabase errors do not expose keys and oversized or malformed data is rejected', async () => {
  const api = client(async () => response({ message: `private ${key}` }, 401));
  await assert.rejects(api.loadState(), (error) => error.status === 503 && !error.message.includes(key) && /clé serveur/.test(error.message));
  const broken = client(async () => response({ unexpected: true }));
  await assert.rejects(broken.loadState(), /Réponse Supabase invalide/);
  const offline = client(async () => { throw new Error('network'); });
  await assert.rejects(offline.loadState(), (error) => error.status === 503 && error.code === 'GS_SUPABASE_NETWORK');
  const slow = client(async (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))), { timeoutMs: 5 });
  await assert.rejects(slow.loadState(), (error) => error.status === 503 && error.code === 'GS_SUPABASE_TIMEOUT');
  await assert.rejects(api.saveState({ large: 'x'.repeat(SUPABASE_MAX_DOCUMENT_BYTES) }), (error) => error.status === 413);
  await assert.rejects(api.saveState([]), /objet JSON/);
  await assert.rejects(api.saveState({}, null), /Révision/);
});

test('Supabase migration only adds isolated GestiStock objects and protects browser roles', () => {
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261215105025_gestistock_storage.sql'), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.gestistock_state/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.gestistock_backups/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.gestistock_state, public\.gestistock_backups FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.gestistock_state, public\.gestistock_backups TO service_role/);
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /WHERE gestistock_state\.revision = p_expected_revision/);
  assert.doesNotMatch(migration, /\b(?:DROP|TRUNCATE|ALTER ROLE)\b/i);
});

test('Supabase HTTP persistence survives restarts, backups restore and conflicts never overwrite', async (t) => {
  const fake = await fakeSupabase();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-supabase-api-'));
  let running;
  t.after(async () => { if (running) await stop(running.child); await fake.close(); fs.rmSync(temp, { recursive: true, force: true }); });
  running = await launch(fake, temp);
  const health = await request(running.base, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.storage, 'supabase');
  assert.equal(fake.state.size, 0, 'health must not create an empty state');
  const setup = await request(running.base, '/api/setup', { method: 'POST', body: { businessName: 'Café Awa', ownerName: 'Awa', pin: '739264', phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app', currency: 'FCFA' } });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  assert.equal(fake.state.get(instance).document.settings.businessName, 'Café Awa');
  assert.equal(fake.state.get(instance).document.users.length, 1);
  assert.ok(fake.state.get(instance).document.sessions.length, 'session is persisted before the response');
  assert.equal(fs.existsSync(path.join(temp, 'db.json')), false, 'Supabase mode must not write a local database');
  const backup = await request(running.base, '/api/backups', { method: 'POST', token: setup.data.token });
  assert.equal(backup.status, 201, JSON.stringify(backup.data));
  assert.match(backup.data.file, /^db-manuel-.*\.json$/);
  const list = await request(running.base, '/api/backups', { token: setup.data.token });
  assert.equal(list.status, 200);
  assert.equal(list.data.backups.length, 1);
  assert.equal(list.data.dataDir, 'Supabase (instance: primary)');
  const saved = await request(running.base, '/api/settings', { method: 'PUT', token: setup.data.token, body: { businessName: 'Changed' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(fake.state.get(instance).document.settings.businessName, 'Changed');
  const restored = await request(running.base, '/api/backups/restore', { method: 'POST', token: setup.data.token, body: { file: backup.data.file } });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
  assert.equal(fake.state.get(instance).document.settings.businessName, 'Café Awa');
  await stop(running.child); running = null;
  running = await launch(fake, temp);
  const status = await request(running.base, '/api/setup/status');
  assert.equal(status.data.needsSetup, false);
  assert.equal(status.data.businessName, 'Café Awa');
  const current = fake.state.get(instance).revision;
  fake.flags.conflict = true;
  const conflict = await request(running.base, '/api/settings', { method: 'PUT', token: setup.data.token, body: { businessName: 'Must not overwrite' } });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.data));
  assert.equal(fake.state.get(instance).document.settings.businessName, 'Café Awa');
  assert.ok(fake.state.get(instance).revision > current);
});

test('Supabase imports a valid local state only when remote is empty and refuses unreadable local data', async (t) => {
  const fake = await fakeSupabase();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-supabase-import-'));
  let running;
  t.after(async () => { if (running) await stop(running.child); await fake.close(); fs.rmSync(temp, { recursive: true, force: true }); });
  const local = { meta: { secret: 'local-secret', schema: 2 }, settings: { businessName: 'Local Awa' }, users: [{ id: 'owner', name: 'Awa', role: 'owner', active: true }], products: [{ id: 'product', name: 'Riz' }] };
  fs.writeFileSync(path.join(temp, 'db.json'), JSON.stringify(local));
  running = await launch(fake, temp);
  assert.equal(fake.state.get(instance).document.settings.businessName, 'Local Awa');
  assert.equal(fake.state.get(instance).document.products[0].name, 'Riz');
  assert.equal(JSON.parse(fs.readFileSync(path.join(temp, 'db.json'), 'utf8')).settings.businessName, 'Local Awa');
  await stop(running.child); running = null;
  fs.writeFileSync(path.join(temp, 'db.json'), JSON.stringify({ settings: { businessName: 'Do not overwrite remote' } }));
  running = await launch(fake, temp);
  assert.equal(fake.state.get(instance).document.settings.businessName, 'Local Awa');
  await stop(running.child); running = null;
  fake.state.clear();
  fs.writeFileSync(path.join(temp, 'db.json'), '{invalid');
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env: { ...process.env, HOST: '127.0.0.1', PORT: '0', GESTISTOCK_RUNTIME: 'node', GESTISTOCK_DATA_DIR: temp, GESTISTOCK_STORAGE: 'supabase', SUPABASE_URL: fake.url, SUPABASE_SERVICE_ROLE_KEY: key, GESTISTOCK_INSTANCE_ID: instance, GESTISTOCK_BILLING: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; });
    child.once('exit', (code) => resolve({ code, output }));
  });
  assert.equal(result.code, 1);
  assert.match(result.output, /import Supabase refusé/);
  assert.equal(fake.state.size, 0);
});


test('Supabase HTTP reports unconfirmed writes and reconciles an identical committed response', async (t) => {
  const fake = await fakeSupabase();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-supabase-failure-'));
  let running;
  t.after(async () => { if (running) await stop(running.child); await fake.close(); fs.rmSync(temp, { recursive: true, force: true }); });
  running = await launch(fake, temp);
  const setup = await request(running.base, '/api/setup', { method: 'POST', body: { businessName: 'Awa', ownerName: 'Awa', pin: '739264', phone: '0700000000', ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app' } });
  assert.equal(setup.status, 201);
  fake.flags.failWrites = true;
  const failed = await request(running.base, '/api/settings', { method: 'PUT', token: setup.data.token, body: { businessName: 'Retry me' } });
  assert.equal(failed.status, 503, JSON.stringify(failed.data));
  assert.match(failed.data.error, /non confirmée/);
  assert.equal((await request(running.base, '/api/health')).status, 503);
  fake.flags.failWrites = false;
  fake.flags.sameConflict = true;
  const recovered = await request(running.base, '/api/settings', { method: 'PUT', token: setup.data.token, body: { businessName: 'Retry me' } });
  assert.equal(recovered.status, 200, JSON.stringify(recovered.data));
  assert.equal(fake.state.get(instance).document.settings.businessName, 'Retry me');
  assert.equal((await request(running.base, '/api/health')).status, 200);
});
