/* ==================================================================
   Abonnement GestiStock — offres mensuelle et annuelle
   ------------------------------------------------------------------
   L’abonnement donne accès à toutes les fonctions de l’application
   pour l’ensemble de l’instance (toutes les boutiques, tous les
   comptes). Deux offres : mensuelle (30 jours) et annuelle (365 jours),
   dont les prix se règlent dans Paramètres → Abonnement.

   Cycle de vie (état calculé à partir des dates enregistrées) :
     free      → abonnement désactivé : l’application reste gratuite
     trial     → essai gratuit à l’activation (subscriptionTrialDays)
     active    → période payée en cours (paidUntil)
     grace     → période payée terminée, délai de grâce (subscriptionGraceDays)
     expired   → essai ou période terminée sans paiement : accès bloqué
     cancelled → résilié (ou remboursé) : accès bloqué

   Encaissement : une demande d’abonnement est une commande de paiement
   en ligne (db.paymentOrders, purpose « subscription ») qui réutilise
   les prestataires existants (Stripe, Mollie, Paystack ou démonstration),
   la page publique /p/:token et les webhooks signés. Au paiement
   confirmé, la période est prolongée (les paiements s’additionnent) et
   l’accès est rouvert automatiquement.

   Renouvellement : sans carte enregistrée, le renouvellement est
   manuel ; des rappels sont envoyés avant l’échéance puis pendant le
   délai de grâce (tâche planifiée idempotente).
   ================================================================== */
import crypto from 'node:crypto';
import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';
import { notify } from './events.js';
import {
  createSession, verifySession, providerFor, providerLabel, providerStatus, publicBaseUrl,
  markPaid, markExpired, markFailed, PAYMENT_STATUS_LABELS, isZeroDecimal, isoCurrency,
  registerOrderPurpose,
} from './payments.js';

const DAY = 86400000;

/* Fonctions communes à toutes les offres : l’abonnement débloque tout. */
export const PLAN_FEATURES = Object.freeze([
  'Caisse, ventes, stock et clients sans limite',
  'Multi-boutiques, équipe, transferts et réassort',
  'Rapports, comptabilité, dépenses et intelligence locale',
  'Paiements en ligne, notifications push et sauvegardes',
]);

export const STATUS_LABELS = {
  free: 'Sans abonnement (gratuit)',
  trial: 'Essai gratuit',
  active: 'Abonnement actif',
  grace: 'Paiement en retard',
  expired: 'Abonnement expiré',
  cancelled: 'Abonnement résilié',
};

const BLOCKED = new Set(['expired', 'cancelled']);

const httpError = (status, message, extra = {}) => {
  const err = new Error(message);
  err.status = status;
  err.extra = extra;
  return err;
};

const dateLabel = (iso) => {
  const ms = Date.parse(iso || 0);
  if (!ms) return '—';
  try { return new Date(ms).toLocaleDateString('fr-FR'); } catch { return new Date(ms).toISOString().slice(0, 10); }
};
const moneyLabel = (amount, currency = 'FCFA') =>
  `${Math.round(Number(amount) || 0).toLocaleString('fr-FR')} ${currency}`;

/* ------------------------------------------------------------------ */
/*  Offres (mensuelle / annuelle)                                      */
/* ------------------------------------------------------------------ */
export function plans(settings = getDb().settings) {
  const currency = settings.currency || 'FCFA';
  const monthlyPrice = Math.max(0, Math.round(Number(settings.subscriptionMonthlyPrice ?? 5000)));
  const annualPrice = Math.max(0, Math.round(Number(settings.subscriptionAnnualPrice ?? 50000)));
  const fullYear = monthlyPrice * 12;
  const savings = fullYear > 0 && annualPrice < fullYear
    ? Math.round((1 - annualPrice / fullYear) * 100) : 0;
  return [
    {
      id: 'monthly', name: 'Mensuel', label: 'Abonnement mensuel',
      period: 'month', periodLabel: 'mois', days: 30,
      price: monthlyPrice, currency, perMonth: monthlyPrice, savingsPercent: 0,
      description: 'Toutes les fonctions de GestiStock, sans engagement, renouvelable chaque mois.',
      features: [...PLAN_FEATURES],
    },
    {
      id: 'annual', name: 'Annuel', label: 'Abonnement annuel',
      period: 'year', periodLabel: 'an', days: 365,
      price: annualPrice, currency, perMonth: Math.round(annualPrice / 12), savingsPercent: savings,
      description: `Douze mois d’accès en un seul paiement${savings > 0 ? ` : ${savings} % économisés par rapport au mensuel.` : '.'}`,
      features: [...PLAN_FEATURES],
    },
  ];
}

