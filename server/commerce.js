/* ==================================================================
   Pack « commerce professionnel »
   Fidélité, sessions de caisse, inventaires, promotions, dépenses,
   reçus publics, carnet de crédit, tableau de bord avancé.
   ================================================================== */
import express from 'express';
import crypto from 'node:crypto';
import { getDb, save, uid, nowISO } from './store.js';
import { broadcastCash } from './live.js';
import { hashPin, verifyPin, can } from './auth.js';
import { audit } from './audit.js';

const fail = (status, message, extra) => {
  const err = new Error(message);
  err.status = status;
  err.extra = extra;
  throw err;
};
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status) || 500;
  if (status >= 500) console.error(err);
  return res.status(status).json({
    error: status >= 500 ? 'Erreur serveur' : (err?.message || 'Requête refusée'),
    ...(err?.extra || {}),
  });
});
const round = (n) => Math.round(Number(n) || 0);
const today = () => new Date().toISOString().slice(0, 10);
const dayStart = (d = new Date()) => new Date(new Date(d).setHours(0, 0, 0, 0)).toISOString();
const publicToken = () => crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, '');

/* ------------------------------------------------------------------ */
/*  Installation des réglages / tables manquantes                      */
/* ------------------------------------------------------------------ */
export function migrationCommerce(db) {
  const s = db.settings;
  if (!db.meta || typeof db.meta !== 'object') db.meta = {};
  const ownerCountry = String(s.paymentCountry || s.ownerPhoneCountry || 'CI').trim().toUpperCase() || 'CI';
  const defaults = {
    loyaltyEnabled: false,
    loyaltyPointPerAmount: 1000,       // 1 point par 1 000 FCFA dépensés
    loyaltyPointValue: 5,              // 1 point = 5 FCFA de remise
    loyaltyMinRedeem: 20,
    cashSessionsEnabled: true,
    cashOpenFloat: 0,
    invoicesEnabled: false,
    invoicePrefix: 'FA',
    autoCreditReminderDays: 7,
    autoBackupHours: Number(s.autoBackupHours ?? 0),
    dailyReminderHour: 20,
    stockCountReminderDays: 30,
    receiptPublic: true,               // reçu partageable par lien
    mobileMoneyNumbers: { wave: '', orange: '', mtn: '', moov: '' },
    /* Multi-devises : devise principale + devise secondaire (taux manuel).
       Les montants sont TOUJOURS stockés dans la devise principale. */
    secondaryCurrency: '',
    secondaryRate: 0,              // 1 devise principale = X devise secondaire
    secondaryEnabled: false,
    /* Comptabilité SYSCOHADA simplifiée */
    companyTaxId: '',              // IFU / NIF
    companyRccm: '',               // RCCM
    vatNumber: '',                 // numéro de TVA
    /* Côte d'Ivoire : TVA standard de 18 % active par défaut sur les
       factures (modifiable/désactivable dans Mentions légales). Ce défaut
       ne s'applique que si le réglage n'a jamais été enregistré. */
    vatEnabled: ownerCountry === 'CI',
    vatRate: 18,
    /* Facture client toutes taxes comprises par défaut en Côte d’Ivoire :
       les prix saisis sont TTC et la TVA (18 %) est incluse dedans. */
    vatMode: ownerCountry === 'CI' ? 'inclus' : 'exclu',
    /* Taxes additionnelles éventuelles (nom + taux %), elles aussi
       comprises dans le prix TTC quand vatMode = 'inclus'.
       Exemple : [{ name: 'Taxe locale', rate: 2 }] */
    additionalTaxes: [],
    invoiceYear: 0,
    /* Fidélité avancée */
    loyaltyRedeemOnline: true,
    loyaltyBirthdayGift: 50,       // points offerts le jour de l'anniversaire
    /* Crédit : relances automatiques */
    creditReminderWhatsapp: false,
  };
  for (const [k, v] of Object.entries(defaults)) {
    if (s[k] === undefined) s[k] = v;
  }
  /* Une seule fois : les installations ivoiriennes déjà créées avec le
     mode « HT + TVA ajoutée » par défaut passent en présentation
     toutes taxes comprises (TTC), comme demandé pour la facture remise
     au client. Les réglages faits ensuite restent libres. */
  if (ownerCountry === 'CI' && !db.meta.invoiceTaxesTtcV1) {
    if (s.vatMode === 'exclu') s.vatMode = 'inclus';
    db.meta.invoiceTaxesTtcV1 = true;
  }
  for (const key of ['cashSessions', 'stockCounts', 'promotions', 'expenses']) {
    if (!Array.isArray(db[key])) db[key] = [];
  }
  return db;
}

