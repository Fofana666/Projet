/* Profils partagés entre l’application, la démo et le serveur (sans DOM). */
export const ACTIVITIES = Object.freeze({
  commercant: Object.freeze({
    id: 'commercant', label: 'Commerçant', icon: '🧰',
    description: 'Commerce général, plusieurs activités et tous les outils.',
    short: 'Commerce général',
  }),
  boutique: Object.freeze({
    id: 'boutique', label: 'Boutique', icon: '🏪',
    description: 'Vendre des produits, voir le stock et suivre les ventes.',
    short: 'Produits et ventes',
  }),
  pressing: Object.freeze({
    id: 'pressing', label: 'Pressing', icon: '🧺',
    description: 'Recevoir le linge, suivre le lavage et remettre les commandes.',
    short: 'Linge et commandes',
  }),
});

export const ACTIVITY_IDS = Object.freeze(Object.keys(ACTIVITIES));
export const DEFAULT_ACTIVITY = 'boutique';

export const SHOP_MANAGER_VIEWS = Object.freeze([
  'shop-home', 'pos', 'products', 'sales', 'settings', 'notifications',
]);
export const SHOP_MOBILE_TABS = Object.freeze(['shop-home', 'pos', 'products', 'sales', 'settings']);
export const PRESSING_MOBILE_TABS = Object.freeze(['pressing', 'products', 'clients', 'pos', 'settings']);

export const PRESSING_STATUSES = Object.freeze({
  received: Object.freeze({ label: 'À laver', icon: '📥', tone: 'info' }),
  washing: Object.freeze({ label: 'En lavage', icon: '🫧', tone: 'warning' }),
  ready: Object.freeze({ label: 'Prêt', icon: '✅', tone: 'success' }),
  delivered: Object.freeze({ label: 'Remis', icon: '🤝', tone: 'neutral' }),
});
export const PRESSING_STATUS_IDS = Object.freeze(Object.keys(PRESSING_STATUSES));
export const PRESSING_SERVICES = Object.freeze(['Lavage', 'Repassage', 'Lavage et repassage', 'Couverture', 'Autre']);

export function isActivity(value) {
  return typeof value === 'string' && Object.hasOwn(ACTIVITIES, value);
}

export function normalizeActivity(value, fallback = DEFAULT_ACTIVITY) {
  return isActivity(value) ? value : (isActivity(fallback) ? fallback : DEFAULT_ACTIVITY);
}

export function activityOf(settings = {}, stores = [], storeId = '') {
  const store = (stores || []).find((item) => item?.id === storeId);
  return normalizeActivity(store?.activity, normalizeActivity(settings?.activity));
}

export function isSimpleShop(state = {}) {
  return state.user?.role === 'gerant'
    && activityOf(state.settings, state.stores, state.store) === 'boutique';
}

export function nextPressingStatus(status) {
  return ({ received: 'washing', washing: 'ready', ready: 'delivered' })[status] || '';
}

export function canMovePressingStatus(from, to) {
  if (!Object.hasOwn(PRESSING_STATUSES, from) || !Object.hasOwn(PRESSING_STATUSES, to)) return false;
  return to === from || (from === 'received' && ['washing', 'ready'].includes(to))
    || (from === 'washing' && to === 'ready') || (from === 'ready' && to === 'delivered');
}
