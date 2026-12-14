import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import {
  createSupportAdminToken, mountSupport, sanitizeSupportDiagnostics,
  sanitizeSupportText, verifySupportAdminToken,
} from './support.js';
import { bindTenantId } from './store.js';

const SUPPORT_SECRET = 'support-test-secret-'.padEnd(48, 'x');

test('support redacts credentials and accepts only allowlisted diagnostics', () => {
  const text = sanitizeSupportText('Erreur: mot de passe: HiddenPass9! Bearer abcdefghijklmnop eyJabcdefghijk.abcdefghijk.abcdefghijk', 500);
  assert.doesNotMatch(text, /HiddenPass9|abcdefghijklmnop|eyJabcdefghijk/);
  assert.match(text, /\[masqué\]|\[jeton masqué\]/);

  const diagnostics = sanitizeSupportDiagnostics({
    appVersion: '1.0.0',
    page: 'https://gestistock.example/pos?token=private#section',
    browser: 'Chrome test',
    language: 'fr-FR',
    timeZone: 'Africa/Abidjan',
    online: true,
    serviceWorker: false,
    authorization: 'Bearer private-token',
    password: 'not-allowed',
    fullUrl: 'https://example.test/?pin=1234',
  });
  assert.equal(diagnostics.page, '/pos');
  assert.equal(diagnostics.online, true);
  assert.equal(diagnostics.serviceWorker, false);
  assert.equal(Object.hasOwn(diagnostics, 'authorization'), false);
  assert.equal(Object.hasOwn(diagnostics, 'password'), false);
  assert.equal(Object.hasOwn(diagnostics, 'fullUrl'), false);
});

test('support session tokens are signed, scoped, and expire', () => {
  const token = createSupportAdminToken(SUPPORT_SECRET, 10_000);
  assert.equal(verifySupportAdminToken(token, SUPPORT_SECRET, 10_001), true);
  assert.equal(verifySupportAdminToken(token, 'wrong-secret'.padEnd(48, 'x'), 10_001), false);
  assert.equal(verifySupportAdminToken(`${token}x`, SUPPORT_SECRET, 10_001), false);
  assert.equal(verifySupportAdminToken(token, SUPPORT_SECRET, 10_000 + 8 * 60 * 60 * 1000), false);
  assert.throws(() => createSupportAdminToken('short'), /32 octets/);
});

test('tenant marker binds one persistent data directory to one business', () => {
  assert.equal(bindTenantId({ tenantId: '' }, 'client_one').tenantId, 'client_one');
  assert.equal(bindTenantId({ tenantId: 'client_one' }, 'client_one').tenantId, 'client_one');
  assert.throws(() => bindTenantId({ tenantId: 'client_one' }, 'client_two'), { code: 'TENANT_MISMATCH' });
  assert.throws(() => bindTenantId({}, 'bad tenant'), { code: 'TENANT_ID_INVALID' });
});

