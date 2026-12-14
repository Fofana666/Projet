import crypto from 'node:crypto';
import { APP_VERSION } from '../public/js/version.js';
export { APP_VERSION };
import { getDb, uid, save } from './store.js';

export const SUPPORT_SESSION_MINUTES = [15, 30, 60, 120];
export const SUPPORT_SCOPES = ['diagnostic', 'instance'];
export const SUPPORT_INVITE_TTL_HOURS = 24;
export const DEFAULT_SOURCE_URL = 'https://github.com/Fofana666/Projet';

const CODE_PATTERN = /^gs_[A-Za-z0-9_-]{32}$/;
const hashCode = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');

function matches(code, storedHash) {
  if (typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)) return false;
  return crypto.timingSafeEqual(Buffer.from(hashCode(code), 'hex'), Buffer.from(storedHash, 'hex'));
}

function invites(db = getDb()) {
  db.supportInvites = Array.isArray(db.supportInvites) ? db.supportInvites : [];
  return db.supportInvites;
}

function ownerActive(invite) {
  return !!getDb().users.find((user) => user.id === invite.ownerId && user.role === 'owner' && user.active !== false);
}

export function normalizeSupportMinutes(value = 60) {
  const minutes = Number(value);
  if (!SUPPORT_SESSION_MINUTES.includes(minutes)) {
    const err = new Error('Durée invalide : choisissez 15, 30, 60 ou 120 minutes.');
    err.status = 400;
    throw err;
  }
  return minutes;
}

export function normalizeSupportScope(value = 'diagnostic') {
  if (!SUPPORT_SCOPES.includes(value)) {
    const err = new Error('Périmètre invalide : choisissez diagnostic ou instance.');
    err.status = 400;
    throw err;
  }
  return value;
}

export function createSupportInvite({ ownerId, minutes = 60, scope = 'diagnostic', now = Date.now() } = {}) {
  const db = getDb();
  if (!ownerId) throw new Error('Propriétaire requis pour créer une invitation');
  const sessionMinutes = normalizeSupportMinutes(minutes);
  const supportScope = normalizeSupportScope(scope);
  const code = `gs_${crypto.randomBytes(24).toString('base64url')}`;
  const invite = {
    id: uid('sup_'),
    ownerId,
    tokenHash: hashCode(code),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SUPPORT_INVITE_TTL_HOURS * 3600000).toISOString(),
    sessionMinutes,
    scope: supportScope,
    usedAt: null,
    sessionId: '',
    sessionExpiresAt: null,
    endedAt: null,
    revokedAt: null,
  };
  invites(db).unshift(invite);
  save();
  return { invite, code };
}

export function getSupportInvite(id) {
  return invites().find((invite) => invite.id === id) || null;
}

export function findWaitingSupportInvite(code, now = Date.now()) {
  if (typeof code !== 'string' || !CODE_PATTERN.test(code)) return null;
  return invites().find((invite) => matches(code, invite.tokenHash)
    && ownerActive(invite) && !invite.usedAt && !invite.revokedAt && !invite.endedAt
    && new Date(invite.expiresAt).getTime() > now) || null;
}

export function redeemSupportInvite(code, sessionId, now = Date.now()) {
  const invite = findWaitingSupportInvite(code, now);
  if (!invite || !sessionId) return null;
  invite.usedAt = new Date(now).toISOString();
  invite.sessionId = sessionId;
  invite.sessionExpiresAt = new Date(now + invite.sessionMinutes * 60000).toISOString();
  save();
  return invite;
}

export function supportSessionActive(inviteId, sessionId, now = Date.now()) {
  const invite = getSupportInvite(inviteId);
  if (!invite || !sessionId || invite.sessionId !== sessionId || !invite.usedAt
    || invite.revokedAt || invite.endedAt || !ownerActive(invite)) return null;
  if (new Date(invite.sessionExpiresAt).getTime() <= now) return null;
  return invite;
}

export function revokeSupportInvite(id, now = Date.now()) {
  const invite = getSupportInvite(id);
  if (!invite) return null;
  if (!invite.revokedAt) invite.revokedAt = new Date(now).toISOString();
  save();
  return invite;
}

export function endSupportSession(inviteId, sessionId, now = Date.now()) {
  const invite = supportSessionActive(inviteId, sessionId, now);
  if (!invite) return null;
  invite.endedAt = new Date(now).toISOString();
  save();
  return invite;
}

export function supportInviteStatus(invite, now = Date.now()) {
  if (invite.revokedAt) return 'revoked';
  if (invite.endedAt) return 'ended';
  if (invite.usedAt) return new Date(invite.sessionExpiresAt).getTime() > now ? 'active' : 'expired';
  return new Date(invite.expiresAt).getTime() > now ? 'waiting' : 'expired';
}

export function publicSupportInvite(invite, now = Date.now()) {
  if (!invite) return null;
  return {
    id: invite.id,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    sessionMinutes: invite.sessionMinutes,
    scope: invite.scope || 'diagnostic',
    usedAt: invite.usedAt,
    sessionExpiresAt: invite.sessionExpiresAt,
    endedAt: invite.endedAt,
    revokedAt: invite.revokedAt,
    status: supportInviteStatus(invite, now),
  };
}

