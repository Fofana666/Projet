/* ==================================================================
   Miroir relationnel PostgreSQL (Supabase) — priorité 3 de la feuille de route
   ------------------------------------------------------------------
   Le document JSON reste la source de vérité tant qu’un seul serveur écrit
   (voir SUPABASE.md). En complément, chaque enregistrement est recopié dans
   des tables PostgreSQL typées et indexées, avec clés étrangères, dans le
   schéma privé `gestistock` :

     gestistock.tenants        (instance_id → une entreprise GestiStock)
     gestistock.stores, users, categories, suppliers, clients, products,
     variants, lots, sales, sale_items, payments_orders, returns,
     replenishments, transfers, expenses, movements, audit_log,
     notifications, push_subscriptions, settings (1 ligne JSON par tenant)

   Ce miroir permet aux lectures analytiques et aux sauvegardes SQL de
   s’appuyer sur PostgreSQL, sans casser le fonctionnement hors ligne du
   document JSON. Il est alimenté par `mirrorRelational(db)` après chaque
   écriture confirmée (désactivable avec GESTISTOCK_RELATIONAL=0).

   Tables créées par : supabase/migrations/20261215161500_gestistock_relational.sql
   ================================================================== */
import { createSupabaseClient, supabaseConfig } from './supabase.js';

const SCHEMA = 'gestistock';
const TABLES = ['settings', 'stores', 'users', 'products', 'variants', 'lots', 'sales', 'sale_items',
  'payment_orders', 'returns', 'replenishments', 'transfers', 'expenses', 'movements', 'notifications',
  'push_subscriptions', 'audit_log', 'clients', 'suppliers', 'categories'];

export function relationalRequested(env = process.env) {
  if (String(env.GESTISTOCK_RELATIONAL || '').trim() === '0') return false;
  return !!supabaseConfig(env);
}

const text = (v, max = 200) => (v === null || v === undefined ? null : String(v).slice(0, max));
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const bool = (v) => (v === null || v === undefined ? null : !!v);
const iso = (v) => (v ? String(v).slice(0, 40) : null);

function productRow(p, instanceId) {
  return {
    instance_id: instanceId, id: String(p.id), store_id: text(p.storeId, 80), name: text(p.name, 240),
    sku: text(p.sku, 80), barcode: text(p.barcode, 80), kind: text(p.kind || 'product', 20),
    category_id: text(p.categoryId, 80), supplier_id: text(p.supplierId, 80), unit: text(p.unit, 40),
    price: num(p.price) ?? 0, cost: num(p.cost) ?? 0, stock: num(p.stock) ?? 0,
    alert_threshold: num(p.alertThreshold ?? p.stockMinimum), active: bool(p.active !== false),
    created_at: iso(p.createdAt), updated_at: iso(p.updatedAt),
  };
}
function variantRows(products, instanceId) {
  const rows = [];
  for (const p of products) for (const v of p.variants || []) rows.push({
    instance_id: instanceId, id: String(v.id), product_id: String(p.id), store_id: text(p.storeId, 80),
    name: text(v.name, 160), sku: text(v.sku, 80), barcode: text(v.barcode, 80),
    price: num(v.price), cost: num(v.cost), stock: num(v.stock), active: bool(v.active !== false),
  });
  return rows;
}
function saleRows(db, instanceId) {
  const sales = [];
  const items = [];
  for (const s of db.sales || []) {
    sales.push({
      instance_id: instanceId, id: String(s.id), store_id: text(s.storeId, 80), number: text(s.number, 40),
      client_id: text(s.clientId, 80), client_name: text(s.clientName, 160), cashier_id: text(s.cashierId, 80),
      cashier_name: text(s.cashierName, 160), payment_method: text(s.paymentMethod, 40),
      subtotal: num(s.subtotal) ?? 0, discount: num(s.discount) ?? 0, tax: num(s.tax) ?? 0,
      total: num(s.total) ?? 0, paid: num(s.paid) ?? 0, due: num(s.due ?? Math.max(0, Number(s.total || 0) - Number(s.paid || 0))) ?? 0,
      cancelled: bool(s.cancelled), created_at: iso(s.createdAt),
      online_order_id: text(s.onlineOrderId, 80), returned_total: num(s.returnedTotal ?? 0) ?? 0,
    });
    (s.items || []).forEach((it, index) => items.push({
      instance_id: instanceId, sale_id: String(s.id), line_no: index + 1, product_id: text(it.productId, 80),
      variant_id: text(it.variantId, 80), name: text(it.name, 240), qty: num(it.qty) ?? 0,
      price: num(it.price) ?? 0, cost: num(it.cost) ?? 0, line_total: num(it.lineTotal ?? Number(it.qty || 0) * Number(it.price || 0)) ?? 0,
    }));
  }
  return { sales, items };
}

