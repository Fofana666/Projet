/* ==================================================================
   Catalogue avancé : variantes, lots & péremption, retours, KPI stock
   ------------------------------------------------------------------
   - Variantes : déclinaisons d’un produit (taille, couleur, contenance)
     avec code-barres, code article, prix et stock propres facultatifs.
   - Lots : traçabilité de la marchandise reçue (numéro, péremption,
     quantité restante). Un lot proche de la péremption déclenche une
     alerte ; un lot périmé peut être retiré du stock (sortie tracée).
   - Retours : retour ou échange d’articles d’une vente, avec
     réintégration du stock, remboursement plafonné et traçabilité.
   - Indicateurs : couverture (jours de stock), rotation, taux de
     rupture, produits à risque avant la prochaine livraison.
   ================================================================== */
import { getDb, save, uid, nowISO } from './store.js';
import { addMovement, stockState, thresholdOf } from './logic.js';
import { audit } from './audit.js';
import { notify } from './events.js';
import { postExpense } from './accounting.js';

const fail = (status, message, extra = {}) => {
  const err = new Error(message); err.status = status; err.extra = extra; throw err;
};

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status) || 500;
  if (status >= 500) console.error(err);
  return res.status(status).json({ error: status >= 500 ? 'Erreur serveur' : (err?.message || 'Requête refusée'), ...(err?.extra || {}) });
});

const roundQty = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : NaN; };
const round = (v) => Math.round((Number(v) || 0) * 100) / 100;
const clean = (v, max = 200) => String(v || '').trim().slice(0, max);
const dayOf = (d) => String(d || '').slice(0, 10);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const daysUntil = (date) => Math.ceil((new Date(`${dayOf(date)}T23:59:59`).getTime() - Date.now()) / 86400000);

const collections = () => {
  const d = getDb();
  if (!Array.isArray(d.lots)) d.lots = [];
  if (!Array.isArray(d.returns)) d.returns = [];
  return d;
};

function lotOut(lot, d = getDb()) {
  const product = d.products.find((p) => p.id === lot.productId);
  const daysLeft = lot.expiresAt ? daysUntil(lot.expiresAt) : null;
  const expired = daysLeft !== null && daysLeft < 0;
  const soon = daysLeft !== null && daysLeft >= 0 && daysLeft <= Number(d.settings.expiryAlertDays ?? 7);
  return {
    ...lot,
    productName: product?.name || lot.productName || '',
    daysLeft,
    expired,
    expiringSoon: soon,
    status: lot.status === 'disposed' || lot.archived ? 'disposed' : expired ? 'expired' : 'active',
    remainingQty: Number(lot.remainingQty ?? lot.qty ?? 0),
    qty: Number(lot.qty ?? lot.remainingQty ?? 0),
  };
}

/* ------------------------------------------------------------------ */
/*  Variantes                                                           */
/* ------------------------------------------------------------------ */
function findProduct(db, id) {
  const p = db.products.find((x) => x.id === id);
  if (!p) fail(404, 'Produit introuvable');
  return p;
}

/* Le stock global du produit reste la référence (il inclut les quantités
   non ventilées). Le stock d’une variante n’est suivi que s’il a été
   renseigné : chaque mouvement décrémente alors les deux niveaux de stock. */
export function variantStockMove(product, variantId, qty, type) {
  if (!product || !variantId) return null;
  const variant = (product.variants || []).find((v) => v.id === variantId);
  if (!variant) return null;
  if (variant.stock === null || variant.stock === undefined || variant.stock === '') return variant;
  const before = Number(variant.stock || 0);
  const delta = type === 'out' ? -Math.abs(Number(qty) || 0) : Math.abs(Number(qty) || 0);
  variant.stock = roundQty(Math.max(0, before + delta));
  return variant;
}

/* ------------------------------------------------------------------ */
/*  Lots                                                                */
/* ------------------------------------------------------------------ */
export function createLot({ product, storeId, number = '', expiresAt = '', qty = 0, cost = null, supplierName = '', purchaseId = '', actor = '' }) {
  if (!product) return null;
  const d = getDb();
  const quantity = roundQty(qty);
  if (!(quantity > 0)) return null;
  if (!Array.isArray(d.lots)) d.lots = [];
  const lot = {
    id: uid('lot_'),
    storeId: storeId || product.storeId || '',
    productId: product.id,
    productName: product.name,
    number: clean(number, 60) || `LOT-${String((d.lots.length + 1)).padStart(3, '0')}`,
    expiresAt: isDate(expiresAt) ? expiresAt : '',
    qty: quantity,
    remainingQty: quantity,
    cost: cost === null || cost === undefined || cost === '' ? Number(product.cost || 0) : Number(cost) || 0,
    supplierName: clean(supplierName, 120),
    purchaseId: purchaseId || '',
    receivedAt: nowISO(),
    createdBy: actor || '',
    status: 'active',
  };
  d.lots.unshift(lot);
  if (d.lots.length > 3000) d.lots.length = 3000;
  return lot;
}