/* ------------------------------------------------------------------ */
/*  Fidélité                                                           */
/* ------------------------------------------------------------------ */
function tiers(db) {
  return [
    { id: 'bronze', label: 'Bronze', min: 0 },
    { id: 'argent', label: 'Argent', min: Number(db.settings.loyaltySilver ?? 500) },
    { id: 'or', label: 'Or', min: Number(db.settings.loyaltyGold ?? 1500) },
    { id: 'platine', label: 'Platine', min: Number(db.settings.loyaltyPlatinum ?? 4000) },
  ];
}

export function tierOf(points, db = getDb()) {
  const list = tiers(db);
  let current = list[0];
  for (const t of list) if (points >= t.min) current = t;
  return current;
}

export function loyaltySummary(db = getDb()) {
  const clients = db.clients || [];
  const total = clients.reduce((sum, c) => sum + Number(c.points || 0), 0);
  const members = clients.filter((c) => Number(c.points || 0) > 0 || c.loyaltyJoined).length;
  return {
    enabled: !!db.settings.loyaltyEnabled,
    pointPerAmount: Number(db.settings.loyaltyPointPerAmount || 1000),
    pointValue: Number(db.settings.loyaltyPointValue || 5),
    minRedeem: Number(db.settings.loyaltyMinRedeem || 20),
    totalPoints: total,
    members,
    value: total * Number(db.settings.loyaltyPointValue || 5),
    tiers: tiers(db),
  };
}

/* ------------------------------------------------------------------ */
/*  Promotions (remises automatiques)                                  */
/* ------------------------------------------------------------------ */
export function activePromos(db = getDb()) {
  const now = Date.now();
  return (db.promotions || []).filter((p) => {
    if (p.active === false) return false;
    if (p.startsAt && new Date(p.startsAt).getTime() > now) return false;
    if (p.endsAt && new Date(p.endsAt).getTime() < now) return false;
    return true;
  });
}

/** Meilleure remise applicable à un produit (ou au ticket). */
export function promoForProduct(product, db = getDb()) {
  const promos = activePromos(db).filter((p) => !p.categoryId
    || p.categoryId === product.categoryId);
  let best = null;
  for (const p of promos) {
    if (p.productId && p.productId !== product.id) continue;
    const price = Number(product.price || 0);
    const newPrice = p.percent
      ? Math.round(price * (1 - Number(p.percent) / 100))
      : Math.max(0, Number(p.fixedPrice ?? price));
    if (!best || newPrice < best.price) {
      best = { id: p.id, label: p.label || `${p.percent ? `${p.percent}%` : 'prix promo'}`, price: newPrice, base: price };
    }
  }
  return best && best.price < best.base ? best : null;
}

/* ------------------------------------------------------------------ */
/*  Sessions de caisse (ouverture / clôture / écart)                   */
/* ------------------------------------------------------------------ */
export function openSessionOf(db, storeId) {
  return (db.cashSessions || []).find((s) => s.storeId === storeId && s.status === 'open') || null;
}