/* Construit les lignes de toutes les tables à partir du document GestiStock. */
export function relationalRows(db, instanceId) {
  const stores = (db.stores || []).map((s) => ({
    instance_id: instanceId, id: String(s.id), name: text(s.name, 200), address: text(s.address, 300),
    phone: text(s.phone, 40), manager: text(s.manager, 160), activity: text(s.activity, 20),
    active: bool(s.active !== false), created_at: iso(s.createdAt),
  }));
  const users = (db.users || []).map((u) => ({
    instance_id: instanceId, id: String(u.id), name: text(u.name, 120), role: text(u.role, 20),
    phone: text(u.phone, 40), active: bool(u.active !== false), store_ids: Array.isArray(u.storeIds) ? u.storeIds.map((x) => String(x)) : [],
    created_at: iso(u.createdAt),
  }));
  const categories = (db.categories || []).map((c) => ({
    instance_id: instanceId, id: String(c.id), store_id: text(c.storeId, 80), name: text(c.name, 120), color: text(c.color, 20),
  }));
  const suppliers = (db.suppliers || []).map((s) => ({
    instance_id: instanceId, id: String(s.id), name: text(s.name, 160), phone: text(s.phone, 40), note: text(s.note, 400),
  }));
  const clients = (db.clients || []).map((c) => ({
    instance_id: instanceId, id: String(c.id), store_id: text(c.storeId, 80), name: text(c.name, 160),
    phone: text(c.phone, 40), debt: num(c.debt) ?? 0, points: num(c.points) ?? 0, note: text(c.note, 400),
    created_at: iso(c.createdAt),
  }));
  const products = (db.products || []).map((p) => productRow(p, instanceId));
  const variants = variantRows(db.products || [], instanceId);
  const lots = (db.lots || []).map((l) => ({
    instance_id: instanceId, id: String(l.id), product_id: String(l.productId), store_id: text(l.storeId, 80),
    number: text(l.number, 80), expires_at: iso(l.expiresAt), qty: num(l.qty) ?? 0,
    remaining_qty: num(l.remainingQty ?? l.qty) ?? 0, cost: num(l.cost), supplier_name: text(l.supplierName, 160),
    status: text(l.status || 'active', 20), received_at: iso(l.receivedAt), dispose_reason: text(l.disposeReason, 200),
  }));
  const { sales, items } = saleRows(db, instanceId);
  const paymentOrders = (db.paymentOrders || []).map((o) => ({
    instance_id: instanceId, id: String(o.id), store_id: text(o.storeId, 80), number: text(o.number, 40),
    token: text(o.token, 80), status: text(o.status, 20), provider: text(o.provider, 20),
    provider_ref: text(o.providerRef, 120), customer_name: text(o.customerName, 160),
    customer_phone: text(o.customerPhone, 40), customer_email: text(o.customerEmail, 160),
    currency: text(o.currency, 12), total: num(o.total) ?? 0,
    reserved_qty: num(o.reservedQty) ?? 0, sale_id: text(o.saleId, 80), sale_number: text(o.saleNumber, 40),
    created_at: iso(o.createdAt), paid_at: iso(o.paidAt), expires_at: iso(o.expiresAt), refunded_at: iso(o.refundedAt),
  }));
  const returns = (db.returns || []).map((r) => ({
    instance_id: instanceId, id: String(r.id), store_id: text(r.storeId, 80), number: text(r.number, 40),
    sale_id: text(r.saleId, 80), sale_number: text(r.saleNumber, 40), type: text(r.type || 'retour', 20),
    refund_amount: num(r.refundAmount) ?? 0, refund_method: text(r.refundMethod, 40),
    reason: text(r.reason, 400), created_by: text(r.createdBy, 120), created_at: iso(r.createdAt),
    items: JSON.stringify(r.items || []),
  }));
  const replenishments = (db.replenishments || []).map((r) => ({
    instance_id: instanceId, id: String(r.id), number: text(r.number, 40), from_store_id: text(r.fromStoreId, 80),
    to_store_id: text(r.toStoreId, 80), status: text(r.status, 20), priority: text(r.priority, 20),
    note: text(r.note, 400), transfer_id: text(r.transferId, 80),
    created_by: text(r.createdBy, 120), created_at: iso(r.createdAt), decided_at: iso(r.decidedAt),
    items: JSON.stringify(r.items || []),
  }));
  const transfers = (db.transfers || []).map((t) => ({
    instance_id: instanceId, id: String(t.id), number: text(t.number, 40),
    from_store_id: text(t.fromStoreId, 80), to_store_id: text(t.toStoreId, 80),
    status: text(t.status, 20), created_by: text(t.createdBy, 120), created_at: iso(t.createdAt),
    sent_at: iso(t.sentAt), received_at: iso(t.receivedAt), items: JSON.stringify(t.items || []),
  }));
  const expenses = (db.expenses || []).map((e) => ({
    instance_id: instanceId, id: String(e.id), store_id: text(e.storeId, 80), label: text(e.label, 240),
    category: text(e.category, 80), amount: num(e.amount) ?? 0, payment_method: text(e.paymentMethod, 40),
    created_by: text(e.createdBy, 120), created_at: iso(e.createdAt),
  }));
  const movements = (db.movements || []).slice(-2000).map((m) => ({
    instance_id: instanceId, id: String(m.id), product_id: text(m.productId, 80), store_id: text(m.storeId, 80),
    type: text(m.type, 20), qty: num(m.qty) ?? 0, reason: text(m.reason, 300),
    actor: text(m.actor, 120), ref: text(m.ref, 80), created_at: iso(m.createdAt),
  }));
  const notifications = (db.notifications || []).slice(0, 500).map((n) => ({
    instance_id: instanceId, id: String(n.id), store_id: text(n.storeId, 80), type: text(n.type, 40),
    title: text(n.title, 300), message: text(n.message, 2000), actor: text(n.actor, 120),
    severity: text(n.severity, 20), created_at: iso(n.createdAt),
  }));
  const pushSubscriptions = (db.pushSubscriptions || []).map((p) => ({
    instance_id: instanceId, id: String(p.id), user_id: text(p.userId, 80), store_id: text(p.storeId, 80),
    endpoint: text(p.endpoint, 500), created_at: iso(p.createdAt), updated_at: iso(p.updatedAt),
  }));
  const auditLog = (db.audit || []).slice(-1000).map((a) => ({
    instance_id: instanceId, id: String(a.id), action: text(a.action, 60), actor_name: text(a.actorName, 120),
    actor_role: text(a.actorRole, 20), store_id: text(a.storeId, 80), target: text(a.target, 120),
    label: text(a.label, 300), severity: text(a.severity, 20), created_at: iso(a.createdAt),
  }));
  const settings = [{
    instance_id: instanceId, document: JSON.stringify(db.settings || {}),
    online_payments_enabled: bool(db.settings?.onlinePaymentsEnabled),
    push_enabled: bool(db.settings?.pushEnabled), currency: text(db.settings?.currency, 12),
    daily_report_hour: text(db.settings?.dailyReportHour, 8), updated_at: iso(db.meta?.updatedAt || new Date().toISOString()),
  }];
  return {
    settings, stores, users, categories, suppliers, clients, products, variants, lots,
    sales, sale_items: items, payment_orders: paymentOrders, returns, replenishments, transfers,
    expenses, movements, notifications, push_subscriptions: pushSubscriptions, audit_log: auditLog,
  };
}