export function findPlan(planId, settings = getDb().settings) {
  const wanted = String(planId || '').trim().toLowerCase();
  return plans(settings).find((p) => p.id === wanted) || null;
}

/* ------------------------------------------------------------------ */
/*  État de l’abonnement                                               */
/* ------------------------------------------------------------------ */
export function subscriptionStatus(record, settings = getDb().settings, now = Date.now()) {
  if (!settings.subscriptionEnabled) return 'free';
  if (!record) return 'trial';
  const graceDays = Math.max(0, Number(settings.subscriptionGraceDays ?? 3));
  const paidUntilMs = record.paidUntil ? (Date.parse(record.paidUntil) || 0) : 0;
  const graceEndsMs = record.graceEndsAt
    ? (Date.parse(record.graceEndsAt) || 0)
    : paidUntilMs + graceDays * DAY;
  if (paidUntilMs > now) return 'active';
  if (paidUntilMs) {
    if (graceEndsMs > now) return 'grace';
    return record.cancelAtPeriodEnd || record.cancelledAt ? 'cancelled' : 'expired';
  }
  const trialMs = record.trialEndsAt ? (Date.parse(record.trialEndsAt) || 0) : 0;
  if (trialMs > now) return 'trial';
  return record.cancelAtPeriodEnd || record.cancelledAt ? 'cancelled' : 'expired';
}

function newRecord(settings, nowMs) {
  const trialDays = Math.max(0, Math.min(90, Number(settings.subscriptionTrialDays ?? 14) || 0));
  const at = new Date(nowMs).toISOString();
  return {
    id: uid('sub_'),
    createdAt: at,
    updatedAt: at,
    trialDays,
    trialEndsAt: new Date(nowMs + trialDays * DAY).toISOString(),
    planId: null,
    planName: '',
    period: '',
    periodDays: 0,
    paidUntil: '',
    lastPaymentOrderId: '',
    lastPaymentNumber: '',
    lastActivatedOrderId: '',
    lastPaidAt: '',
    totalPaid: 0,
    autoRenew: true,
    cancelAtPeriodEnd: false,
    cancelledAt: '',
    graceEndsAt: '',
    remindersFor: '',
    reminders: {},
    notifiedGraceFor: '',
    notifiedExpiredFor: '',
  };
}

/* Crée l’enregistrement d’abonnement au premier besoin (essai gratuit). */
export function ensureSubscription(db = getDb(), nowMs = Date.now()) {
  if (!db.settings.subscriptionEnabled) return null;
  if (!db.subscription || typeof db.subscription !== 'object') {
    db.subscription = newRecord(db.settings, nowMs);
    save();
    audit({
      action: 'subscription_trial', actor: null,
      label: db.subscription.trialDays > 0
        ? `Essai gratuit de l’abonnement démarré (${db.subscription.trialDays} jours)`
        : 'Abonnement activé sans essai gratuit',
      severity: 'info',
    });
    if (db.subscription.trialDays > 0) {
      notify({
        type: 'subscription', severity: 'info',
        title: 'Essai gratuit démarré',
        message: `Votre abonnement GestiStock est en essai gratuit jusqu’au ${dateLabel(db.subscription.trialEndsAt)}. Choisissez ensuite l’offre mensuelle ou annuelle pour continuer.`,
        actor: 'Système', meta: { subscription: true, storeId: db.meta?.currentStoreId || '' },
      });
    }
  }
  return db.subscription;
}

/* Appelé quand le propriétaire active l’abonnement dans les paramètres :
   un essai repart si l’ancien abonnement était terminé, sinon l’état est conservé. */
export function startOrResumeSubscription(db = getDb(), nowMs = Date.now()) {
  if (!db.settings.subscriptionEnabled) return null;
  const existing = db.subscription && typeof db.subscription === 'object' ? db.subscription : null;
  if (existing) {
    const status = subscriptionStatus(existing, db.settings, nowMs);
    if (!BLOCKED.has(status)) return existing;
  }
  db.subscription = null;
  return ensureSubscription(db, nowMs);
}

