import { getDb, uid, nowISO, save } from './store.js';
import { queueAlert, buildAlertText, buildDetailedAlert, buildShortAlert } from './alerts.js';
import { can } from './auth.js';

/* ------------------------------------------------------------------ */
/*  Bus d'événements temps réel (SSE)                                  */
/* ------------------------------------------------------------------ */
const clients = new Set();

export function addClient(res, context = {}) {
  const client = {
    res,
    userId: String(context.userId || ''),
    sessionId: String(context.sessionId || ''),
    tokenVersion: Number(context.tokenVersion || 0),
  };
  clients.add(client);
  return () => clients.delete(client);
}

function canReceive(client, event, data) {
  const db = getDb();
  const user = db.users.find((candidate) => candidate.id === client.userId);
  if (!user || user.active === false
    || Number(user.tokenVersion || 0) !== client.tokenVersion) return false;
  const session = (db.sessions || []).find((candidate) => candidate.id === client.sessionId
    && candidate.userId === user.id);
  if (!session || session.revokedAt
    || (session.expiresAt && new Date(session.expiresAt).getTime() < Date.now())) return false;

  // Le battement de vie ne contient pas de donnée métier.
  if (event === 'ping') return true;
  if (user.role === 'owner') return true;

  const storeId = String(data?.storeId || data?.meta?.storeId || '');
  const hasStoreAccess = !!storeId && (user.storeIds || []).includes(storeId);
  if (event === 'notification') {
    return hasStoreAccess
      && (['low_stock', 'out_of_stock', 'sale'].includes(data?.type)
        || data?.actor === user.name);
  }
  if (['sale', 'live', 'cash'].includes(event)) {
    return can(user, 'reports.view') && hasStoreAccess;
  }
  // Les détails de livraison WhatsApp / SMS sont réservés au propriétaire.
  return false;
}

export function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    if (!canReceive(client, event, data)) continue;
    try {
      client.res.write(payload);
    } catch {
      clients.delete(client);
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
  transfer: { icon: '🚚', label: 'Transfert inter-boutiques' },
  expense: { icon: '💸', label: 'Nouvelle dépense' },
  login: { icon: '🔐', label: 'Connexion caisse' },
  cancel: { icon: '↩️', label: 'Vente annulée' },
  inventory: { icon: '📋', label: 'Inventaire' },
  online_payment: { icon: '💳', label: 'Paiement en ligne' },
  replenishment: { icon: '🔄', label: 'Demande de réassort' },
  return: { icon: '↩️', label: 'Retour marchandise' },
  expiry: { icon: '⏳', label: 'Péremption de lot' },
  daily_summary: { icon: '📊', label: 'Résumé quotidien' },
  subscription: { icon: '📅', label: 'Abonnement' },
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
export function notify({
  type = 'info', title, message, actor = '', meta = {}, severity = 'info',
  alert = null, // données détaillées pour WhatsApp / SMS (articles, stock, photo…)
} = {}) {
  const db = getDb();
  // Le numéro du propriétaire est saisi à l'installation : c'est la cible des alertes.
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
  notif.storeId = meta.storeId || db.meta.currentStoreId || db.stores?.[0]?.id || '';
  db.notifications.unshift(notif);
  if (db.notifications.length > 800) db.notifications.length = 800;
  save();
  broadcast('notification', notif);

  // --- notifications push PWA (hors onglet ouvert) ---
  import('./push.js').then(({ dispatchPush }) => dispatchPush(notif)).catch(() => {});

  // --- relais WhatsApp / SMS vers le téléphone du propriétaire ---
  try {
    if (shouldRelay(type)) {
      const store = db.stores.find((x) => x.id === notif.storeId);
      const detailed = buildDetailedAlert({
        type,
        businessName: db.settings.businessName || 'GestiStock',
        storeName: store?.name || '',
        actor,
        at: notif.createdAt,
        currency: db.settings.currency || 'FCFA',
        title,
        ...(alert || {}),
      });
      const short = buildShortAlert({
        type,
        businessName: db.settings.businessName || '',
        at: notif.createdAt,
        items: alert?.items || [],
        total: alert?.total,
        currency: db.settings.currency || 'FCFA',
      });
      queueAlert({
        type,
        message: detailed,
        shortMessage: short,
        meta: {
          ...meta,
          notifId: notif.id,
          imageUrl: alert?.imageUrl || '',
          amount: alert?.total ?? meta.total ?? meta.amount ?? 0,
        },
      })
        .then((entry) => {
          if (entry) {
            notif.alertStatus = entry.status;
            notif.alertId = entry.id;
            save();
            broadcast('alert-queued', { id: entry.id, status: entry.status, type });
          }
        })
        .catch(() => { /* jamais bloquant */ });
    }
  } catch { /* ignore */ }

  return notif;
}

/* Quels types d'événements partent aussi par WhatsApp/SMS */
function shouldRelay(type) {
  const s = getDb().settings;
  const channel = s.alertsChannel || 'app';
  if (channel === 'app') return false;
  switch (type) {
    case 'sale': return !!s.notifyOnEverySale;
    case 'large_sale': return true;
    case 'credit': return !!s.notifyOnCredit;
    case 'expense': return !!s.notifyOnExpense;
    case 'low_stock':
    case 'out_of_stock': return !!s.lowStockAlerts;
    case 'cancel': return true;
    case 'payment': return true;
    case 'purchase': return true;
    case 'online_payment': return true;
    default: return false;
  }
}

export function unreadCount() {
  const db = getDb();
  return db.notifications.filter((n) => !n.read).length;
}

/* Toutes les X minutes : signal de vie pour le badge "en ligne" */
setInterval(() => {
  broadcast('ping', { at: nowISO(), clients: clients.size });
}, 25000).unref?.();
