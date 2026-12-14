import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';
import { canMovePressingStatus, normalizeActivity, PRESSING_STATUSES } from '../public/js/activities.js';

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function wrap(handler) {
  return (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch((error) => {
    if (error.status && error.status < 500) return res.status(error.status).json({ error: error.message });
    next(error);
  });
}

function storeFor(req, scopeOf, writeStore, write = false) {
  const store = write ? writeStore(req) : getDb().stores.find((item) => item.id === scopeOf(req).id);
  if (!store) fail(403, 'Aucune boutique autorisée.');
  if (normalizeActivity(store.activity, getDb().settings.activity) !== 'pressing') {
    fail(403, 'Les commandes sont disponibles uniquement pour un pressing.');
  }
  return store;
}

function text(value, max = 140) { return String(value ?? '').trim().slice(0, max); }

function quantity(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 10000) fail(400, 'Indiquez une quantité entre 1 et 10 000.');
  return n;
}

function price(value) {
  if (value === '' || value === undefined || value === null) return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100000000) fail(400, 'Le prix doit être un montant positif.');
  return Math.round(n);
}

function dueDate(value) {
  const raw = text(value, 10);
  if (!raw) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) fail(400, 'La date de retrait est invalide.');
  const date = new Date(`${raw}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== raw) fail(400, 'La date de retrait est invalide.');
  return raw;
}

function orderOut(order) {
  return { ...order };
}

export function mountPressing(app, { requireAuth, requirePerm, scopeOf, writeStore }) {
  const guard = [requireAuth, requirePerm('pressing.manage')];

  app.get('/api/pressing-orders', ...guard, wrap((req, res) => {
    const db = getDb();
    const store = storeFor(req, scopeOf, writeStore);
    const status = String(req.query.status || '');
    if (status && !Object.hasOwn(PRESSING_STATUSES, status)) fail(400, 'Statut de commande inconnu.');
    const query = text(req.query.q, 100).toLowerCase();
    const rows = db.pressingOrders.filter((order) => order.storeId === store.id
      && (!status || order.status === status)
      && (!query || [order.number, order.clientName, order.clientPhone, order.service, order.notes]
        .some((value) => String(value || '').toLowerCase().includes(query))))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    res.json(rows.slice(0, 500).map(orderOut));
  }));

  app.post('/api/pressing-orders', ...guard, wrap((req, res) => {
    const db = getDb();
    const store = storeFor(req, scopeOf, writeStore, true);
    const body = req.body || {};
    const clientName = text(body.clientName, 100);
    const service = text(body.service, 120);
    if (clientName.length < 2) fail(400, 'Indiquez le nom du client.');
    if (service.length < 2) fail(400, 'Indiquez le service demandé.');
    const client = body.clientId ? db.clients.find((item) => item.id === body.clientId
      && (!item.storeId || item.storeId === store.id)) : null;
    if (body.clientId && !client) fail(400, 'Client introuvable dans ce pressing.');
    const sequence = db.pressingOrders.filter((order) => order.storeId === store.id).length + 1;
    const order = {
      id: uid('press_'), number: `PR-${String(sequence).padStart(4, '0')}`,
      storeId: store.id, storeName: store.name, clientId: client?.id || '',
      clientName, clientPhone: text(body.clientPhone || client?.phone, 40), service,
      qty: quantity(body.qty ?? 1), price: price(body.price), dueDate: dueDate(body.dueDate),
      notes: text(body.notes, 400), status: 'received', createdAt: nowISO(), updatedAt: nowISO(),
      createdBy: req.user.name,
    };
    db.pressingOrders.unshift(order);
    audit({ action: 'pressing_order_create', actor: req.user, storeId: store.id, target: order.id,
      label: `${order.number} · ${order.clientName}` });
    save({ immediate: true });
    res.status(201).json(orderOut(order));
  }));

  app.patch('/api/pressing-orders/:id', ...guard, wrap((req, res) => {
    const db = getDb();
    const store = storeFor(req, scopeOf, writeStore, true);
    const order = db.pressingOrders.find((item) => item.id === req.params.id && item.storeId === store.id);
    if (!order) fail(404, 'Commande introuvable.');
    const body = req.body || {};
    if (body.status !== undefined && !canMovePressingStatus(order.status, body.status)) {
      fail(400, 'Ce changement de statut n’est pas possible.');
    }
    if (body.status !== undefined) order.status = body.status;
    if (body.notes !== undefined && order.status !== 'delivered') order.notes = text(body.notes, 400);
    if (body.dueDate !== undefined && order.status !== 'delivered') order.dueDate = dueDate(body.dueDate);
    if (order.status === 'delivered' && !order.deliveredAt) order.deliveredAt = nowISO();
    order.updatedAt = nowISO();
    audit({ action: 'pressing_order_update', actor: req.user, storeId: store.id, target: order.id,
      label: `${order.number} · ${PRESSING_STATUSES[order.status].label}`, after: { status: order.status } });
    save({ immediate: true });
    res.json(orderOut(order));
  }));
}
