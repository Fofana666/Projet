/* ==================================================================
   Suivi en direct de la caisse (pour le propriétaire en déplacement)
   ------------------------------------------------------------------
   Le propriétaire est en voyage, sans être devant la caisse : il ouvre
   l'écran « Caisse en direct » et voit, seconde par seconde :
     • l'état de chaque boutique (caisse ouverte ou fermée, caissier),
     • le nombre de ventes du jour et le montant encaissé,
     • chaque vente au moment où elle est encaissée (article, caissier,
       moyen de paiement, heure exacte),
     • le récapitulatif par moyen de paiement (espèces, Mobile Money…),
     • les ventes à crédit et les annulations.
   Aucun événement n'est envoyé sans session valide, et seulement pour
   les boutiques auxquelles le compte a droit.
   ================================================================== */
import { getDb, nowISO } from './store.js';
import { broadcast } from './events.js';
import { saleTotals, startOfDay, sameDay, thresholdOf, stockState } from './logic.js';

const round = (n) => Math.round(Number(n) || 0);

/* ------------------------------------------------------------------ */
/*  Photographie de la journée, boutique par boutique                  */
/* ------------------------------------------------------------------ */
export function liveSnapshot(db, stores, options = {}) {
  const now = new Date();
  const ids = stores.map((s) => s.id);
  const all = (db.sales || []).filter((s) => ids.includes(s.storeId));
  const today = all.filter((s) => !s.cancelled && sameDay(s.createdAt, now));
  const openSessions = (db.cashSessions || []).filter((s) => s.status === 'open' && ids.includes(s.storeId));

  const perStore = stores.map((st) => {
    const rows = today.filter((s) => s.storeId === st.id);
    const session = openSessions.find((s) => s.storeId === st.id) || null;
    const sessionSales = session
      ? all.filter((s) => !s.cancelled && s.storeId === st.id && s.createdAt >= session.openedAt)
      : rows;
    const byMethod = {};
    for (const s of rows) {
      const key = s.paymentMethod || 'espèces';
      byMethod[key] = round((byMethod[key] || 0) + Number(s.paid || 0));
    }
    const products = (db.products || []).filter((p) => p.storeId === st.id && p.active !== false);
    return {
      id: st.id,
      name: st.name,
      address: st.address || '',
      cashier: session?.openedByName || rows[rows.length - 1]?.cashierName || '',
      open: !!session,
      openedAt: session?.openedAt || '',
      openingFloat: round(session?.openingFloat || 0),
      expectedCash: session ? sessionExpectedCash(db, session) : 0,
      count: rows.length,
      revenue: round(rows.reduce((s, x) => s + Number(x.total || 0), 0)),
      collected: round(rows.reduce((s, x) => s + Number(x.paid || 0), 0)),
      credit: round(rows.reduce((s, x) => s + saleTotals(x).due, 0)),
      items: rows.reduce((s, x) => s + (x.items || []).reduce((a, it) => a + Number(it.qty || 0), 0), 0),
      averageTicket: rows.length ? round(rows.reduce((s, x) => s + Number(x.total || 0), 0) / rows.length) : 0,
      cancelled: all.filter((s) => s.cancelled && sameDay(s.createdAt, now) && s.storeId === st.id).length,
      byMethod,
      sessionSales: session ? sessionSales.length : 0,
      sessionRevenue: session ? round(sessionSales.reduce((s, x) => s + Number(x.total || 0), 0)) : 0,
      lastSaleAt: rows.length ? rows.reduce((a, s) => (s.createdAt > a ? s.createdAt : a), '') : '',
      stockAlerts: products.filter((p) => stockState(p) !== 'ok').length,
    };
  });

  const total = perStore.reduce((acc, s) => ({
    count: acc.count + s.count,
    revenue: acc.revenue + s.revenue,
    collected: acc.collected + s.collected,
    credit: acc.credit + s.credit,
    cancelled: acc.cancelled + s.cancelled,
    items: acc.items + s.items,
  }), { count: 0, revenue: 0, collected: 0, credit: 0, cancelled: 0, items: 0 });

  /* Flux des dernières ventes, la plus récente en tête. */
  const feed = all
    .filter((s) => sameDay(s.createdAt, now))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, Math.min(60, Number(options.feedLimit || 25)))
    .map((s) => ({ ...saleLine(db, s), createdAt: s.createdAt }));

  return {
    at: nowISO(),
    day: now.toISOString().slice(0, 10),
    stores: perStore,
    total: { ...total, averageTicket: total.count ? round(total.revenue / total.count) : 0 },
    feed,
    alerts: stockAlerts(db, ids),
  };
}