export function subscriptionSummary(db = getDb(), now = Date.now()) {
  const settings = db.settings || {};
  const currency = settings.currency || 'FCFA';
  const base = {
    enabled: false, status: 'free', statusLabel: STATUS_LABELS.free,
    active: true, blocked: false, grace: false, daysLeft: null,
    planId: null, planName: '', period: '', paidUntil: null, trialEndsAt: null, graceEndsAt: null,
    cancelAtPeriodEnd: false, autoRenew: true, startedAt: null,
    lastPaidAt: null, lastPaymentNumber: '', currency,
    trialDays: Math.max(0, Number(settings.subscriptionTrialDays ?? 14) || 0),
    graceDays: Math.max(0, Number(settings.subscriptionGraceDays ?? 3) || 0),
    reminderDays: Math.max(1, Number(settings.subscriptionReminderDays ?? 7) || 7),
  };
  if (!settings.subscriptionEnabled) return base;
  const record = ensureSubscription(db, now) || {};
  const status = subscriptionStatus(record, settings, now);
  const graceDays = Math.max(0, Number(settings.subscriptionGraceDays ?? 3) || 0);
  const paidUntilMs = record.paidUntil ? (Date.parse(record.paidUntil) || 0) : 0;
  const trialMs = record.trialEndsAt ? (Date.parse(record.trialEndsAt) || 0) : 0;
  const graceEndsMs = record.graceEndsAt
    ? (Date.parse(record.graceEndsAt) || 0)
    : paidUntilMs + graceDays * DAY;
  const endMs = status === 'trial' ? trialMs
    : status === 'grace' ? graceEndsMs
      : status === 'active' ? paidUntilMs : 0;
  const daysLeft = endMs > now ? Math.ceil((endMs - now) / DAY) : 0;
  return {
    ...base,
    enabled: true,
    status,
    statusLabel: STATUS_LABELS[status] || status,
    active: !BLOCKED.has(status),
    blocked: BLOCKED.has(status),
    grace: status === 'grace',
    daysLeft,
    planId: record.planId || null,
    planName: record.planName || '',
    period: record.period || '',
    paidUntil: record.paidUntil || null,
    trialEndsAt: record.trialEndsAt || null,
    graceEndsAt: status === 'grace' ? new Date(graceEndsMs).toISOString() : null,
    cancelAtPeriodEnd: !!record.cancelAtPeriodEnd,
    autoRenew: record.autoRenew !== false,
    startedAt: record.createdAt || null,
    lastPaidAt: record.lastPaidAt || null,
    lastPaymentNumber: record.lastPaymentNumber || '',
    trialDays: Math.max(0, Number(record.trialDays ?? base.trialDays) || 0),
  };
}

