import express from 'express';
import path from 'node:path';
import {
  getDb, save, uid, nowISO, defaultSettings, backupNow, listBackups,
  restoreBackup, dataDir, ROOT,
} from './store.js';
import {
  hashPin, verifyPin, issueToken, readToken, can, createUser, publicUser, ROLES,
} from './auth.js';
import { addClient, notify, onlineCount, NOTIF_TYPES } from './events.js';
import {
  productById, addMovement, setStock, stockState, saleTotals, money,
  computeStockValue, alertProducts, sameDay, startOfDay, thresholdOf,
} from './logic.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '8mb' }));

/* ------------------------------------------------------------------ */
/*  Utilitaires API                                                    */
/* ------------------------------------------------------------------ */
class ApiError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
const fail = (status, message, extra) => { throw new ApiError(status, message, extra); };

function wrap(handler) {
  return (req, res, next) => {
    try {
      handler(req, res, next);
    } catch (err) {
      if (err instanceof ApiError) {
        return res.status(err.status).json({ error: err.message, ...err.extra });
      }
      console.error('Erreur API :', err);
      res.status(500).json({ error: 'Erreur interne du serveur' });
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Authentification                                                   */
/* ------------------------------------------------------------------ */
function authOptional(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.query.token || '');
  const data = readToken(token);
  if (!data) return null;
  const user = getDb().users.find((u) => u.id === data.sub);
  if (!user || user.active === false) return null;
  return user;
}

function requireAuth(req, res, next) {
  const user = authOptional(req);
  if (!user) return res.status(401).json({ error: 'Session expirée, reconnectez-vous' });
  req.user = user;
  next();
}

function requirePerm(perm) {
  return (req, res, next) => {
    if (!can(req.user, perm)) {
      return res.status(403).json({ error: 'Action non autorisée pour votre rôle' });
    }
    next();
  };
}

const userLabel = (u) => (u ? u.name : 'Système');

/* Limitation simple des tentatives de connexion */
const attempts = new Map();
function throttle(key) {
  const now = Date.now();
  const rec = attempts.get(key) || { count: 0, first: now };
  if (now - rec.first > 5 * 60 * 1000) {
    rec.count = 0;
    rec.first = now;
  }
  rec.count += 1;
  attempts.set(key, rec);
  if (rec.count > 12) fail(429, 'Trop de tentatives. Patientez quelques minutes.');
}

/* ------------------------------------------------------------------ */
/*  Santé & configuration initiale                                     */
/* ------------------------------------------------------------------ */
app.get('/api/health', (req, res) => {
  res.json({ ok: true, app: 'GestiStock', time: nowISO(), online: onlineCount() });
});

app.get('/api/setup/status', wrap((req, res) => {
  const db = getDb();
  res.json({
    needsSetup: db.users.length === 0,
    businessName: db.settings.businessName,
    currency: db.settings.currency,
    version: 1,
  });
}));

app.post('/api/setup', wrap((req, res) => {
  const db = getDb();
  if (db.users.length > 0) fail(400, 'L’application est déjà configurée');
  const { businessName, ownerName, pin, address, phone, currency } = req.body || {};
  const settings = db.settings;
  if (businessName) settings.businessName = String(businessName).trim();
  if (address) settings.address = String(address).trim();
  if (phone) settings.phone = String(phone).trim();
  if (currency) settings.currency = String(currency).trim().toUpperCase().slice(0, 6);
  const owner = createUser({
    name: ownerName || 'Propriétaire',
    pin: pin || '1234',
    role: 'owner',
    phone,
  });
  db.settings.ownerName = owner.name;
  db.categories = [
    { id: uid('cat_'), name: 'Alimentation', color: '#f59e0b', createdAt: nowISO() },
    { id: uid('cat_'), name: 'Boissons', color: '#3b82f6', createdAt: nowISO() },
    { id: uid('cat_'), name: 'Hygiène', color: '#10b981', createdAt: nowISO() },
    { id: uid('cat_'), name: 'Divers', color: '#8b5cf6', createdAt: nowISO() },
  ];
  save({ immediate: true });
  notify({
    type: 'info',
    title: 'Bienvenue sur GestiStock',
    message: `Le commerce « ${settings.businessName} » est prêt. Créez vos produits et votre premier caissier.`,
    severity: 'success',
  });
  const token = issueToken(owner);
  res.status(201).json({ token, user: publicUser(owner) });
}));

/* Liste publique minimale (nom + rôle) pour l'écran de connexion.
   Aucun code PIN, aucun identifiant sensible n'est exposé. */
app.get('/api/auth/users-public', wrap((req, res) => {
  const db = getDb();
  if (!db.users.length) return res.json({ users: [] });
  res.json({
    users: db.users
      .filter((u) => u.active !== false)
      .map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role,
        roleLabel: ROLES[u.role]?.label || u.role,
      })),
  });
}));

app.post('/api/auth/login', wrap((req, res) => {
  const db = getDb();
  const { name, pin } = req.body || {};
  if (!name || !pin) fail(400, 'Nom et code PIN requis');
  throttle(`${req.ip}:${String(name).toLowerCase()}`);
  const user = db.users.find(
    (u) => u.name.toLowerCase() === String(name).trim().toLowerCase(),
  );
  if (!user || user.active === false || !verifyPin(pin, user.pinHash)) {
    fail(401, 'Nom ou code PIN incorrect');
  }
  user.lastLoginAt = nowISO();
  save();
  if (db.settings.notifyOnLogin && user.role !== 'owner') {
    notify({
      type: 'login',
      title: 'Ouverture de caisse',
      message: `${user.name} s’est connecté(e).`,
      actor: user.name,
      severity: 'info',
    });
  }
  res.json({
    token: issueToken(user),
    user: publicUser(user),
    settings: { businessName: db.settings.businessName, currency: db.settings.currency },
  });
}));