/** Détail d'une vente, prêt à afficher (sans aucune donnée sensible). */
export function saleLine(db, sale) {
  const totals = saleTotals(sale);
  const store = (db.stores || []).find((s) => s.id === sale.storeId);
  return {
    id: sale.id,
    number: sale.number,
    at: sale.createdAt,
    storeId: sale.storeId,
    storeName: store?.name || sale.storeName || '',
    cashier: sale.cashierName || '',
    client: sale.clientName || '',
    total: round(sale.total),
    paid: round(sale.paid),
    due: round(totals.due),
    payment: sale.paymentMethod || 'espèces',
    cancelled: !!sale.cancelled,
    items: (sale.items || []).map((it) => ({
      name: it.name, qty: Number(it.qty || 0), price: round(it.price),
    })),
    itemCount: (sale.items || []).reduce((a, it) => a + Number(it.qty || 0), 0),
  };
}

/** Espèces qui devraient se trouver dans le tiroir de la session ouverte. */
function sessionExpectedCash(db, session) {
  const sales = (db.sales || []).filter((s) => !s.cancelled && s.storeId === session.storeId
    && s.createdAt >= session.openedAt);
  let cash = 0;
  for (const s of sales) {
    const paid = Number(s.paid || 0);
    if (s.paymentMethod === 'espèces' || s.paymentMethod === 'mixte') cash += Number(s.cashPart ?? paid);
  }
  const expenses = (db.expenses || []).filter((e) => e.storeId === session.storeId
    && e.createdAt >= session.openedAt && (e.paymentMethod || 'espèces') === 'espèces');
  const movements = session.movements || [];
  const drops = movements.filter((m) => m.type === 'drop').reduce((s, m) => s + Number(m.amount || 0), 0);
  const ins = movements.filter((m) => m.type === 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
  return round(Number(session.openingFloat || 0) + cash
    - expenses.reduce((s, e) => s + Number(e.amount || 0), 0) - drops + ins);
}

function stockAlerts(db, ids) {
  return (db.products || [])
    .filter((p) => ids.includes(p.storeId) && p.active !== false && stockState(p) !== 'ok')
    .map((p) => ({
      id: p.id, name: p.name, storeId: p.storeId,
      stock: Number(p.stock || 0), minimum: thresholdOf(p), state: stockState(p),
    }))
    .sort((a, b) => a.stock - b.stock)
    .slice(0, 12);
}

/* ------------------------------------------------------------------ */
/*  Diffusion temps réel                                               */
/* ------------------------------------------------------------------ */
/** Prévient tous les écrans ouverts qu'une vente vient d'être encaissée. */
export function broadcastSale(db, sale) {
  try {
    broadcast('sale', saleLine(db, sale));
    broadcast('live', {
      at: nowISO(),
      storeId: sale.storeId,
      count: (db.sales || []).filter((s) => !s.cancelled && s.storeId === sale.storeId
        && sameDay(s.createdAt, new Date())).length,
      revenue: round((db.sales || []).filter((s) => !s.cancelled && s.storeId === sale.storeId
        && sameDay(s.createdAt, new Date())).reduce((a, x) => a + Number(x.total || 0), 0)),
    });
  } catch (err) {
    console.error('Diffusion vente :', err.message);
  }
}

/** La caisse s'ouvre ou se ferme : le propriétaire doit le voir aussitôt. */
export function broadcastCash(title, data = {}) {
  try {
    broadcast('cash', { at: nowISO(), title, ...data });
  } catch { /* diffusion non bloquante */ }
}

export function broadcastCancelled(db, sale) {
  broadcastSale(db, { ...sale, cancelled: true });
}

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */
export function mountLive(app, { requireAuth, requirePerm, storesOf }) {
  const fail = (status, message) => {
    const err = new Error(message);
    err.status = status;
    throw err;
  };
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
    if (res.headersSent) return next(err);
    const status = Number(err?.status) || 500;
    if (status >= 500) console.error(err);
    return res.status(status).json({ error: status >= 500 ? 'Erreur serveur' : (err?.message || 'Requête refusée') });
  });

  /* Vue d'ensemble : toutes les boutiques du propriétaire d'un coup. */
  app.get('/api/live/sales', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const stores = storesOf(req.user);
    if (!stores.length) fail(403, 'Aucune boutique accessible');
    const wanted = String(req.query.store || '');
    if (wanted) {
      if (!stores.some((s) => s.id === wanted)) fail(403, 'Boutique non autorisée');
      const one = stores.filter((s) => s.id === wanted);
      return res.json({ ...liveSnapshot(db, one, { feedLimit: req.query.limit }), filtered: true });
    }
    res.json(liveSnapshot(db, stores, { feedLimit: req.query.limit }));
  }));

  /* Historique d'une journée précise (hier, avant-hier…). */
  app.get('/api/live/day', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const stores = storesOf(req.user);
    const ids = stores.map((s) => s.id);
    const date = String(req.query.date || new Date().toISOString().slice(0, 10));
    const day = new Date(`${date}T00:00:00`);
    if (Number.isNaN(day.getTime())) fail(400, 'Date invalide');
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const rows = (db.sales || [])
      .filter((s) => ids.includes(s.storeId) && s.createdAt >= day.toISOString() && s.createdAt < next.toISOString())
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 200)
      .map((s) => saleLine(db, s));
    const valid = rows.filter((r) => !r.cancelled);
    res.json({
      date,
      count: valid.length,
      revenue: round(valid.reduce((s, r) => s + r.total, 0)),
      collected: round(valid.reduce((s, r) => s + r.paid, 0)),
      credit: round(valid.reduce((s, r) => s + r.due, 0)),
      cancelled: rows.filter((r) => r.cancelled).length,
      sales: rows,
    });
  }));

  /* Contrôle immédiat : quoi vendre, quoi racheter. */
  app.get('/api/live/health', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const stores = storesOf(req.user);
    const ids = stores.map((s) => s.id);
    const now = new Date();
    const today = (db.sales || []).filter((s) => ids.includes(s.storeId) && !s.cancelled && sameDay(s.createdAt, now));
    const top = {};
    for (const s of today) {
      for (const it of s.items || []) {
        top[it.productId] = top[it.productId] || { name: it.name, qty: 0, revenue: 0 };
        top[it.productId].qty += Number(it.qty || 0);
        top[it.productId].revenue += Number(it.lineTotal || it.qty * it.price || 0);
      }
    }
    const best = Object.values(top).sort((a, b) => b.qty - a.qty).slice(0, 5);
    const hour = now.getHours();
    const todayAtHour = today.filter((s) => new Date(s.createdAt).getHours() === hour).length;
    const lastHour = today.filter((s) => {
      const h = new Date(s.createdAt);
      return h >= new Date(now.getTime() - 3600e3) && h <= now;
    }).length;
    res.json({
      at: nowISO(),
      openStores: (db.cashSessions || []).filter((c) => c.status === 'open' && ids.includes(c.storeId)).length,
      todaySalesThisHour: todayAtHour,
      lastHourSales: lastHour,
      best,
      alerts: stockAlerts(db, ids),
      lastSaleAt: today.length ? today.reduce((a, s) => (s.createdAt > a ? s.createdAt : a), '') : '',
      startOfDay: startOfDay(now).toISOString(),
    });
  }));
}