export function sessionTotals(db, session) {
  const sales = (db.sales || []).filter((s) => s.createdAt >= session.openedAt && !s.cancelled
    && s.storeId === session.storeId);
  const byMethod = {};
  let cash = 0;
  for (const s of sales) {
    const paid = Number(s.paid || 0);
    byMethod[s.paymentMethod] = (byMethod[s.paymentMethod] || 0) + paid;
    if (s.paymentMethod === 'espèces' || s.paymentMethod === 'mixte') cash += Number(s.cashPart ?? paid);
  }
  const expenses = (db.expenses || []).filter((e) => e.createdAt >= session.openedAt
    && e.storeId === session.storeId && (e.paymentMethod || 'espèces') === 'espèces');
  const expenseTotal = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
  const credits = sales.filter((s) => s.paymentMethod === 'crédit' || Number(s.paid) < Number(s.total));
  const creditTotal = credits.reduce((s, e) => s + Number(e.total || 0) - Number(e.paid || 0), 0);
  const movements = (session.movements || []);
  const dropTotal = movements.filter((m) => m.type === 'drop').reduce((s, m) => s + Number(m.amount || 0), 0);
  const inTotal = movements.filter((m) => m.type === 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
  const expected = round(Number(session.openingFloat || 0) + cash - expenseTotal - dropTotal + inTotal);
  return {
    salesCount: sales.length,
    salesTotal: sales.reduce((s, e) => s + Number(e.total || 0), 0),
    cashSales: round(cash),
    byMethod,
    expenseTotal,
    creditTotal,
    dropTotal,
    inTotal,
    expectedCash: expected,
    moyenne: sales.length ? round(sales.reduce((s, e) => s + Number(e.total || 0), 0) / sales.length) : 0,
    topProducts: topProducts(sales, 5),
  };
}

function topProducts(sales, limit = 5) {
  const map = new Map();
  for (const s of sales) {
    for (const it of s.items || []) {
      const cur = map.get(it.productId) || { name: it.name, qty: 0, total: 0 };
      cur.qty += Number(it.qty || 0);
      cur.total += Number(it.lineTotal || 0);
      map.set(it.productId, cur);
    }
  }
  return [...map.values()].sort((a, b) => b.total - a.total).slice(0, limit);
}

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */
export function mountCommerce(app, { requireAuth, requirePerm, writeStore, scopeOf, inStore }) {
  const owner = (req) => req.user?.role === 'owner' || can(req.user, '*');

  /* ---------------------------- Fidélité ------------------------- */
  app.get('/api/loyalty', requireAuth, wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const rows = db.clients.filter((c) => (c.storeId || scope.id) === scope.id)
      .map((c) => ({
        id: c.id, name: c.name, phone: c.phone || '',
        points: Number(c.points || 0),
        tier: tierOf(Number(c.points || 0), db),
        value: round(Number(c.points || 0) * Number(db.settings.loyaltyPointValue || 5)),
        lastVisit: c.lastVisitAt || '',
      }))
      .sort((a, b) => b.points - a.points);
    res.json({ ...loyaltySummary(db), clients: rows });
  }));

  app.post('/api/loyalty/:clientId/adjust', requireAuth, requirePerm('clients.manage'), wrap((req, res) => {
    const db = getDb();
    const client = db.clients.find((c) => c.id === req.params.clientId);
    if (!client) fail(404, 'Client introuvable');
    const delta = Number(req.body?.points || 0);
    if (!delta) fail(400, 'Indiquez un nombre de points (positif ou négatif)');
    if (delta < 0 && !owner(req)) fail(403, 'Retirer des points est réservé au propriétaire');
    const before = Number(client.points || 0);
    client.points = Math.max(0, before + delta);
    client.loyaltyJoined = true;
    save();
    audit({
      action: 'loyalty_adjust', actor: req.user, storeId: client.storeId,
      target: client.id, label: `Points ${client.name} : ${before} → ${client.points}`,
      before: { points: before }, after: { points: client.points },
      reason: String(req.body?.reason || 'Ajustement manuel'),
    });
    res.json({ ok: true, points: client.points, tier: tierOf(client.points, db) });
  }));

  app.post('/api/loyalty/:clientId/redeem', requireAuth, wrap((req, res) => {
    const db = getDb();
    const client = db.clients.find((c) => c.id === req.params.clientId);
    if (!client) fail(404, 'Client introuvable');
    const points = Number(req.body?.points || 0);
    const min = Number(db.settings.loyaltyMinRedeem || 20);
    if (points < min) fail(400, `Minimum ${min} points pour une remise`);
    if (Number(client.points || 0) < points) fail(400, 'Le client n’a pas assez de points');
    const value = round(points * Number(db.settings.loyaltyPointValue || 5));
    client.points = Number(client.points || 0) - points;
    save();
    audit({
      action: 'loyalty_redeem', actor: req.user, storeId: client.storeId, target: client.id,
      label: `Remise fidélité ${value} FCFA (${points} pts) — ${client.name}`,
    });
    res.json({ ok: true, value, points: client.points });
  }));

  app.put('/api/loyalty/settings', requireAuth, wrap((req, res) => {
    if (!owner(req)) fail(403, 'Réglages réservés au propriétaire');
    const db = getDb();
    const b = req.body || {};
    for (const k of ['loyaltyEnabled', 'loyaltyPointPerAmount', 'loyaltyPointValue', 'loyaltyMinRedeem']) {
      if (b[k] !== undefined) db.settings[k] = typeof b[k] === 'boolean' ? b[k] : Number(b[k]);
    }
    save();
    audit({ action: 'settings_update', actor: req.user, label: 'Réglages fidélité modifiés' });
    res.json(loyaltySummary(db));
  }));

  /* ------------------------ Sessions de caisse ------------------- */
  app.get('/api/cash-sessions', requireAuth, wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const limit = Math.min(60, Number(req.query.limit || 20));
    const open = openSessionOf(db, scope.id);
    const rows = db.cashSessions.filter((s) => s.storeId === scope.id)
      .slice(0, limit)
      .map((s) => ({
        ...s,
        totals: s.status === 'closed'
          ? { ...sessionTotals(db, s), ...(s.closing || {}) }
          : sessionTotals(db, s),
      }));
    res.json({
      current: open ? { ...open, totals: sessionTotals(db, open) } : null,
      history: rows,
    });
  }));

  app.post('/api/cash-sessions/open', requireAuth, requirePerm('pos.use'), wrap((req, res) => {
    const db = getDb();
    const store = writeStore(req);
    if (openSessionOf(db, store.id)) fail(409, 'Une session de caisse est déjà ouverte pour cette boutique');
    const opening = Math.max(0, Number(req.body?.openingFloat || db.settings.cashOpenFloat || 0));
    const session = {
      id: uid('csh_'), storeId: store.id, storeName: store.name,
      openedAt: nowISO(), openedBy: req.user.id, openedByName: req.user.name,
      openingFloat: opening, status: 'open', movements: [], closing: null,
      note: String(req.body?.note || ''),
    };
    db.cashSessions.unshift(session);
    save({ immediate: true });
    audit({ action: 'cash_open', actor: req.user, storeId: store.id, target: session.id,
      label: `Ouverture de caisse (${round(opening)} FCFA)` });
    broadcastCash('ouverture de caisse', {
      storeId: store.id, storeName: store.name, by: req.user.name, amount: round(opening),
    });
    res.status(201).json({ session, totals: sessionTotals(db, session) });
  }));

  app.post('/api/cash-sessions/movement', requireAuth, requirePerm('pos.use'), wrap((req, res) => {
    const db = getDb();
    const store = writeStore(req);
    const session = openSessionOf(db, store.id);
    if (!session) fail(400, 'Aucune session de caisse ouverte');
    const type = ['in', 'drop'].includes(req.body?.type) ? req.body.type : null;
    const amount = round(req.body?.amount);
    if (!type) fail(400, 'Type de mouvement invalide (in = entrée, drop = retrait)');
    if (!(amount > 0)) fail(400, 'Montant invalide');
    session.movements = session.movements || [];
    session.movements.push({ id: uid('mvm_'), type, amount, reason: String(req.body?.reason || ''), at: nowISO(), byName: req.user.name });
    save();
    audit({ action: type === 'drop' ? 'cash_drop' : 'cash_in', actor: req.user, storeId: store.id,
      target: session.id, label: `${type === 'drop' ? 'Retrait' : 'Entrée'} de caisse : ${round(amount)} FCFA` });
    res.json({ session, totals: sessionTotals(db, session) });
  }));

  app.post('/api/cash-sessions/close', requireAuth, requirePerm('pos.use'), wrap((req, res) => {
    const db = getDb();
    const store = writeStore(req);
    const session = openSessionOf(db, store.id);
    if (!session) fail(400, 'Aucune session de caisse ouverte');
    const counted = round(req.body?.countedCash);
    if (req.body?.countedCash === undefined) fail(400, 'Saisissez le montant compté en caisse');
    const totals = sessionTotals(db, session);
    const difference = round(counted - totals.expectedCash);
    if (req.body?.justification === undefined && Math.abs(difference) > 0) {
      // un écart doit être justifié : on le demande une fois
      fail(409, `Écart de ${difference > 0 ? '+' : ''}${difference} FCFA : justifiez avant de clôturer`, {
        expected: totals.expectedCash, counted, difference,
      });
    }
    session.status = 'closed';
    session.closedAt = nowISO();
    session.closedBy = req.user.id;
    session.closedByName = req.user.name;
    session.closing = {
      ...totals,
      countedCash: counted,
      difference,
      justification: String(req.body?.justification || ''),
    };
    save({ immediate: true });
    audit({
      action: 'cash_close', actor: req.user, storeId: store.id, target: session.id,
      label: `Clôture de caisse — compté ${counted} FCFA, écart ${difference > 0 ? '+' : ''}${difference}`,
      reason: String(req.body?.justification || ''),
      severity: Math.abs(difference) > 0 ? 'warning' : 'info',
    });
    broadcastCash('clôture de caisse', {
      storeId: store.id, storeName: store.name, by: req.user.name,
      amount: counted, difference,
    });
    res.json({ session });
  }));

  /* ---------------------------- Inventaires ---------------------- */
  app.get('/api/stock-counts', requireAuth, requirePerm('stock.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    res.json(db.stockCounts.filter((c) => c.storeId === scope.id).slice(0, 30));
  }));

  app.post('/api/stock-counts', requireAuth, requirePerm('stock.manage'), wrap((req, res) => {
    const db = getDb();
    const store = writeStore(req);
    const products = db.products.filter((p) => p.storeId === store.id && p.active !== false);
    const items = products.map((p) => ({
      productId: p.id, name: p.name, sku: p.sku || '', unit: p.unit || '',
      expected: Number(p.stock || 0), counted: null, difference: 0, cost: Number(p.cost || 0),
    }));
    const count = {
      id: uid('cnt_'), storeId: store.id, storeName: store.name,
      label: String(req.body?.label || `Inventaire du ${new Date().toLocaleDateString('fr-FR')}`),
      status: 'draft', createdAt: nowISO(), createdBy: req.user.name,
      items, closedAt: null, value: 0,
    };
    db.stockCounts.unshift(count);
    save({ immediate: true });
    res.status(201).json(count);
  }));

  app.put('/api/stock-counts/:id', requireAuth, requirePerm('stock.manage'), wrap((req, res) => {
    const db = getDb();
    const count = db.stockCounts.find((c) => c.id === req.params.id);
    if (!count) fail(404, 'Inventaire introuvable');
    if (count.status !== 'draft') fail(409, 'Cet inventaire est déjà clôturé');
    if (Array.isArray(req.body?.items)) {
      for (const row of req.body.items) {
        const it = count.items.find((x) => x.productId === row.productId);
        if (!it) continue;
        if (row.counted === null || row.counted === '') { it.counted = null; it.difference = 0; continue; }
        it.counted = Math.max(0, round(row.counted));
        it.difference = it.counted - it.expected;
      }
    }
    save();
    res.json(count);
  }));

  app.post('/api/stock-counts/:id/close', requireAuth, requirePerm('stock.manage'), wrap((req, res) => {
    const db = getDb();
    const count = db.stockCounts.find((c) => c.id === req.params.id);
    if (!count) fail(404, 'Inventaire introuvable');
    if (count.status !== 'draft') fail(409, 'Déjà clôturé');
    const apply = req.body?.apply !== false;
    let changed = 0;
    let deltaValue = 0;
    for (const it of count.items) {
      if (it.counted === null || it.difference === 0) continue;
      const p = db.products.find((x) => x.id === it.productId);
      if (!p) continue;
      const before = Number(p.stock || 0);
      deltaValue += it.difference * Number(it.cost || 0);
      if (apply) {
        p.stock = it.counted;
        db.movements.unshift({
          storeId: count.storeId, id: uid('mvt_'), productId: p.id, productName: p.name,
          type: it.difference > 0 ? 'in' : 'out', qty: Math.abs(it.difference),
          before, after: it.counted, reason: `Inventaire — ${count.label}`,
          actor: req.user.name, ref: count.id, createdAt: nowISO(),
        });
      }
      changed += 1;
    }
    count.status = 'closed';
    count.closedAt = nowISO();
    count.closedBy = req.user.name;
    count.applied = apply;
    count.changed = changed;
    count.deltaValue = round(deltaValue);
    count.value = round(count.items.reduce((s, it) => s + (it.counted ?? it.expected) * Number(it.cost || 0), 0));
    save({ immediate: true });
    audit({
      action: 'stock_count', actor: req.user, storeId: count.storeId, target: count.id,
      label: `Inventaire « ${count.label} » : ${changed} écart(s), valeur ${count.deltaValue} FCFA`,
      severity: changed ? 'warning' : 'info',
    });
    res.json(count);
  }));

  /* ------------------------ Import de catalogue ------------------ */
  /* Coller une liste depuis Excel : « nom ; prix ; coût ; stock ; catégorie ».
     Le séparateur peut être ; , ou tabulation. Les lignes vides sont ignorées. */
  app.post('/api/products/import', requireAuth, wrap((req, res) => {
    if (!['owner', 'magasinier'].includes(req.user?.role)) fail(403, 'Import réservé au propriétaire et au magasinier');
    const db = getDb();
    const store = writeStore(req);
    const text = String(req.body?.text || '').slice(0, 200000);
    if (!text.trim()) fail(400, 'Collez votre liste de produits');
    /* Séparateur : le point-virgule (Excel français) s'il est présent, sinon
       la tabulation (copier-coller), sinon la virgule. On ne mélange pas :
       un nom comme « Eau 1,5 L » reste intact. */
    const sep = text.includes(';') ? /\s*;\s*/ : (text.includes('\t') ? /\s*\t\s*/ : /\s*,\s*/);
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const created = [];
    const errors = [];
    const existing = new Set(db.products.filter((p) => p.storeId === store.id).map((p) => String(p.name).toLowerCase()));
    for (const [i, line] of lines.entries()) {
      const parts = line.split(sep);
      const name = String(parts[0] || '').trim();
      if (!name || /^nom$/i.test(name)) continue;
      const price = round(parts[1] ?? 0);
      const cost = round(parts[2] ?? 0);
      const stock = round(parts[3] ?? 0);
      const categoryName = String(parts[4] || 'Divers').trim();
      if (!(price >= 0) || price > 100000000) { errors.push(`Ligne ${i + 1} : prix invalide`); continue; }
      if (existing.has(name.toLowerCase())) { errors.push(`Ligne ${i + 1} : « ${name} » existe déjà`); continue; }
      let cat = db.categories.find((c) => c.name.toLowerCase() === categoryName.toLowerCase()
        && (!c.storeId || c.storeId === store.id));
      if (!cat) {
        cat = { id: uid('cat_'), name: categoryName || 'Divers', storeId: store.id, createdAt: nowISO() };
        db.categories.push(cat);
      }
      const product = {
        id: uid('prd_'), storeId: store.id, name: name.slice(0, 80),
        sku: `P${String(db.products.filter((p) => p.storeId === store.id).length + created.length + 1).padStart(4, '0')}`,
        categoryId: cat.id, price, cost, stock, unit: String(parts[5] || 'pièce'),
        threshold: Number(db.settings.defaultAlertThreshold || 5),
        active: true, createdAt: nowISO(), createdBy: req.user.name,
      };
      db.products.push(product);
      if (stock !== 0) {
        db.movements.unshift({
          storeId: store.id, id: uid('mvt_'), productId: product.id, productName: product.name,
          type: 'in', qty: stock, before: 0, after: stock, reason: 'Import de catalogue',
          actor: req.user.name, ref: null, createdAt: nowISO(),
        });
      }
      existing.add(name.toLowerCase());
      created.push({ id: product.id, name: product.name, price, stock, category: cat.name });
    }
    if (!created.length) {
      fail(400, errors[0] || 'Aucun produit valide dans la liste');
    }
    save({ immediate: true });
    audit({
      action: 'products_import', actor: req.user, storeId: store.id,
      label: `${created.length} produit(s) importés`,
    });
    res.status(201).json({ created: created.length, errors: errors.slice(0, 10), products: created });
  }));

  /* ---------------------------- Promotions ----------------------- */
  app.get('/api/promotions', requireAuth, wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    res.json({
      active: activePromos(db).filter((p) => !p.storeId || p.storeId === scope.id),
      all: (db.promotions || []).filter((p) => !p.storeId || p.storeId === scope.id),
    });
  }));

  app.post('/api/promotions', requireAuth, wrap((req, res) => {
    if (!owner(req)) fail(403, 'Promotions réservées au propriétaire');
    const db = getDb();
    const b = req.body || {};
    const p = {
      id: uid('prm_'), storeId: writeStore(req)?.id || '',
      label: String(b.label || 'Promotion').slice(0, 80),
      percent: b.percent ? Math.min(90, Math.max(1, Number(b.percent))) : null,
      fixedPrice: b.fixedPrice !== undefined && b.fixedPrice !== '' ? round(b.fixedPrice) : null,
      productId: String(b.productId || ''),
      categoryId: String(b.categoryId || ''),
      startsAt: b.startsAt || nowISO(),
      endsAt: b.endsAt || '',
      active: true, createdAt: nowISO(), createdBy: req.user.name,
    };
    if (!p.percent && p.fixedPrice === null) fail(400, 'Indiquez un pourcentage ou un prix promo');
    db.promotions.unshift(p);
    save();
    audit({ action: 'promo_create', actor: req.user, storeId: p.storeId, target: p.id, label: `Promotion « ${p.label} »` });
    res.status(201).json(p);
  }));

  app.delete('/api/promotions/:id', requireAuth, wrap((req, res) => {
    if (!owner(req)) fail(403, 'Réservé au propriétaire');
    const db = getDb();
    const i = db.promotions.findIndex((p) => p.id === req.params.id);
    if (i < 0) fail(404, 'Promotion introuvable');
    db.promotions.splice(i, 1);
    save();
    audit({ action: 'promo_delete', actor: req.user, label: 'Promotion supprimée' });
    res.json({ ok: true });
  }));

  /* ------------------------------ Dépenses ----------------------- */
  app.get('/api/expenses/summary', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const from = req.query.from ? new Date(String(req.query.from)).toISOString() : dayStart();
    const rows = db.expenses.filter((e) => e.storeId === scope.id && e.createdAt >= from);
    const byCategory = {};
    for (const e of rows) byCategory[e.category || 'Divers'] = (byCategory[e.category || 'Divers'] || 0) + Number(e.amount || 0);
    const byMethod = {};
    for (const e of rows) byMethod[e.paymentMethod || 'espèces'] = (byMethod[e.paymentMethod || 'espèces'] || 0) + Number(e.amount || 0);
    res.json({
      total: rows.reduce((s, e) => s + Number(e.amount || 0), 0),
      count: rows.length, byCategory, byMethod, from,
    });
  }));

  /* -------------------------- Reçu public ------------------------ */
  app.post('/api/sales/:id/share', requireAuth, wrap((req, res) => {
    const db = getDb();
    const sale = db.sales.find((s) => s.id === req.params.id);
    if (!sale) fail(404, 'Vente introuvable');
    if (!sale.publicToken) {
      sale.publicToken = publicToken();
      save();
    }
    res.json({ token: sale.publicToken, url: `/r/${sale.publicToken}` });
  }));

  /* ---------------------- Tableau de bord + ---------------------- */
  app.get('/api/stats/overview', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const days = Math.min(90, Math.max(7, Number(req.query.days || 14)));
    const start = dayStart(new Date(Date.now() - (days - 1) * 864e5));
    const sales = db.sales.filter((s) => s.storeId === scope.id && !s.cancelled && s.createdAt >= start);
    const series = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 864e5);
      const key = d.toISOString().slice(0, 10);
      const rows = sales.filter((s) => String(s.createdAt).slice(0, 10) === key);
      series.push({
        date: key,
        total: rows.reduce((s, x) => s + Number(x.total || 0), 0),
        cost: rows.reduce((s, x) => s + (x.items || []).reduce((a, it) => a + Number(it.cost || 0) * Number(it.qty || 0), 0), 0),
        count: rows.length,
      });
    }
    const revenue = series.reduce((s, x) => s + x.total, 0);
    const cost = series.reduce((s, x) => s + x.cost, 0);
    const expenses = db.expenses.filter((e) => e.storeId === scope.id && e.createdAt >= start)
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const byMethod = {};
    for (const s of sales) byMethod[s.paymentMethod] = (byMethod[s.paymentMethod] || 0) + Number(s.paid || 0);
    const byHour = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      total: sales.filter((s) => new Date(s.createdAt).getHours() === h).reduce((a, x) => a + Number(x.total || 0), 0),
    }));
    const clients = db.clients.filter((c) => c.storeId === scope.id);
    const dues = db.sales.filter((s) => s.storeId === scope.id && !s.cancelled && Number(s.paid) < Number(s.total));
    res.json({
      days, series, revenue, cost,
      margin: revenue - cost,
      marginPct: revenue ? Math.round(((revenue - cost) / revenue) * 100) : 0,
      expenses,
      netAfterExpenses: revenue - cost - expenses,
      tickets: sales.length,
      averageTicket: sales.length ? Math.round(revenue / sales.length) : 0,
      byMethod, byHour,
      credit: {
        total: dues.reduce((s, x) => s + Number(x.total) - Number(x.paid), 0),
        clients: new Set(dues.map((s) => s.clientId)).size,
      },
      loyalty: loyaltySummary(db),
      sessions: openSessionOf(db, scope.id),
    });
  }));

  app.get('/api/stats/products', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const start = dayStart(new Date(Date.now() - Math.max(1, Number(req.query.days || 30)) * 864e5));
    const sales = db.sales.filter((s) => s.storeId === scope.id && !s.cancelled && s.createdAt >= start);
    const map = new Map();
    for (const s of sales) {
      for (const it of s.items || []) {
        const cur = map.get(it.productId) || { productId: it.productId, name: it.name, qty: 0, total: 0, cost: 0 };
        cur.qty += Number(it.qty || 0);
        cur.total += Number(it.lineTotal || 0);
        cur.cost += Number(it.cost || 0) * Number(it.qty || 0);
        map.set(it.productId, cur);
      }
    }
    const rows = [...map.values()]
      .map((r) => ({ ...r, margin: r.total - r.cost, marginPct: r.total ? Math.round(((r.total - r.cost) / r.total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total);
    const products = db.products.filter((p) => p.storeId === scope.id && p.active !== false);
    const idle = products.filter((p) => !map.has(p.id)).map((p) => ({ id: p.id, name: p.name, stock: p.stock, value: Number(p.stock || 0) * Number(p.cost || 0) }));
    res.json({
      best: rows.slice(0, 10),
      worst: rows.filter((r) => r.qty > 0).slice(-5).reverse(),
      idle: idle.sort((a, b) => b.value - a.value).slice(0, 10),
      stockValue: products.reduce((s, p) => s + Number(p.stock || 0) * Number(p.cost || 0), 0),
      stockSaleValue: products.reduce((s, p) => s + Number(p.stock || 0) * Number(p.price || 0), 0),
    });
  }));
}