app.get('/api/auth/me', requireAuth, wrap((req, res) => {
  res.json({
    user: { ...publicUser(req.user), perms: ROLES[req.user.role]?.perms || [] },
    roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, {
      label: v.label, description: v.description,
    }])),
  });
}));

app.post('/api/auth/logout', requireAuth, wrap((req, res) => res.json({ ok: true })));

/* ------------------------------------------------------------------ */
/*  Flux temps réel (Server-Sent Events)                               */
/* ------------------------------------------------------------------ */
app.get('/api/events', (req, res) => {
  const user = authOptional(req);
  if (!user) return res.status(401).json({ error: 'Non autorisé' });
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 3000\n\n`);
  res.write(`event: ready\ndata: ${JSON.stringify({ user: publicUser(user), at: nowISO() })}\n\n`);
  const remove = addClient(res);
  const keepAlive = setInterval(() => {
    try { res.write(': keep-alive\n\n'); } catch { /* ignore */ }
  }, 20000);
  req.on('close', () => {
    clearInterval(keepAlive);
    remove();
  });
});

/* ------------------------------------------------------------------ */
/*  Catégories                                                         */
/* ------------------------------------------------------------------ */
app.get('/api/categories', requireAuth, wrap((req, res) => {
  res.json(getDb().categories);
}));

app.post('/api/categories', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  if (!name) fail(400, 'Nom de catégorie requis');
  if (db.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    fail(409, 'Cette catégorie existe déjà');
  }
  const cat = { id: uid('cat_'), name, color: req.body?.color || '#64748b', createdAt: nowISO() };
  db.categories.push(cat);
  save();
  res.status(201).json(cat);
}));

app.delete('/api/categories/:id', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const db = getDb();
  const used = db.products.some((p) => p.categoryId === req.params.id);
  if (used) fail(400, 'Catégorie utilisée par des produits');
  db.categories = db.categories.filter((c) => c.id !== req.params.id);
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Produits                                                           */
/* ------------------------------------------------------------------ */
function productOut(p) {
  const state = stockState(p);
  return { ...p, state, alertThreshold: thresholdOf(p) };
}

app.get('/api/products', requireAuth, requirePerm('products.view'), wrap((req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const category = req.query.category || '';
  const state = req.query.state || '';
  let items = db.products.map(productOut);
  if (req.query.active === '0') items = items.filter((p) => p.active === false);
  else items = items.filter((p) => p.active !== false);
  if (q) {
    items = items.filter((p) =>
      p.name.toLowerCase().includes(q) ||
      (p.sku || '').toLowerCase().includes(q) ||
      (p.barcode || '').includes(q));
  }
  if (category) items = items.filter((p) => p.categoryId === category);
  if (state === 'low') items = items.filter((p) => p.state !== 'ok');
  if (state === 'out') items = items.filter((p) => p.state === 'out');
  items.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  res.json(items);
}));

app.get('/api/products/lookup/:code', requireAuth, requirePerm('products.view'), wrap((req, res) => {
  const code = String(req.params.code || '').trim();
  const p = getDb().products.find(
    (x) => x.barcode === code || x.sku?.toLowerCase() === code.toLowerCase(),
  );
  if (!p) fail(404, 'Produit inconnu');
  res.json(productOut(p));
}));

app.post('/api/products', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const db = getDb();
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (name.length < 2) fail(400, 'Le nom du produit est trop court');
  const price = Number(b.price || 0);
  if (!(price >= 0)) fail(400, 'Prix de vente invalide');
  const product = {
    id: uid('prd_'),
    name,
    sku: String(b.sku || '').trim() || `P${String(db.products.length + 1).padStart(4, '0')}`,
    barcode: String(b.barcode || '').trim(),
    categoryId: b.categoryId || '',
    unit: String(b.unit || 'pièce').trim(),
    price,
    cost: Number(b.cost || 0),
    stock: Number(b.stock || 0),
    alertThreshold: b.alertThreshold === '' || b.alertThreshold == null
      ? null : Number(b.alertThreshold),
    supplierId: b.supplierId || '',
    active: b.active !== false,
    createdAt: nowISO(),
    updatedAt: nowISO(),
  };
  db.products.push(product);
  save();
  if (product.stock > 0) {
    db.movements.unshift({
      id: uid('mvt_'), productId: product.id, productName: product.name,
      type: 'in', qty: product.stock, before: 0, after: product.stock,
      reason: 'Stock initial', actor: userLabel(req.user), ref: null, createdAt: nowISO(),
    });
    save();
  }
  res.status(201).json(productOut(product));
}));

app.put('/api/products/:id', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const p = productById(req.params.id);
  if (!p) fail(404, 'Produit introuvable');
  const b = req.body || {};
  for (const key of ['name', 'sku', 'barcode', 'categoryId', 'unit', 'supplierId']) {
    if (b[key] !== undefined) p[key] = String(b[key]);
  }
  for (const key of ['price', 'cost']) {
    if (b[key] !== undefined) p[key] = Number(b[key]);
  }
  if (b.alertThreshold !== undefined) {
    p.alertThreshold = b.alertThreshold === '' || b.alertThreshold == null
      ? null : Number(b.alertThreshold);
  }
  if (b.active !== undefined) p.active = !!b.active;
  if (b.stock !== undefined && Number(b.stock) !== Number(p.stock)) {
    setStock({
      productId: p.id,
      newQty: Number(b.stock),
      reason: 'Correction depuis la fiche produit',
      actor: userLabel(req.user),
    });
  }
  p.updatedAt = nowISO();
  save();
  res.json(productOut(p));
}));

app.delete('/api/products/:id', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const db = getDb();
  const p = productById(req.params.id);
  if (!p) fail(404, 'Produit introuvable');
  p.active = false;
  p.archivedAt = nowISO();
  save();
  res.json({ ok: true, archived: true });
}));

/* Ajustement de stock / inventaire */
app.post('/api/stock/adjust', requireAuth, requirePerm('stock.manage'), wrap((req, res) => {
  const { productId, newQty, reason } = req.body || {};
  const p = productById(productId);
  if (!p) fail(404, 'Produit introuvable');
  const mv = setStock({
    productId, newQty, reason: reason || 'Inventaire', actor: userLabel(req.user),
  });
  notify({
    type: 'inventory',
    title: 'Stock ajusté',
    message: `${p.name} : ${mv.before} → ${mv.after} (${reason || 'inventaire'}) par ${userLabel(req.user)}.`,
    actor: userLabel(req.user),
    severity: 'info',
    meta: { productId, before: mv.before, after: mv.after },
  });
  res.json({ movement: mv, product: productOut(p) });
}));

app.get('/api/movements', requireAuth, requirePerm('stock.view'), wrap((req, res) => {
  const db = getDb();
  const limit = Math.min(Number(req.query.limit || 200), 1000);
  let items = db.movements;
  if (req.query.productId) items = items.filter((m) => m.productId === req.query.productId);
  res.json(items.slice(0, limit));
}));

/* ------------------------------------------------------------------ */
/*  Fournisseurs                                                       */
/* ------------------------------------------------------------------ */
app.get('/api/suppliers', requireAuth, wrap((req, res) => res.json(getDb().suppliers)));

app.post('/api/suppliers', requireAuth, requirePerm('suppliers.manage'), wrap((req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  if (!name) fail(400, 'Nom du fournisseur requis');
  const s = {
    id: uid('sup_'), name,
    phone: String(req.body?.phone || ''),
    note: String(req.body?.note || ''),
    createdAt: nowISO(),
  };
  db.suppliers.push(s);
  save();
  res.status(201).json(s);
}));

app.delete('/api/suppliers/:id', requireAuth, requirePerm('suppliers.manage'), wrap((req, res) => {
  const db = getDb();
  db.suppliers = db.suppliers.filter((s) => s.id !== req.params.id);
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Clients & crédits                                                  */
/* ------------------------------------------------------------------ */
function clientOut(c) {
  const dues = getDb().sales
    .filter((s) => s.clientId === c.id && !s.cancelled)
    .map((s) => ({ sale: s, ...saleTotals(s) }))
    .filter((x) => x.due > 0);
  const debt = dues.reduce((sum, x) => sum + x.due, 0);
  return { ...c, debt, openSales: dues.length };
}

app.get('/api/clients', requireAuth, wrap((req, res) => {
  res.json(getDb().clients.map(clientOut).sort((a, b) => b.debt - a.debt || a.name.localeCompare(b.name)));
}));

app.post('/api/clients', requireAuth, requirePerm('clients.manage'), wrap((req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  if (!name) fail(400, 'Nom du client requis');
  const c = {
    id: uid('cli_'), name,
    phone: String(req.body?.phone || ''),
    note: String(req.body?.note || ''),
    createdAt: nowISO(),
  };
  db.clients.push(c);
  save();
  res.status(201).json(clientOut(c));
}));

app.put('/api/clients/:id', requireAuth, requirePerm('clients.manage'), wrap((req, res) => {
  const c = getDb().clients.find((x) => x.id === req.params.id);
  if (!c) fail(404, 'Client introuvable');
  for (const k of ['name', 'phone', 'note']) if (req.body?.[k] !== undefined) c[k] = String(req.body[k]);
  save();
  res.json(clientOut(c));
}));

app.post('/api/clients/:id/pay', requireAuth, requirePerm('clients.manage'), wrap((req, res) => {
  const db = getDb();
  const client = db.clients.find((x) => x.id === req.params.id);
  if (!client) fail(404, 'Client introuvable');
  let amount = Number(req.body?.amount || 0);
  if (!(amount > 0)) fail(400, 'Montant invalide');
  const debts = db.sales
    .filter((s) => s.clientId === client.id && !s.cancelled)
    .map((s) => ({ s, ...saleTotals(s) }))
    .filter((x) => x.due > 0)
    .sort((a, b) => String(a.s.createdAt).localeCompare(String(b.s.createdAt)));
  let remaining = amount;
  for (const { s, due } of debts) {
    if (remaining <= 0) break;
    const pay = Math.min(due, remaining);
    s.paid = Number(s.paid || 0) + pay;
    s.payments = s.payments || [];
    s.payments.push({ id: uid('pay_'), amount: pay, at: nowISO(), by: userLabel(req.user) });
    remaining -= pay;
  }
  save();
  notify({
    type: 'payment',
    title: 'Dette réglée',
    message: `${client.name} a réglé ${money(amount - remaining, db.settings.currency)}.`,
    actor: userLabel(req.user),
    severity: 'success',
    meta: { clientId: client.id },
  });
  res.json({ applied: amount - remaining, remaining, client: clientOut(client) });
}));

/* ------------------------------------------------------------------ */
/*  Ventes (caisse)                                                    */
/* ------------------------------------------------------------------ */
function buildSaleItems(rawItems) {
  const db = getDb();
  if (!Array.isArray(rawItems) || rawItems.length === 0) fail(400, 'Le panier est vide');
  const items = [];
  for (const raw of rawItems) {
    const p = productById(raw.productId);
    if (!p || p.active === false) fail(400, `Produit introuvable : ${raw.name || raw.productId}`);
    const qty = Number(raw.qty);
    if (!(qty > 0)) fail(400, `Quantité invalide pour ${p.name}`);
    const price = raw.price !== undefined ? Number(raw.price) : Number(p.price || 0);
    if (!(price >= 0)) fail(400, `Prix invalide pour ${p.name}`);
    items.push({
      productId: p.id,
      name: p.name,
      qty,
      price,
      cost: Number(p.cost || 0),
      lineTotal: Math.round(qty * price),
    });
  }
  return items;
}

function stockCheck(items) {
  const db = getDb();
  if (db.settings.allowNegativeStock) return;
  for (const it of items) {
    const p = productById(it.productId);
    if (!p) continue;
    if (Number(p.stock || 0) < it.qty) {
      fail(409, `Stock insuffisant pour « ${p.name} » (disponible : ${p.stock})`, {
        productId: p.id, available: Number(p.stock || 0), requested: it.qty,
      });
    }
  }
}

app.post('/api/sales', requireAuth, requirePerm('sales.create'), wrap((req, res) => {
  const db = getDb();
  const b = req.body || {};
  const items = buildSaleItems(b.items);
  stockCheck(items);
  const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
  let discount = Number(b.discount || 0);
  if (discount < 0) discount = 0;
  const maxPct = Number(db.settings.maxDiscountPercent ?? 100);
  if (discount > 0 && !can(req.user, 'sales.discount')) {
    const pct = subtotal ? (discount / subtotal) * 100 : 0;
    if (pct > maxPct && db.settings.requirePinForDiscount) {
      if (!verifyPin(b.ownerPin || '', db.users.find((u) => u.role === 'owner')?.pinHash)) {
        fail(403, `Remise supérieure à ${maxPct}% : code du propriétaire requis`);
      }
    }
  }
  if (discount > subtotal) fail(400, 'La remise dépasse le total');
  const taxRate = Number(db.settings.taxRate || 0);
  const base = subtotal - discount;
  const tax = Math.round(base * (taxRate / 100));
  const total = base + tax;
  const paymentMethod = ['espèces', 'mobile money', 'carte', 'crédit', 'mixte']
    .includes(b.paymentMethod) ? b.paymentMethod : 'espèces';
  let paid = b.paid === undefined || b.paid === null || b.paid === ''
    ? total : Number(b.paid);
  if (paymentMethod === 'crédit' && (b.paid === undefined || b.paid === '')) paid = 0;
  paid = Math.max(0, Math.min(paid, 100000000));
  let clientId = b.clientId || '';
  if ((paymentMethod === 'crédit' || paid < total) && !clientId) {
    fail(400, 'Sélectionnez un client pour une vente à crédit');
  }
  const seq = db.sales.length + 1;
  const sale = {
    id: uid('sal_'),
    number: `${db.settings.receiptPrefix || 'VT'}-${String(seq).padStart(4, '0')}`,
    items,
    subtotal,
    discount,
    tax,
    total,
    paid,
    change: Math.max(0, paid - total),
    paymentMethod,
    clientId,
    clientName: db.clients.find((c) => c.id === clientId)?.name || '',
    cashierId: req.user.id,
    cashierName: req.user.name,
    note: String(b.note || ''),
    cancelled: false,
    createdAt: nowISO(),
  };
  db.sales.unshift(sale);
  for (const it of items) {
    addMovement({
      productId: it.productId,
      type: 'out',
      qty: it.qty,
      reason: `Vente ${sale.number}`,
      actor: req.user.name,
      ref: sale.id,
    });
  }
  save();

  const cur = db.settings.currency;
  const due = total - paid;
  const articleCount = items.reduce((s, it) => s + it.qty, 0);
  const summary = items.map((it) => `${it.qty}× ${it.name}`).join(', ');

  if (db.settings.notifyOnEverySale) {
    notify({
      type: 'sale',
      title: `Vente ${sale.number} — ${money(total, cur)}`,
      message: `${summary}\nEncaissé par ${sale.cashierName} · ${paymentMethod}${due > 0 ? ` · reste ${money(due, cur)}` : ''}`,
      actor: sale.cashierName,
      severity: 'success',
      meta: { saleId: sale.id, total, items: articleCount },
    });
  }
  if (total >= Number(db.settings.largeSaleThreshold || 0) && db.settings.largeSaleThreshold > 0) {
    notify({
      type: 'large_sale',
      title: `Grosse vente : ${money(total, cur)}`,
      message: `${sale.cashierName} a encaissé ${money(total, cur)} (${articleCount} article(s)).`,
      actor: sale.cashierName,
      severity: 'success',
      meta: { saleId: sale.id, total },
    });
  }
  if (due > 0 && db.settings.notifyOnCredit) {
    notify({
      type: 'credit',
      title: `Crédit accordé — ${money(due, cur)}`,
      message: `${sale.clientName || 'Client'} doit ${money(due, cur)} sur la vente ${sale.number}.`,
      actor: sale.cashierName,
      severity: 'warning',
      meta: { saleId: sale.id, clientId, due },
    });
  }

  res.status(201).json({
    sale,
    items,
    receiptFooter: db.settings.receiptFooter,
    business: {
      name: db.settings.businessName,
      address: db.settings.address,
      phone: db.settings.phone,
    },
    currency: cur,
  });
}));

app.get('/api/sales', requireAuth, wrap((req, res) => {
  const db = getDb();
  if (!can(req.user, 'sales.view.own') && !can(req.user, 'reports.view')) {
    fail(403, 'Accès non autorisé');
  }
  let items = db.sales;
  if (!can(req.user, 'reports.view')) {
    // Un caissier voit la caisse du jour (caisse partagée) + ses propres ventes passées.
    items = items.filter((s) => sameDay(s.createdAt, new Date()) || s.cashierId === req.user.id);
  }
  if (req.query.from) items = items.filter((s) => s.createdAt >= req.query.from);
  if (req.query.to) items = items.filter((s) => s.createdAt <= req.query.to);
  if (req.query.cashierId) items = items.filter((s) => s.cashierId === req.query.cashierId);
  if (req.query.clientId) items = items.filter((s) => s.clientId === req.query.clientId);
  if (req.query.today === '1') items = items.filter((s) => sameDay(s.createdAt, new Date()));
  const limit = Math.min(Number(req.query.limit || 100), 1000);
  res.json(items.slice(0, limit).map((s) => ({ ...s, ...saleTotals(s) })));
}));

app.get('/api/sales/:id', requireAuth, wrap((req, res) => {
  const sale = getDb().sales.find((s) => s.id === req.params.id);
  if (!sale) fail(404, 'Vente introuvable');
  if (!can(req.user, 'reports.view') && sale.cashierId !== req.user.id) {
    fail(403, 'Accès non autorisé');
  }
  res.json({ ...sale, ...saleTotals(sale) });
}));

app.post('/api/sales/:id/cancel', requireAuth, wrap((req, res) => {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === req.params.id);
  if (!sale) fail(404, 'Vente introuvable');
  if (sale.cancelled) fail(400, 'Vente déjà annulée');
  if (!can(req.user, 'sales.cancel.any') && !can(req.user, 'sales.cancel')) {
    fail(403, 'Action non autorisée');
  }
  if (db.settings.requirePinForCancel && !can(req.user, '*')) {
    const owner = db.users.find((u) => u.role === 'owner');
    if (!verifyPin(req.body?.ownerPin || '', owner?.pinHash)) {
      fail(403, 'Le code du propriétaire est requis pour annuler une vente');
    }
  }
  sale.cancelled = true;
  sale.cancelledAt = nowISO();
  sale.cancelledBy = req.user.name;
  sale.cancelReason = String(req.body?.reason || '');
  for (const it of sale.items) {
    addMovement({
      productId: it.productId,
      type: 'in',
      qty: it.qty,
      reason: `Annulation ${sale.number}`,
      actor: req.user.name,
      ref: sale.id,
    });
  }
  save();
  notify({
    type: 'cancel',
    title: `Vente annulée — ${sale.number}`,
    message: `${req.user.name} a annulé la vente de ${money(sale.total, db.settings.currency)}.${sale.cancelReason ? ` Motif : ${sale.cancelReason}` : ''}`,
    actor: req.user.name,
    severity: 'danger',
    meta: { saleId: sale.id },
  });
  res.json({ ok: true, sale });
}));

/* ------------------------------------------------------------------ */
/*  Achats / réception marchandise                                     */
/* ------------------------------------------------------------------ */
app.post('/api/purchases', requireAuth, requirePerm('purchases.manage'), wrap((req, res) => {
  const db = getDb();
  const b = req.body || {};
  const items = [];
  for (const raw of Array.isArray(b.items) ? b.items : []) {
    const p = productById(raw.productId);
    if (!p) fail(400, 'Produit introuvable');
    const qty = Number(raw.qty);
    if (!(qty > 0)) fail(400, `Quantité invalide pour ${p.name}`);
    const unitCost = Number(raw.unitCost ?? p.cost ?? 0);
    items.push({ productId: p.id, name: p.name, qty, unitCost, lineTotal: qty * unitCost });
  }
  if (items.length === 0) fail(400, 'Ajoutez au moins un produit');
  const total = items.reduce((s, it) => s + it.lineTotal, 0);
  const purchase = {
    id: uid('pur_'),
    number: `AC-${String(db.purchases.length + 1).padStart(4, '0')}`,
    supplierId: b.supplierId || '',
    supplierName: db.suppliers.find((s) => s.id === b.supplierId)?.name || b.supplierName || '',
    items,
    total,
    paid: Number(b.paid ?? total),
    note: String(b.note || ''),
    createdBy: req.user.name,
    createdAt: nowISO(),
  };
  db.purchases.unshift(purchase);
  for (const it of items) {
    const p = productById(it.productId);
    if (it.unitCost > 0) p.cost = it.unitCost;
    addMovement({
      productId: it.productId,
      type: 'in',
      qty: it.qty,
      reason: `Achat ${purchase.number}`,
      actor: req.user.name,
      ref: purchase.id,
    });
  }
  save();
  notify({
    type: 'purchase',
    title: `Réception ${purchase.number}`,
    message: `${items.length} produit(s) reçus${purchase.supplierName ? ` de ${purchase.supplierName}` : ''} pour ${money(total, db.settings.currency)}.`,
    actor: req.user.name,
    severity: 'info',
    meta: { purchaseId: purchase.id, total },
  });
  res.status(201).json(purchase);
}));

app.get('/api/purchases', requireAuth, requirePerm('stock.view'), wrap((req, res) => {
  res.json(getDb().purchases.slice(0, Math.min(Number(req.query.limit || 100), 500)));
}));

/* ------------------------------------------------------------------ */
/*  Dépenses                                                           */
/* ------------------------------------------------------------------ */
app.get('/api/expenses', requireAuth, requirePerm('expenses.create'), wrap((req, res) => {
  res.json(getDb().expenses.slice(0, Math.min(Number(req.query.limit || 100), 500)));
}));

app.post('/api/expenses', requireAuth, requirePerm('expenses.create'), wrap((req, res) => {
  const db = getDb();
  const label = String(req.body?.label || '').trim();
  const amount = Number(req.body?.amount || 0);
  if (!label) fail(400, 'Libellé requis');
  if (!(amount > 0)) fail(400, 'Montant invalide');
  const expense = {
    id: uid('exp_'),
    label,
    category: String(req.body?.category || 'Divers'),
    amount,
    note: String(req.body?.note || ''),
    createdBy: req.user.name,
    createdAt: nowISO(),
  };
  db.expenses.unshift(expense);
  save();
  if (db.settings.notifyOnExpense) {
    notify({
      type: 'expense',
      title: `Dépense : ${money(amount, db.settings.currency)}`,
      message: `${label} enregistrée par ${req.user.name}.`,
      actor: req.user.name,
      severity: 'warning',
      meta: { expenseId: expense.id, amount },
    });
  }
  res.status(201).json(expense);
}));

/* ------------------------------------------------------------------ */
/*  Notifications                                                      */
/* ------------------------------------------------------------------ */
app.get('/api/notifications', requireAuth, wrap((req, res) => {
  const db = getDb();
  const limit = Math.min(Number(req.query.limit || 60), 300);
  const unreadOnly = req.query.unread === '1';
  let items = db.notifications;
  if (unreadOnly) items = items.filter((n) => !n.read);
  if (!can(req.user, 'reports.view')) {
    items = items.filter((n) => ['low_stock', 'out_of_stock', 'sale'].includes(n.type) || n.actor === req.user.name);
  }
  const unread = db.notifications.filter((n) => !n.read).length;
  res.json({ items: items.slice(0, limit), unread });
}));

app.post('/api/notifications/read', requireAuth, wrap((req, res) => {
  const db = getDb();
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  let count = 0;
  for (const n of db.notifications) {
    if (ids && !ids.includes(n.id)) continue;
    if (!n.read) {
      n.read = true;
      count += 1;
    }
  }
  save();
  res.json({ ok: true, marked: count });
}));

app.delete('/api/notifications', requireAuth, requirePerm('*'), wrap((req, res) => {
  const db = getDb();
  db.notifications = [];
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Tableau de bord & rapports                                         */
/* ------------------------------------------------------------------ */
app.get('/api/stats/dashboard', requireAuth, wrap((req, res) => {
  const db = getDb();
  const now = new Date();
  const today = db.sales.filter((s) => !s.cancelled && sameDay(s.createdAt, now));
  const yesterday = db.sales.filter((s) => {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    return !s.cancelled && sameDay(s.createdAt, d);
  });
  const sum = (arr) => arr.reduce((s, x) => s + Number(x.total || 0), 0);
  const inRange = (days) => {
    const from = startOfDay(now);
    from.setDate(from.getDate() - (days - 1));
    return db.sales.filter((s) => !s.cancelled && new Date(s.createdAt) >= from);
  };
  const todaySales = today;
  const todayExpenses = db.expenses.filter((e) => sameDay(e.createdAt, now));
  const creditDue = db.sales
    .filter((s) => !s.cancelled)
    .reduce((s, x) => s + saleTotals(x).due, 0);

  // ventes 7 derniers jours
  const series = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const daySales = db.sales.filter((s) => !s.cancelled && sameDay(s.createdAt, d));
    series.push({
      date: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString('fr-FR', { weekday: 'short' }),
      total: sum(daySales),
      count: daySales.length,
    });
  }

  const salesOne = inRange(30);
  const revenue30 = sum(salesOne);
  const margin30 = salesOne.reduce((acc, s) => acc + s.items.reduce(
    (a, it) => a + (Number(it.price) - Number(it.cost || 0)) * Number(it.qty), 0,
  ) - Number(s.discount || 0), 0);

  const topProducts = db.products.map((p) => {
    const sold = salesOne.reduce((acc, s) => acc + s.items
      .filter((it) => it.productId === p.id)
      .reduce((a, it) => a + Number(it.qty), 0), 0);
    return { id: p.id, name: p.name, sold, revenue: sold * Number(p.price || 0) };
  }).sort((a, b) => b.sold - a.sold).slice(0, 5);

  const alerts = alertProducts();
  res.json({
    business: {
      name: db.settings.businessName,
      currency: db.settings.currency,
      ownerName: db.settings.ownerName,
    },
    today: {
      revenue: sum(todaySales),
      collected: todaySales.reduce((s, x) => s + Number(x.paid || 0), 0),
      creditGranted: todaySales.reduce((s, x) => s + saleTotals(x).due, 0),
      count: todaySales.length,
      items: todaySales.reduce((s, x) => s + x.items.reduce((a, it) => a + it.qty, 0), 0),
      expenses: todayExpenses.reduce((s, e) => s + e.amount, 0),
      averageTicket: todaySales.length ? Math.round(sum(todaySales) / todaySales.length) : 0,
    },
    yesterday: { revenue: sum(yesterday), count: yesterday.length },
    month: { revenue: revenue30, margin: margin30, sales: salesOne.length },
    stock: {
      products: db.products.filter((p) => p.active !== false).length,
      units: db.products.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)), 0),
      value: computeStockValue(),
      alerts: alerts.length,
    },
    creditDue,
    series,
    topProducts,
    alerts: alerts.slice(0, 8),
    unreadNotifications: db.notifications.filter((n) => !n.read).length,
    recentSales: db.sales.slice(0, 6).map((s) => ({ ...s, ...saleTotals(s) })),
    online: onlineCount(),
  });
}));

app.get('/api/stats/report', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
  const db = getDb();
  const days = Math.min(Number(req.query.days || 7), 365);
  const from = startOfDay(new Date());
  from.setDate(from.getDate() - (days - 1));
  const sales = db.sales.filter((s) => !s.cancelled && new Date(s.createdAt) >= from);
  const expenses = db.expenses.filter((e) => new Date(e.createdAt) >= from);
  const purchases = db.purchases.filter((p) => new Date(p.createdAt) >= from);
  const revenue = sales.reduce((s, x) => s + Number(x.total || 0), 0);
  const cost = sales.reduce((s, x) => s + x.items.reduce(
    (a, it) => a + Number(it.cost || 0) * Number(it.qty), 0,
  ), 0);
  const discounts = sales.reduce((s, x) => s + Number(x.discount || 0), 0);
  const expenseTotal = expenses.reduce((s, x) => s + x.amount, 0);
  const purchaseTotal = purchases.reduce((s, x) => s + x.total, 0);
  const byCashier = {};
  for (const s of sales) {
    const key = s.cashierName || 'Inconnu';
    byCashier[key] = byCashier[key] || { name: key, count: 0, revenue: 0 };
    byCashier[key].count += 1;
    byCashier[key].revenue += Number(s.total || 0);
  }
  const byPayment = {};
  for (const s of sales) {
    const key = s.paymentMethod || 'espèces';
    byPayment[key] = (byPayment[key] || 0) + Number(s.total || 0);
  }
  const byDay = {};
  for (const s of sales) {
    const key = s.createdAt.slice(0, 10);
    byDay[key] = byDay[key] || { date: key, total: 0, count: 0 };
    byDay[key].total += Number(s.total || 0);
    byDay[key].count += 1;
  }
  res.json({
    period: { days, from: from.toISOString() },
    revenue,
    grossMargin: revenue - cost - discounts,
    cost,
    discounts,
    expenses: expenseTotal,
    purchases: purchaseTotal,
    netEstimate: revenue - cost - discounts - expenseTotal,
    salesCount: sales.length,
    averageTicket: sales.length ? Math.round(revenue / sales.length) : 0,
    byCashier: Object.values(byCashier).sort((a, b) => b.revenue - a.revenue),
    byPayment,
    byDay: Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date)),
    cancelled: db.sales.filter((s) => s.cancelled && new Date(s.createdAt) >= from).length,
  });
}));

/* Analyse intelligente (règles) */
app.get('/api/insights', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
  const db = getDb();
  const cur = db.settings.currency;
  const insights = [];
  const now = new Date();
  const todaySales = db.sales.filter((s) => !s.cancelled && sameDay(s.createdAt, now));
  const todayRevenue = todaySales.reduce((s, x) => s + Number(x.total || 0), 0);
  const isLate = now.getHours() >= 17;
  if (isLate && todayRevenue < 5000) {
    insights.push({ severity: 'warning', icon: '📉', text: `Journée faible : ${money(todayRevenue, cur)} aujourd’hui. Proposez une promotion ou relancez vos clients habituels.` });
  }
  if (todaySales.length > 0) {
    insights.push({ severity: 'success', icon: '🧾', text: `${todaySales.length} vente(s) aujourd’hui pour ${money(todayRevenue, cur)}.` });
  }
  const alerts = alertProducts();
  const out = alerts.filter((p) => p.state === 'out');
  if (out.length) {
    insights.push({ severity: 'danger', icon: '🚫', text: `${out.length} produit(s) en rupture : ${out.slice(0, 3).map((p) => p.name).join(', ')}. Réapprovisionnez vite.` });
  }
  const low = alerts.filter((p) => p.state === 'low');
  if (low.length) {
    insights.push({ severity: 'warning', icon: '⚠️', text: `${low.length} produit(s) sous le seuil d’alerte.` });
  }
  // produits dormants
  const from30 = new Date();
  from30.setDate(from30.getDate() - 30);
  const dormants = db.products.filter((p) => p.active !== false && Number(p.stock || 0) > 0)
    .filter((p) => !db.sales.some((s) => !s.cancelled && new Date(s.createdAt) >= from30 &&
      s.items.some((it) => it.productId === p.id)));
  if (dormants.length) {
    insights.push({ severity: 'info', icon: '😴', text: `${dormants.length} produit(s) invendus depuis 30 jours (${dormants.slice(0, 3).map((p) => p.name).join(', ')}). Envisagez une promo.` });
  }
  const due = db.sales.filter((s) => !s.cancelled).reduce((s, x) => s + saleTotals(x).due, 0);
  if (due > 0) {
    insights.push({ severity: 'warning', icon: '📝', text: `${money(due, cur)} de crédits clients en attente de règlement.` });
  }
  // meilleur jour de la semaine
  const byDow = Array(7).fill(0).map(() => ({ total: 0, count: 0 }));
  for (const s of db.sales) {
    if (s.cancelled) continue;
    const d = new Date(s.createdAt);
    byDow[d.getDay()].total += Number(s.total || 0);
    byDow[d.getDay()].count += 1;
  }
  const best = byDow.map((v, i) => ({ ...v, i })).sort((a, b) => b.total - a.total)[0];
  if (best && best.total > 0) {
    const names = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    insights.push({ severity: 'info', icon: '📅', text: `Votre meilleur jour est le ${names[best.i]}. Prévoyez du stock supplémentaire ces jours-là.` });
  }
  const value = computeStockValue();
  insights.push({ severity: 'info', icon: '🏷️', text: `Valeur du stock au prix d’achat : ${money(value, cur)}.` });
  res.json({ insights, generatedAt: nowISO() });
}));

/* ------------------------------------------------------------------ */
/*  Paramètres & utilisateurs                                          */
/* ------------------------------------------------------------------ */
app.get('/api/settings', requireAuth, wrap((req, res) => {
  const db = getDb();
  if (can(req.user, 'settings.manage')) return res.json(db.settings);
  res.json({
    businessName: db.settings.businessName,
    currency: db.settings.currency,
    address: db.settings.address,
    phone: db.settings.phone,
    receiptFooter: db.settings.receiptFooter,
    autoPrintReceipt: db.settings.autoPrintReceipt,
  });
}));

app.put('/api/settings', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const allowed = Object.keys(defaultSettings());
  const numeric = ['defaultAlertThreshold', 'largeSaleThreshold', 'maxDiscountPercent', 'taxRate', 'dailyReportHour'];
  const bools = ['lowStockAlerts', 'notifyOnEverySale', 'notifyOnCredit', 'notifyOnExpense',
    'notifyOnLogin', 'dailyReportEnabled', 'allowNegativeStock', 'requirePinForCancel',
    'requirePinForDiscount', 'autoPrintReceipt'];
  for (const key of allowed) {
    if (req.body?.[key] === undefined || key === 'createdAt') continue;
    if (numeric.includes(key)) db.settings[key] = Number(req.body[key]) || 0;
    else if (bools.includes(key)) db.settings[key] = !!req.body[key];
    else db.settings[key] = String(req.body[key]).slice(0, 400);
  }
  save({ immediate: true });
  res.json(db.settings);
}));

app.get('/api/users', requireAuth, wrap((req, res) => {
  if (!can(req.user, 'users.manage')) fail(403, 'Accès non autorisé');
  res.json(getDb().users.map((u) => ({
    ...publicUser(u),
    lastLoginAt: u.lastLoginAt || null,
    createdAt: u.createdAt,
    sales: getDb().sales.filter((s) => s.cashierId === u.id && !s.cancelled).length,
  })));
}));

app.post('/api/users', requireAuth, requirePerm('users.manage'), wrap((req, res) => {
  const user = createUser({
    name: req.body?.name,
    pin: req.body?.pin,
    role: req.body?.role || 'caissier',
    phone: req.body?.phone,
  });
  notify({
    type: 'info',
    title: 'Nouvel utilisateur',
    message: `${user.name} a été ajouté(e) comme ${ROLES[user.role].label}.`,
    actor: req.user.name,
    severity: 'info',
  });
  res.status(201).json(publicUser(user));
}));

app.put('/api/users/:id', requireAuth, wrap((req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) fail(404, 'Utilisateur introuvable');
  const isSelf = user.id === req.user.id;
  if (!isSelf && !can(req.user, 'users.manage')) fail(403, 'Accès non autorisé');
  const b = req.body || {};
  if (b.name && can(req.user, 'users.manage')) {
    const exists = db.users.some((u) => u.id !== user.id && u.name.toLowerCase() === String(b.name).trim().toLowerCase());
    if (exists) fail(409, 'Ce nom est déjà utilisé');
    user.name = String(b.name).trim();
  }
  if (b.role && can(req.user, 'users.manage')) {
    if (!ROLES[b.role]) fail(400, 'Rôle inconnu');
    if (user.role === 'owner' && b.role !== 'owner') {
      const owners = db.users.filter((u) => u.role === 'owner' && u.active !== false);
      if (owners.length <= 1) fail(400, 'Il doit rester au moins un propriétaire');
    }
    user.role = b.role;
  }
  if (b.phone !== undefined) user.phone = String(b.phone);
  if (b.pin) {
    if (String(b.pin).length < 4) fail(400, 'Code PIN trop court');
    user.pinHash = hashPin(b.pin);
  }
  if (b.active !== undefined && can(req.user, 'users.manage')) {
    if (user.id === req.user.id && b.active === false) fail(400, 'Impossible de vous désactiver');
    user.active = !!b.active;
  }
  save();
  res.json(publicUser(user));
}));

app.delete('/api/users/:id', requireAuth, requirePerm('users.manage'), wrap((req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) fail(404, 'Utilisateur introuvable');
  if (user.id === req.user.id) fail(400, 'Vous ne pouvez pas supprimer votre propre compte');
  if (user.role === 'owner' && db.users.filter((u) => u.role === 'owner').length <= 1) {
    fail(400, 'Il doit rester au moins un propriétaire');
  }
  db.users = db.users.filter((u) => u.id !== user.id);
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Sauvegardes                                                        */
/* ------------------------------------------------------------------ */
app.get('/api/backups', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  res.json({ backups: listBackups(), dataDir: dataDir() });
}));

app.post('/api/backups', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const file = backupNow('manuel');
  res.status(201).json({ ok: true, file: path.basename(file || '') });
}));

app.post('/api/backups/restore', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  restoreBackup(req.body?.file);
  res.json({ ok: true });
}));

app.get('/api/export', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
  const db = getDb();
  res.setHeader('Content-Disposition', `attachment; filename="export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(db);
}));

/* ------------------------------------------------------------------ */
/*  Fichiers statiques + SPA                                          */
/* ------------------------------------------------------------------ */
const PUBLIC_DIR = path.join(ROOT, 'public');
app.use(express.static(PUBLIC_DIR, { maxAge: '1h', etag: true }));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

/* 404 API */
app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue' }));

/* Gestion d'erreurs */
app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Données trop volumineuses' });
  }
  console.error(err);
  res.status(500).json({ error: 'Erreur serveur' });
});

app.listen(PORT, HOST, () => {
  console.log(`✅ GestiStock en ligne sur http://${HOST}:${PORT}`);
  console.log(`   Données : ${dataDir()}`);
});
