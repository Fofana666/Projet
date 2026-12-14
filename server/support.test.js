import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-support-'));
process.env.GESTISTOCK_DATA_DIR = dataDir;
const { getDb, save } = await import('./store.js');
const support = await import('./support.js');
const auth = await import('./auth.js');

const owner = { id: 'owner-test', name: 'Propriétaire', role: 'owner', active: true, tokenVersion: 0 };
const base = Date.UTC(2026, 11, 14, 12, 0, 0);

beforeEach(() => {
  const db = getDb();
  db.users = [{ ...owner }];
  db.supportInvites = [];
  db.sessions = [];
  db.audit = [];
  save({ immediate: true });
});

after(async () => {
  await new Promise((resolve) => setTimeout(resolve, 160));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('support invitations are hashed, single-use and expire', () => {
  const { invite, code } = support.createSupportInvite({ ownerId: owner.id, minutes: 60, now: base });
  assert.match(code, /^gs_[A-Za-z0-9_-]{32}$/);
  assert.notEqual(invite.tokenHash, code);
  assert.match(invite.tokenHash, /^[a-f0-9]{64}$/);
  assert.equal(new Date(invite.expiresAt).getTime() - base, 24 * 3600000);
  assert.equal(support.publicSupportInvite(invite, base).status, 'waiting');
  assert.equal(support.publicSupportInvite(invite, base).scope, 'diagnostic');
  assert.equal(support.publicSupportInvite(invite, base).tokenHash, undefined);
  assert.equal(JSON.stringify(support.publicSupportInvite(invite, base)).includes(code), false);

  assert.equal(support.findWaitingSupportInvite('gs_wrong', base), null);
  assert.equal(support.findWaitingSupportInvite(code, base), invite);
  assert.equal(support.findWaitingSupportInvite(code, base + 24 * 3600000), null);
  assert.equal(support.redeemSupportInvite(code, 'session-1', base + 10 * 60000), invite);
  assert.equal(support.findWaitingSupportInvite(code, base + 10 * 60000), null);
  assert.equal(support.redeemSupportInvite(code, 'session-2', base + 11 * 60000), null);
  assert.equal(support.supportSessionActive(invite.id, 'session-1', base + 69 * 60000), invite);
  assert.equal(support.supportSessionActive(invite.id, 'session-1', base + 70 * 60000), null);
  assert.equal(support.supportInviteStatus(invite, base + 70 * 60000), 'expired');

  const late = support.createSupportInvite({ ownerId: owner.id, minutes: 30, now: base });
  support.redeemSupportInvite(late.code, 'session-late', base + 24 * 3600000 - 60000);
  assert.equal(support.supportSessionActive(late.invite.id, 'session-late', base + 24 * 3600000 + 60000), late.invite);
  assert.equal(support.supportSessionActive(late.invite.id, 'session-late', base + 24 * 3600000 + 29 * 60000), null);
});

test('support sessions are revoked or ended immediately and require an active owner', () => {
  const { invite, code } = support.createSupportInvite({ ownerId: owner.id, minutes: 30, now: base });
  support.redeemSupportInvite(code, 'session-1', base);
  assert.equal(support.supportSessionActive(invite.id, 'session-1', base + 1000), invite);
  support.revokeSupportInvite(invite.id, base + 2000);
  assert.equal(support.supportSessionActive(invite.id, 'session-1', base + 2001), null);
  assert.equal(support.supportInviteStatus(invite, base + 2001), 'revoked');

  const second = support.createSupportInvite({ ownerId: owner.id, minutes: 15, now: base });
  support.redeemSupportInvite(second.code, 'session-2', base);
  support.endSupportSession(second.invite.id, 'session-2', base + 1000);
  assert.equal(support.supportSessionActive(second.invite.id, 'session-2', base + 1001), null);
  assert.equal(support.supportInviteStatus(second.invite, base + 1001), 'ended');

  const third = support.createSupportInvite({ ownerId: owner.id, minutes: 15, now: base });
  support.revokeSupportInvite(third.invite.id, base + 1000);
  assert.equal(support.findWaitingSupportInvite(third.code, base + 1001), null);
  const fourth = support.createSupportInvite({ ownerId: owner.id, minutes: 15, now: base });
  getDb().users[0].active = false;
  assert.equal(support.findWaitingSupportInvite(fourth.code, base), null);
});

test('support tokens are signed, scoped and invalidated by revocation', () => {
  const { invite, code } = support.createSupportInvite({ ownerId: owner.id, minutes: 60, now: Date.now() });
  support.redeemSupportInvite(code, 'session-1');
  const user = support.supportUser(invite);
  const token = auth.issueToken(user, 0, {
    kind: 'support', inviteId: invite.id, sessionId: 'session-1', expiresAt: invite.sessionExpiresAt,
  });
  assert.equal(auth.readToken(token)?.role, 'developer');
  assert.equal(auth.can(user, 'support.view'), true);
  assert.equal(auth.can(user, 'reports.view'), false);
  assert.equal(auth.can(user, 'settings.manage'), false);
  assert.equal(auth.can(user, 'support.instance'), false);
  assert.equal(auth.can(user, '*'), false);
  support.revokeSupportInvite(invite.id);
  assert.equal(auth.readToken(token), null);
});

test('developer cannot be created as a permanent account and invalid durations are rejected', async () => {
  await assert.rejects(auth.createUserAsync({ name: 'Développeur', pin: '739264', role: 'developer' }), /invitation temporaire/);
  assert.throws(() => support.normalizeSupportMinutes(999), /Durée invalide/);
  assert.throws(() => support.normalizeSupportScope('owner'), /Périmètre invalide/);
  assert.equal(support.normalizeSupportMinutes('30'), 30);
  assert.equal(support.normalizeSupportScope(), 'diagnostic');
  const legacy = { id: 'legacy-dev', name: 'Développeur', role: 'developer', active: true, tokenVersion: 0 };
  getDb().users.push(legacy);
  assert.equal(auth.readToken(auth.issueToken(legacy)), null);
});

test('diagnostics omit secrets and business data and source URLs must be HTTPS', () => {
  const fake = {
    settings: { businessName: 'Boutique secrète', ownerPhone: '+22500000000', waToken: 'secret-token', autoBackupHours: 24 },
    audit: [
      { action: 'server_error', createdAt: new Date(base).toISOString(), label: 'erreur privée', reason: 'secret-detail' },
      { action: 'login_failed', createdAt: new Date(base).toISOString(), actorName: 'Nom privé' },
    ],
  };
  const result = support.buildSupportDiagnostics({
    db: fake, dataDir: '/var/data', backups: [{ file: 'private.json' }],
    auditIntegrity: { ok: true, checked: 2, detail: 'private-detail' },
    firewall: { active: 1, watched: 2, rows: [{ key: 'ip:192.168.1.1' }] }, now: base,
  });
  const json = JSON.stringify(result);
  assert.equal(result.audit.serverErrors24h, 1);
  assert.equal(result.audit.loginFailures24h, 1);
  assert.equal(result.backups.count, 1);
  assert.equal(result.dataDir, '/var/data');
  for (const secret of ['Boutique secrète', '+22500000000', 'secret-token', 'erreur privée', 'secret-detail', 'Nom privé', '192.168.1.1', 'private.json']) {
    assert.equal(json.includes(secret), false, secret);
  }
  assert.equal(support.safeSourceUrl('https://github.com/Fofana666/Projet'), 'https://github.com/Fofana666/Projet');
  assert.equal(support.safeSourceUrl('javascript:alert(1)'), '');
  assert.equal(support.safeSourceUrl('http://example.com'), '');
  assert.equal(support.safeSourceUrl('https://user:password@example.com'), '');
  assert.equal(support.safeSourceUrl('https://example.com/repo?token=secret#private'), 'https://example.com/repo');
});

test('instance scope is explicit, store-filtered and limited to safe fields', () => {
  const { invite } = support.createSupportInvite({ ownerId: owner.id, minutes: 30, scope: 'instance', now: base });
  assert.equal(invite.scope, 'instance');
  assert.equal(auth.can(support.supportUser(invite), 'support.instance'), true);
  assert.equal(auth.can({ role: 'owner' }, 'support.instance'), false);
  const fake = {
    meta: { currentStoreId: 's1' },
    stores: [{ id: 's1', name: 'Première', active: true }, { id: 's2', name: 'Seconde', active: true }],
    products: [{ id: 'p1', storeId: 's1', name: 'Produit privé', stock: 3, cost: 123, secret: 'hidden' }, { id: 'p2', storeId: 's2', name: 'Autre' }],
    sales: [{ id: 'v1', storeId: 's1', number: 'V1', total: 20, items: [{ name: 'Article', qty: 2, price: 10, secret: 'hidden' }], secret: 'hidden' }],
    clients: [{ id: 'c1', storeId: 's1', name: 'Client privé', phone: '0700000000', note: 'private note' }],
  };
  const overview = support.buildSupportInstance({ db: fake });
  assert.equal(overview.store.id, 's1');
  assert.deepEqual(overview.totals, { products: 1, sales: 1, clients: 1 });
  const products = support.buildSupportInstance({ db: fake, section: 'products', storeId: 's2' });
  assert.deepEqual(products.rows.map((row) => row.id), ['p2']);
  const sales = support.buildSupportInstance({ db: fake, section: 'sales', storeId: 's1' });
  assert.equal(sales.rows[0].items[0].name, 'Article');
  assert.equal(JSON.stringify(sales).includes('hidden'), false);
  const clients = support.buildSupportInstance({ db: fake, section: 'clients', storeId: 's1' });
  assert.equal(clients.rows[0].phone, '0700000000');
  assert.equal(JSON.stringify(clients).includes('private note'), false);
  assert.throws(() => support.buildSupportInstance({ db: fake, storeId: 'missing' }), /Boutique introuvable/);
});