export function createRelationalMirror(options = {}) {
  const config = options.url && options.key ? supabaseConfig({
    SUPABASE_URL: options.url, SUPABASE_SERVICE_ROLE_KEY: options.key,
    GESTISTOCK_INSTANCE_ID: options.instanceId || 'primary',
  }) : supabaseConfig();
  if (!config) throw new Error('Supabase n’est pas configuré.');
  const { url, key, instanceId } = config;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs ?? 15000);
  const base = new URL(url).origin;

  async function request(route, { method = 'GET', body, prefer, single } = {}) {
    const headers = {
      Accept: 'application/json', apikey: key, Authorization: `Bearer ${key}`,
      'Accept-Profile': SCHEMA, 'Content-Profile': SCHEMA,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(new URL(`/rest/v1/${route}`, base), {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, redirect: 'error',
      });
      const textBody = await response.text();
      let data = null;
      if (textBody) { try { data = JSON.parse(textBody); } catch { data = null; } }
      if (!response.ok) {
        const error = new Error(`Miroir PostgreSQL indisponible (${response.status}).`);
        error.status = 503; error.code = 'GS_RELATIONAL_HTTP'; error.detail = textBody.slice(0, 300);
        throw error;
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') {
        const timeout = new Error('Le miroir PostgreSQL ne répond pas dans le délai imparti.');
        timeout.status = 503; timeout.code = 'GS_RELATIONAL_TIMEOUT';
        throw timeout;
      }
      if (error.code === 'GS_RELATIONAL_HTTP') throw error;
      const network = new Error('Impossible de joindre PostgreSQL (Supabase) pour le miroir.');
      network.status = 503; network.code = 'GS_RELATIONAL_NETWORK';
      throw network;
    } finally { clearTimeout(timer); }
  }

  const instanceFilter = () => `instance_id=eq.${encodeURIComponent(instanceId)}`;

  async function insert(table, rows, conflictColumns = 'instance_id,id') {
    if (!rows.length) return { table, rows: 0 };
    const chunkSize = 500;
    for (let i = 0; i < rows.length; i += chunkSize) {
      await request(`${table}?on_conflict=${conflictColumns}`, {
        method: 'POST', body: rows.slice(i, i + chunkSize),
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
    }
    return { table, rows: rows.length };
  }
  async function clear(table) {
    await request(`${table}?${instanceFilter()}`, { method: 'DELETE' });
    return { table, rows: 0 };
  }

  /* Ordre de suppression : enfants → parents ; d’insertion : parents → enfants.
     (les clés étrangères sont déclarées avec ON DELETE CASCADE / SET NULL) */
  const DELETE_ORDER = ['sale_items', 'variants', 'lots', 'payment_orders', 'returns', 'replenishments',
    'transfers', 'push_subscriptions', 'audit_log', 'notifications', 'movements', 'expenses', 'sales',
    'products', 'clients', 'suppliers', 'users', 'stores', 'categories'];
  /* products AVANT clients/suppliers : les références croisées sont nullables,
     mais les produits citent catégories et fournisseurs. */
  const INSERT_ORDER = ['stores', 'users', 'categories', 'suppliers', 'clients', 'products', 'variants', 'lots',
    'sales', 'sale_items', 'payment_orders', 'returns', 'replenishments', 'transfers', 'expenses', 'movements',
    'notifications', 'push_subscriptions', 'audit_log'];

  return {
    instanceId,
    /* Crée la ligne entreprise (tenant) si elle n’existe pas : les autres tables y font référence. */
    async ensureTenant(name = 'GestiStock') {
      await request('tenants?on_conflict=instance_id', {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: [{ instance_id: instanceId, name: String(name || 'GestiStock').slice(0, 200) }],
      });
    },
    /* Remplace intégralement le miroir d’une instance à partir du document GestiStock (idempotent). */
    async mirror(db) {
      const rows = relationalRows(db, instanceId);
      await this.ensureTenant(db?.settings?.businessName || 'GestiStock');
      for (const table of DELETE_ORDER) await clear(table);
      await clear('settings');
      const done = [];
      for (const table of INSERT_ORDER) done.push(await insert(table, rows[table] || []));
      done.push(await insert('settings', rows.settings, 'instance_id'));
      return { instanceId, tables: done.length + 1, rows: done.reduce((s, r) => s + r.rows, 0), at: new Date().toISOString() };
    },
    async health() {
      for (const table of TABLES) {
        await request(`${table}?instance_id=eq.${encodeURIComponent(instanceId)}&select=instance_id&limit=1`);
      }
      return { ok: true, instanceId, tables: TABLES.length };
    },
  };
}

let mirrorTimer = null;
let pending = null;
let lastResult = null;
let lastError = null;

export function relationalStatus() {
  return {
    enabled: relationalRequested(),
    lastResult,
    lastError: lastError ? String(lastError.message || lastError) : null,
  };
}

/* Programme une synchronisation du miroir (groupée, jamais bloquante pour la requête).
   Les erreurs sont conservées dans relationalStatus() et Journalisées une fois. */
export function scheduleRelationalMirror(db) {
  if (!relationalRequested() || !db) return;
  pending = db;
  if (mirrorTimer) return;
  mirrorTimer = setTimeout(async () => {
    mirrorTimer = null;
    const snapshot = pending; pending = null;
    if (!snapshot) return;
    try {
      const mirror = createRelationalMirror();
      lastResult = await mirror.mirror(snapshot);
      lastError = null;
    } catch (error) {
      lastError = error;
      console.error('Miroir PostgreSQL :', error.message);
    }
  }, 2000);
  mirrorTimer.unref?.();
}

/* Résumé en lecture depuis les tables PostgreSQL (sert au diagnostic et aux
   rapports SQL) — indépendant du document JSON, donc utilisable pour vérifier
   que le miroir est bien à jour. */
export async function relationalReport(options = {}) {
  const config = options.url && options.key ? supabaseConfig({
    SUPABASE_URL: options.url, SUPABASE_SERVICE_ROLE_KEY: options.key,
    GESTISTOCK_INSTANCE_ID: options.instanceId || 'primary',
  }) : supabaseConfig();
  if (!config) throw new Error('Supabase n’est pas configuré.');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const base = new URL(config.url).origin;
  const headers = {
    Accept: 'application/json', apikey: config.key, Authorization: `Bearer ${config.key}`, 'Accept-Profile': SCHEMA,
  };
  const count = async (table, query = '') => {
    const url = new URL(`/rest/v1/${table}?instance_id=eq.${encodeURIComponent(config.instanceId)}${query}&select=id&limit=5000`, base);
    const res = await fetchImpl(url, { headers, method: 'GET', redirect: 'error' });
    if (!res.ok) throw new Error(`Lecture ${table} impossible (${res.status}).`);
    const rows = await res.json();
    return Array.isArray(rows) ? rows.length : 0;
  };
  const [stores, products, sales, orders, lots, returns, replenishments, push] = await Promise.all([
    count('stores'), count('products'), count('sales'), count('payment_orders'), count('lots'), count('returns'), count('replenishments'),
    (async () => {
      const url = new URL(`/rest/v1/push_subscriptions?instance_id=eq.${encodeURIComponent(config.instanceId)}&select=id&limit=5000`, base);
      const res = await fetchImpl(url, { headers, method: 'GET', redirect: 'error' });
      return res.ok ? (await res.json()).length : 0;
    })(),
  ]);
  return { instanceId: config.instanceId, counts: { stores, products, sales, paymentOrders: orders, lots, returns, replenishments, pushSubscriptions: push } };
}

export async function flushRelationalMirror(db) {
  if (!relationalRequested() || !db) return null;
  try {
    const mirror = createRelationalMirror();
    lastResult = await mirror.mirror(db);
    lastError = null;
    return lastResult;
  } catch (error) {
    lastError = error;
    throw error;
  }
}
