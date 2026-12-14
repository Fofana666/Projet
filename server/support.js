import crypto from 'node:crypto';

export const SUPPORT_STATUSES = Object.freeze({
  open: 'Nouveau',
  in_progress: 'En cours',
  waiting_customer: 'En attente du client',
  resolved: 'Résolu',
  closed: 'Fermé',
});

export const SUPPORT_CATEGORIES = Object.freeze({
  bug: 'Erreur / bug',
  access: 'Connexion / accès',
  sales: 'Caisse / ventes',
  stock: 'Produits / stock',
  data: 'Données / sauvegarde',
  other: 'Autre',
});

export const SUPPORT_PRIORITIES = Object.freeze(['low', 'normal', 'high', 'urgent']);

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const SUPPORT_SECRET_MIN_BYTES = 32;
const SENSITIVE_VALUE = /\b(Bearer)\s+[A-Za-z0-9._~+\/-]{8,}=*/gi;
const LABELED_SECRET = /\b(mot de passe|password|code pin|pin|secret|token|api[ _-]?key|clé api)\b\s*(?:[:=]\s*|\s+)(["']?)[A-Za-z0-9._~+\/-]{4,}\2/gi;
const JWT_LIKE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

function scrub(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(SENSITIVE_VALUE, '$1 [masqué]')
    .replace(LABELED_SECRET, '$1 : [masqué]')
    .replace(JWT_LIKE, '[jeton masqué]');
}

export function sanitizeSupportText(value, maxLength = 2000) {
  const max = Math.max(1, Math.min(4000, Number(maxLength) || 2000));
  return scrub(value).trim().slice(0, max);
}

function safePath(value) {
  const raw = String(value || '').slice(0, 300);
  let pathname = raw;
  try {
    pathname = new URL(raw, 'https://gestistock.invalid').pathname;
  } catch {
    pathname = raw.split(/[?#]/, 1)[0];
  }
  if (!pathname.startsWith('/') || pathname.startsWith('//')) return '/';
  return pathname.replace(/[^A-Za-z0-9/_-]/g, '').slice(0, 120) || '/';
}

export function sanitizeSupportDiagnostics(source) {
  const input = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  const text = (key, max) => sanitizeSupportText(input[key], max);
  const clean = {
    appVersion: text('appVersion', 32),
    page: safePath(input.page),
    browser: text('browser', 80),
    platform: text('platform', 32),
    language: text('language', 32),
    timeZone: text('timeZone', 64),
  };
  if (typeof input.online === 'boolean') clean.online = input.online;
  if (typeof input.serviceWorker === 'boolean') clean.serviceWorker = input.serviceWorker;
  return clean;
}

function safeEqualText(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function hmac(secret, value) {
  return crypto.createHmac('sha256', String(secret)).update(String(value)).digest('base64url');
}

export function createSupportAdminToken(secret, now = Date.now()) {
  if (Buffer.byteLength(String(secret || ''), 'utf8') < SUPPORT_SECRET_MIN_BYTES) {
    throw new Error('Le secret du portail support doit contenir au moins 32 octets.');
  }
  const payload = Buffer.from(JSON.stringify({
    scope: 'gestistock-support-admin',
    iat: now,
    exp: now + TOKEN_TTL_MS,
    nonce: crypto.randomBytes(16).toString('base64url'),
  })).toString('base64url');
  return `${payload}.${hmac(secret, payload)}`;
}

export function verifySupportAdminToken(token, secret, now = Date.now()) {
  if (!secret || Buffer.byteLength(String(secret), 'utf8') < SUPPORT_SECRET_MIN_BYTES) return false;
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || parts[0].length > 1024 || parts[1].length > 128) return false;
  const expected = hmac(secret, parts[0]);
  if (!safeEqualText(parts[1], expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    return payload.scope === 'gestistock-support-admin'
      && Number.isFinite(payload.iat)
      && Number.isFinite(payload.exp)
      && payload.iat <= now + 60_000
      && payload.exp > now
      && payload.exp - payload.iat <= TOKEN_TTL_MS;
  } catch {
    return false;
  }
}

function hashTenantToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function validTenantToken(db, token) {
  const tokenHash = hashTenantToken(token);
  return (db.supportTenants || []).find((tenant) => tenant.active !== false
    && safeEqualText(tenant.tokenHash, tokenHash)) || null;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function publicTicket(ticket) {
  return {
    id: ticket.id,
    subject: ticket.subject,
    category: ticket.category,
    status: ticket.status,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    messages: (ticket.messages || []).filter((message) => message.visibility === 'customer')
      .map(({ id, authorType, authorName, body, createdAt }) => ({ id, authorType, authorName, body, createdAt })),
  };
}

function adminTicket(ticket) {
  return {
    id: ticket.id,
    tenantId: ticket.tenantId,
    tenantName: ticket.tenantName,
    storeId: ticket.storeId,
    storeName: ticket.storeName,
    reporterName: ticket.reporterName,
    reporterRole: ticket.reporterRole,
    subject: ticket.subject,
    category: ticket.category,
    status: ticket.status,
    priority: ticket.priority,
    description: ticket.description,
    diagnostics: ticket.diagnostics || {},
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    messages: (ticket.messages || []).map((message) => ({ ...message })),
    internalNotes: (ticket.internalNotes || []).map((note) => ({ ...note })),
    statusHistory: (ticket.statusHistory || []).map((event) => ({ ...event })),
  };
}

function normalizeStatus(value) {
  const status = String(value || '');
  return Object.hasOwn(SUPPORT_STATUSES, status) ? status : null;
}

function normalizePriority(value) {
  const priority = String(value || '');
  return SUPPORT_PRIORITIES.includes(priority) ? priority : null;
}

function newMessage({ uid, nowISO, authorType, authorName, body, visibility = 'customer' }) {
  return {
    id: uid('msg_'),
    authorType,
    authorName: sanitizeSupportText(authorName, 80),
    body: sanitizeSupportText(body, 2000),
    visibility,
    createdAt: nowISO(),
  };
}

function allowedStoreIds(storesOf, user) {
  return new Set((storesOf(user) || []).map((store) => String(store.id)));
}

function findTicket(db, id) {
  return (db.supportTickets || []).find((ticket) => ticket.id === id) || null;
}

function reporterKey(tenantId, reporterId) {
  return crypto.createHash('sha256').update(`${tenantId}:${reporterId}`).digest('hex');
}

function supportAdminMiddleware(getSecret) {
  return (req, res, next) => {
    const secret = getSecret();
    const token = req.get('x-gestistock-support-token') || '';
    if (!verifySupportAdminToken(token, secret)) {
      return res.status(401).json({ error: 'Session du support expirée ou invalide.' });
    }
    req.supportAdmin = true;
    next();
  };
}

function remoteHubConfig() {
  const rawUrl = String(process.env.GESTISTOCK_SUPPORT_HUB_URL || '').trim();
  const tenantToken = String(process.env.GESTISTOCK_SUPPORT_TENANT_TOKEN || '').trim();
  if (!rawUrl && !tenantToken) return null;
  if (!rawUrl || !tenantToken) {
    throw httpError(503, 'Le transfert centralisé du support n’est pas complètement configuré.');
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw httpError(503, 'L’adresse du centre de support est invalide.');
  }
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw httpError(503, 'Le centre de support doit utiliser HTTPS.');
  }
  return { origin: url.origin, tenantToken };
}

async function callSupportHub(config, pathname, { method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(new URL(pathname, `${config.origin}/`), {
      method,
      headers: {
        Accept: 'application/json',
        'X-GestiStock-Tenant-Token': config.tenantToken,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw httpError(response.status >= 500 ? 503 : response.status,
        sanitizeSupportText(data.error || 'Le centre de support a refusé la requête.', 180));
    }
    return data;
  } catch (error) {
    if (error.status) throw error;
    throw httpError(503, 'Le centre de support est momentanément injoignable. Réessayez plus tard.');
  } finally {
    clearTimeout(timeout);
  }
}

function limitedText(value, { field, min = 1, max = 2000 } = {}) {
  const text = sanitizeSupportText(value, max);
  if (text.length < min) throw httpError(400, `${field} est obligatoire.`);
  return text;
}

function updateStatus(ticket, status, nowISO, source) {
  const next = normalizeStatus(status);
  if (!next) throw httpError(400, 'Statut de ticket invalide.');
  if (ticket.status === next) return false;
  ticket.statusHistory = ticket.statusHistory || [];
  ticket.statusHistory.push({ from: ticket.status, to: next, source, at: nowISO() });
  ticket.status = next;
  return true;
}

function makeTicket({ uid, nowISO, tenantId, tenantName, storeId = '', storeName, reporterName, reporterRole, reporterKey: key, input }) {
  const subject = limitedText(input.subject, { field: 'Le sujet', min: 4, max: 120 });
  const description = limitedText(input.description, { field: 'La description', min: 10, max: 3000 });
  const category = Object.hasOwn(SUPPORT_CATEGORIES, String(input.category || ''))
    ? String(input.category) : 'other';
  const createdAt = nowISO();
  return {
    id: uid('SUP-'),
    tenantId,
    tenantName: sanitizeSupportText(tenantName, 100),
    storeId: sanitizeSupportText(storeId, 100),
    storeName: sanitizeSupportText(storeName, 100),
    reporterKey: key,
    reporterName: sanitizeSupportText(reporterName, 80),
    reporterRole: sanitizeSupportText(reporterRole, 40),
    subject,
    description,
    category,
    diagnostics: sanitizeSupportDiagnostics(input.diagnostics),
    status: 'open',
    priority: 'normal',
    messages: [newMessage({
      uid, nowISO, authorType: 'customer', authorName: reporterName, body: description,
    })],
    internalNotes: [],
    statusHistory: [{ from: null, to: 'open', source: 'customer', at: createdAt }],
    createdAt,
    updatedAt: createdAt,
  };
}

function makeRateLimiter({ limit, windowMs }) {
  const attempts = new Map();
  return (key) => {
    const now = Date.now();
    const record = attempts.get(key) || { count: 0, start: now };
    if (now - record.start >= windowMs) {
      record.count = 0;
      record.start = now;
    }
    record.count += 1;
    attempts.set(key, record);
    return record.count <= limit;
  };
}

export function mountSupport(app, {
  requireAuth, storesOf, currentStore, getDb, save, uid, nowISO, wrap,
  supportSecret = () => process.env.GESTISTOCK_SUPPORT_SECRET || '',
}) {
  const getConfiguredSecret = typeof supportSecret === 'function' ? supportSecret : () => supportSecret;
  const loginAllowed = makeRateLimiter({ limit: 8, windowMs: 15 * 60 * 1000 });
  const ticketAllowed = makeRateLimiter({ limit: 6, windowMs: 60 * 60 * 1000 });
  const supportAdmin = supportAdminMiddleware(getConfiguredSecret);
  const ensureTables = () => {
    const db = getDb();
    if (!Array.isArray(db.supportTickets)) db.supportTickets = [];
    if (!Array.isArray(db.supportTenants)) db.supportTenants = [];
    return db;
  };

  app.post('/api/support/admin/session', (req, res) => {
    const secret = String(getConfiguredSecret() || '');
    if (Buffer.byteLength(secret, 'utf8') < SUPPORT_SECRET_MIN_BYTES) {
      return res.status(503).json({ error: 'Le portail support n’est pas configuré. Ajoutez GESTISTOCK_SUPPORT_SECRET dans Render.' });
    }
    const key = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 80);
    if (!loginAllowed(key)) return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans 15 minutes.' });
    const supplied = typeof req.body?.secret === 'string' ? req.body.secret : '';
    if (Buffer.byteLength(supplied, 'utf8') > 512 || !safeEqualText(supplied, secret)) {
      return res.status(401).json({ error: 'Secret support incorrect.' });
    }
    res.json({ token: createSupportAdminToken(secret), expiresIn: TOKEN_TTL_MS });
  });

  app.post('/api/support/tickets', requireAuth, wrap(async (req, res) => {
    const store = currentStore(req.user);
    if (!store?.id) throw httpError(400, 'Aucune boutique active pour ce compte.');
    if (!ticketAllowed(`customer:${req.user.id}`)) {
      throw httpError(429, 'Trop de signalements récents. Réessayez plus tard.');
    }
    const input = {
      subject: req.body?.subject,
      description: req.body?.description,
      category: req.body?.category,
      diagnostics: req.body?.diagnostics,
    };
    const remote = remoteHubConfig();
    if (remote) {
      const result = await callSupportHub(remote, '/api/support/ingest/tickets', {
        method: 'POST',
        body: {
          reporterId: req.user.id,
          reporterName: req.user.name,
          reporterRole: req.user.role,
          storeId: store.id,
          storeName: store.name,
          ...input,
        },
      });
      return res.status(201).json({ ticket: result.ticket });
    }

    const db = ensureTables();
    const tenantId = String(db.meta?.tenantId || 'local');
    const ticket = makeTicket({
      uid, nowISO, tenantId, tenantName: db.settings.businessName || store.name,
      storeId: store.id, storeName: store.name, reporterName: req.user.name, reporterRole: req.user.role,
      reporterKey: reporterKey(tenantId, req.user.id), input,
    });
    db.supportTickets.unshift(ticket);
    await save({ immediate: true });
    res.status(201).json({ ticket: publicTicket(ticket) });
  }));

  app.get('/api/support/tickets', requireAuth, wrap(async (req, res) => {
    const remote = remoteHubConfig();
    if (remote) {
      const path = `/api/support/ingest/tickets?reporterId=${encodeURIComponent(req.user.id)}`;
      return res.json(await callSupportHub(remote, path));
    }
    const db = ensureTables();
    const visibleStores = allowedStoreIds(storesOf, req.user);
    const tenantId = String(db.meta?.tenantId || 'local');
    const key = reporterKey(tenantId, req.user.id);
    const tickets = db.supportTickets
      .filter((ticket) => ticket.reporterKey === key && visibleStores.has(String(ticket.storeId)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 50)
      .map(publicTicket);
    res.json({ tickets });
  }));

  app.get('/api/support/tickets/:id', requireAuth, wrap(async (req, res) => {
    const remote = remoteHubConfig();
    if (remote) {
      const path = `/api/support/ingest/tickets/${encodeURIComponent(req.params.id)}?reporterId=${encodeURIComponent(req.user.id)}`;
      return res.json(await callSupportHub(remote, path));
    }
    const db = ensureTables();
    const ticket = findTicket(db, req.params.id);
    const tenantId = String(db.meta?.tenantId || 'local');
    const key = reporterKey(tenantId, req.user.id);
    const visibleStores = allowedStoreIds(storesOf, req.user);
    if (!ticket || ticket.reporterKey !== key || !visibleStores.has(String(ticket.storeId))) {
      throw httpError(404, 'Ticket introuvable.');
    }
    res.json({ ticket: publicTicket(ticket) });
  }));

  app.post('/api/support/tickets/:id/messages', requireAuth, wrap(async (req, res) => {
    const body = limitedText(req.body?.message, { field: 'Le message', min: 2, max: 1500 });
    const remote = remoteHubConfig();
    if (remote) {
      return res.json(await callSupportHub(remote,
        `/api/support/ingest/tickets/${encodeURIComponent(req.params.id)}/messages`, {
          method: 'POST', body: { reporterId: req.user.id, message: body },
        }));
    }
    const db = ensureTables();
    const ticket = findTicket(db, req.params.id);
    const tenantId = String(db.meta?.tenantId || 'local');
    const key = reporterKey(tenantId, req.user.id);
    const visibleStores = allowedStoreIds(storesOf, req.user);
    if (!ticket || ticket.reporterKey !== key || !visibleStores.has(String(ticket.storeId))) {
      throw httpError(404, 'Ticket introuvable.');
    }
    ticket.messages.push(newMessage({ uid, nowISO, authorType: 'customer', authorName: req.user.name, body }));
    updateStatus(ticket, 'open', nowISO, 'customer');
    ticket.updatedAt = nowISO();
    await save({ immediate: true });
    res.json({ ticket: publicTicket(ticket) });
  }));

  /* Endpoints de transfert inter-instances : le jeton est propre à chaque
     entreprise et ne permet jamais d’accéder aux ventes ou aux comptes. */
  const authenticateTenant = (req, res, next) => {
    const db = ensureTables();
    const supplied = String(req.get('x-gestistock-tenant-token') || '');
    if (!supplied || supplied.length > 256) return res.status(401).json({ error: 'Instance cliente non autorisée.' });
    const tenant = validTenantToken(db, supplied);
    if (!tenant) return res.status(401).json({ error: 'Instance cliente non autorisée.' });
    const lastSeen = Date.parse(tenant.lastSeenAt || '');
    if (!Number.isFinite(lastSeen) || Date.now() - lastSeen > 5 * 60 * 1000) {
      tenant.lastSeenAt = nowISO();
      save();
    }
    req.supportTenant = tenant;
    next();
  };

  app.post('/api/support/ingest/tickets', authenticateTenant, wrap(async (req, res) => {
    const db = ensureTables();
    const tenant = req.supportTenant;
    const reporterId = sanitizeSupportText(req.body?.reporterId, 100);
    if (!reporterId) throw httpError(400, 'Identifiant de demandeur manquant.');
    const ticket = makeTicket({
      uid, nowISO, tenantId: tenant.id, tenantName: tenant.name,
      storeId: req.body?.storeId, storeName: req.body?.storeName, reporterName: req.body?.reporterName,
      reporterRole: req.body?.reporterRole,
      reporterKey: reporterKey(tenant.id, reporterId),
      input: req.body || {},
    });
    db.supportTickets.unshift(ticket);
    await save({ immediate: true });
    res.status(201).json({ ticket: publicTicket(ticket) });
  }));

  app.get('/api/support/ingest/tickets', authenticateTenant, wrap((req, res) => {
    const db = ensureTables();
    const reporterId = sanitizeSupportText(req.query?.reporterId, 100);
    if (!reporterId) throw httpError(400, 'Identifiant de demandeur manquant.');
    const key = reporterKey(req.supportTenant.id, reporterId);
    const tickets = db.supportTickets
      .filter((ticket) => ticket.tenantId === req.supportTenant.id && ticket.reporterKey === key)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 50)
      .map(publicTicket);
    res.json({ tickets });
  }));

  app.get('/api/support/ingest/tickets/:id', authenticateTenant, wrap((req, res) => {
    const db = ensureTables();
    const reporterId = sanitizeSupportText(req.query?.reporterId, 100);
    const ticket = findTicket(db, req.params.id);
    const key = reporterId ? reporterKey(req.supportTenant.id, reporterId) : '';
    if (!ticket || ticket.tenantId !== req.supportTenant.id || ticket.reporterKey !== key) {
      throw httpError(404, 'Ticket introuvable.');
    }
    res.json({ ticket: publicTicket(ticket) });
  }));

  app.post('/api/support/ingest/tickets/:id/messages', authenticateTenant, wrap(async (req, res) => {
    const db = ensureTables();
    const reporterId = sanitizeSupportText(req.body?.reporterId, 100);
    const ticket = findTicket(db, req.params.id);
    const key = reporterId ? reporterKey(req.supportTenant.id, reporterId) : '';
    if (!ticket || ticket.tenantId !== req.supportTenant.id || ticket.reporterKey !== key) {
      throw httpError(404, 'Ticket introuvable.');
    }
    const body = limitedText(req.body?.message, { field: 'Le message', min: 2, max: 1500 });
    ticket.messages.push(newMessage({
      uid, nowISO, authorType: 'customer', authorName: ticket.reporterName, body,
    }));
    updateStatus(ticket, 'open', nowISO, 'customer');
    ticket.updatedAt = nowISO();
    await save({ immediate: true });
    res.json({ ticket: publicTicket(ticket) });
  }));

  app.get('/api/support/admin/tenants', supportAdmin, wrap((req, res) => {
    const db = ensureTables();
    res.json({ tenants: db.supportTenants.map(({ id, name, active, createdAt, lastSeenAt }) => ({
      id, name, active: active !== false, createdAt, lastSeenAt: lastSeenAt || null,
    })) });
  }));

  app.post('/api/support/admin/tenants', supportAdmin, wrap(async (req, res) => {
    const db = ensureTables();
    const name = limitedText(req.body?.name, { field: 'Le nom de l’entreprise', min: 2, max: 100 });
    if (db.supportTenants.some((tenant) => tenant.name.toLowerCase() === name.toLowerCase() && tenant.active !== false)) {
      throw httpError(409, 'Une entreprise porte déjà ce nom dans le centre de support.');
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const tenant = {
      id: uid('ten_'), name, tokenHash: hashTenantToken(token), active: true, createdAt: nowISO(),
    };
    db.supportTenants.push(tenant);
    await save({ immediate: true });
    res.status(201).json({ tenant: { id: tenant.id, name: tenant.name, active: true, createdAt: tenant.createdAt }, token });
  }));

  app.post('/api/support/admin/tenants/:id/rotate-token', supportAdmin, wrap(async (req, res) => {
    const db = ensureTables();
    const tenant = db.supportTenants.find((item) => item.id === req.params.id && item.active !== false);
    if (!tenant) throw httpError(404, 'Entreprise introuvable.');
    const token = crypto.randomBytes(32).toString('base64url');
    tenant.tokenHash = hashTenantToken(token);
    await save({ immediate: true });
    res.json({ token });
  }));

  app.patch('/api/support/admin/tenants/:id', supportAdmin, wrap(async (req, res) => {
    const db = ensureTables();
    const tenant = db.supportTenants.find((item) => item.id === req.params.id);
    if (!tenant) throw httpError(404, 'Entreprise introuvable.');
    if (typeof req.body?.active !== 'boolean') throw httpError(400, 'État d’entreprise invalide.');
    tenant.active = req.body.active;
    if (!tenant.active) tenant.tokenHash = '';
    await save({ immediate: true });
    res.json({ tenant: { id: tenant.id, name: tenant.name, active: tenant.active } });
  }));

  app.get('/api/support/admin/tickets', supportAdmin, wrap((req, res) => {
    const db = ensureTables();
    const status = req.query?.status && req.query.status !== 'all' ? normalizeStatus(req.query.status) : null;
    if (req.query?.status && req.query.status !== 'all' && !status) throw httpError(400, 'Filtre de statut invalide.');
    const tenantId = sanitizeSupportText(req.query?.tenantId, 100);
    const query = sanitizeSupportText(req.query?.q, 100).toLocaleLowerCase('fr');
    const tickets = db.supportTickets
      .filter((ticket) => (!status || ticket.status === status) && (!tenantId || ticket.tenantId === tenantId))
      .filter((ticket) => !query || [ticket.id, ticket.subject, ticket.description, ticket.tenantName,
        ticket.storeName, ticket.reporterName].some((value) => String(value || '').toLocaleLowerCase('fr').includes(query)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 200)
      .map(adminTicket);
    res.json({ tickets, counts: Object.fromEntries(Object.keys(SUPPORT_STATUSES).map((key) => [
      key, db.supportTickets.filter((ticket) => ticket.status === key).length,
    ])) });
  }));

  app.get('/api/support/admin/tickets/:id', supportAdmin, wrap((req, res) => {
    const ticket = findTicket(ensureTables(), req.params.id);
    if (!ticket) throw httpError(404, 'Ticket introuvable.');
    res.json({ ticket: adminTicket(ticket) });
  }));

  app.patch('/api/support/admin/tickets/:id', supportAdmin, wrap(async (req, res) => {
    const ticket = findTicket(ensureTables(), req.params.id);
    if (!ticket) throw httpError(404, 'Ticket introuvable.');
    const input = req.body || {};
    let changed = false;
    if (input.status !== undefined) changed = updateStatus(ticket, input.status, nowISO, 'support') || changed;
    if (input.priority !== undefined) {
      const priority = normalizePriority(input.priority);
      if (!priority) throw httpError(400, 'Priorité de ticket invalide.');
      if (ticket.priority !== priority) { ticket.priority = priority; changed = true; }
    }
    if (input.reply !== undefined) {
      const reply = limitedText(input.reply, { field: 'La réponse publique', min: 2, max: 2000 });
      ticket.messages.push(newMessage({ uid, nowISO, authorType: 'support', authorName: 'Équipe GestiStock', body: reply }));
      changed = true;
    }
    if (input.internalNote !== undefined) {
      const note = limitedText(input.internalNote, { field: 'La note interne', min: 2, max: 2000 });
      ticket.internalNotes = ticket.internalNotes || [];
      ticket.internalNotes.push({ id: uid('note_'), body: note, createdAt: nowISO() });
      changed = true;
    }
    if (!changed) throw httpError(400, 'Aucune modification à enregistrer.');
    ticket.updatedAt = nowISO();
    await save({ immediate: true });
    res.json({ ticket: adminTicket(ticket) });
  }));
}