export function listSupportInvites(now = Date.now()) {
  return invites().map((invite) => publicSupportInvite(invite, now));
}

export function supportUser(invite) {
  return {
    id: `dev_${invite.id}`,
    name: 'Développeur (support)',
    role: 'developer',
    active: true,
    storeIds: [],
    activeStoreId: '',
    support: true,
    supportInviteId: invite.id,
    supportExpiresAt: invite.sessionExpiresAt,
    supportScope: invite.scope || 'diagnostic',
  };
}

export function safeSourceUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    url.search = '';
    url.hash = '';
    return url.href;
  } catch { return ''; }
}

export function sourceUrl() {
  return safeSourceUrl(process.env.GESTISTOCK_SOURCE_URL || DEFAULT_SOURCE_URL);
}

export function publicSupportInfo() {
  return {
    app: 'GestiStock',
    version: APP_VERSION,
    runtime: globalThis.__GESTISTOCK_CLOUDFLARE_RUNTIME?.mode === 'cloudflare' ? 'cloudflare' : 'node',
    sourceUrl: sourceUrl(),
  };
}

export function buildSupportInstance({ db = getDb(), section = 'overview', storeId = '', limit = 50 } = {}) {
  const stores = (db.stores || []).filter((store) => store.active !== false).map((store) => ({ id: store.id, name: store.name }));
  const defaultStore = stores.find((store) => store.id === db.meta?.currentStoreId) || stores[0];
  const selected = stores.find((store) => store.id === storeId) || defaultStore;
  if (storeId && !stores.some((store) => store.id === storeId)) {
    const err = new Error('Boutique introuvable dans cette instance');
    err.status = 404;
    throw err;
  }
  const inStore = (row) => row.storeId ? row.storeId === selected?.id : !selected || selected.id === defaultStore?.id;
  const products = (db.products || []).filter(inStore);
  const sales = (db.sales || []).filter(inStore);
  const clients = (db.clients || []).filter(inStore);
  const max = Math.min(100, Math.max(1, Number(limit) || 50));
  const result = { section, stores, store: selected || null, totals: { products: products.length, sales: sales.length, clients: clients.length }, rows: [] };
  if (section === 'products') {
    result.rows = products.slice(0, max).map((p) => ({ id: p.id, name: p.name, sku: p.sku || '', barcode: p.barcode || '', stock: Number(p.stock || 0), price: Number(p.price || 0), active: p.active !== false }));
  } else if (section === 'sales') {
    result.rows = sales.slice(0, max).map((s) => ({
      id: s.id, number: s.number || '', createdAt: s.createdAt || null, total: Number(s.total || 0), paid: Number(s.paid || 0),
      paymentMethod: s.paymentMethod || '', cashierName: s.cashierName || '', clientName: s.clientName || '', cancelled: !!s.cancelled,
      items: (s.items || []).slice(0, 30).map((i) => ({ name: i.name || i.productName || '', qty: Number(i.qty || 0), price: Number(i.price || 0) })),
    }));
  } else if (section === 'clients') {
    result.rows = clients.slice(0, max).map((c) => ({ id: c.id, name: c.name, phone: c.phone || '' }));
  } else if (section !== 'overview') {
    const err = new Error('Section invalide');
    err.status = 400;
    throw err;
  }
  return result;
}

export function buildSupportDiagnostics({
  db = getDb(), dataDir = '', backups = [], auditIntegrity = null, firewall = null, now = Date.now(),
} = {}) {
  const since = now - 24 * 3600000;
  const recent = (db.audit || []).filter((entry) => new Date(entry.createdAt).getTime() >= since);
  const runtime = globalThis.__GESTISTOCK_CLOUDFLARE_RUNTIME?.mode === 'cloudflare' ? 'cloudflare' : 'node';
  return {
    app: 'GestiStock',
    version: APP_VERSION,
    runtime,
    nodeVersion: runtime === 'node' && typeof process !== 'undefined' ? process.versions?.node || '' : '',
    storage: runtime === 'cloudflare' ? 'Cloudflare D1' : 'Fichier JSON',
    dataDir: dataDir || '',
    sourceUrl: sourceUrl(),
    backups: {
      count: Array.isArray(backups) ? backups.length : 0,
      lastAt: db.settings?.lastBackupAt || null,
      automaticHours: Number(db.settings?.autoBackupHours || 0),
    },
    audit: {
      integrity: auditIntegrity ? !!auditIntegrity.ok : null,
      checked: Number(auditIntegrity?.checked || 0),
      serverErrors24h: recent.filter((entry) => entry.action === 'server_error').length,
      loginFailures24h: recent.filter((entry) => entry.action === 'login_failed' || entry.action === 'login_failed_named').length,
    },
    firewall: {
      blocked: Number(firewall?.active || 0),
      watched: Number(firewall?.watched || 0),
    },
    generatedAt: new Date(now).toISOString(),
  };
}