/** Consomme les quantités d’un produit sur ses lots (premier périmé d’abord). */
export function consumeLots(productId, qty, { storeId = '', actor = '', ref = '' } = {}) {
  const d = getDb();
  let remaining = Number(qty) || 0;
  const lots = (d.lots || [])
    .filter((l) => l.productId === productId && l.status !== 'disposed' && Number(l.remainingQty ?? l.qty ?? 0) > 0 && (!storeId || l.storeId === storeId))
    .sort((a, b) => String(a.expiresAt || '9999-12-31').localeCompare(String(b.expiresAt || '9999-12-31')));
  const used = [];
  for (const lot of lots) {
    if (remaining <= 0) break;
    const available = Number(lot.remainingQty ?? lot.qty ?? 0);
    const take = Math.min(available, remaining);
    lot.remainingQty = roundQty(available - take);
    remaining = roundQty(remaining - take);
    used.push({ lotId: lot.id, number: lot.number, qty: take });
  }
  return used;
}

/* ------------------------------------------------------------------ */
/*  Retours                                                             */
/* ------------------------------------------------------------------ */
function returnNumber(db) {
  const year = new Date().getFullYear();
  const prefix = `RT-${year}-`;
  const last = (db.returns || []).filter((r) => String(r.number || '').startsWith(prefix))
    .reduce((m, r) => Math.max(m, Number(String(r.number).slice(prefix.length)) || 0), 0);
  return `${prefix}${String(last + 1).padStart(4, '0')}`;
}

const itemKey = (it) => `${it.productId}:${it.variantId || ''}`;

function soldQtyByKey(sale) {
  const map = new Map();
  for (const it of sale.items || []) {
    if (it.kind === 'service') continue;
    const key = itemKey(it);
    map.set(key, { item: it, qty: (map.get(key)?.qty || 0) + Number(it.qty || 0) });
  }
  return map;
}

function returnedQtyByKey(db, saleId, exceptId = null) {
  const map = new Map();
  for (const r of db.returns || []) {
    if (r.saleId !== saleId || r.id === exceptId || r.cancelled) continue;
    for (const it of r.items || []) {
      const key = itemKey(it);
      map.set(key, (map.get(key) || 0) + Number(it.qty || 0));
    }
  }
  return map;
}

function returnOut(db, r) {
  const store = db.stores.find((s) => s.id === r.storeId);
  return {
    ...r,
    storeName: r.storeName || store?.name || '',
    typeLabel: r.type === 'echange' ? 'Échange' : r.type === 'correction' ? 'Correction de saisie' : 'Retour',
  };
}

function returnTypeLabel(type) {
  return type === 'echange' ? 'Échange' : type === 'correction' ? 'Correction de saisie' : 'Retour';
}