/* ------------------------------------------------------------------ */
/*  Demandes et paiements d’abonnement (commandes de paiement)         */
/* ------------------------------------------------------------------ */
export function subscriptionOrders(db = getDb()) {
  return (db.paymentOrders || [])
    .filter((o) => o && o.purpose === 'subscription')
    .slice()
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export function invoiceOut(order, db = getDb()) {
  return {
    id: order.id,
    number: order.number,
    purpose: 'subscription',
    planId: order.planId || '',
    planName: order.planName || '',
    period: order.period || '',
    periodDays: order.periodDays || 0,
    total: Number(order.total || 0),
    currency: order.currency || db.settings?.currency || 'FCFA',
    status: order.status,
    statusLabel: PAYMENT_STATUS_LABELS[order.status] || order.status,
    provider: order.provider,
    providerLabel: providerLabel(order.provider),
    createdAt: order.createdAt,
    paidAt: order.paidAt || null,
    expiresAt: order.expiresAt || null,
    subscriptionUntil: order.subscriptionUntil || null,
    publicUrl: order.status === 'pending' ? `/p/${order.token}` : '',
    checkoutUrl: order.status === 'pending' ? (order.checkoutUrl || '') : '',
  };
}

function nextSubscriptionNumber(db) {
  const year = new Date().getFullYear();
  const prefix = `ABO-${year}-`;
  const last = (db.paymentOrders || [])
    .filter((o) => String(o.number || '').startsWith(prefix))
    .reduce((max, o) => {
      const n = Number(String(o.number).split('-').pop());
      return Number.isFinite(n) ? Math.max(max, n) : max;
    }, 0);
  return `${prefix}${String(last + 1).padStart(4, '0')}`;
}

export async function createSubscriptionOrder({
  planId, actor = null, settings = getDb().settings, baseUrl, fetchImpl = globalThis.fetch, customer = {}, storeId = '',
} = {}) {
  const db = getDb();
  if (!settings.subscriptionEnabled) {
    throw httpError(400, 'L’abonnement n’est pas activé : activez-le dans Paramètres → Abonnement');
  }
  const plan = findPlan(planId, settings);
  if (!plan) throw httpError(400, 'Offre inconnue : choisissez l’abonnement mensuel ou annuel');
  if (!(plan.price > 0)) throw httpError(400, 'Le prix de cette offre n’est pas encore défini');
  const provider = providerFor(settings);
  const status = providerStatus(settings);
  if (!status.ready) {
    throw httpError(400, `Prestataire ${status.label} non configuré : renseignez ses clés dans Paramètres → Paiements en ligne`);
  }
  const currency = settings.currency || 'FCFA';
  if (!isZeroDecimal(isoCurrency(currency)) && plan.price < 0.5) {
    throw httpError(400, 'Montant trop faible pour un paiement par carte');
  }
  const expireMinutes = Math.max(5, Math.min(24 * 60, Number(settings.paymentAutoExpireMinutes || 30)));
  const now = new Date();
  const order = {
    id: uid('pay_'),
    purpose: 'subscription',
    number: nextSubscriptionNumber(db),
    token: crypto.randomBytes(18).toString('base64url'),
    storeId: storeId || db.meta?.currentStoreId || db.stores?.[0]?.id || '',
    storeName: settings.businessName || '',
    status: 'pending',
    provider,
    providerId: '',
    providerRef: `gs_sub_${crypto.randomBytes(10).toString('hex')}`,
    checkoutUrl: '',
    label: `${settings.businessName || 'GestiStock'} — ${plan.label}`,
    items: [{
      productName: plan.label, plan: true, qty: 1, unitPrice: plan.price, discount: 0,
    }],
    subtotal: plan.price,
    discount: 0,
    redeemPoints: 0,
    total: plan.price,
    currency,
    providerCurrency: currency,
    providerAmount: plan.price,
    planId: plan.id,
    planName: plan.label,
    planItemName: plan.name,
    period: plan.period,
    periodDays: plan.days,
    customerName: String(customer.customerName || settings.ownerName || '').slice(0, 120),
    customerPhone: String(customer.customerPhone || settings.ownerPhone || '').slice(0, 40),
    customerEmail: String(customer.customerEmail || '').slice(0, 200),
    clientId: null,
    note: `Abonnement ${plan.label} · ${plan.days} jours`,
    reservesStock: false,
    expiresAt: new Date(now.getTime() + expireMinutes * 60000).toISOString(),
    createdAt: now.toISOString(),
    createdBy: actor?.name || 'Système',
    createdById: actor?.id || '',
    saleId: null,
    saleNumber: '',
  };
  try {
    const session = await createSession(order, settings, baseUrl, fetchImpl);
    order.checkoutUrl = session.checkoutUrl || '';
    order.providerId = session.providerId || '';
  } catch (err) {
    audit({
      action: 'subscription_checkout', actor, target: order.id,
      label: `Échec de la demande d’abonnement ${order.number}`, severity: 'warning', reason: err.message,
    });
    throw httpError(502, `Paiement impossible : ${err.message}`);
  }
  db.paymentOrders.unshift(order);
  save({ immediate: true });
  audit({
    action: 'subscription_checkout', actor, target: order.id,
    label: `Demande d’abonnement ${order.number} · ${plan.label} — ${moneyLabel(plan.price, currency)}`,
    severity: 'info', after: { planId: plan.id, total: plan.price, provider },
  });
  return order;
}

/* Paiement confirmé (webhook, vérification ou page de démonstration) :
   la période payée est prolongée et l’accès est rouvert. */
export function activateSubscription(order, { actorName = 'Paiement en ligne', nowMs = null } = {}) {
  const db = getDb();
  if (!order || order.purpose !== 'subscription') return false;
  const settings = db.settings;
  const now = Number(nowMs) || Date.now();
  const record = ensureSubscription(db) || newRecord(settings, now);
  if (record.lastActivatedOrderId === order.id) return false;
  const days = Math.max(1, Math.min(800, Number(order.periodDays || 30) || 30));
  const currentEnd = record.paidUntil ? (Date.parse(record.paidUntil) || 0) : 0;
  const startMs = currentEnd > now ? currentEnd : now;
  const paidUntil = new Date(startMs + days * DAY).toISOString();
  record.planId = order.planId || record.planId || 'monthly';
  record.planName = order.planName || record.planName || '';
  record.period = order.period || record.period || 'month';
  record.periodDays = days;
  record.paidUntil = paidUntil;
  record.lastActivatedOrderId = order.id;
  record.lastPaymentOrderId = order.id;
  record.lastPaymentNumber = order.number;
  record.lastPaidAt = new Date(now).toISOString();
  record.totalPaid = Number(record.totalPaid || 0) + Number(order.total || 0);
  record.graceEndsAt = '';
  record.cancelAtPeriodEnd = false;
  record.cancelledAt = '';
  record.autoRenew = true;
  record.remindersFor = '';
  record.reminders = {};
  record.notifiedGraceFor = '';
  record.notifiedExpiredFor = '';
  record.updatedAt = new Date(now).toISOString();
  order.subscriptionUntil = paidUntil;
  db.subscription = record;
  save({ immediate: true });
  audit({
    action: 'subscription_paid', actor: { id: 'system', name: actorName, role: 'owner' }, target: order.id,
    label: `Abonnement ${record.planName || order.planName || ''} payé · ${order.number} — actif jusqu’au ${dateLabel(paidUntil)}`,
    severity: 'success',
    after: { planId: record.planId, total: order.total, paidUntil, paymentNumber: order.number },
  });
  notify({
    type: 'subscription', severity: 'success',
    title: 'Abonnement activé',
    message: `${order.planName || record.planName || 'Abonnement'} réglé (${moneyLabel(order.total, order.currency || settings.currency)}). L’abonnement est actif jusqu’au ${dateLabel(paidUntil)}.`,
    actor: actorName,
    meta: { subscription: true, orderId: order.id, paidUntil, storeId: order.storeId || db.meta?.currentStoreId || '' },
  });
  return true;
}

/* Remboursement d’un paiement d’abonnement : l’accès est suspendu sans délai de grâce. */
export function revokeSubscriptionForOrder(order, { actorName = 'Système', reason = 'Paiement remboursé' } = {}) {
  const db = getDb();
  const record = db.subscription;
  if (!order || order.purpose !== 'subscription' || !record) return false;
  if (order.id !== record.lastPaymentOrderId) return false;
  const now = new Date();
  const past = new Date(now.getTime() - 1000).toISOString();
  record.paidUntil = past;
  record.graceEndsAt = past;
  record.cancelAtPeriodEnd = true;
  record.autoRenew = false;
  record.cancelledAt = now.toISOString();
  record.revokedAt = now.toISOString();
  record.revokedReason = String(reason || '').slice(0, 200);
  record.updatedAt = now.toISOString();
  save({ immediate: true });
  audit({
    action: 'subscription_revoked', actor: { id: 'system', name: actorName, role: 'owner' }, target: order.id,
    label: `Abonnement suspendu — paiement ${order.number} remboursé`, severity: 'warning', reason,
  });
  notify({
    type: 'subscription', severity: 'warning',
    title: 'Abonnement suspendu',
    message: `Le paiement ${order.number} a été remboursé : l’abonnement est suspendu et l’accès à l’application est bloqué jusqu’à une nouvelle souscription.`,
    actor: actorName,
    meta: { subscription: true, orderId: order.id, storeId: db.meta?.currentStoreId || '' },
  });
  return true;
}

export function cancelSubscriptionRenewal(actor = null) {
  const db = getDb();
  const summary = subscriptionSummary(db);
  if (!summary.enabled) throw httpError(400, 'L’abonnement n’est pas activé');
  if (summary.blocked) throw httpError(409, 'L’abonnement est déjà terminé : souscrivez une offre pour le réactiver');
  const record = db.subscription || ensureSubscription(db);
  if (record.cancelAtPeriodEnd) return subscriptionSummary(db);
  record.cancelAtPeriodEnd = true;
  record.autoRenew = false;
  record.cancelledAt = nowISO();
  record.updatedAt = nowISO();
  save({ immediate: true });
  audit({ action: 'subscription_cancel', actor, label: 'Renouvellement de l’abonnement désactivé', severity: 'info' });
  return subscriptionSummary(db);
}

export function resumeSubscriptionRenewal(actor = null) {
  const db = getDb();
  const summary = subscriptionSummary(db);
  if (!summary.enabled) throw httpError(400, 'L’abonnement n’est pas activé');
  if (summary.blocked) throw httpError(409, 'L’abonnement est terminé : souscrivez une offre pour le réactiver');
  const record = db.subscription || ensureSubscription(db);
  if (!record.cancelAtPeriodEnd && record.autoRenew !== false) return subscriptionSummary(db);
  record.cancelAtPeriodEnd = false;
  record.autoRenew = true;
  record.cancelledAt = '';
  record.updatedAt = nowISO();
  save({ immediate: true });
  audit({ action: 'subscription_resume', actor, label: 'Renouvellement de l’abonnement réactivé', severity: 'info' });
  return subscriptionSummary(db);
}

/* ------------------------------------------------------------------ */
/*  Tâche planifiée : rappels et changements d’état (idempotente)      */
/* ------------------------------------------------------------------ */
export function runSubscriptionCheck(now = new Date()) {
  const db = getDb();
  if (!db.settings.subscriptionEnabled) return { skipped: true, reason: 'disabled' };
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const record = ensureSubscription(db, nowMs);
  const summary = subscriptionSummary(db, nowMs);
  const settings = db.settings;
  const changes = [];
  const reminderDays = Math.max(1, Math.min(60, Number(settings.subscriptionReminderDays ?? 7) || 7));
  const endIso = summary.status === 'trial' ? record.trialEndsAt
    : (['active', 'grace'].includes(summary.status) ? record.paidUntil : '');

  if (endIso) {
    if (record.remindersFor !== endIso) {
      record.remindersFor = endIso;
      record.reminders = {};
    }
    if (!record.reminders || typeof record.reminders !== 'object') record.reminders = {};
    const endMs = endIso ? (Date.parse(endIso) || 0) : 0;
    const daysLeft = Math.ceil((endMs - nowMs) / DAY);
    const thresholds = [...new Set([reminderDays, 3, 1].filter((n) => n > 0))].sort((a, b) => b - a);
    for (const threshold of thresholds) {
      if (daysLeft > threshold || daysLeft < 0) continue;
      const key = `j${threshold}`;
      if (record.reminders[key]) continue;
      record.reminders[key] = nowISO();
      const left = Math.max(0, daysLeft);
      const when = left === 0 ? 'aujourd’hui' : `dans ${left} jour${left > 1 ? 's' : ''}`;
      const lead = summary.status === 'trial' ? 'L’essai gratuit se termine' : 'L’abonnement se termine';
      notify({
        type: 'subscription', severity: daysLeft <= 1 ? 'danger' : 'warning',
        title: 'Abonnement bientôt à échéance',
        message: `${lead} ${when} (${dateLabel(endIso)}). Renouvelez-le depuis l’écran Abonnement pour garder l’accès à l’application.`,
        actor: 'Système', meta: { subscription: true, end: endIso, daysLeft: left },
      });
      audit({ action: 'subscription_reminder', actor: null, label: `Rappel d’abonnement envoyé (J-${threshold})`, severity: 'info' });
      changes.push(`reminder:${threshold}`);
    }
  }

  if (summary.status === 'grace' && record.notifiedGraceFor !== record.paidUntil) {
    record.notifiedGraceFor = record.paidUntil;
    notify({
      type: 'subscription', severity: 'warning',
      title: 'Abonnement en retard de paiement',
      message: `L’abonnement ${record.planName || ''} a expiré le ${dateLabel(record.paidUntil)}. L’accès reste ouvert ${summary.daysLeft} jour(s) de grâce : renouvelez maintenant pour éviter le blocage.`,
      actor: 'Système', meta: { subscription: true, graceUntil: summary.graceEndsAt },
    });
    audit({ action: 'subscription_grace', actor: null, label: 'Abonnement en période de grâce', severity: 'warning' });
    changes.push('grace');
  }

  if (BLOCKED.has(summary.status)) {
    const marker = record.cancelledAt || record.paidUntil || record.trialEndsAt || 'never';
    if (record.notifiedExpiredFor !== marker) {
      record.notifiedExpiredFor = marker;
      notify({
        type: 'subscription', severity: 'danger',
        title: summary.status === 'cancelled' ? 'Abonnement résilié' : 'Abonnement expiré',
        message: 'L’accès à l’application est bloqué. Renouvelez l’abonnement depuis l’écran Abonnement (offres mensuelle ou annuelle) pour rouvrir l’application.',
        actor: 'Système', meta: { subscription: true, status: summary.status },
      });
      audit({ action: 'subscription_expired', actor: null, label: 'Abonnement expiré — accès bloqué', severity: 'warning' });
      changes.push(summary.status);
    }
  }

  record.updatedAt = nowISO();
  save();
  return { status: summary.status, changes };
}

/* ------------------------------------------------------------------ */
/*  Contrôle d’accès (middleware)                                      */
/* ------------------------------------------------------------------ */
/* Routes toujours joignables même quand l’abonnement est bloqué :
   santé, installation, connexion, abonnement lui-même, webhooks et
   pages de paiement publiques (pour pouvoir payer), support. */
const ALWAYS_EXEMPT = [
  /^\/api\/health$/,
  /^\/api\/setup(\/status)?$/,
  /^\/api\/auth\//,
  /^\/api\/subscription(\/|$)/,
  /^\/api\/payments\/providers$/,
  /^\/api\/payments\/webhook\//,
  /^\/api\/payment-orders\/public\//,
  /^\/api\/support(\/|$)/,
  /^\/api\/push\/public-key$/,
];
/* Routes que le propriétaire garde pour régulariser : consulter et
   modifier les réglages (clés du prestataire, prix de l’abonnement). */
const OWNER_EXEMPT = [/^\/api\/settings$/];
const OWNER_METHODS = new Set(['GET', 'PUT', 'PATCH']);
/* Lectures utiles à l’écran Paramètres / Abonnement du propriétaire. */
const OWNER_GET = [/^\/api\/stores$/, /^\/api\/users$/, /^\/api\/payments\/providers$/, /^\/api\/events$/];

export function isSubscriptionExempt(method, path) {
  const clean = String(path || '').split('?')[0];
  return ALWAYS_EXEMPT.some((re) => re.test(clean));
}

export function isSubscriptionOwnerPath(method, path, user = null) {
  if (user && user.role !== 'owner') return false;
  const verb = String(method || 'GET').toUpperCase();
  const clean = String(path || '').split('?')[0];
  if (verb === 'GET' && OWNER_GET.some((re) => re.test(clean))) return true;
  return OWNER_METHODS.has(verb) && OWNER_EXEMPT.some((re) => re.test(clean));
}

/* Contrôle d’accès par requête (appelé par requireAuth et le flux SSE) :
   quand l’essai ou la période payée est terminé, l’application répond 402
   sauf routes exemptées et réglages du propriétaire. Le support n’est
   jamais bloqué. */
export function subscriptionGate(req, res, next) {
  if (!req.path.startsWith('/api/') || isSubscriptionExempt(req.method, req.path)) return next();
  const verb = String(req.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(verb) && req.user?.role === 'developer') return next();
  const db = getDb();
  if (!db.settings.subscriptionEnabled) return next();
  const summary = subscriptionSummary(db);
  if (!summary.blocked) return next();
  if (req.user && isSubscriptionOwnerPath(req.method, req.path, req.user)) return next();
  return res.status(402).json({
    error: 'Abonnement expiré : renouvelez l’abonnement (offre mensuelle ou annuelle) pour retrouver l’accès à l’application.',
    code: 'SUBSCRIPTION_EXPIRED', subscription: summary,
  });
}

/* ------------------------------------------------------------------ */
/*  Routes HTTP                                                        */
/* ------------------------------------------------------------------ */
export function mountBilling(app, { requireAuth, requirePerm, writeStore } = {}) {
  const raise = (status, message, extra = {}) => { throw httpError(status, message, extra); };
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
    if (res.headersSent) return next(e);
    const status = Number(e?.status) || 500;
    if (status >= 500) console.error(e);
    res.status(status).json({ error: status >= 500 ? 'Erreur serveur' : (e?.message || 'Requête refusée'), ...(e?.extra || {}) });
  });
  const ownerOnly = requirePerm ? requirePerm('settings.manage') : (req, res, next) => (
    req.user?.role === 'owner' ? next() : res.status(403).json({ error: 'Action non autorisée pour votre rôle' })
  );
  const findOrder = (db, idOrNumber) => subscriptionOrders(db)
    .find((o) => o.id === idOrNumber || o.number === idOrNumber || o.token === idOrNumber);

  app.get('/api/subscription', requireAuth, safe((req, res) => {
    const db = getDb();
    const settings = db.settings;
    const summary = subscriptionSummary(db);
    const out = {
      ...summary,
      plans: plans(settings),
      provider: providerStatus(settings),
    };
    if (req.user.role === 'owner') {
      out.payments = subscriptionOrders(db).map((o) => invoiceOut(o, db));
      out.settings = {
        subscriptionEnabled: !!settings.subscriptionEnabled,
        subscriptionTrialDays: Number(settings.subscriptionTrialDays ?? 14),
        subscriptionGraceDays: Number(settings.subscriptionGraceDays ?? 3),
        subscriptionReminderDays: Number(settings.subscriptionReminderDays ?? 7),
        subscriptionMonthlyPrice: Number(settings.subscriptionMonthlyPrice ?? 5000),
        subscriptionAnnualPrice: Number(settings.subscriptionAnnualPrice ?? 50000),
      };
    }
    res.json(out);
  }));

  /* Paiement d’une demande d’abonnement par le biais du prestataire hébergé :
     l’utilisateur revient sur cette route après le paiement et l’abonnement
     est confirmé sans attendre le webhook. */
  app.get('/api/subscription/return/:token', requireAuth, ownerOnly, safe(async (req, res) => {
    const db = getDb();
    const order = (db.paymentOrders || []).find((o) => o.token === req.params.token && o.purpose === 'subscription');
    if (!order) raise(404, 'Demande d’abonnement introuvable');
    let changed = false;
    if (order.status === 'pending') {
      try {
        const status = await verifySession(order, db.settings);
        if (status === 'paid') changed = markPaid(order, { providerRef: order.providerId, actorName: req.user.name }) !== false;
        else if (status === 'expired') changed = markExpired(order, req.user.name);
        else if (status === 'failed') changed = markFailed(order, 'Paiement refusé', req.user.name);
      } catch (err) {
        raise(502, `Vérification impossible : ${err.message}`);
      }
    }
    if (changed) save({ immediate: true });
    res.json({ order: invoiceOut(order, db), subscription: subscriptionSummary(getDb()) });
  }));

  app.post('/api/subscription/checkout', requireAuth, ownerOnly, safe(async (req, res) => {
    const db = getDb();
    const settings = db.settings;
    const store = writeStore ? writeStore(req) : null;
    const order = await createSubscriptionOrder({
      planId: req.body?.planId || req.body?.plan,
      actor: req.user,
      settings,
      baseUrl: publicBaseUrl(req, settings),
      customer: {
        customerName: req.body?.customerName || req.user?.name || '',
        customerPhone: req.body?.customerPhone || settings.ownerPhone || '',
        customerEmail: req.body?.customerEmail || '',
      },
      storeId: store?.id || '',
    });
    res.status(201).json({
      order: invoiceOut(order, db),
      publicUrl: `/p/${order.token}`,
      checkoutUrl: order.checkoutUrl || '',
      subscription: subscriptionSummary(db),
    });
  }));

  app.post('/api/subscription/payments/:id/verify', requireAuth, ownerOnly, safe(async (req, res) => {
    const db = getDb();
    const order = findOrder(db, req.params.id);
    if (!order) raise(404, 'Paiement d’abonnement introuvable');
    let changed = false;
    if (order.status === 'pending' || order.status === 'paid') {
      try {
        const status = await verifySession(order, db.settings);
        if (status === 'paid' && order.status === 'pending') {
          changed = markPaid(order, { providerRef: order.providerId, actorName: req.user.name }) !== false;
        } else if (status === 'expired' && order.status === 'pending') {
          changed = markExpired(order, req.user.name);
        } else if (status === 'failed' && order.status === 'pending') {
          changed = markFailed(order, 'Paiement refusé', req.user.name);
        }
      } catch (err) {
        raise(502, `Vérification impossible : ${err.message}`);
      }
    }
    if (changed) save({ immediate: true });
    res.json({ order: invoiceOut(order, db), subscription: subscriptionSummary(getDb()) });
  }));

  app.post('/api/subscription/payments/:id/cancel', requireAuth, ownerOnly, safe((req, res) => {
    const db = getDb();
    const order = findOrder(db, req.params.id);
    if (!order) raise(404, 'Paiement d’abonnement introuvable');
    if (order.status !== 'pending') {
      raise(409, `Ce paiement est déjà « ${PAYMENT_STATUS_LABELS[order.status] || order.status} »`);
    }
    order.status = 'expired';
    order.expiredAt = nowISO();
    order.cancelledBy = req.user.name;
    save({ immediate: true });
    audit({
      action: 'subscription_payment_expire', actor: req.user, target: order.id,
      label: `Demande d’abonnement ${order.number} annulée`, severity: 'info',
    });
    res.json({ order: invoiceOut(order, db), subscription: subscriptionSummary(db) });
  }));

  app.post('/api/subscription/cancel', requireAuth, ownerOnly, safe((req, res) => {
    const summary = cancelSubscriptionRenewal(req.user);
    res.json({ ...summary, subscription: summary });
  }));

  app.post('/api/subscription/resume', requireAuth, ownerOnly, safe((req, res) => {
    const summary = resumeSubscriptionRenewal(req.user);
    res.json({ ...summary, subscription: summary });
  }));
}

/* Les commandes d’abonnement passent par le cycle de paiement en ligne :
   paiement confirmé → activation ; remboursement → suspension. */
registerOrderPurpose('subscription', {
  onPaid: (order, { actorName } = {}) => activateSubscription(order, { actorName }),
  onRefunded: (order, { actorName, reason } = {}) => revokeSubscriptionForOrder(order, { actorName, reason }),
});
