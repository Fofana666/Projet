import { getDb, uid, nowISO, save } from './store.js';

/* ------------------------------------------------------------------ */
/*  Bus d'événements temps réel (SSE)                                  */
/* ------------------------------------------------------------------ */
const clients = new Set();

export function addClient(res) {
  clients.add(res);
  return () => clients.delete(res);
}

export function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

export function onlineCount() {
  return clients.size;
}

/* ------------------------------------------------------------------ */
/*  Notifications persistées                                           */
/* ------------------------------------------------------------------ */
export const NOTIF_TYPES = {
  sale: { icon: '🧾', label: 'Nouvelle vente' },
  large_sale: { icon: '💰', label: 'Grosse vente' },
  credit: { icon: '📝', label: 'Vente à crédit' },
  payment: { icon: '✅', label: 'Dette réglée' },
  low_stock: { icon: '⚠️', label: 'Stock bas' },
  out_of_stock: { icon: '🚫', label: 'Rupture de stock' },
  purchase: { icon: '📦', label: 'Réception marchandise' },
  expense: { icon: '💸', label: 'Nouvelle dépense' },
  login: { icon: '🔐', label: 'Connexion caisse' },
  cancel: { icon: '↩️', label: 'Vente annulée' },
  inventory: { icon: '📋', label: 'Inventaire' },
  info: { icon: 'ℹ️', label: 'Information' },
};

/**
 * Crée une notification pour le propriétaire et la pousse en direct.
 * @param {object} opts
 * @param {string} opts.type       clé de NOTIF_TYPES
 * @param {string} opts.title      titre court
 * @param {string} opts.message    détail lisible
 * @param {string} [opts.actor]    qui a déclenché l'action
 * @param {object} [opts.meta]     données machines (saleId, productId, ...)
 * @param {string} [opts.severity] info | success | warning | danger
 */
export function notify({ type = 'info', title, message, actor = '', meta = {}, severity = 'info' }) {
  const db = getDb();
  const notif = {
    id: uid('ntf_'),
    type,
    title: String(title || NOTIF_TYPES[type]?.label || 'Information'),
    message: String(message || ''),
    actor: String(actor || ''),
    severity,
    meta,
    read: false,
    readBy: [],
    createdAt: nowISO(),
  };
  db.notifications.unshift(notif);
  if (db.notifications.length > 800) db.notifications.length = 800;
  save();
  broadcast('notification', notif);
  return notif;
}

export function unreadCount() {
  const db = getDb();
  return db.notifications.filter((n) => !n.read).length;
}

/* Toutes les X minutes : signal de vie pour le badge "en ligne" */
setInterval(() => {
  broadcast('ping', { at: nowISO(), clients: clients.size });
}, 25000).unref?.();
