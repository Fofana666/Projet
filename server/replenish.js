/* ==================================================================
   Réassort inter-boutiques
   ------------------------------------------------------------------
   Une boutique demande des articles à une autre. Trois issues :
     1. la boutique source expédie : une demande approuvée crée
        automatiquement un transfert brouillon (module transfers.js),
        expédié et réceptionné selon le circuit existant ;
     2. la boutique source refuse (motif facultatif) ;
     3. le demandeur annule sa demande tant qu’elle est en attente.
   Un tableau « suggestions » compare, par code-barres, code article ou
   nom normalisé, les produits en rupture ou bas d’une boutique avec
   les stocks disponibles des autres boutiques.
   ================================================================== */
import { getDb, save, uid, nowISO } from './store.js';
import { stockState, thresholdOf } from './logic.js';
import { audit } from './audit.js';
import { notify } from './events.js';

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
const clean = (v, max = 300) => String(v || '').trim().slice(0, max);
const norm = (v) => String(v || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const TXT = { pending: 'En attente', approved: 'Approuvée', rejected: 'Refusée', cancelled: 'Annulée' };

function nextTransferNumber(db) {
  const year = new Date().getFullYear();
  const prefix = `TR-${year}-`;
  const last = (db.transfers || [])
    .filter((t) => String(t.number || '').startsWith(prefix))
    .map((t) => Number(String(t.number).slice(prefix.length)) || 0)
    .reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(last + 1).padStart(4, '0')}`;
}

function numberFor(db) {
  const year = new Date().getFullYear();
  const prefix = `RA-${year}-`;
  const last = (db.replenishments || [])
    .filter((r) => String(r.number || '').startsWith(prefix))
    .map((r) => Number(String(r.number).slice(prefix.length)) || 0)
    .reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(last + 1).padStart(4, '0')}`;
}

/** Même article dans une autre boutique (code-barres, code article, puis nom). */
export function matchProductInStore(db, source, storeId) {
  const candidates = (db.products || []).filter((p) => p.storeId === storeId && p.active !== false);
  const barcode = String(source.barcode || '').trim().toLowerCase();
  if (barcode) {
    const hit = candidates.find((p) => String(p.barcode || '').trim().toLowerCase() === barcode);
    if (hit) return hit;
  }
  const sku = String(source.sku || '').trim().toLowerCase();
  const name = norm(source.name);
  if (sku) {
    const hit = candidates.find((p) => String(p.sku || '').trim().toLowerCase() === sku && (!name || norm(p.name) === name));
    if (hit) return hit;
  }
  if (name) return candidates.find((p) => norm(p.name) === name) || null;
  return null;
}

function listFor(db, user) {
  if (!Array.isArray(db.replenishments)) db.replenishments = [];
  return db.replenishments;
}

function enrich(db, r, user) {
  const store = (db.stores || []).find((s) => s.id === r.fromStoreId);
  const dest = (db.stores || []).find((s) => s.id === r.toStoreId);
  const transfer = r.transferId ? (db.transfers || []).find((t) => t.id === r.transferId) : null;
  const canDecide = user && (user.role === 'owner' || (user.storeIds || []).includes(r.fromStoreId));
  const canCancel = user && r.status === 'pending' && (user.role === 'owner' || (user.storeIds || []).includes(r.toStoreId));
  return {
    ...r,
    statusLabel: TXT[r.status] || r.status,
    fromStoreName: store?.name || r.fromStoreName || 'Boutique',
    toStoreName: dest?.name || r.toStoreName || 'Boutique',
    transferNumber: transfer?.number || '',
    transferStatus: transfer?.status || '',
    canDecide: !!canDecide && r.status === 'pending',
    canCancel: !!canCancel,
  };
}