/* ------------------------------------------------------------------ */
/*  Indicateurs de stock                                                */
/* ------------------------------------------------------------------ */
export function inventoryKpis(db, { storeId = '', days = 30 } = {}) {
  const period = Math.max(1, Math.min(365, Number(days) || 30));
  const since = new Date(Date.now() - period * 86400000).toISOString();
  const leadDays = Math.max(1, Number(db.settings.aiCoverageDays || 7));
  const products = (db.products || []).filter((p) => (!storeId || p.storeId === storeId) && p.active !== false && p.kind !== 'service');
  const sold = new Map();
  let costOfGoodsSold = 0;
  for (const s of db.sales || []) {
    if (s.cancelled) continue;
    if (storeId && s.storeId !== storeId) continue;
    if (s.createdAt < since) continue;
    for (const it of s.items || []) {
      if (it.kind === 'service') continue;
      const cur = sold.get(it.productId) || { qty: 0, revenue: 0, cost: 0 };
      const qty = Number(it.qty || 0);
      const revenue = Number(it.lineTotal ?? qty * Number(it.price || 0));
      const cost = qty * Number(it.cost || 0);
      cur.qty += qty; cur.revenue += revenue; cur.cost += cost;
      sold.set(it.productId, cur);
      costOfGoodsSold += cost;
    }
  }
  const rows = products.map((p) => {
    const s = sold.get(p.id) || { qty: 0, revenue: 0, cost: 0 };
    const stock = Number(p.stock || 0);
    const avgDaily = s.qty / period;
    const coverageDays = avgDaily > 0 ? Math.round((stock / avgDaily) * 10) / 10 : null;
    const stockValue = Math.max(0, stock) * Number(p.cost || 0);
    const rotation = stock > 0 ? Math.round((s.qty / stock) * 100) / 100 : null;
    const state = stockState(p);
    let stockoutDate = null;
    if (coverageDays !== null && avgDaily > 0 && stock > 0) {
      stockoutDate = new Date(Date.now() + coverageDays * 86400000).toISOString().slice(0, 10);
    }
    return {
      productId: p.id, name: p.name, sku: p.sku || '', unit: p.unit || '',
      stock, threshold: thresholdOf(p), state,
      soldQty: roundQty(s.qty), soldRevenue: round(s.revenue), soldCost: round(s.cost),
      avgDaily: Math.round(avgDaily * 100) / 100,
      coverageDays,
      rotation,
      stockValue: round(stockValue),
      stockoutDate,
      orderNow: (state !== 'ok' || (coverageDays !== null && coverageDays <= leadDays)) && s.qty > 0 || state === 'out',
    };
  });
  rows.sort((a, b) => {
    const ac = a.coverageDays === null ? Infinity : a.coverageDays;
    const bc = b.coverageDays === null ? Infinity : b.coverageDays;
    return ac - bc;
  });
  const stockValue = rows.reduce((s, r) => s + r.stockValue, 0);
  const stockSaleValue = products.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)) * Number(p.price || 0), 0);
  const outOfStock = rows.filter((r) => r.stock <= 0).length;
  const lowStock = rows.filter((r) => r.state === 'low').length;
  const withSales = rows.filter((r) => r.coverageDays !== null);
  const weightedCoverage = (() => {
    // Couverture globale = valeur du stock / coût moyen journalier vendu
    if (!costOfGoodsSold) return null;
    const dailyCost = costOfGoodsSold / period;
    const totalStockCost = products.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0), 0);
    return Math.round((totalStockCost / dailyCost) * 10) / 10;
  })();
  const rotationGlobal = stockValue > 0 ? Math.round((costOfGoodsSold / stockValue) * 100) / 100 : null;
  return {
    storeId,
    days: period,
    generatedAt: nowISO(),
    totals: {
      products: rows.length,
      stockValue: round(stockValue),
      stockSaleValue: round(stockSaleValue),
      costOfGoodsSold: round(costOfGoodsSold),
      soldQty: roundQty(rows.reduce((s, r) => s + r.soldQty, 0)),
      revenue: round(rows.reduce((s, r) => s + r.soldRevenue, 0)),
    },
    kpi: {
      coverageDays: weightedCoverage,
      rotation: rotationGlobal,
      rotationAnnualized: rotationGlobal !== null ? Math.round((rotationGlobal * (365 / period)) * 100) / 100 : null,
      ruptureRate: rows.length ? Math.round((outOfStock / rows.length) * 1000) / 10 : 0,
      outOfStock,
      lowStock,
      trackedWithSales: withSales.length,
      avgCoverageDays: withSales.length
        ? Math.round((withSales.reduce((s, r) => s + Math.min(365, r.coverageDays), 0) / withSales.length) * 10) / 10
        : null,
      leadDays,
      toOrder: rows.filter((r) => r.orderNow).length,
    },
    products: rows,
    stockouts: rows.filter((r) => r.stock <= 0),
    risky: withSales.filter((r) => r.coverageDays <= leadDays && r.stock > 0).slice(0, 20),
  };
}

/* ------------------------------------------------------------------ */
/*  Tâche planifiée : alerte péremption des lots                        */
/* ------------------------------------------------------------------ */
export function checkExpiringLots(now = new Date()) {
  const d = getDb();
  d.meta = d.meta || {};
  const today = now.toISOString().slice(0, 10);
  if (d.meta.lastExpiryCheckDay === today) return { checked: false, expiring: 0, expired: 0 };
  const threshold = Number(d.settings.expiryAlertDays ?? 7);
  const expiring = [];
  const expired = [];
  for (const lot of d.lots || []) {
    if (lot.status === 'disposed' || !lot.expiresAt) continue;
    if (Number(lot.remainingQty ?? lot.qty ?? 0) <= 0) continue;
    const daysLeft = daysUntil(lot.expiresAt);
    if (daysLeft < 0) expired.push({ lot, daysLeft });
    else if (daysLeft <= threshold) expiring.push({ lot, daysLeft });
  }
  d.meta.lastExpiryCheckDay = today;
  if (expiring.length || expired.length) {
    const cur = d.settings.currency || 'FCFA';
    const parts = [];
    if (expired.length) parts.push(`${expired.length} lot(s) périmé(s) à retirer : ${expired.slice(0, 5).map(({ lot }) => `${lot.productName || lot.productId} (${lot.number})`).join(', ')}`);
    if (expiring.length) parts.push(`${expiring.length} lot(s) périment sous ${threshold} jour(s) : ${expiring.slice(0, 5).map(({ lot, daysLeft }) => `${lot.productName || lot.productId} (${lot.number}, J-${daysLeft})`).join(', ')}`);
    notify({
      type: 'expiry', severity: expired.length ? 'danger' : 'warning',
      title: `Péremption de lots — ${expired.length ? `${expired.length} périmé(s)` : `${expiring.length} bientôt`}`,
      message: `${parts.join('. ')}.`,
      actor: 'Contrôle des lots',
      meta: { expired: expired.length, expiring: expiring.length, currency: cur },
    });
    save();
  }
  return { checked: true, expiring: expiring.length, expired: expired.length };
}

