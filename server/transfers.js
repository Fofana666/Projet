/* ==================================================================
   Transferts de stock entre boutiques
   ------------------------------------------------------------------
   Cycle sécurisé : brouillon -> en transit -> reçu / clôturé.
   Le stock sort à l'expédition et entre seulement à réception. Les
   réceptions partielles, dommages et manquants restent traçables.
   Seul le propriétaire peut créer ou valider un transfert inter-site.
   ================================================================== */
import { getDb, save, uid, nowISO } from './store.js';
import { addMovement } from './logic.js';
import { audit } from './audit.js';
import { notify } from './events.js';

const fail = (status, message, extra = {}) => {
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

const roundQty = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 10000) / 10000 : Number.NaN;
};
const normalize = (value) => String(value || '').trim().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const cleanText = (value, max = 300) => String(value || '').trim().slice(0, max);

function remainingOf(line) {
  return Math.max(0, roundQty(Number(line.quantity || 0)
    - Number(line.receivedQty || 0)
    - Number(line.damagedQty || 0)
    - Number(line.missingQty || 0)));
}

function transferNumber(db) {
  const year = new Date().getFullYear();
  const prefix = `TR-${year}-`;
  const last = (db.transfers || [])
    .filter((t) => String(t.number || '').startsWith(prefix))
    .map((t) => Number(String(t.number).slice(prefix.length)) || 0)
    .reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(last + 1).padStart(4, '0')}`;
}

function transferOut(db, transfer) {
  const source = (db.stores || []).find((s) => s.id === transfer.sourceStoreId);
  const destination = (db.stores || []).find((s) => s.id === transfer.destinationStoreId);
  const items = (transfer.items || []).map((line) => ({
    ...line,
    remainingQty: remainingOf(line),
  }));
  const totals = items.reduce((sum, line) => ({
    requested: roundQty(sum.requested + Number(line.quantity || 0)),
    sent: roundQty(sum.sent + Number(line.sentQty || 0)),
    received: roundQty(sum.received + Number(line.receivedQty || 0)),
    damaged: roundQty(sum.damaged + Number(line.damagedQty || 0)),
    missing: roundQty(sum.missing + Number(line.missingQty || 0)),
    remaining: roundQty(sum.remaining + Number(line.remainingQty || 0)),
  }), { requested: 0, sent: 0, received: 0, damaged: 0, missing: 0, remaining: 0 });
  return {
    ...transfer,
    sourceStoreName: source?.name || transfer.sourceStoreName || 'Boutique source',
    destinationStoreName: destination?.name || transfer.destinationStoreName || 'Boutique destination',
    items,
    totals,
  };
}

function uniqueSku(db, storeId, sourceSku, transferId, lineIndex) {
  const sku = cleanText(sourceSku, 60);
  if (!sku || !(db.products || []).some((p) => p.storeId === storeId
      && String(p.sku || '').toLowerCase() === sku.toLowerCase())) return sku;
  const base = `TR-${String(transferId).slice(-5)}-${lineIndex + 1}`;
  let candidate = base;
  let suffix = 2;
  while ((db.products || []).some((p) => p.storeId === storeId
      && String(p.sku || '').toLowerCase() === candidate.toLowerCase())) {
    candidate = `${base}-${suffix++}`;
  }
  return candidate;
}

function destinationProduct(db, transfer, line, index) {
  const storeId = transfer.destinationStoreId;
  const candidates = (db.products || []).filter((p) => p.storeId === storeId);
  const barcode = String(line.barcode || '').trim().toLowerCase();
  const sku = String(line.sku || '').trim().toLowerCase();
  const name = normalize(line.name);

  let product = barcode
    ? candidates.find((p) => String(p.barcode || '').trim().toLowerCase() === barcode)
    : null;
  if (!product && sku && name) {
    product = candidates.find((p) => String(p.sku || '').trim().toLowerCase() === sku
      && normalize(p.name) === name);
  }
  if (!product && name) {
    product = candidates.find((p) => normalize(p.name) === name
      && (!barcode || !p.barcode || String(p.barcode).trim().toLowerCase() === barcode)
      && (!sku || !p.sku || String(p.sku).trim().toLowerCase() === sku));
  }

  if (product) {
    // Un article archivé qui reçoit à nouveau du stock redevient vendable.
    if (product.active === false) {
      product.active = true;
      product.updatedAt = nowISO();
    }
    return product;
  }

  const sourceCategory = (db.categories || []).find((c) => c.id === line.categoryId);
  const matchingCategory = sourceCategory
    ? (db.categories || []).find((c) => c.storeId === storeId && normalize(c.name) === normalize(sourceCategory.name))
    : null;
  const createdAt = nowISO();
  product = {
    id: uid('prd_'),
    name: line.name,
    storeId,
    sku: uniqueSku(db, storeId, line.sku, transfer.id, index),
    barcode: barcode && !candidates.some((p) => String(p.barcode || '').trim().toLowerCase() === barcode)
      ? line.barcode : '',
    categoryId: matchingCategory?.id || '',
    unit: line.unit || 'pièce',
    price: Number(line.price || 0),
    cost: Number(line.cost || 0),
    stock: 0,
    alertThreshold: line.alertThreshold ?? null,
    image: line.image || '',
    active: true,
    createdAt,
    updatedAt: createdAt,
  };
  db.products.push(product);
  return product;
}

function addLossMovement(db, transfer, line, lossQty, actor, reason) {
  if (!(lossQty > 0)) return;
  db.movements = Array.isArray(db.movements) ? db.movements : [];
  db.movements.unshift({
    id: uid('mvt_'),
    storeId: transfer.destinationStoreId,
    productId: line.destinationProductId || line.sourceProductId,
    productName: line.name,
    type: 'loss',
    qty: roundQty(lossQty),
    before: null,
    after: null,
    reason,
    actor,
    ref: transfer.id,
    createdAt: nowISO(),
  });
  if (db.movements.length > 5000) db.movements.length = 5000;
}

export function mountTransfers(app, { requireAuth, requirePerm }) {
  // Le transfert touche deux stocks à la fois : le propriétaire conserve
  // la validation et l'accès transversal aux boutiques.
  const owner = requirePerm('stores.manage');

  app.get('/api/transfers', requireAuth, owner, wrap((req, res) => {
    const db = getDb();
    if (!Array.isArray(db.transfers)) db.transfers = [];
    const requestedLimit = Number(req.query.limit || 250);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(1000, Math.max(1, Math.floor(requestedLimit)))
      : 250;
    const transfers = db.transfers
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, limit)
      .map((transfer) => transferOut(db, transfer));
    res.json({
      transfers,
      summary: {
        draft: db.transfers.filter((t) => t.status === 'draft').length,
        inTransit: db.transfers.filter((t) => t.status === 'in_transit').length,
        completed: db.transfers.filter((t) => t.status === 'completed').length,
        cancelled: db.transfers.filter((t) => t.status === 'cancelled').length,
      },
    });
  }));

  app.post('/api/transfers', requireAuth, owner, wrap((req, res) => {
    const db = getDb();
    if (!Array.isArray(db.transfers)) db.transfers = [];
    const body = req.body || {};
    const sourceId = cleanText(body.sourceStoreId, 80);
    const destinationId = cleanText(body.destinationStoreId, 80);
    if (!sourceId || !destinationId) fail(400, 'Choisissez les boutiques de départ et d’arrivée');
    if (sourceId === destinationId) fail(400, 'Les deux boutiques doivent être différentes');
    const source = (db.stores || []).find((s) => s.id === sourceId && s.active !== false);
    const destination = (db.stores || []).find((s) => s.id === destinationId && s.active !== false);
    if (!source) fail(404, 'Boutique de départ introuvable ou inactive');
    if (!destination) fail(404, 'Boutique d’arrivée introuvable ou inactive');
    if (!Array.isArray(body.items) || body.items.length === 0) fail(400, 'Ajoutez au moins un produit au transfert');
    if (body.items.length > 200) fail(400, 'Un transfert ne peut pas dépasser 200 lignes');

    const seen = new Set();
    const items = body.items.map((raw) => {
      const sourceProductId = cleanText(raw?.productId || raw?.sourceProductId, 100);
      const product = (db.products || []).find((p) => p.id === sourceProductId
        && p.storeId === sourceId && p.active !== false);
      if (!product) fail(400, 'Un produit est introuvable dans la boutique de départ');
      if (seen.has(product.id)) fail(400, `« ${product.name} » est présent plusieurs fois dans le transfert`);
      seen.add(product.id);
      const quantity = roundQty(raw?.quantity ?? raw?.qty);
      if (!(quantity > 0) || quantity > 1_000_000) fail(400, `Quantité invalide pour « ${product.name} »`);
      return {
        id: uid('trli_'),
        sourceProductId: product.id,
        destinationProductId: '',
        name: product.name,
        sku: product.sku || '',
        barcode: product.barcode || '',
        categoryId: product.categoryId || '',
        unit: product.unit || 'pièce',
        image: product.image || '',
        price: Number(product.price || 0),
        cost: Number(product.cost || 0),
        alertThreshold: product.alertThreshold ?? null,
        quantity,
        sentQty: 0,
        receivedQty: 0,
        damagedQty: 0,
        missingQty: 0,
      };
    });

    const transfer = {
      id: uid('trf_'),
      number: transferNumber(db),
      sourceStoreId: source.id,
      sourceStoreName: source.name,
      destinationStoreId: destination.id,
      destinationStoreName: destination.name,
      status: 'draft',
      items,
      note: cleanText(body.note, 500),
      createdAt: nowISO(),
      createdBy: req.user.name,
      dispatchedAt: '',
      dispatchedBy: '',
      completedAt: '',
      completedBy: '',
      cancelledAt: '',
      cancelledBy: '',
      receipts: [],
    };
    db.transfers.unshift(transfer);
    save({ immediate: true });
    audit({
      action: 'transfer_create', actor: req.user, storeId: source.id, target: transfer.id,
      label: `${transfer.number} · ${source.name} → ${destination.name}`,
      after: { items: items.map((item) => `${item.quantity} ${item.unit} ${item.name}`), status: transfer.status },
    });
    res.status(201).json(transferOut(db, transfer));
  }));

  app.post('/api/transfers/:id/dispatch', requireAuth, owner, wrap((req, res) => {
    const db = getDb();
    const transfer = (db.transfers || []).find((t) => t.id === req.params.id);
    if (!transfer) fail(404, 'Transfert introuvable');
    if (transfer.status !== 'draft') fail(409, 'Seul un brouillon peut être expédié');
    const source = (db.stores || []).find((s) => s.id === transfer.sourceStoreId && s.active !== false);
    const destination = (db.stores || []).find((s) => s.id === transfer.destinationStoreId && s.active !== false);
    if (!source || !destination) fail(409, 'Une des boutiques du transfert est inactive');

    // Vérifier toutes les lignes avant de modifier la première : aucun envoi partiel accidentel.
    const sourceProducts = transfer.items.map((line) => {
      const product = (db.products || []).find((p) => p.id === line.sourceProductId
        && p.storeId === transfer.sourceStoreId && p.active !== false);
      if (!product) fail(409, `Le produit « ${line.name} » n’est plus disponible dans la boutique source`);
      if (Number(product.stock || 0) < Number(line.quantity || 0)) {
        fail(409, `Stock insuffisant pour « ${product.name} » (disponible : ${product.stock}, demandé : ${line.quantity})`, {
          productId: product.id,
          available: Number(product.stock || 0),
          requested: Number(line.quantity || 0),
        });
      }
      return product;
    });

    const at = nowISO();
    transfer.items.forEach((line, index) => {
      const product = sourceProducts[index];
      line.name = product.name;
      line.sku = product.sku || line.sku || '';
      line.barcode = product.barcode || line.barcode || '';
      line.categoryId = product.categoryId || line.categoryId || '';
      line.unit = product.unit || line.unit || 'pièce';
      line.image = product.image || line.image || '';
      line.price = Number(product.price || line.price || 0);
      line.cost = Number(product.cost || line.cost || 0);
      line.alertThreshold = product.alertThreshold ?? line.alertThreshold ?? null;
      line.sentQty = Number(line.quantity || 0);
      addMovement({
        productId: product.id,
        type: 'out',
        qty: line.sentQty,
        reason: `Transfert ${transfer.number} vers ${destination.name}`,
        actor: req.user.name,
        ref: transfer.id,
      });
    });
    transfer.status = 'in_transit';
    transfer.dispatchedAt = at;
    transfer.dispatchedBy = req.user.name;
    save({ immediate: true });
    audit({
      action: 'transfer_dispatch', actor: req.user, storeId: source.id, target: transfer.id,
      label: `Expédition ${transfer.number} vers ${destination.name}`,
      before: { status: 'draft' },
      after: { status: transfer.status, items: transfer.items.map((item) => `${item.sentQty} ${item.unit} ${item.name}`) },
    });
    notify({
      type: 'transfer',
      title: `Transfert expédié · ${transfer.number}`,
      message: `${source.name} → ${destination.name} · ${transfer.items.length} produit(s) en route.`,
      actor: req.user.name,
      severity: 'info',
      meta: { transferId: transfer.id, storeId: source.id, destinationStoreId: destination.id },
    });
    save({ immediate: true });
    res.json(transferOut(db, transfer));
  }));

  app.post('/api/transfers/:id/receive', requireAuth, owner, wrap((req, res) => {
    const db = getDb();
    const transfer = (db.transfers || []).find((t) => t.id === req.params.id);
    if (!transfer) fail(404, 'Transfert introuvable');
    if (transfer.status !== 'in_transit') fail(409, 'Ce transfert n’attend pas de réception');
    if (!Array.isArray(req.body?.items) || !req.body.items.length) fail(400, 'Saisissez au moins une ligne reçue');
    const note = cleanText(req.body?.note, 400);
    const seen = new Set();

    // Validation complète des quantités avant toute entrée en stock.
    const changes = req.body.items.map((raw) => {
      const lineId = cleanText(raw?.lineId || raw?.id, 100);
      const line = transfer.items.find((item) => item.id === lineId);
      if (!line) fail(400, 'Une ligne de réception ne correspond pas au transfert');
      if (seen.has(line.id)) fail(400, `« ${line.name} » apparaît plusieurs fois dans la réception`);
      seen.add(line.id);
      const pending = remainingOf(line);
      const acceptedQty = roundQty(raw?.acceptedQty ?? 0);
      const damagedQty = roundQty(raw?.damagedQty ?? 0);
      const missingQty = roundQty(raw?.missingQty ?? 0);
      if ([acceptedQty, damagedQty, missingQty].some((value) => !Number.isFinite(value) || value < 0)) {
        fail(400, `Quantité de réception invalide pour « ${line.name} »`);
      }
      const accounted = roundQty(acceptedQty + damagedQty + missingQty);
      if (accounted > pending) {
        fail(409, `La quantité déclarée dépasse le reliquat de « ${line.name} » (${pending})`, {
          lineId: line.id, pending,
        });
      }
      return { line, pending, acceptedQty, damagedQty, missingQty, accounted };
    }).filter((change) => change.accounted > 0);

    if (!changes.length) fail(400, 'Aucune quantité n’a été saisie');
    const at = nowISO();
    const receiptItems = [];
    let lossTotal = 0;
    let receivedTotal = 0;

    for (const [index, change] of changes.entries()) {
      const { line, acceptedQty, damagedQty, missingQty } = change;
      let targetProduct = null;
      if (acceptedQty > 0) {
        targetProduct = destinationProduct(db, transfer, line,
          transfer.items.findIndex((candidate) => candidate.id === line.id));
        line.destinationProductId = targetProduct.id;
        addMovement({
          productId: targetProduct.id,
          type: 'in',
          qty: acceptedQty,
          reason: `Réception ${transfer.number} depuis ${transfer.sourceStoreName}`,
          actor: req.user.name,
          ref: transfer.id,
        });
        receivedTotal = roundQty(receivedTotal + acceptedQty);
      }
      line.receivedQty = roundQty(Number(line.receivedQty || 0) + acceptedQty);
      line.damagedQty = roundQty(Number(line.damagedQty || 0) + damagedQty);
      line.missingQty = roundQty(Number(line.missingQty || 0) + missingQty);
      const lossQty = roundQty(damagedQty + missingQty);
      if (lossQty > 0) {
        const detail = [
          damagedQty ? `${damagedQty} endommagé(s)` : '',
          missingQty ? `${missingQty} manquant(s)` : '',
        ].filter(Boolean).join(', ');
        addLossMovement(db, transfer, line, lossQty, req.user.name,
          `Écart ${transfer.number} · ${detail}${note ? ` · ${note}` : ''}`);
        lossTotal = roundQty(lossTotal + lossQty);
      }
      receiptItems.push({
        lineId: line.id,
        productName: line.name,
        acceptedQty,
        damagedQty,
        missingQty,
      });
    }

    transfer.receipts = Array.isArray(transfer.receipts) ? transfer.receipts : [];
    transfer.receipts.unshift({
      id: uid('trr_'),
      at,
      by: req.user.name,
      note,
      items: receiptItems,
    });
    const completed = transfer.items.every((line) => remainingOf(line) === 0);
    if (completed) {
      transfer.status = 'completed';
      transfer.completedAt = at;
      transfer.completedBy = req.user.name;
    }
    save({ immediate: true });
    audit({
      action: 'transfer_receive', actor: req.user, storeId: transfer.destinationStoreId, target: transfer.id,
      label: `Réception ${transfer.number} depuis ${transfer.sourceStoreName}`,
      before: { status: 'in_transit' },
      after: {
        status: transfer.status,
        received: receivedTotal,
        damaged: receiptItems.reduce((sum, item) => roundQty(sum + item.damagedQty), 0),
        missing: receiptItems.reduce((sum, item) => roundQty(sum + item.missingQty), 0),
        remaining: transfer.items.reduce((sum, line) => roundQty(sum + remainingOf(line)), 0),
      },
      reason: note,
      severity: lossTotal ? 'warning' : 'info',
    });
    const resultMessage = `${transfer.destinationStoreName} a réceptionné ${receivedTotal} unité(s) de ${transfer.number}.`
      + (lossTotal ? ` Écarts déclarés : ${lossTotal} unité(s).` : '')
      + (transfer.status === 'in_transit' ? ' Le reste demeure en transit.' : ' Le transfert est terminé.');
    notify({
      type: 'transfer',
      title: transfer.status === 'completed' ? `Transfert terminé · ${transfer.number}` : `Réception partielle · ${transfer.number}`,
      message: resultMessage,
      actor: req.user.name,
      severity: lossTotal ? 'warning' : 'success',
      meta: { transferId: transfer.id, storeId: transfer.destinationStoreId, sourceStoreId: transfer.sourceStoreId },
    });
    save({ immediate: true });
    res.json(transferOut(db, transfer));
  }));

  app.post('/api/transfers/:id/cancel', requireAuth, owner, wrap((req, res) => {
    const db = getDb();
    const transfer = (db.transfers || []).find((t) => t.id === req.params.id);
    if (!transfer) fail(404, 'Transfert introuvable');
    if (transfer.status !== 'draft') fail(409, 'Seul un brouillon peut être annulé : une expédition doit être réceptionnée ou déclarée avec écart');
    transfer.status = 'cancelled';
    transfer.cancelledAt = nowISO();
    transfer.cancelledBy = req.user.name;
    transfer.cancelReason = cleanText(req.body?.reason, 300);
    save({ immediate: true });
    audit({
      action: 'transfer_cancel', actor: req.user, storeId: transfer.sourceStoreId, target: transfer.id,
      label: `Brouillon annulé · ${transfer.number}`,
      before: { status: 'draft' }, after: { status: 'cancelled' },
      reason: transfer.cancelReason,
    });
    res.json(transferOut(db, transfer));
  }));
}

export { remainingOf, transferOut, destinationProduct };
