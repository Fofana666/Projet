/* ==================================================================
   Abonnement GestiStock — péage d’accès mensuel / annuel
   ------------------------------------------------------------------
   Un commerçant (pressing, boutique, commerce) qui veut utiliser
   l’application doit régler son abonnement AVANT d’accéder aux menus.
   Tant que l’abonnement n’est pas réglé (ou a expiré), l’application
   est bloquée pour tout le monde — propriétaire compris : seul l’écran
   de paiement (et la connexion) reste accessible.

   Deux offres : mensuelle (30 jours) et annuelle (365 jours), dont les
   prix et paramètres sont fixés par l’éditeur :
     - par variables d’environnement GESTISTOCK_BILLING_* (mode éditeur :
       GESTISTOCK_BILLING=1 force l’abonnement obligatoire, clés de
       paiement de l’éditeur, prix, grâce — le commerçant ne peut
       ni désactiver ni modifier) ;
     - à défaut (développement, démonstration) par les réglages
       subscription* de l’instance.

   Période d’essai : SEUL le concepteur de l’application (éditeur) peut
   en accorder une, à qui il veut et pour la durée qu’il choisit, à
   l’aide d’un code signé `gse_…` (GESTISTOCK_EDITOR_KEY, voir
   server/trial-codes.js). Le propriétaire du commerce ne dispose
   d’aucun réglage d’essai : il saisit simplement le code reçu.

   Cycle de vie (état calculé à partir des dates enregistrées) :
     free      → abonnement désactivé (mode local) : application gratuite
     trial     → période d’essai accordée par le concepteur (trialEndsAt)
     active    → période payée en cours (paidUntil)
     grace     → période payée terminée, délai de grâce (subscriptionGraceDays)
     expired   → jamais payé, essai ou période terminée : accès bloqué
     cancelled → résilié (ou remboursé) : accès bloqué

   Encaissement : une demande d’abonnement est une commande de paiement
   en ligne (db.paymentOrders, purpose « subscription ») qui réutilise
   le circuit de paiement (Stripe, Mollie, Paystack ou démonstration),
   la page publique /p/:token et les webhooks signés. Au paiement
   confirmé, la période est prolongée (les paiements s’additionnent) et
   l’accès est rouvert automatiquement.
   ================================================================== */
import crypto from 'node:crypto';
import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';
import { notify } from './events.js';
import { firewallCheck, firewallHit, firewallReset } from './firewall.js';
import {
  createSession, verifySession, providerFor, providerLabel, providerStatus, publicBaseUrl,
  markPaid, markExpired, markFailed, PAYMENT_STATUS_LABELS, isZeroDecimal, isoCurrency,
  registerOrderPurpose, envDemoPaymentsAllowed,
} from './payments.js';
import {
  editorKeyConfigured, verifyEditorKey, issueTrialGrantCode, verifyTrialGrantCode,
  issueEditorToken, readEditorToken, MAX_TRIAL_GRANT_DAYS, TRIAL_CODE_TTL_DAYS,
} from './trial-codes.js';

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
  trial: 'Période d’essai',
  active: 'Abonnement actif',
  grace: 'Paiement en retard',
  expired: 'Abonnement expiré',
  cancelled: 'Abonnement résilié',
  required: 'Abonnement requis',
};

const BLOCKED = new Set(['expired', 'cancelled']);
const REQUIRED_LABEL = 'Abonnement requis';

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
/*  Configuration de l’éditeur (variables d’environnement)             */
/* ------------------------------------------------------------------ */
const truthy = (v) => ['1', 'true', 'on', 'yes', 'oui', 'enforced'].includes(String(v ?? '').trim().toLowerCase());
const falsy = (v) => ['0', 'false', 'off', 'no', 'non', 'free', 'disabled'].includes(String(v ?? '').trim().toLowerCase());
const optNum = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : Math.max(0, Number(v) || 0));

/* GESTISTOCK_BILLING=1 active l’abonnement obligatoire ; les autres
   variables fixent prix, grâce, devise et clés de paiement de
   l’éditeur (celui qui vend l’abonnement, pas le commerçant). */