/* ------------------------------------------------------------------ */
/*  Routes                                                              */
/* ------------------------------------------------------------------ */
export function mountCatalog(app, { requireAuth, requirePerm, writeStore, scopeOf, ownerAuthorization }) {
  /* ================= Variantes ================= */
  app.post('/api/products/:id/variants', requireAuth, requirePerm('products.view'), wrap(async (req, res) => {
    const db = getDb();
    const product = findProduct(db, req.params.id);
    const b = req.body || {};
    const name = clean(b.name, 80);
    if (!name) fail(400, 'Nom de la variante requis (ex. Taille L, Rouge, 1,5 L)');
    product.variants = Array.isArray(product.variants) ? product.variants : [];
    if (product.variants.length >= 60) fail(400, '60 variantes au maximum par produit');
    if (product.variants.some((v) => v.name.toLowerCase() === name.toLowerCase())) fail(409, 'Cette variante existe déjà pour ce produit');
    const hasStock = b.stock !== undefined && b.stock !== null && b.stock !== '';
    const variant = {
      id: uid('var_'),
      name,
      sku: clean(b.sku, 60),
      barcode: clean(b.barcode, 60),
      price: b.price === undefined || b.price === null || b.price === '' ? null : Math.max(0, Number(b.price) || 0),
      cost: b.cost === undefined || b.cost === null || b.cost === '' ? null : Math.max(0, Number(b.cost) || 0),
      stock: hasStock ? Math.max(0, roundQty(b.stock)) : null,
      active: b.active !== false,
      createdAt: nowISO(),
    };
    product.variants.push(variant);
    product.updatedAt = nowISO();
    save({ immediate: true });
    audit({ action: 'product_update', actor: req.user, storeId: product.storeId, target: product.id, label: `Variante « ${variant.name} » ajoutée à ${product.name}`, severity: 'info' });
    res.status(201).json({ product, variant });
  }));

  app.put('/api/products/:id/variants/:variantId', requireAuth, requirePerm('products.view'), wrap(async (req, res) => {
    const db = getDb();
    const product = findProduct(db, req.params.id);
    const variant = (product.variants || []).find((v) => v.id === req.params.variantId);
    if (!variant) fail(404, 'Variante introuvable');
    const b = req.body || {};
    if (b.name !== undefined) {
      const name = clean(b.name, 80);
      if (!name) fail(400, 'Nom de la variante requis');
      variant.name = name;
    }
    for (const key of ['sku', 'barcode']) if (b[key] !== undefined) variant[key] = clean(b[key], 60);
    for (const key of ['price', 'cost']) {
      if (b[key] === undefined) continue;
      variant[key] = b[key] === null || b[key] === '' ? null : Math.max(0, Number(b[key]) || 0);
    }
    if (b.active !== undefined) variant.active = !!b.active;
    if (b.stock !== undefined && b.stock !== null && b.stock !== '') {
      const before = Number(variant.stock || 0);
      variant.stock = Math.max(0, roundQty(b.stock));
      const delta = variant.stock - before;
      if (delta !== 0) {
        db.movements.unshift({
          storeId: product.storeId, id: uid('mvt_'), productId: product.id, productName: `${product.name} — ${variant.name}`,
          type: delta > 0 ? 'in' : 'out', qty: Math.abs(delta), before, after: variant.stock,
          reason: 'Stock variante ajusté', actor: req.user.name, ref: variant.id, createdAt: nowISO(),
        });
      }
    }
    product.updatedAt = nowISO();
    save({ immediate: true });
    audit({ action: 'product_update', actor: req.user, storeId: product.storeId, target: product.id, label: `Variante « ${variant.name} » modifiée (${product.name})`, severity: 'info' });
    res.json({ product, variant });
  }));

  app.delete('/api/products/:id/variants/:variantId', requireAuth, requirePerm('products.view'), wrap(async (req, res) => {
    const db = getDb();
    const product = findProduct(db, req.params.id);
    const idx = (product.variants || []).findIndex((v) => v.id === req.params.variantId);
    if (idx < 0) fail(404, 'Variante introuvable');
    const [removed] = product.variants.splice(idx, 1);
    if (Number(removed.stock || 0) > 0) {
      // On ne perd pas la marchandise : le stock restant revient au produit.
      product.stock = roundQty(Number(product.stock || 0) + Number(removed.stock || 0));
    }
    product.updatedAt = nowISO();
    save({ immediate: true });
    audit({ action: 'product_update', actor: req.user, storeId: product.storeId, target: product.id, label: `Variante « ${removed.name} » retirée de ${product.name}`, severity: 'info' });
    res.json({ product, removed });
  }));

  /* ================= Lots & péremption ================= */
  app.get('/api/lots', requireAuth, requirePerm('stock.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    let rows = (db.lots || []).map((l) => lotOut(l, db));
    if (req.user.role !== 'owner' && req.user.role !== 'developer') rows = rows.filter((l) => !req.query.all && l.storeId === scope.id);
    else if (req.query.storeId) rows = rows.filter((l) => l.storeId === req.query.storeId);
    if (req.query.productId) rows = rows.filter((l) => l.productId === req.query.productId);
    const filter = req.query.filter || 'all';
    if (filter === 'expired') rows = rows.filter((l) => l.status === 'expired' && l.remainingQty > 0);
    else if (filter === 'expiring') rows = rows.filter((l) => l.expiringSoon && l.remainingQty > 0);
    else if (filter === 'active') rows = rows.filter((l) => l.status === 'active' && l.remainingQty > 0);
    else if (filter === 'disposed') rows = rows.filter((l) => l.status === 'disposed');
    rows.sort((a, b) => String(a.expiresAt || '9999').localeCompare(String(b.expiresAt || '9999')));
    res.json({
      lots: rows.slice(0, Math.min(Number(req.query.limit || 300), 1000)),
      counts: {
        active: (db.lots || []).filter((l) => l.status !== 'disposed' && Number(l.remainingQty ?? l.qty) > 0 && (!l.expiresAt || (daysUntil(l.expiresAt) >= 0 && daysUntil(l.expiresAt) > Number(db.settings.expiryAlertDays ?? 7)))).length,
        expiring: (db.lots || []).filter((l) => l.expiresAt && l.status !== 'disposed' && Number(l.remainingQty ?? l.qty) > 0 && daysUntil(l.expiresAt) >= 0 && daysUntil(l.expiresAt) <= Number(db.settings.expiryAlertDays ?? 7)).length,
        expired: (db.lots || []).filter((l) => l.expiresAt && l.status !== 'disposed' && Number(l.remainingQty ?? l.qty) > 0 && daysUntil(l.expiresAt) < 0).length,
        disposed: (db.lots || []).filter((l) => l.status === 'disposed').length,
      },
    });
  }));

  app.post('/api/lots', requireAuth, requirePerm('stock.manage'), wrap(async (req, res) => {
    const db = getDb();
    const b = req.body || {};
    const product = productByIdOrFail(db, b.productId);
    if (product.kind === 'service') fail(400, 'Un service n’a pas de lot');
    if (product.storeId) {
      // la boutique du produit est contrôlée par la couche d’appel (assertStore via scope)
      const scope = scopeOf(req);
      if (req.user.role !== 'owner' && product.storeId !== scope.id) fail(403, 'Produit d’une autre boutique');
    }
    const qty = roundQty(b.qty);
    if (!(qty > 0)) fail(400, 'Quantité du lot invalide');
    if (b.expiresAt && !isDate(b.expiresAt)) fail(400, 'Date de péremption invalide (AAAA-MM-JJ)');
    let authz = { actor: req.user };
    if (b.addStock !== false) {
      authz = await ownerAuthorization(req, { action: 'stock_adjust', pin: b.ownerPin });
      addMovement({ productId: product.id, type: 'in', qty, reason: `Lot ${clean(b.number, 60) || 'sans numéro'}`, actor: authz.delegatedTo?.name || authz.actor?.name || req.user.name, ref: null });
    }
    const lot = createLot({
      product, storeId: product.storeId || writeStore(req)?.id || '', number: b.number, expiresAt: b.expiresAt,
      qty, cost: b.cost ?? product.cost, supplierName: b.supplierName, actor: req.user.name,
    });
    save();
    audit({ action: 'lot_create', actor: authz.delegatedTo || authz.actor || req.user, storeId: lot.storeId, target: lot.id, label: `Lot ${lot.number} · ${product.name} (${qty}${lot.expiresAt ? `, DLUO ${lot.expiresAt}` : ''})`, ownerAuthorized: authz.byOwner || !!b.ownerPin });
    res.status(201).json(lotOut(lot, db));
  }));

  app.post('/api/lots/:id/dispose', requireAuth, requirePerm('stock.manage'), wrap(async (req, res) => {
    const db = getDb();
    const { lots } = collections();
    const lot = lots.find((l) => l.id === req.params.id);
    if (!lot) fail(404, 'Lot introuvable');
    if (lot.status === 'disposed') fail(409, 'Ce lot est déjà retiré');
    const product = db.products.find((p) => p.id === lot.productId);
    if (!product) fail(404, 'Produit du lot introuvable');
    const scope = scopeOf(req);
    if (req.user.role !== 'owner' && product.storeId !== scope.id) fail(403, 'Produit d’une autre boutique');
    const remaining = Number(lot.remainingQty ?? lot.qty ?? 0);
    const requested = req.body?.qty === undefined || req.body?.qty === '' ? remaining : roundQty(req.body.qty);
    if (!(requested > 0) || requested > remaining) fail(400, `Quantité à retirer invalide (reste ${remaining})`);
    const authz = await ownerAuthorization(req, { action: 'stock_adjust', pin: req.body?.ownerPin });
    if (Number(product.stock || 0) < requested && !db.settings.allowNegativeStock) {
      fail(409, `Stock insuffisant pour retirer ${requested} (disponible : ${product.stock})`);
    }
    const reason = clean(req.body?.reason, 200) || (daysUntil(lot.expiresAt || '') < 0 ? 'Lot périmé' : 'Retrait de lot');
    addMovement({ productId: product.id, type: 'out', qty: requested, reason: `${reason} — lot ${lot.number}`, actor: authz.delegatedTo?.name || authz.actor?.name || req.user.name, ref: lot.id });
    lot.remainingQty = roundQty(remaining - requested);
    lot.disposedQty = roundQty(Number(lot.disposedQty || 0) + requested);
    lot.disposeReason = reason;
    if (lot.remainingQty <= 0) { lot.status = 'disposed'; lot.disposedAt = nowISO(); }
    save({ immediate: true });
    audit({ action: 'lot_dispose', actor: authz.delegatedTo || authz.actor || req.user, storeId: lot.storeId, target: lot.id, label: `Retrait lot ${lot.number} · ${product.name} : ${requested} (${reason})`, severity: 'warning', ownerAuthorized: authz.byOwner || !!req.body?.ownerPin });
    res.json(lotOut(lot, db));
  }));

  /* ================= Retours / échanges ================= */
  app.get('/api/returns', requireAuth, requirePerm('sales.view.own'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const isOwner = req.user.role === 'owner';
    let rows = (db.returns || []).map((r) => returnOut(db, r));
    if (!isOwner) {
      const storeIds = req.user.storeIds || [scope.id];
      rows = rows.filter((r) => storeIds.includes(r.storeId));
    } else if (req.query.storeId) rows = rows.filter((r) => r.storeId === req.query.storeId);
    if (req.query.saleId) rows = rows.filter((r) => r.saleId === req.query.saleId);
    const limit = Math.min(Number(req.query.limit || 100), 500);
    res.json({ returns: rows.slice(0, limit), counts: { total: rows.length, refunded: round(rows.reduce((s, r) => s + Number(r.refundAmount || 0), 0)) } });
  }));

  app.post('/api/returns', requireAuth, requirePerm('sales.create'), wrap(async (req, res) => {
    const db = getDb();
    const b = req.body || {};
    const saleId = clean(b.saleId || b.saleNumber, 80);
    const sale = db.sales.find((s) => s.id === saleId || s.number === saleId);
    if (!sale) fail(404, 'Vente introuvable');
    if (sale.cancelled) fail(409, 'Cette vente est annulée : Corrigez plutôt l’annulation');
    if (req.user.role !== 'owner' && sale.storeId && !(req.user.storeIds || []).includes(sale.storeId)) fail(403, 'Vente d’une autre boutique');
    const sold = soldQtyByKey(sale);
    const already = returnedQtyByKey(db, sale.id);
    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (!rawItems.length) fail(400, 'Indiquez les articles retournés');
    const items = [];
    let totalReturned = 0;
    for (const raw of rawItems) {
      const key = `${raw.productId}:${raw.variantId || ''}`;
      const entry = sold.get(key);
      if (!entry) fail(400, 'Un article retourné n’appartient pas à cette vente');
      const qty = roundQty(raw.qty);
      if (!(qty > 0)) fail(400, `Quantité retournée invalide pour « ${entry.item.name} »`);
      const maxQty = roundQty(entry.qty - (already.get(key) || 0));
      if (qty > maxQty) fail(409, `Quantité retournée trop élevée pour « ${entry.item.name} » (déjà retourné : ${already.get(key) || 0}, maximum : ${maxQty})`);
      const unitPrice = Number(raw.unitPrice ?? entry.item.price ?? 0);
      const lineTotal = round(qty * unitPrice);
      totalReturned += lineTotal;
      items.push({
        productId: entry.item.productId, variantId: entry.item.variantId || '', name: entry.item.name,
        qty, unitPrice, lineTotal, restock: raw.restock !== false, reason: clean(raw.reason, 200),
      });
    }
    const type = b.type === 'echange' || b.type === 'correction' ? b.type : 'retour';
    /* Correction d’erreur de saisie : la marchandise réelle et l’argent réel
       sont déjà corrects, seule la trace de la vente validée est fausse.
       Ni réintégration au stock, ni remboursement — uniquement une trace. */
    const isCorrection = type === 'correction';
    const restockedByProduct = new Map();
    if (!isCorrection) {
      for (const it of items) {
        if (it.restock) restockedByProduct.set(it.productId, (restockedByProduct.get(it.productId) || 0) + Number(it.qty || 0));
      }
    }
    let exchangeTotal = 0;
    const exchangeItems = [];
    for (const raw of Array.isArray(b.exchangeItems) ? b.exchangeItems : []) {
      const product = db.products.find((p) => p.id === raw.productId);
      if (!product) fail(400, 'Produit d’échange introuvable');
      if (product.storeId && sale.storeId && product.storeId !== sale.storeId) fail(400, `Le produit « ${product.name} » n’appartient pas à cette boutique`);
      const qty = roundQty(raw.qty);
      if (!(qty > 0)) fail(400, `Quantité d’échange invalide pour « ${product.name} »`);
      /* L’article rendu (réintégré) compte dans le disponible pour l’échange. */
      const available = Number(product.stock || 0) + (restockedByProduct.get(product.id) || 0);
      if (product.kind !== 'service' && available < qty && !db.settings.allowNegativeStock) fail(409, `Stock insuffisant pour l’échange « ${product.name} » (disponible : ${available})`);
      let price = Number(raw.price ?? product.price ?? 0);
      let variant = null;
      if (raw.variantId) {
        variant = (product.variants || []).find((v) => v.id === raw.variantId);
        if (!variant) fail(400, `Variante d’échange introuvable pour « ${product.name} »`);
        if (variant.price !== null && variant.price !== undefined) price = Number(variant.price);
      }
      const lineTotal = round(qty * price);
      exchangeTotal += lineTotal;
      exchangeItems.push({
        productId: product.id, variantId: raw.variantId || '', name: variant ? `${product.name} — ${variant.name}` : product.name,
        qty, price, lineTotal, kind: product.kind || 'product',
      });
    }
    if (isCorrection) {
      if (exchangeItems.length) fail(400, 'Une correction de saisie ne comporte pas d’article d’échange : choisissez le mode Échange');
      if (!clean(b.reason, 300)) fail(400, 'Indiquez le motif de la correction (ex. : mauvaise quantité validée par le magasinier)');
      for (const it of items) it.restock = false;
    }
    const maxRefund = round(totalReturned);
    const requestedRefund = isCorrection ? 0
      : (b.refundAmount === undefined || b.refundAmount === null || b.refundAmount === ''
        ? Math.max(0, round(totalReturned - exchangeTotal)) : round(b.refundAmount));
    if (requestedRefund < 0) fail(400, 'Montant remboursé invalide');
    if (requestedRefund > round(sale.total || 0) + 0.01) fail(400, `Le remboursement ne peut pas dépasser le total de la vente (${sale.total})`);
    if (requestedRefund > maxRefund + 0.01 && b.refundAmount !== undefined) {
      // tolérance : remboursement d’une remise globale ; on plafonne au total de la vente moins les retours précédents
      const prevRefund = (db.returns || []).filter((r) => r.saleId === sale.id && !r.cancelled).reduce((s, r) => s + Number(r.refundAmount || 0), 0);
      if (requestedRefund > round(Number(sale.total || 0) - prevRefund) + 0.01) fail(400, 'Remboursement supérieur au montant restant remboursable');
    }
    let authz = { actor: req.user };
    if (requestedRefund > 0 || db.settings.requirePinForReturn !== false) {
      authz = await ownerAuthorization(req, { action: 'sale_cancel', pin: b.ownerPin, always: db.settings.requirePinForReturn !== false });
    }
    const actorName = authz.delegatedTo?.name || authz.actor?.name || req.user.name;
    const at = nowISO();
    /* Stock : retour des articles et sortie des articles d’échange */
    for (const it of items) {
      if (!it.restock) continue;
      const product = db.products.find((p) => p.id === it.productId);
      if (!product || product.kind === 'service') continue;
      addMovement({ productId: product.id, type: 'in', qty: it.qty, reason: `Retour ${type === 'echange' ? 'échange' : 'marchandise'} (vente ${sale.number})`, actor: actorName, ref: sale.id });
      if (it.variantId) variantStockMove(product, it.variantId, it.qty, 'in');
    }
    for (const ex of exchangeItems) {
      if (ex.kind === 'service') continue;
      const product = db.products.find((p) => p.id === ex.productId);
      if (!product) continue;
      addMovement({ productId: product.id, type: 'out', qty: ex.qty, reason: `Échange (vente ${sale.number})`, actor: actorName, ref: sale.id });
      if (ex.variantId) variantStockMove(product, ex.variantId, ex.qty, 'out');
    }
    const method = ['espèces', 'mobile money', 'carte', 'en ligne', 'avoir'].includes(b.refundMethod) ? b.refundMethod : (sale.paymentMethod === 'crédit' ? 'avoir' : sale.paymentMethod || 'espèces');
    const entry = {
      id: uid('ret_'),
      number: returnNumber(db),
      storeId: sale.storeId || '',
      saleId: sale.id,
      saleNumber: sale.number,
      type,
      items,
      exchangeItems,
      returnedTotal: round(totalReturned),
      exchangeTotal: round(exchangeTotal),
      balanceDue: round(Math.max(0, exchangeTotal - totalReturned)),
      refundAmount: requestedRefund,
      refundMethod: requestedRefund > 0 ? method : '',
      clientName: sale.clientName || clean(b.clientName, 120),
      clientPhone: sale.clientPhone || '',
      reason: clean(b.reason, 300),
      restocked: items.filter((i) => i.restock).reduce((s, i) => s + i.qty, 0),
      createdAt: at,
      createdBy: actorName,
      createdById: req.user.id,
    };
    collections();
    db.returns.unshift(entry);
    if (db.returns.length > 2000) db.returns.length = 2000;
    const prevReturned = Number(sale.returnedTotal || 0);
    sale.returnedTotal = round(prevReturned + requestedRefund);
    if (isCorrection) {
      sale.correctedQty = (sale.correctedQty || 0) + items.reduce((s, i) => s + i.qty, 0);
    } else {
      sale.returnedQty = (sale.returnedQty || 0) + items.reduce((s, i) => s + i.qty, 0);
    }
    sale.hasReturns = true;
    sale.lastReturnAt = at;
    if (requestedRefund > 0 && method !== 'avoir') {
      try {
        postExpense(db, {
          id: uid('exp_'), storeId: entry.storeId, label: `${returnTypeLabel(type)} ${entry.number} — vente ${sale.number}`,
          category: 'Retour marchandise', amount: requestedRefund, paymentMethod: method === 'en ligne' ? 'en ligne' : method,
          date: at.slice(0, 10), supplier: entry.clientName || 'Client', note: entry.reason, createdAt: at,
          createdBy: actorName, returnId: entry.id,
        });
      } catch (err) { console.error('Comptabilité retour :', err.message); }
    }
    save({ immediate: true });
    audit({
      action: 'return_create', actor: authz.delegatedTo || authz.actor || req.user, storeId: entry.storeId, target: entry.id,
      label: `${returnTypeLabel(type)} ${entry.number} · vente ${sale.number} · remboursé ${requestedRefund}`,
      before: { returnedTotal: prevReturned }, after: { refundAmount: requestedRefund, items: items.length, exchangeItems: exchangeItems.length },
      reason: entry.reason, ownerAuthorized: authz.byOwner || !!b.ownerPin, severity: 'warning',
    });
    notify({
      type: 'return', severity: 'warning', storeId: entry.storeId,
      title: `${returnTypeLabel(type)} · ${entry.number}`,
      message: `${items.map((i) => `${i.qty}× ${i.name}`).join(', ')} ${type === 'echange' ? 'échangé(s)' : isCorrection ? 'corrigé(s) — sans effet sur le stock ni sur l’argent' : 'retourné(s)'} sur la vente ${sale.number}${requestedRefund ? ` · remboursé ${requestedRefund} ${db.settings.currency || ''}` : ''}.`,
      actor: actorName, meta: { returnId: entry.id, saleId: sale.id, storeId: entry.storeId },
    });
    res.status(201).json({ ...returnOut(db, entry), sale: { id: sale.id, number: sale.number, returnedTotal: sale.returnedTotal } });
  }));

  /* ================= Indicateurs ================= */
  app.get('/api/stats/inventory', requireAuth, requirePerm('reports.stock'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const days = Number(req.query.days || 30);
    res.json(inventoryKpis(db, { storeId: req.user.role === 'owner' && req.query.all === '1' ? '' : scope.id, days }));
  }));
}

function productByIdOrFail(db, id) {
  const product = db.products.find((p) => p.id === id);
  if (!product) fail(404, 'Produit introuvable');
  return product;
}

export { lotOut, returnOut, returnTypeLabel };
