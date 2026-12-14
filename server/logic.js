import { getDb, uid, nowISO, save } from './store.js';
import { notify } from './events.js';

/* ------------------------------------------------------------------ */
/*  Helpers produits / stock                                           */
/* ------------------------------------------------------------------ */
export function productById(id) {
  return getDb().products.find((p) => p.id === id);
}

export function stockOf(productId) {
  const p = productById(productId);
  return p ? Number(p.stock || 0) : 0;
}

export function thresholdOf(product) {
  const db = getDb();
  const t = Number(product?.alertThreshold);
  if (Number.isFinite(t) && t >= 0) return t;
  return Number(db.settings.defaultAlertThreshold ?? 5);
}

export function stockState(product) {
  if (product.kind === 'service') return 'ok';
  const qty = Number(product.stock || 0);
  if (qty <= 0) return 'out';
  if (qty <= thresholdOf(product)) return 'low';
  return 'ok';
}

export function addMovement({ productId, type, qty, reason = '', actor = '', ref = null }) {
  const db = getDb();
  const product = productById(productId);
  if (!product || product.kind === 'service') return null;
  const quantity = Number(qty);
  const before = Number(product.stock || 0);
  const delta = type === 'out' ? -Math.abs(quantity) : Math.abs(quantity);
  const after = before + delta;
  product.stock = after;
  product.updatedAt = nowISO();
  const mv = {
    id: uid('mvt_'),
    storeId: product.storeId,
    productId,
    productName: product.name,
    type, // in | out | adjust
    qty: quantity,
    before,
    after,
    reason,
    actor,
    ref,
    createdAt: nowISO(),
  };
  db.movements.unshift(mv);
  if (db.movements.length > 5000) db.movements.length = 5000;
  save();
  checkStockAlerts(product, actor);
  return mv;
}

export function setStock({ productId, newQty, reason = 'Inventaire', actor = '' }) {
  const db = getDb();
  const product = productById(productId);
  if (!product || product.kind === 'service') return null;
  const before = Number(product.stock || 0);
  const after = Number(newQty);
  product.stock = after;
  product.updatedAt = nowISO();
  const mv = {
    id: uid('mvt_'),
    storeId: product.storeId,
    productId,
    productName: product.name,
    type: 'adjust',
    qty: after - before,
    before,
    after,
    reason,
    actor,
    ref: null,
    createdAt: nowISO(),
  };
  db.movements.unshift(mv);
  save();
  checkStockAlerts(product, actor);
  return mv;
}

const lastAlert = new Map();

export function checkStockAlerts(product, actor = '') {
  if (product.kind === 'service' || !getDb().settings.lowStockAlerts) return;
  const state = stockState(product);
  const key = `${product.id}:${state}`;
  const prev = lastAlert.get(product.id);
  if (state === 'ok') {
    lastAlert.set(product.id, 'ok');
    return;
  }
  if (prev === state) return; // évite le spam
  lastAlert.set(product.id, state);
  const db = getDb();
  const cur = db.settings.currency || 'FCFA';
  const stock = Number(product.stock || 0);
  const seuil = thresholdOf(product);
  const alertBase = {
    items: [{
      name: product.name,
      qty: stock,
      unit: product.unit || '',
      price: Number(product.price || 0),
      lineTotal: stock * Number(product.price || 0),
      stock,
      note: stock <= 0 ? 'RUPTURE TOTALE — réapprovisionnement urgent' : `Seuil d'alerte : ${seuil}`,
    }],
    total: null,
    imageUrl: product.image || '',
  };

  if (state === 'out') {
    notify({
      type: 'out_of_stock',
      title: `Rupture : ${product.name}`,
      message: `Le stock de « ${product.name} » est épuisé (0 ${product.unit || 'unité'}). `
        + `Prix de vente : ${money(product.price, cur)}. Réapprovisionnez vite.`,
      actor,
      severity: 'danger',
      meta: { productId: product.id },
      alert: {
        ...alertBase,
        extraLines: [
          '🚫 Plus rien en stock : les ventes de cet article sont bloquées',
          `🏷️ Prix de vente : ${money(product.price, cur)}`,
        ],
      },
    });
  } else {
    notify({
      type: 'low_stock',
      title: `Stock bas : ${product.name}`,
      message: `Il ne reste que ${stock} ${product.unit || 'unité(s)'} de « ${product.name} » (seuil ${seuil}).`,
      actor,
      severity: 'warning',
      meta: { productId: product.id },
      alert: {
        ...alertBase,
        extraLines: [
          `⚠️ Stock restant : ${stock} ${product.unit || ''} (seuil ${seuil})`,
          `🏷️ Prix de vente : ${money(product.price, cur)}`,
        ],
      },
    });
  }
}

/* ------------------------------------------------------------------ */
/*  Monnaie / formatage                                                */
/* ------------------------------------------------------------------ */
export function money(n, currency = 'FCFA') {
  const value = Math.round(Number(n) || 0);
  const s = value.toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
  return `${s} ${currency}`;
}

/* ------------------------------------------------------------------ */
/*  Statistiques                                                       */
/* ------------------------------------------------------------------ */
export function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function sameDay(a, b) {
  const d1 = new Date(a);
  const d2 = new Date(b);
  return d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate();
}

export function saleTotals(sale) {
  const total = Number(sale.total || 0);
  const paid = Number(sale.paid || 0);
  const due = Math.max(0, total - paid);
  return { total, paid, due };
}

export function computeStockValue() {
  const db = getDb();
  return db.products.reduce((sum, p) => {
    const qty = Number(p.stock || 0);
    const cost = Number(p.cost || 0);
    return sum + Math.max(0, qty) * cost;
  }, 0);
}

export function alertProducts() {
  return getDb().products
    .filter((p) => p.active !== false)
    .map((p) => ({ ...p, state: stockState(p) }))
    .filter((p) => p.state !== 'ok')
    .sort((a, b) => (a.stock || 0) - (b.stock || 0));
}