export function billingEnv(env = process.env) {
  const provider = String(env.GESTISTOCK_BILLING_PROVIDER || '').trim().toLowerCase();
  return {
    /* GESTISTOCK_BILLING=1 → abonnement imposé par l’éditeur (config verrouillée)
       GESTISTOCK_BILLING=off → application gratuite (installation locale sans péage)
       absent → péage par défaut, réglages modifiables tant que l’abonnement est actif */
    enforced: truthy(env.GESTISTOCK_BILLING),
    disabled: falsy(env.GESTISTOCK_BILLING),
    currency: String(env.GESTISTOCK_BILLING_CURRENCY || '').trim().toUpperCase(),
    monthlyPrice: optNum(env.GESTISTOCK_BILLING_MONTHLY_PRICE),
    annualPrice: optNum(env.GESTISTOCK_BILLING_ANNUAL_PRICE),
    graceDays: optNum(env.GESTISTOCK_BILLING_GRACE_DAYS),
    reminderDays: optNum(env.GESTISTOCK_BILLING_REMINDER_DAYS),
    provider,
    country: String(env.GESTISTOCK_BILLING_COUNTRY || '').trim().toUpperCase(),
    stripeSecretKey: String(env.GESTISTOCK_BILLING_STRIPE_SECRET_KEY || '').trim(),
    stripeWebhookSecret: String(env.GESTISTOCK_BILLING_STRIPE_WEBHOOK_SECRET || '').trim(),
    mollieApiKey: String(env.GESTISTOCK_BILLING_MOLLIE_API_KEY || '').trim(),
    paystackSecretKey: String(env.GESTISTOCK_BILLING_PAYSTACK_SECRET_KEY || '').trim(),
    seller: String(env.GESTISTOCK_BILLING_SELLER || '').trim(),
  };
}

/* Réglages effectifs de l’abonnement : les variables de l’éditeur ont
   priorité sur les réglages de l’instance. */
export function billingSettings(settings = getDb().settings, env = process.env) {
  const cfg = billingEnv(env);
  const out = { ...settings };
  if (cfg.currency) out.currency = cfg.currency;
  if (cfg.monthlyPrice !== null) out.subscriptionMonthlyPrice = cfg.monthlyPrice;
  if (cfg.annualPrice !== null) out.subscriptionAnnualPrice = cfg.annualPrice;
  if (cfg.graceDays !== null) out.subscriptionGraceDays = cfg.graceDays;
  if (cfg.reminderDays !== null) out.subscriptionReminderDays = cfg.reminderDays;
  /* L’abonnement dû à l’éditeur ne peut JAMAIS être validé par un paiement
     simulé autorisé seulement par le commerçant dans ses réglages : pour
     l’abonnement, seule la variable serveur de l’opérateur
     (GESTISTOCK_DEMO_PAYMENTS=1, p. ex. pour les tests de l’éditeur) compte.
     Le réglage boutique « paiements simulés » ne vaut que pour les ventes
     en ligne de la boutique elle-même. */
  const envDemo = envDemoPaymentsAllowed();
  out.demoPaymentsEnabled = envDemo;
  const editorKeys = cfg.stripeSecretKey || cfg.mollieApiKey || cfg.paystackSecretKey || cfg.provider;
  if (editorKeys) {
    out.paymentProvider = cfg.provider
      || (cfg.stripeSecretKey ? 'stripe' : cfg.mollieApiKey ? 'mollie' : cfg.paystackSecretKey ? 'paystack' : 'demo');
    if (cfg.stripeSecretKey) out.stripeSecretKey = cfg.stripeSecretKey;
    if (cfg.stripeWebhookSecret) out.stripeWebhookSecret = cfg.stripeWebhookSecret;
    if (cfg.mollieApiKey) out.mollieApiKey = cfg.mollieApiKey;
    if (cfg.paystackSecretKey) out.paystackSecretKey = cfg.paystackSecretKey;
    if (cfg.country) out.paymentCountry = cfg.country;
  } else if (envDemo) {
    /* Aucune clé éditeur, mais l’opérateur du serveur a explicitement
       autorisé la démo (GESTISTOCK_DEMO_PAYMENTS=1) : l’abonnement
       s’encaisse sur la page locale de démonstration, pour tester.
       (Le réglage boutique, lui, ne suffit jamais pour l’abonnement.) */
    out.paymentProvider = 'demo';
  } else {
    /* Aucune clé éditeur et démo non autorisée : surtout pas de démo
       implicite — elle validerait un abonnement sans aucun argent reçu.
       On pointe vers un vrai prestataire non configuré : la création de
       la commande d’abonnement sera bloquée tant que l’éditeur n’a pas
       configuré ses clés. Les clés du commerçant restent réservées à
       SES ventes en ligne, jamais à encaisser son abonnement : on les
       efface donc ici pour ne jamais encaisser l’abonnement dessus. */
    out.paymentProvider = 'stripe';
    out.stripeSecretKey = '';
    out.stripeWebhookSecret = '';
    out.mollieApiKey = '';
    out.paystackSecretKey = '';
  }
  return out;
}