test('support tickets stay scoped, can be tracked centrally, and never expose internal notes', async (t) => {
  const app = express();
  app.use(express.json());
  const db = {
    meta: { tenantId: 'support-hub' },
    settings: { businessName: 'GestiStock Support' },
    supportTickets: [],
    supportTenants: [],
  };
  const stores = [
    { id: 'store-a', name: 'Boutique A' },
    { id: 'store-b', name: 'Boutique B' },
  ];
  const users = {
    customerA: { id: 'user-a', name: 'Awa', role: 'owner', storeIds: ['store-a'], activeStoreId: 'store-a' },
    customerB: { id: 'user-b', name: 'Binta', role: 'owner', storeIds: ['store-b'], activeStoreId: 'store-b' },
  };
  let sequence = 0;
  const uid = (prefix = '') => `${prefix}${++sequence}`;
  const nowISO = () => new Date(Date.now() + sequence).toISOString();
  const requireAuth = (req, res, next) => {
    const user = users[String(req.headers.authorization || '').replace(/^Bearer\s+/, '')];
    if (!user) return res.status(401).json({ error: 'Connexion requise.' });
    req.user = user;
    next();
  };
  const storesOf = (user) => stores.filter((store) => (user.storeIds || []).includes(store.id));
  const currentStore = (user) => stores.find((store) => store.id === user.activeStoreId) || null;
  const wrap = (handler) => (req, res, next) => {
    try {
      const result = handler(req, res, next);
      if (result && typeof result.then === 'function') {
        result.catch((error) => res.status(error.status || 500).json({ error: error.message || 'Erreur.' }));
      }
    } catch (error) {
      res.status(error.status || 500).json({ error: error.message || 'Erreur.' });
    }
  };
  mountSupport(app, {
    requireAuth, storesOf, currentStore, getDb: () => db,
    save: async () => {}, uid, nowISO, wrap, supportSecret: SUPPORT_SECRET,
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const json = (value) => JSON.stringify(value);

  const unauthorized = await fetch(`${base}/api/support/tickets`, { headers: { Authorization: 'Bearer invalid' } });
  assert.equal(unauthorized.status, 401);

  const createdResponse = await fetch(`${base}/api/support/tickets`, {
    method: 'POST',
    headers: { Authorization: 'Bearer customerA', 'Content-Type': 'application/json' },
    body: json({
      category: 'sales',
      subject: 'Vente non enregistrée',
      description: 'La vente échoue; PIN: 1234, veuillez vérifier.',
      diagnostics: { page: '/pos?token=do-not-store', browser: 'Chrome', online: true, secret: 'not-allowed' },
    }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await createdResponse.json();
  assert.match(created.ticket.id, /^SUP-/);
  assert.equal(created.ticket.messages[0].body.includes('1234'), false);

  const customerList = await fetch(`${base}/api/support/tickets`, { headers: { Authorization: 'Bearer customerA' } });
  assert.equal((await customerList.json()).tickets.length, 1);
  const otherList = await fetch(`${base}/api/support/tickets`, { headers: { Authorization: 'Bearer customerB' } });
  assert.equal((await otherList.json()).tickets.length, 0);
  const crossStore = await fetch(`${base}/api/support/tickets/${encodeURIComponent(created.ticket.id)}`, {
    headers: { Authorization: 'Bearer customerB' },
  });
  assert.equal(crossStore.status, 404);

  const login = await fetch(`${base}/api/support/admin/session`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json({ secret: SUPPORT_SECRET }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const adminHeaders = { 'X-GestiStock-Support-Token': token, 'Content-Type': 'application/json' };

  const adminCreated = await fetch(`${base}/api/support/admin/tickets/${encodeURIComponent(created.ticket.id)}`, { headers: adminHeaders });
  assert.equal(adminCreated.status, 200);
  const adminTicket = (await adminCreated.json()).ticket;
  assert.equal(adminTicket.storeName, 'Boutique A');
  assert.equal(adminTicket.diagnostics.page, '/pos');
  assert.equal(Object.hasOwn(adminTicket.diagnostics, 'secret'), false);

  const tenantResponse = await fetch(`${base}/api/support/admin/tenants`, {
    method: 'POST', headers: adminHeaders, body: json({ name: 'Entreprise B' }),
  });
  assert.equal(tenantResponse.status, 201);
  const { tenant, token: tenantToken } = await tenantResponse.json();
  assert.ok(tenantToken.length > 40);

  const ingestResponse = await fetch(`${base}/api/support/ingest/tickets`, {
    method: 'POST',
    headers: { 'X-GestiStock-Tenant-Token': tenantToken, 'Content-Type': 'application/json' },
    body: json({
      reporterId: 'other-user', reporterName: 'Client B', reporterRole: 'owner',
      storeId: 'branch-b', storeName: 'Boutique B', category: 'stock',
      subject: 'Stock incorrect', description: 'Le stock affiché ne correspond pas.',
      diagnostics: { page: '/products', online: true },
    }),
  });
  assert.equal(ingestResponse.status, 201);
  const ingested = (await ingestResponse.json()).ticket;
  assert.equal(ingested.id.startsWith('SUP-'), true);

  const wrongTenant = await fetch(`${base}/api/support/ingest/tickets/${encodeURIComponent(ingested.id)}?reporterId=other-user`, {
    headers: { 'X-GestiStock-Tenant-Token': 'wrong-token' },
  });
  assert.equal(wrongTenant.status, 401);
  const isolatedTenantList = await fetch(`${base}/api/support/ingest/tickets?reporterId=other-user`, {
    headers: { 'X-GestiStock-Tenant-Token': tenantToken },
  });
  assert.equal((await isolatedTenantList.json()).tickets.length, 1);

  const update = await fetch(`${base}/api/support/admin/tickets/${encodeURIComponent(ingested.id)}`, {
    method: 'PATCH', headers: adminHeaders,
    body: json({ status: 'in_progress', reply: 'Nous vérifions le stock.', internalNote: 'Ne pas afficher au client.' }),
  });
  assert.equal(update.status, 200);
  const publicView = await fetch(`${base}/api/support/ingest/tickets/${encodeURIComponent(ingested.id)}?reporterId=other-user`, {
    headers: { 'X-GestiStock-Tenant-Token': tenantToken },
  });
  const publicTicket = (await publicView.json()).ticket;
  assert.equal(publicTicket.status, 'in_progress');
  assert.equal(publicTicket.messages.some((message) => message.body === 'Nous vérifions le stock.'), true);
  assert.equal(Object.hasOwn(publicTicket, 'internalNotes'), false);

  const adminView = await fetch(`${base}/api/support/admin/tickets/${encodeURIComponent(ingested.id)}`, { headers: adminHeaders });
  const fullTicket = (await adminView.json()).ticket;
  assert.equal(fullTicket.internalNotes[0].body, 'Ne pas afficher au client.');

  const noToken = await fetch(`${base}/api/support/admin/tickets`);
  assert.equal(noToken.status, 401);
});

test('remote customer ticket creation preserves the public ticket response envelope', async () => {
  const originalEnv = {
    hubUrl: process.env.GESTISTOCK_SUPPORT_HUB_URL,
    tenantToken: process.env.GESTISTOCK_SUPPORT_TENANT_TOKEN,
    nodeEnv: process.env.NODE_ENV,
  };
  const restoreEnv = () => {
    if (originalEnv.hubUrl === undefined) delete process.env.GESTISTOCK_SUPPORT_HUB_URL;
    else process.env.GESTISTOCK_SUPPORT_HUB_URL = originalEnv.hubUrl;
    if (originalEnv.tenantToken === undefined) delete process.env.GESTISTOCK_SUPPORT_TENANT_TOKEN;
    else process.env.GESTISTOCK_SUPPORT_TENANT_TOKEN = originalEnv.tenantToken;
    if (originalEnv.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalEnv.nodeEnv;
  };
  let hubServer;
  let clientServer;
  const close = (server) => server && new Promise((resolve) => server.close(resolve));

  try {
    process.env.NODE_ENV = 'test';
    const hubApp = express();
    hubApp.use(express.json());
    const hubDb = {
      meta: { tenantId: 'support-hub' },
      settings: { businessName: 'GestiStock Support' },
      supportTickets: [],
      supportTenants: [],
    };
    let hubSequence = 0;
    const hubUid = (prefix = '') => `${prefix}${++hubSequence}`;
    const nowISO = () => new Date().toISOString();
    const wrap = (handler) => (req, res, next) => {
      try {
        const result = handler(req, res, next);
        if (result && typeof result.then === 'function') {
          result.catch((error) => res.status(error.status || 500).json({ error: error.message || 'Erreur.' }));
        }
      } catch (error) {
        res.status(error.status || 500).json({ error: error.message || 'Erreur.' });
      }
    };
    const noAuth = (req, res, next) => next();
    mountSupport(hubApp, {
      requireAuth: noAuth, storesOf: () => [], currentStore: () => null,
      getDb: () => hubDb, save: async () => {}, uid: hubUid, nowISO, wrap,
      supportSecret: SUPPORT_SECRET,
    });
    hubServer = hubApp.listen(0, '127.0.0.1');
    await once(hubServer, 'listening');
    const hubUrl = `http://127.0.0.1:${hubServer.address().port}`;

    const loginResponse = await fetch(`${hubUrl}/api/support/admin/session`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: SUPPORT_SECRET }),
    });
    assert.equal(loginResponse.status, 200);
    const { token: adminToken } = await loginResponse.json();
    const tenantResponse = await fetch(`${hubUrl}/api/support/admin/tenants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-GestiStock-Support-Token': adminToken },
      body: JSON.stringify({ name: 'Entreprise distante' }),
    });
    assert.equal(tenantResponse.status, 201);
    const { tenant, token: tenantToken } = await tenantResponse.json();
    process.env.GESTISTOCK_SUPPORT_HUB_URL = hubUrl;
    process.env.GESTISTOCK_SUPPORT_TENANT_TOKEN = tenantToken;

    const clientApp = express();
    clientApp.use(express.json());
    const user = { id: 'remote-user', name: 'Client distant', role: 'owner' };
    const store = { id: 'remote-store', name: 'Boutique distante' };
    const requireAuth = (req, res, next) => { req.user = user; next(); };
    const clientDb = {
      meta: { tenantId: tenant.id },
      settings: { businessName: 'Entreprise distante' },
      supportTickets: [],
      supportTenants: [],
    };
    let clientSequence = 0;
    mountSupport(clientApp, {
      requireAuth, storesOf: () => [store], currentStore: () => store,
      getDb: () => clientDb, save: async () => {},
      uid: (prefix = '') => `${prefix}${++clientSequence}`, nowISO, wrap,
      supportSecret: SUPPORT_SECRET,
    });
    clientServer = clientApp.listen(0, '127.0.0.1');
    await once(clientServer, 'listening');
    const response = await fetch(`http://127.0.0.1:${clientServer.address().port}/api/support/tickets`, {
      method: 'POST',
      headers: { Authorization: 'Bearer client', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category: 'bug', subject: 'Problème de synchronisation',
        description: 'Le signalement distant doit être transmis correctement.',
        diagnostics: { page: '/settings', online: true },
      }),
    });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.match(result.ticket.id, /^SUP-/);
    assert.equal(result.ticket.subject, 'Problème de synchronisation');
    assert.equal(clientDb.supportTickets.length, 0);
    assert.equal(hubDb.supportTickets.length, 1);
  } finally {
    await close(clientServer);
    await close(hubServer);
    restoreEnv();
  }
});