export function mountReplenish(app, { requireAuth, requirePerm, scopeOf, writeStore }) {
  const ownerOnly = (req, res, next) => {
    if (req.user?.role !== 'owner') return res.status(403).json({ error: 'Réservé au propriétaire : demandez à une autre boutique ou au propriétaire' });
    return next();
  };

  /* ---------- Suggestions : qui peut fournir quoi ---------------- */
  app.get('/api/replenishments/suggestions', requireAuth, wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const stores = (db.stores || []).filter((s) => s.active !== false && s.id !== scope.id);
    const products = (db.products || []).filter((p) => p.storeId === scope.id && p.active !== false && p.kind !== 'service');
    const onlyLow = req.query.all !== '1';
    const rows = [];
    for (const p of products) {
      const state = stockState(p);
      if (onlyLow && state === 'ok') continue;
      const sources = [];
      for (const st of stores) {
        const match = matchProductInStore(db, p, st.id);
        if (!match) continue;
        const available = Number(match.stock || 0);
        if (available <= 0) continue;
        const seuil = thresholdOf(match);
        const surplus = Math.max(0, available - seuil);
        if (surplus <= 0) continue;
        sources.push({
          storeId: st.id, storeName: st.name, productId: match.id, productName: match.name,
          available: match.stock, threshold: seuil, surplus,
          // Quantité conseillée : de quoi repasser au-dessus du seuil (au moins 1)
          suggestedQty: Math.max(1, Math.min(surplus, Math.ceil(thresholdOf(p) * 2 - Number(p.stock || 0) || 1))),
        });
      }
      if (!sources.length) continue;
      sources.sort((a, b) => b.surplus - a.surplus);
      rows.push({
        productId: p.id, name: p.name, sku: p.sku || '', barcode: p.barcode || '', unit: p.unit || '',
        stock: Number(p.stock || 0), threshold: thresholdOf(p), state,
        suggestedQty: sources[0].suggestedQty, sources,
        coverageDays: null,
      });
    }
    rows.sort((a, b) => (a.stock - b.stock) || a.name.localeCompare(b.name));
    res.json({ storeId: scope.id, storeName: scope.name, products: rows, others: stores.map((s) => ({ id: s.id, name: s.name })) });
  }));

  /* ---------- Liste ---------------------------------------------------- */
  app.get('/api/replenishments', requireAuth, wrap((req, res) => {
    const db = getDb();
    const list = listFor(db, req.user);
    const isOwner = req.user.role === 'owner';
    let rows = list;
    if (!isOwner) {
      const mine = req.user.storeIds || [];
      rows = rows.filter((r) => mine.includes(r.fromStoreId) || mine.includes(r.toStoreId));
    }
    if (req.query.storeId && isOwner) rows = rows.filter((r) => r.fromStoreId === req.query.storeId || r.toStoreId === req.query.storeId);
    if (req.query.status && req.query.status !== 'all') rows = rows.filter((r) => r.status === req.query.status);
    if (req.query.direction === 'in') rows = rows.filter((r) => isOwner || (req.user.storeIds || []).includes(r.fromStoreId));
    else if (req.query.direction === 'out') rows = rows.filter((r) => isOwner || (req.user.storeIds || []).includes(r.toStoreId));
    const limit = Math.min(Number(req.query.limit || 100), 300);
    res.json({
      requests: rows.slice(0, limit).map((r) => enrich(db, r, req.user)),
      counts: {
        pending: rows.filter((r) => r.status === 'pending').length,
        approved: rows.filter((r) => r.status === 'approved').length,
        rejected: rows.filter((r) => r.status === 'rejected').length,
        cancelled: rows.filter((r) => r.status === 'cancelled').length,
      },
    });
  }));

  /* ---------- Création -------------------------------------------------- */
  /* Convention : `fromStoreId` = boutique qui FOURNIT (source du transfert),
     `toStoreId` = boutique qui DEMANDE (celle qui a besoin de stock). */
  app.post('/api/replenishments', requireAuth, ownerOnly, wrap((req, res) => {
    const db = getDb();
    const b = req.body || {};
    const scope = scopeOf(req);
    const fromStoreId = String(b.fromStoreId || '').trim();
    const toStoreId = String(b.toStoreId || scope.id || '').trim();
    const from = (db.stores || []).find((s) => s.id === fromStoreId);
    const to = (db.stores || []).find((s) => s.id === toStoreId);
    if (!from || from.active === false) fail(400, 'Choisissez la boutique qui doit fournir les articles');
    if (!to || to.active === false) fail(400, 'Boutique demandeuse introuvable');
    if (from.id === to.id) fail(400, 'Une demande de réassort vise une autre boutique');
    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (!rawItems.length) fail(400, 'Ajoutez au moins un article à demander');
    if (rawItems.length > 80) fail(400, 'Trop de lignes dans une demande de réassort');
    const items = [];
    for (const line of rawItems) {
      const product = (db.products || []).find((p) => p.id === (line.productId || line.id));
      if (!product) fail(400, 'Produit introuvable dans la demande');
      if (product.storeId && product.storeId !== to.id) fail(400, `Le produit « ${product.name} » n’appartient pas à ${to.name}`);
      if (product.kind === 'service') fail(400, `« ${product.name} » est un service : aucun stock à réassortir`);
      const qty = roundQty(line.qty);
      if (!(qty > 0)) fail(400, `Quantité invalide pour « ${product.name} »`);
      const target = line.sourceProductId
        ? (db.products || []).find((p) => p.id === line.sourceProductId && p.storeId === from.id)
        : matchProductInStore(db, product, from.id);
      items.push({
        productId: product.id, name: product.name, sku: product.sku || '', barcode: product.barcode || '',
        unit: product.unit || 'pièce', price: Number(product.price || 0), cost: Number(product.cost || 0),
        quantity: qty,
        sourceProductId: target?.id || null,
        sourceProductName: target?.name || '',
        sourceAvailable: target ? Number(target.stock || 0) : 0,
      });
    }
    const now = nowISO();
    const request = {
      id: uid('rpl_'),
      number: numberFor(db),
      status: 'pending',
      fromStoreId: from.id,
      fromStoreName: from.name,
      toStoreId: to.id,
      toStoreName: to.name,
      items,
      note: clean(b.note, 400),
      priority: ['normale', 'urgente'].includes(b.priority) ? b.priority : 'normale',
      createdAt: now,
      createdBy: req.user.name,
      createdById: req.user.id,
      decidedAt: null,
      decidedBy: '',
      decisionNote: '',
      transferId: null,
    };
    listFor(db, req.user).unshift(request);
    save({ immediate: true });
    audit({
      action: 'replenishment_create', actor: req.user, storeId: to.id, target: request.id,
      label: `Réassort ${request.number} : ${to.name} demande à ${from.name} (${items.length} article(s))`, severity: 'info',
    });
    notify({
      type: 'replenishment', severity: 'info', storeId: from.id,
      title: `Demande de réassort · ${request.number}`,
      message: `${to.name} demande ${items.map((i) => `${i.quantity}× ${i.name}`).join(', ')} à ${from.name}.`,
      actor: req.user.name,
      meta: { replenishmentId: request.id, storeId: from.id, toStoreId: to.id },
    });
    res.status(201).json(enrich(db, request, req.user));
  }));

  /* ---------- Approbation : crée un transfert brouillon --------------- */
  app.post('/api/replenishments/:id/approve', requireAuth, wrap(async (req, res) => {
    const db = getDb();
    const request = listFor(db, req.user).find((r) => r.id === req.params.id);
    if (!request) fail(404, 'Demande de réassort introuvable');
    const isSource = (req.user.storeIds || []).includes(request.fromStoreId);
    if (req.user.role !== 'owner' && !isSource) fail(403, 'Seule la boutique qui fournit (ou le propriétaire) peut approuver');
    if (request.status !== 'pending') fail(409, `Cette demande est déjà « ${TXT[request.status] || request.status} »`);
    const b = req.body || {};
    const quantities = b.quantities && typeof b.quantities === 'object' ? b.quantities : {};
    const lines = [];
    for (const it of request.items) {
      const wanted = quantities[it.productId] !== undefined ? roundQty(quantities[it.productId]) : Number(it.quantity);
      if (!(wanted > 0)) continue;
      let sourceProduct = it.sourceProductId ? (db.products || []).find((p) => p.id === it.sourceProductId && p.storeId === request.fromStoreId) : null;
      if (!sourceProduct) {
        const origin = (db.products || []).find((p) => p.id === it.productId);
        sourceProduct = origin ? matchProductInStore(db, origin, request.fromStoreId) : null;
      }
      if (!sourceProduct || sourceProduct.active === false) continue;
      const available = Number(sourceProduct.stock || 0);
      if (available <= 0) continue;
      lines.push({
        id: uid('trli_'),
        sourceProductId: sourceProduct.id,
        destinationProductId: '',
        productId: sourceProduct.id,
        name: sourceProduct.name,
        sku: sourceProduct.sku || '',
        barcode: sourceProduct.barcode || '',
        unit: sourceProduct.unit || 'pièce',
        price: Number(sourceProduct.price || 0),
        cost: Number(sourceProduct.cost || 0),
        categoryId: sourceProduct.categoryId || '',
        alertThreshold: sourceProduct.alertThreshold ?? null,
        image: sourceProduct.image || '',
        quantity: roundQty(Math.min(wanted, available)),
        sentQty: 0, receivedQty: 0, damagedQty: 0, missingQty: 0,
        targetProductId: it.productId,
        requestedQty: Number(it.quantity),
      });
    }
    if (!lines.length) fail(409, 'Aucun article disponible dans la boutique source pour cette demande');
    const transfer = {
      id: uid('trf_'),
      number: nextTransferNumber(db),
      status: 'draft',
      sourceStoreId: request.fromStoreId,
      sourceStoreName: request.fromStoreName,
      destinationStoreId: request.toStoreId,
      destinationStoreName: request.toStoreName,
      items: lines,
      note: `Réassort ${request.number}${request.note ? ` — ${request.note}` : ''}`,
      replenishmentId: request.id,
      createdAt: nowISO(),
      createdBy: req.user.name,
      dispatchedAt: '', dispatchedBy: '', completedAt: '', completedBy: '',
      cancelledAt: '', cancelledBy: '', receipts: [],
    };
    if (!Array.isArray(db.transfers)) db.transfers = [];
    db.transfers.unshift(transfer);
    request.status = 'approved';
    request.decidedAt = nowISO();
    request.decidedBy = req.user.name;
    request.decisionNote = clean(b.note, 400);
    request.transferId = transfer.id;
    request.approvedItems = lines.map((l) => ({ productId: l.targetProductId || l.productId, name: l.name, quantity: l.quantity, sourceProductId: l.productId }));
    save({ immediate: true });
    audit({
      action: 'replenishment_approve', actor: req.user, storeId: request.fromStoreId, target: request.id,
      label: `Réassort ${request.number} : ${request.fromStoreName} fournit ${request.toStoreName} · transfert ${transfer.number}`,
      after: { transferId: transfer.id, lines: lines.length },
    });
    notify({
      type: 'replenishment', severity: 'success', storeId: request.toStoreId,
      title: `Réassort approuvé · ${request.number}`,
      message: `${request.fromStoreName} a approuvé le réassort ${request.number} : le transfert ${transfer.number} est prêt à être expédié.`,
      actor: req.user.name,
      meta: { replenishmentId: request.id, transferId: transfer.id, storeId: request.toStoreId },
    });
    const enriched = enrich(db, request, req.user);
    res.json({ ...enriched, transfer: { ...transfer, destinationProductCreated: false } });
  }));

  /* ---------- Refus ------------------------------------------------------ */
  app.post('/api/replenishments/:id/reject', requireAuth, wrap((req, res) => {
    const db = getDb();
    const request = listFor(db, req.user).find((r) => r.id === req.params.id);
    if (!request) fail(404, 'Demande de réassort introuvable');
    const isSource = (req.user.storeIds || []).includes(request.fromStoreId);
    if (req.user.role !== 'owner' && !isSource) fail(403, 'Seule la boutique qui fournit (ou le propriétaire) peut refuser');
    if (request.status !== 'pending') fail(409, `Cette demande est déjà « ${TXT[request.status] || request.status} »`);
    const reason = clean(req.body?.reason, 400);
    if (!reason && req.body?.requireReason) fail(400, 'Indiquez le motif du refus');
    request.status = 'rejected';
    request.decidedAt = nowISO();
    request.decidedBy = req.user.name;
    request.decisionNote = reason;
    save({ immediate: true });
    audit({
      action: 'replenishment_reject', actor: req.user, storeId: request.fromStoreId, target: request.id,
      label: `Réassort ${request.number} refusé`, reason,
    });
    notify({
      type: 'replenishment', severity: 'warning', storeId: request.toStoreId,
      title: `Réassort refusé · ${request.number}`,
      message: `${request.fromStoreName} a refusé la demande ${request.number}${reason ? ` : ${reason}` : ''}.`,
      actor: req.user.name,
      meta: { replenishmentId: request.id, storeId: request.toStoreId },
    });
    res.json(enrich(db, request, req.user));
  }));

  /* ---------- Annulation par le demandeur ------------------------------ */
  app.post('/api/replenishments/:id/cancel', requireAuth, wrap((req, res) => {
    const db = getDb();
    const request = listFor(db, req.user).find((r) => r.id === req.params.id);
    if (!request) fail(404, 'Demande de réassort introuvable');
    const isDest = (req.user.storeIds || []).includes(request.toStoreId);
    if (req.user.role !== 'owner' && !isDest) fail(403, 'Seule la boutique demandeuse (ou le propriétaire) peut annuler');
    if (request.status !== 'pending') fail(409, 'Une demande déjà traitée ne peut plus être annulée');
    request.status = 'cancelled';
    request.decidedAt = nowISO();
    request.decidedBy = req.user.name;
    request.decisionNote = clean(req.body?.reason, 400);
    save({ immediate: true });
    audit({
      action: 'replenishment_cancel', actor: req.user, storeId: request.toStoreId, target: request.id,
      label: `Réassort ${request.number} annulé`, reason: request.decisionNote,
    });
    notify({
      type: 'replenishment', severity: 'info', storeId: request.fromStoreId,
      title: `Réassort annulé · ${request.number}`,
      message: `${request.toStoreName} a annulé sa demande ${request.number}.`,
      actor: req.user.name,
      meta: { replenishmentId: request.id, storeId: request.fromStoreId },
    });
    res.json(enrich(db, request, req.user));
  }));
}

export { TXT as REPLENISHMENT_LABELS };