/* Le péage est actif si l’éditeur l’impose (GESTISTOCK_BILLING=1) ou si
   l’instance l’a activé (mode local, démonstration). */
export function paywallEnabled(settings = getDb().settings, env = process.env) {
  const cfg = billingEnv(env);
  if (cfg.disabled) return false;
  return cfg.enforced || !!settings.subscriptionEnabled;
}

const sellerOf = (env = process.env) => billingEnv(env).seller || 'GestiStock';

/* ------------------------------------------------------------------ */
/*  Offres (mensuelle / annuelle)                                      */
/* ------------------------------------------------------------------ */
export function plans(settings = getDb().settings, env = process.env) {
  const eff = billingSettings(settings, env);
  const currency = eff.currency || 'FCFA';
  const monthlyPrice = Math.max(0, Math.round(Number(eff.subscriptionMonthlyPrice ?? 5000)));
  const annualPrice = Math.max(0, Math.round(Number(eff.subscriptionAnnualPrice ?? 50000)));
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

export function findPlan(planId, settings = getDb().settings, env = process.env) {
  const wanted = String(planId || '').trim().toLowerCase();
  return plans(settings, env).find((p) => p.id === wanted) || null;
}

/* ------------------------------------------------------------------ */
/*  État de l’abonnement                                               */
/* ------------------------------------------------------------------ */
/* Calcul pur (aucune écriture) : utilisé par le contrôle d’accès.
   Sans enregistrement (ou sans code d’essai accordé par le
   concepteur), l’abonnement est requis (bloqué) : il n’existe aucun
   essai gratuit par défaut ni réglage d’essai côté commerçant.
   Ordre : période payée en cours → période d’essai accordée →
   délai de grâce → résilié/expiré. */
export function subscriptionStatus(record, settings = getDb().settings, now = Date.now(), env = process.env) {
  const eff = billingSettings(settings, env);
  if (!paywallEnabled(eff, env)) return 'free';
  if (!record) return 'expired';
  const graceDays = Math.max(0, Number(eff.subscriptionGraceDays ?? 3));
  const paidUntilMs = record.paidUntil ? (Date.parse(record.paidUntil) || 0) : 0;
  if (paidUntilMs > now) return 'active';
  const trialMs = record.trialEndsAt ? (Date.parse(record.trialEndsAt) || 0) : 0;
  if (trialMs > now) return 'trial';
  if (paidUntilMs) {
    const graceEndsMs = record.graceEndsAt
      ? (Date.parse(record.graceEndsAt) || 0)
      : paidUntilMs + graceDays * DAY;
    if (graceEndsMs > now) return 'grace';
    return record.cancelAtPeriodEnd || record.cancelledAt ? 'cancelled' : 'expired';
  }
  return record.cancelAtPeriodEnd || record.cancelledAt ? 'cancelled' : 'expired';
}

export function isSubscriptionBlocked(db = getDb(), now = Date.now()) {
  return BLOCKED.has(subscriptionStatus(db.subscription, db.settings, now));
}

function newRecord(settings, nowMs) {
  const at = new Date(nowMs).toISOString();
  return {
    id: uid('sub_'),
    createdAt: at,
    updatedAt: at,
    /* Période d’essai : uniquement accordée par un code du concepteur
       (aucun essai par défaut, aucun réglage côté propriétaire). */
    trialDays: 0,
    trialEndsAt: '',
    trialLabel: '',
    trialGrants: [],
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

/* Crée l’enregistrement d’abonnement au premier besoin. Sans code
   d’essai accordé par le concepteur, l’accès reste bloqué. */
export function ensureSubscription(db = getDb(), nowMs = Date.now()) {
  if (!paywallEnabled(db.settings)) return null;
  if (!db.subscription || typeof db.subscription !== 'object') {
    db.subscription = newRecord(db.settings, nowMs);
    save();
    audit({
      action: 'subscription_trial', actor: null,
      label: 'Abonnement activé — paiement requis avant l’accès à l’application',
      severity: 'info',
    });
  }
  return db.subscription;
}

/* Appelé quand le propriétaire active l’abonnement (mode local) :
   un enregistrement neuf repart si l’ancien abonnement était terminé ;
   l’historique des périodes d’essai accordées (et donc les codes déjà
   utilisés sur cette installation) est conservé. */
export function startOrResumeSubscription(db = getDb(), nowMs = Date.now()) {
  if (!paywallEnabled(db.settings)) return null;
  const existing = db.subscription && typeof db.subscription === 'object' ? db.subscription : null;
  if (existing) {
    const status = subscriptionStatus(existing, db.settings, nowMs);
    if (!BLOCKED.has(status)) return existing;
  }
  const grants = Array.isArray(existing?.trialGrants) ? existing.trialGrants : [];
  db.subscription = null;
  const record = ensureSubscription(db, nowMs);
  if (record && grants.length) {
    record.trialGrants = grants;
    save();
  }
  return record;
}

export function subscriptionSummary(db = getDb(), now = Date.now(), env = process.env) {
  const settings = db.settings || {};
  const cfg = billingEnv(env);
  const eff = billingSettings(settings, env);
  const enabled = paywallEnabled(settings, env);
  const currency = eff.currency || 'FCFA';
  const base = {
    enabled, enforced: cfg.enforced, editable: !cfg.enforced, seller: sellerOf(env),
    businessName: settings.businessName || '',
    status: 'free', statusLabel: STATUS_LABELS.free,
    active: true, blocked: false, grace: false, daysLeft: null,
    planId: null, planName: '', period: '', paidUntil: null, trialEndsAt: null, graceEndsAt: null,
    cancelAtPeriodEnd: false, autoRenew: true, startedAt: null,
    lastPaidAt: null, lastPaymentNumber: '', currency,
    trialDays: 0, trialLabel: '', trialGrants: [],
    graceDays: Math.max(0, Number(eff.subscriptionGraceDays ?? 3) || 0),
    reminderDays: Math.max(1, Number(eff.subscriptionReminderDays ?? 7) || 7),
    monthlyPrice: Math.max(0, Math.round(Number(eff.subscriptionMonthlyPrice ?? 5000))),
    annualPrice: Math.max(0, Math.round(Number(eff.subscriptionAnnualPrice ?? 50000))),
  };
  if (!enabled) return base;
  const record = ensureSubscription(db, now) || {};
  const status = subscriptionStatus(record, settings, now, env);
  const graceDays = base.graceDays;
  const paidUntilMs = record.paidUntil ? (Date.parse(record.paidUntil) || 0) : 0;
  const trialMs = record.trialEndsAt ? (Date.parse(record.trialEndsAt) || 0) : 0;
  const graceEndsMs = record.graceEndsAt
    ? (Date.parse(record.graceEndsAt) || 0)
    : paidUntilMs + graceDays * DAY;
  const endMs = status === 'trial' ? trialMs
    : status === 'grace' ? graceEndsMs
      : status === 'active' ? paidUntilMs : 0;
  const daysLeft = endMs > now ? Math.ceil((endMs - now) / DAY) : 0;
  const neverPaidNoTrial = status === 'expired' && !record.paidUntil && !record.trialEndsAt;
  return {
    ...base,
    enabled: true,
    status,
    statusLabel: neverPaidNoTrial ? REQUIRED_LABEL : (STATUS_LABELS[status] || status),
    active: !BLOCKED.has(status),
    blocked: BLOCKED.has(status),
    grace: status === 'grace',
    daysLeft,
    planId: record.planId || null,
    planName: record.planName || '',
    period: record.period || '',
    paidUntil: record.paidUntil || null,
    trialEndsAt: record.trialEndsAt || null,
    trialLabel: record.trialLabel || '',
    trialGrants: (Array.isArray(record.trialGrants) ? record.trialGrants : [])
      .slice(0, 10)
      .map((g) => ({
        id: g.id, days: Number(g.days || 0), label: g.label || '',
        grantedAt: g.grantedAt || null, endsAt: g.endsAt || null,
      })),
    graceEndsAt: status === 'grace' ? new Date(graceEndsMs).toISOString() : null,
    cancelAtPeriodEnd: !!record.cancelAtPeriodEnd,
    autoRenew: record.autoRenew !== false,
    startedAt: record.createdAt || null,
    lastPaidAt: record.lastPaidAt || null,
    lastPaymentNumber: record.lastPaymentNumber || '',
    trialDays: Math.max(0, Number(record.trialDays) || 0),
  };
}

/* ------------------------------------------------------------------ */
/*  Périodes d’essai accordées par le concepteur (codes signés)        */
/* ------------------------------------------------------------------ */
/* Console concepteur disponible si GESTISTOCK_EDITOR_KEY est définie
   sur le serveur (variable d’environnement, jamais exposée). */
export function trialEditorStatus(env = process.env) {
  return {
    configured: editorKeyConfigured(env),
    maxDays: MAX_TRIAL_GRANT_DAYS,
    codeTtlDays: TRIAL_CODE_TTL_DAYS,
  };
}

/* Ouvre une session courte pour la console concepteur (le navigateur ne
   garde que ce jeton, jamais la clé GESTISTOCK_EDITOR_KEY). */
export function openTrialEditorSession({ key, actor = null, env = process.env, now = Date.now() } = {}) {
  if (!editorKeyConfigured(env)) {
    throw httpError(403, 'Console concepteur désactivée : définissez GESTISTOCK_EDITOR_KEY sur le serveur.');
  }
  if (!verifyEditorKey(key, env)) throw httpError(403, 'Clé concepteur incorrecte');
  const session = issueEditorToken({ env, now });
  audit({
    action: 'subscription_trial_session', actor: actor || { id: 'editor', name: 'Concepteur', role: 'developer' },
    label: 'Console concepteur ouverte', severity: 'info',
  });
  return session;
}

/* Émet un code d’essai (durée libre en jours, 1 à MAX_TRIAL_GRANT_DAYS). */
export function issueTrialGrant({ days, label = '', ttlDays, env = process.env, now = Date.now() } = {}) {
  const { code, grant } = issueTrialGrantCode({ days, label, ttlDays, env, now });
  return { code, grant };
}

export function editorTokenValid(token, { env = process.env, now = Date.now() } = {}) {
  return !!readEditorToken(token, { env, now });
}

/* Applique un code d’essai reçu du concepteur sur cette installation :
   ouvre l’accès jusqu’à la fin de la période accordée. À usage unique
   par installation (l’identifiant du code est conservé dans
   db.subscription.trialGrants). */
export function redeemTrialGrant({ code, actor = null, env = process.env, now = Date.now() } = {}) {
  const grantCode = verifyTrialGrantCode(code, { env, now });
  const db = getDb();
  const record = ensureSubscription(db, now);
  if (!record) throw httpError(400, 'L’abonnement n’est pas activé sur cette installation');
  const used = (Array.isArray(record.trialGrants) ? record.trialGrants : []).some((g) => g && g.id === grantCode.id);
  if (used) throw httpError(409, 'Ce code d’essai a déjà été utilisé sur cette installation.');
  const settings = db.settings;
  const status = subscriptionStatus(record, settings, now, env);
  if (status === 'active') {
    throw httpError(409, `Un abonnement payé est déjà actif jusqu’au ${dateLabel(record.paidUntil)} : le code d’essai n’est pas nécessaire.`);
  }
  const trialMs = record.trialEndsAt ? (Date.parse(record.trialEndsAt) || 0) : 0;
  const baseMs = status === 'trial' && trialMs > now ? trialMs : now;
  const endsAt = new Date(baseMs + grantCode.days * DAY).toISOString();
  const grantedAt = new Date(now).toISOString();
  record.trialDays = grantCode.days;
  record.trialEndsAt = endsAt;
  record.trialLabel = grantCode.label || '';
  record.cancelAtPeriodEnd = false;
  record.cancelledAt = '';
  record.trialGrants = [
    {
      id: grantCode.id, days: grantCode.days, label: grantCode.label || '',
      grantedAt, endsAt, issuedAt: grantCode.issuedAt, by: 'concepteur',
    },
    ...(Array.isArray(record.trialGrants) ? record.trialGrants : []),
  ].slice(0, 50);
  record.remindersFor = '';
  record.reminders = {};
  record.notifiedExpiredFor = '';
  record.updatedAt = grantedAt;
  db.subscription = record;
  save({ immediate: true });
  audit({
    action: 'subscription_trial_redeemed', actor, target: grantCode.id,
    label: `Période d’essai de ${grantCode.days} jour(s) accordée par le concepteur — accès ouvert jusqu’au ${dateLabel(endsAt)}`,
    severity: 'success',
    after: { codeId: grantCode.id, days: grantCode.days, endsAt, label: grantCode.label || '' },
  });
  notify({
    type: 'subscription', severity: 'success',
    title: 'Période d’essai accordée',
    message: `Le concepteur de GestiStock a accordé une période d’essai de ${grantCode.days} jour(s). L’application est ouverte jusqu’au ${dateLabel(endsAt)}.`,
    actor: actor?.name || 'Concepteur',
    meta: { subscription: true, trialEndsAt: endsAt, codeId: grantCode.id, storeId: db.meta?.currentStoreId || '' },
  });
  return { grant: grantCode, endsAt, subscription: subscriptionSummary(db, now, env) };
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
  const eff = billingSettings(settings);
  if (!paywallEnabled(settings)) {
    throw httpError(400, 'L’abonnement n’est pas activé : activez-le dans Paramètres → Abonnement');
  }
  const plan = findPlan(planId, settings);
  if (!plan) throw httpError(400, 'Offre inconnue : choisissez l’abonnement mensuel ou annuel');
  if (!(plan.price > 0)) throw httpError(400, 'Le prix de cette offre n’est pas encore défini');
  const provider = providerFor(eff);
  const status = providerStatus(eff);
  if (!status.ready) {
    throw httpError(400, `Prestataire ${status.label} non configuré : ses clés doivent être renseignées par l’éditeur de GestiStock`);
  }
  const currency = eff.currency || 'FCFA';
  if (!isZeroDecimal(isoCurrency(currency)) && plan.price < 0.5) {
    throw httpError(400, 'Montant trop faible pour un paiement par carte');
  }
  const expireMinutes = Math.max(5, Math.min(24 * 60, Number(eff.paymentAutoExpireMinutes || 30)));
  const now = new Date();
  const seller = sellerOf();
  const order = {
    id: uid('pay_'),
    purpose: 'subscription',
    number: nextSubscriptionNumber(db),
    token: crypto.randomBytes(18).toString('base64url'),
    storeId: storeId || db.meta?.currentStoreId || db.stores?.[0]?.id || '',
    storeName: settings.businessName || '',
    sellerName: seller,
    status: 'pending',
    provider,
    simulated: provider === 'demo',
    providerId: '',
    providerRef: `gs_sub_${crypto.randomBytes(10).toString('hex')}`,
    checkoutUrl: '',
    label: `${seller} — ${plan.label}`,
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
    const session = await createSession(order, eff, baseUrl, fetchImpl);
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
  record.trialEndsAt = '';
  record.trialDays = 0;
  record.trialLabel = '';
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
    message: `${order.planName || record.planName || 'Abonnement'} réglé (${moneyLabel(order.total, order.currency || settings.currency)}). L’application est ouverte jusqu’au ${dateLabel(paidUntil)}.`,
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
  record.trialEndsAt = '';
  record.trialDays = 0;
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
  if (summary.blocked) throw httpError(409, 'L’abonnement est déjà terminé : souscrivez une offre pour l’activer');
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
  if (summary.blocked) throw httpError(409, 'L’abonnement est terminé : souscrivez une offre pour l’activer');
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
  if (!paywallEnabled(db.settings)) return { skipped: true, reason: 'disabled' };
  if (!db.users || !db.users.length) return { skipped: true, reason: 'not_setup' };
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const record = ensureSubscription(db, nowMs);
  const summary = subscriptionSummary(db, nowMs);
  const changes = [];
  const reminderDays = Math.max(1, Math.min(60, Number(summary.reminderDays ?? 7) || 7));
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
      const lead = summary.status === 'trial' ? 'La période d’essai accordée se termine' : 'L’abonnement se termine';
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
        title: summary.status === 'cancelled' ? 'Abonnement résilié' : (summary.statusLabel || 'Abonnement expiré'),
        message: 'L’accès à l’application est bloqué. Réglez l’abonnement (offre mensuelle ou annuelle) depuis l’écran Abonnement pour rouvrir l’application.',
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
   pages publiques de paiement (pour pouvoir payer), support. */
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
/* Seul le propriétaire garde la lecture/écriture des réglages (clés du
   prestataire, paramètres de l’abonnement en mode local) pour régulariser.
   Aucun menu métier n’est accessible tant que l’abonnement est bloqué. */
const OWNER_EXEMPT = [/^\/api\/settings$/];
const OWNER_METHODS = new Set(['GET', 'PUT', 'PATCH']);

export function isSubscriptionExempt(method, path) {
  const clean = String(path || '').split('?')[0];
  return ALWAYS_EXEMPT.some((re) => re.test(clean));
}

export function isSubscriptionOwnerPath(method, path, user = null) {
  if (user && user.role !== 'owner') return false;
  const verb = String(method || 'GET').toUpperCase();
  const clean = String(path || '').split('?')[0];
  return OWNER_METHODS.has(verb) && OWNER_EXEMPT.some((re) => re.test(clean));
}

/* Contrôle d’accès par requête (appelé par requireAuth et le flux SSE) :
   quand l’abonnement est requis, expiré ou résilié, l’application répond
   402 pour tout le monde (propriétaire compris), sauf les routes
   exemptées ci-dessus. Le support (developer) n’est jamais bloqué, ni
   concerné par le flux SSE (refusé avant). */
export function subscriptionGate(req, res, next) {
  if (!req.path.startsWith('/api/') || isSubscriptionExempt(req.method, req.path)) return next();
  const verb = String(req.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(verb) && req.user?.role === 'developer') return next();
  const db = getDb();
  if (!paywallEnabled(db.settings)) return next();
  if (req.user && isSubscriptionOwnerPath(req.method, req.path, req.user)) return next();
  if (!isSubscriptionBlocked(db)) return next();
  const summary = subscriptionSummary(db);
  return res.status(402).json({
    error: 'Abonnement requis : réglez l’abonnement (offre mensuelle ou annuelle) pour accéder à l’application.',
    code: 'SUBSCRIPTION_REQUIRED', subscription: summary,
  });
}

/* ------------------------------------------------------------------ */
/*  Routes HTTP                                                        */
/* ------------------------------------------------------------------ */
export function mountBilling(app, { requireAuth, requirePerm, writeStore, clientIp } = {}) {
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
  const ipOf = (req) => {
    try {
      const value = typeof clientIp === 'function' ? clientIp(req) : (req.headers['x-forwarded-for'] || req.ip || '');
      return String(value || '').split(',')[0].trim();
    } catch { return ''; }
  };
  const editorTokenFrom = (req) => {
    const header = String(req.headers.authorization || '');
    if (header.startsWith('Bearer ')) return header.slice(7).trim();
    return String(req.headers['x-editor-token'] || '').trim();
  };

  /* Console concepteur : état public minimal (configurée ou non). */
  app.get('/api/subscription/trial/status', (req, res) => {
    res.json(trialEditorStatus());
  });

  /* Ouverture de la console concepteur : la clé GESTISTOCK_EDITOR_KEY
     n’est jamais renvoyée ni conservée par le navigateur, seulement un
     jeton de session signé et de courte durée. */
  app.post('/api/subscription/trial/session', safe((req, res) => {
    if (!editorKeyConfigured()) {
      raise(403, 'Console concepteur désactivée : définissez GESTISTOCK_EDITOR_KEY sur le serveur.');
    }
    const key = `editor-key:${ipOf(req)}`;
    const fw = firewallCheck(key);
    if (fw.blocked) raise(429, `Trop de tentatives. Réessayez dans ${Math.ceil(fw.retryAfter / 60)} minute(s).`);
    try {
      const session = openTrialEditorSession({ key: req.body?.key });
      firewallReset(key);
      res.json({ ...session, ...trialEditorStatus() });
    } catch (err) {
      if (err?.status === 403 && /incorrecte/i.test(String(err.message))) {
        firewallHit(key, { limit: 5, blockMs: 10 * 60000 });
      }
      throw err;
    }
  }));

  /* Émission d’un code d’essai : réservée au concepteur (jeton de
     session concepteur ou clé éditeur en en-tête X-Editor-Key). */
  app.post('/api/subscription/trial/code', safe((req, res) => {
    if (!editorKeyConfigured()) {
      raise(403, 'Console concepteur désactivée : définissez GESTISTOCK_EDITOR_KEY sur le serveur.');
    }
    const key = `editor-code:${ipOf(req)}`;
    const fw = firewallCheck(key);
    if (fw.blocked) raise(429, `Trop de tentatives. Réessayez dans ${Math.ceil(fw.retryAfter / 60)} minute(s).`);
    const directKey = String(req.headers['x-editor-key'] || '').trim();
    const allowed = directKey ? verifyEditorKey(directKey) : editorTokenValid(editorTokenFrom(req));
    if (!allowed) {
      firewallHit(key, { limit: 8, blockMs: 10 * 60000 });
      raise(403, 'Session concepteur invalide ou expirée : saisissez à nouveau la clé.');
    }
    firewallReset(key);
    let result;
    try {
      result = issueTrialGrant({ days: req.body?.days, label: req.body?.label });
    } catch (err) {
      raise(Number(err?.status) || 400, err?.message || 'Durée invalide');
    }
    audit({
      action: 'subscription_trial_code_issued', actor: { id: 'editor', name: 'Concepteur', role: 'developer' },
      target: result.grant.id,
      label: `Code d’essai de ${result.grant.days} jour(s) émis par le concepteur`,
      severity: 'info',
      after: { codeId: result.grant.id, days: result.grant.days, usableUntil: result.grant.expiresAt, label: result.grant.label || '' },
    });
    res.status(201).json(result);
  }));

  /* Le propriétaire du commerce saisit le code reçu du concepteur :
     la période d’essai accordée ouvre l’accès jusqu’à son terme. */
  app.post('/api/subscription/trial/redeem', requireAuth, ownerOnly, safe((req, res) => {
    const key = `trial-redeem:${req.user.id}:${ipOf(req)}`;
    const fw = firewallCheck(key);
    if (fw.blocked) raise(429, `Trop de tentatives. Réessayez dans ${Math.ceil(fw.retryAfter / 60)} minute(s).`);
    let result;
    try {
      result = redeemTrialGrant({ code: req.body?.code, actor: req.user });
    } catch (err) {
      if (err?.status === 400) firewallHit(key, { limit: 8, blockMs: 10 * 60000 });
      throw err;
    }
    firewallReset(key);
    res.json({ grant: result.grant, subscription: result.subscription });
  }));

  app.get('/api/subscription', requireAuth, safe((req, res) => {
    /* Le support ne voit jamais l’abonnement du commerçant */
    if (req.user.role === 'developer') {
      return res.json({
        enabled: false, enforced: false, editable: false, status: 'free', statusLabel: STATUS_LABELS.free,
        active: true, blocked: false, grace: false, plans: [], payments: [],
      });
    }
    const db = getDb();
    const settings = db.settings;
    const summary = subscriptionSummary(db);
    const out = {
      ...summary,
      plans: plans(settings),
      provider: providerStatus(billingSettings(settings)),
    };
    if (req.user.role === 'owner') {
      out.payments = subscriptionOrders(db).map((o) => invoiceOut(o, db));
      out.settings = {
        subscriptionEnabled: summary.enabled,
        subscriptionGraceDays: summary.graceDays,
        subscriptionReminderDays: summary.reminderDays,
        subscriptionMonthlyPrice: summary.monthlyPrice,
        subscriptionAnnualPrice: summary.annualPrice,
      };
      if (summary.editable) {
        /* Mode local : les réglages affichés sont ceux réellement enregistrés */
        out.settings.subscriptionEnabled = !!settings.subscriptionEnabled;
      }
    }
    res.json(out);
  }));

  /* Retour d’une page de paiement hébergée : confirme l’abonnement sans
     attendre le webhook (jeton de la demande d’abonnement). */
  app.get('/api/subscription/return/:token', requireAuth, ownerOnly, safe(async (req, res) => {
    const db = getDb();
    const order = (db.paymentOrders || []).find((o) => o.token === req.params.token && o.purpose === 'subscription');
    if (!order) raise(404, 'Demande d’abonnement introuvable');
    let changed = false;
    if (order.status === 'pending') {
      try {
        const status = await verifySession(order, billingSettings(db.settings));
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
        const status = await verifySession(order, billingSettings(db.settings));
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
   paiement confirmé → activation ; remboursement → suspension. Les
   créances utilisent les clés de l’éditeur si elles sont configurées
   (GESTISTOCK_BILLING_*), sinon celles de l’instance (mode local). */
registerOrderPurpose('subscription', {
  credentials: (settings) => billingSettings(settings),
  onPaid: (order, { actorName } = {}) => activateSubscription(order, { actorName }),
  onRefunded: (order, { actorName, reason } = {}) => revokeSubscriptionForOrder(order, { actorName, reason }),
});
