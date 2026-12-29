import express from 'express';
import path from 'node:path';
import { APP_VERSION } from '../public/js/version.js';
import { ACTIVITY_IDS, DEFAULT_ACTIVITY, isActivity, normalizeActivity } from '../public/js/activities.js';
import { DEVELOPER_PATH, OWNER_SUPPORT_PATH, supportPortal } from '../public/js/support-access.js';
import { mountPressing } from './pressing.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  getDb, save, uid, nowISO, defaultSettings, backupNow, listBackups,
  restoreBackup, dataDir, ROOT, migrate, initializeStore, persistStore, storageMode, storageHealthy,
  relationalMirrorStatus, relationalRequested, mirrorNow,
} from './store.js';
import {
  normalizePhone, whatsappLink, smsLink, queueAlert, resendAlert, displayPhone,
  isValidPhone, buildDetailedAlert, whenText, moneyText,
} from './alerts.js';
import {
  waStatus, waConfigured, testConnection, sendText, sendImage, sendRich,
  verifyWebhookSignature, handleWebhookEvent, GRAPH,
} from './whatsapp.js';
import {
  hashPinAsync, verifyPinAsync, issueToken, readToken, can, createUserAsync, publicUser, ROLES,
  generateAccessCode,
} from './auth.js';
import { audit, diffFields, AUDIT_LABELS, scrubAudit, sanitizeAuditEntry } from './audit.js';
import {
  buildSupportDiagnostics, buildSupportInstance, createSupportInvite, endSupportSession, findWaitingSupportInvite,
  getSupportInvite, listSupportInvites, publicSupportInfo, publicSupportInvite, redeemSupportInvite,
  revokeSupportInvite, supportSessionActive, supportUser,
} from './support.js';
import {
  hashSecretAsync, verifySecretAsync, hashBackupCodeAsync, secretStrength, newTotpSecret, totpUri, verifyTotp,
  createSession, sessionValid, touchSession, sessionsOf, revokeSession, revokeAllSessions,
  createOwnerGrant, validOwnerGrant, clearOwnerGrants, securityState, securityPosture,
  clearFailures,
} from './security.js';
import {
  verifyAuditChain, firewallHit, firewallCheck, firewallReset, firewallStatus, SECURITY_ACTIONS,
} from './firewall.js';
import {
  aiOverview, reorderPlan, detectAnomalies, rhythmAnalysis, clientLoyalty,
  buildBriefing, answerQuestion, askGenerative, forecastDemand,
} from './ai.js';
import { addClient, notify, onlineCount, NOTIF_TYPES } from './events.js';
import { lookupPublicData, PublicDataError } from './public-data.js';
import { broadcastSale, broadcastCancelled, broadcastCash, mountLive } from './live.js';
import { mountCommerce, migrationCommerce, promoForProduct, tierOf, loyaltySummary } from './commerce.js';
import { mountTransfers } from './transfers.js';
import { mountAccounting, postSale, postExpense, postPurchase, vatOf, journals } from './accounting.js';
import { mountPayments, paymentWebhookRoute, expirePendingOrders, runDailyReconcile, demoPaymentsAllowed } from './payments.js';
import {
  mountBilling, subscriptionSummary, runSubscriptionCheck, startOrResumeSubscription,
  subscriptionGate, isSubscriptionBlocked, isSubscriptionExempt, paywallEnabled, billingEnv,
  billingSettings,
} from './billing.js';
import { mountReplenish } from './replenish.js';
import { mountCatalog, variantStockMove, createLot, consumeLots, checkExpiringLots, inventoryKpis } from './catalog.js';
import { mountPush, dispatchPush } from './push.js';
import {
  productById, addMovement, setStock, stockState, saleTotals, money,
  sameDay, startOfDay, thresholdOf,
} from './logic.js';

const app = express();
const PUBLIC_DIR_ICONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', true);

/* En-têtes de sécurité appliqués à toutes les réponses */
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  if (req.secure || String(req.get('x-forwarded-proto') || '').includes('https')) {
    res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

/* Le stockage distant doit être prêt avant toute lecture/écriture ; jamais de
   repli silencieux sur une base vide si Supabase est indisponible. */
app.use((req, res, next) => {
  if (storageMode() !== 'supabase') return next();
  initializeStore().then(() => next()).catch((error) => {
    console.error('Supabase :', error.message);
    if (req.path.startsWith('/api/')) return res.status(503).json({ error: 'Stockage GestiStock indisponible. Réessayez.' });
    return res.status(503).type('text/plain').send('Stockage GestiStock indisponible. Réessayez.');
  });
});

/* Les routes historiques utilisent save() sans toujours l’attendre. Une réponse
   de mutation réussie ne doit pas précéder la confirmation PostgreSQL. */
app.use((req, res, next) => {
  if (storageMode() !== 'supabase' || !req.path.startsWith('/api/') || ['/api/health', '/api/events'].includes(req.path)) return next();
  const end = res.end.bind(res);
  let finishing = false;
  res.end = function (...args) {
    if (finishing || res.headersSent || res.statusCode >= 400) return end(...args);
    finishing = true;
    persistStore().then(() => end(...args)).catch((error) => {
      console.error('Écriture Supabase non confirmée :', error.message);
      if (res.headersSent) return;
      res.removeHeader('Content-Length');
      res.removeHeader('ETag');
      res.status(error.status === 413 ? 413 : error.code === 'GS_SUPABASE_CONFLICT' ? 409 : 503);
      res.set('Content-Type', 'application/json; charset=utf-8');
      end(JSON.stringify({ error: error.status === 413 ? error.message : error.code === 'GS_SUPABASE_CONFLICT'
        ? 'Conflit de stockage : une autre instance a modifié cet état. Rechargez l’application et contactez l’administrateur.'
        : 'Écriture non confirmée dans Supabase. Réessayez.' }));
    });
    return res;
  };
  next();
});

/* Le webhook WhatsApp est monté AVANT le parseur JSON : Meta signe le corps
   brut, il faut donc le conserver tel quel. */
app.get('/api/whatsapp/webhook', (req, res) => {
  const db = getDb();
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = req.query['hub.challenge'] || '';
  const expected = String(db.settings.waVerifyToken || '');
  if (mode === 'subscribe' && expected && token === expected) {
    return res.type('text/plain').send(String(challenge));
  }
  res.status(403).json({ error: 'Vérification du webhook refusée (jeton incorrect)' });
});

app.post('/api/whatsapp/webhook',
  express.raw({ type: '*/*', limit: '2mb' }),
  (req, res) => {
    const db = getDb();
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    const signature = req.headers['x-hub-signature-256'];
    if (db.settings.waAppSecret
      && !verifyWebhookSignature(raw, signature, db.settings.waAppSecret)) {
      return res.status(401).json({ error: 'Signature invalide' });
    }
    try {
      const payload = JSON.parse(raw.toString('utf8') || '{}');
      const summary = handleWebhookEvent(payload);
      if (summary.statuses.length || summary.messages.length) {
        broadcast('wa-webhook', summary);
      }
    } catch (err) {
      console.error('Webhook WhatsApp :', err.message);
    }
    res.sendStatus(200);
  });

/* Réglages/tables du pack commerce : appliqués dès la première requête,
   afin que les expressions régulières de route restent en fin de fichier. */
app.use((req, res, next) => {
  if (req.path === '/api/health') return next();
  if (!app.locals.commerceReady) {
    try {
      const database = getDb();
      const before = JSON.stringify(database);
      migrationCommerce(database);
      if (JSON.stringify(database) !== before && (storageMode() !== 'supabase' || database.users.length || database.products.length || database.sales.length)) save();
    } catch (e) { console.error('Migration commerce :', e.message); }
    app.locals.commerceReady = true;
  }
  next();
});

/* Webhooks de paiement en ligne : signature calculée sur le corps brut. */
app.post('/api/payments/webhook/:provider',
  express.raw({ type: '*/*', limit: '1mb' }),
  (req, res) => paymentWebhookRoute(req, res));

app.use(express.json({ limit: '12mb' }));

/* ------------------------------------------------------------------ */
/*  Utilitaires API                                                    */
/* ------------------------------------------------------------------ */
class ApiError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
const fail = (status, message, extra) => { throw new ApiError(status, message, extra); };

function wrap(handler) {
  return (req, res, next) => {
    const onError = (err) => {
      if (res.headersSent) return;
      if (err instanceof ApiError) {
        return res.status(err.status).json({ error: err.message, ...err.extra });
      }
      // Erreurs métier levées avec un statut (ex. validation d'un nom ou d'un PIN)
      if (err?.status && Number.isInteger(err.status) && err.status < 500) {
        return res.status(err.status).json({ error: err.message, ...(err.data || err.extra || {}) });
      }
      console.error('Erreur API :', err);
      res.status(500).json({ error: 'Erreur interne du serveur' });
    };
    try {
      // Les routes asynchrones doivent être attendues, sinon une erreur métier
      // (code propriétaire refusé…) ferait tomber le serveur au lieu de répondre.
      const result = handler(req, res, next);
      if (result && typeof result.then === 'function') result.catch(onError);
    } catch (err) {
      onError(err);
    }
  };
}

/* ------------------------------------------------------------------ */
/*  Authentification                                                   */
/* ------------------------------------------------------------------ */
function authOptional(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.query.token || '');
  const data = readToken(token);
  if (!data) return null;
  const supportInvite = data.kind === 'support' ? supportSessionActive(data.inviteId, data.sid) : null;
  const user = data.kind === 'support'
    ? (supportInvite ? supportUser(supportInvite) : null)
    : getDb().users.find((u) => u.id === data.sub);
  if (!user || user.active === false) return null;
  // une session révoquée ou expirée ferme l'accès, même avec un jeton valide
  if (data.sid) {
    const session = sessionValid(data.sid, user);
    if (!session) return null;
    req.session = touchSession(data.sid) || session;
  }
  req.tokenData = data;
  return user;
}

const SUPPORT_ROUTES = new Set([
  'GET /api/auth/me', 'POST /api/auth/logout', 'GET /api/settings', 'GET /api/support/diagnostics',
  'GET /api/support/instance', 'GET /api/support/source', 'GET /api/subscription',
]);

function requireAuth(req, res, next) {
  const user = authOptional(req);
  if (!user) return res.status(401).json({ error: 'Session expirée, reconnectez-vous' });
  if (user.role === 'developer' && !SUPPORT_ROUTES.has(`${req.method} ${req.path}`)) {
    return res.status(403).json({ error: 'Accès support limité aux fonctions autorisées en lecture seule' });
  }
  req.user = user;
  if (user.role !== 'developer') return subscriptionGate(req, res, next);
  next();
}

function requirePerm(perm) {
  return (req, res, next) => {
    if (!can(req.user, perm)) {
      return res.status(403).json({ error: 'Action non autorisée pour votre rôle' });
    }
    next();
  };
}

const userLabel = (u) => (u ? u.name : 'Système');
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || '')
  .split(',')[0].trim().slice(0, 60);
const clientAgent = (req) => String(req.get('user-agent') || '').slice(0, 200);
const deviceLabel = (agent) => {
  const a = String(agent || '').toLowerCase();
  if (/iphone|ipad|ipod/.test(a)) return 'iPhone / iPad';
  if (/android/.test(a)) return 'Téléphone Android';
  if (/macintosh|mac os/.test(a)) return 'Mac';
  if (/windows/.test(a)) return 'Windows';
  if (/linux/.test(a)) return 'Linux';
  return 'Appareil inconnu';
};
const cur0 = () => getDb().settings.currency || 'FCFA';

/* ------------------------------------------------------------------ */
/*  Verrouillage : seul le propriétaire corrige le logiciel            */
/* ------------------------------------------------------------------ */
/**
 * Contrôle qu'une modification sensible est autorisée.
 * - Le propriétaire agit librement (et son action est tracée).
 * - Un employé doit fournir le code PIN du propriétaire : la correction
 *   est alors attribuée au propriétaire dans le journal d'audit.
 */
async function ownerAuthorization(req, { action, pin, always = false } = {}) {
  const db = getDb();
  const user = req.user;
  const locked = db.settings.employeeLock !== false || always;
  if (user.role === 'owner') return { authorized: true, byOwner: true, actor: user };
  if (!locked) return { authorized: true, byOwner: false, actor: user };

  const owner = db.users.find((u) => u.role === 'owner' && u.active !== false);
  if (!owner) fail(400, 'Aucun propriétaire actif : contactez l’administrateur');

  // Déverrouillage temporaire : le patron a validé son code il y a peu de temps
  if (!pin) {
    const grant = validOwnerGrant(user);
    if (grant) {
      audit({
        action: 'owner_unlock_used',
        actor: user,
        label: `${AUDIT_LABELS[action] || action} (déverrouillage actif)`,
        target: String(action),
        ownerAuthorized: true,
      });
      return { authorized: true, byOwner: false, actor: owner, delegatedTo: user, grant };
    }
  }

  const code = String(pin || '').trim();
  if (!code) {
    fail(403, 'Action réservée au propriétaire : saisissez son code PIN pour corriger.', {
      needsOwnerPin: true,
      action,
      actionLabel: AUDIT_LABELS[action] || action,
      unlockMinutes: Number(db.settings.ownerUnlockMinutes || 10),
    });
  }
  if (!await verifyPinAsync(code, owner.pinHash)) {
    audit({
      action: `${action}_denied`,
      actor: user,
      label: `Tentative refusée : ${AUDIT_LABELS[action] || action}`,
      reason: 'Code PIN propriétaire incorrect',
      severity: 'danger',
    });
    fail(403, 'Code du propriétaire incorrect');
  }
  return { authorized: true, byOwner: false, actor: owner, delegatedTo: user };
}

/* ------------------------------------------------------------------ */
/*  Périmètre boutique (multi-boutiques)                               */
/* ------------------------------------------------------------------ */
const isOwner = (u) => u?.role === 'owner';

/** Boutiques accessibles par l'utilisateur */
function storesOf(user) {
  const db = getDb();
  if (isOwner(user)) return db.stores.filter((s) => s.active !== false || s.id === user.activeStoreId);
  return db.stores.filter((s) => (user.storeIds || []).includes(s.id) && s.active !== false);
}

/** Boutique courante de l'utilisateur (déjà validée) */
function currentStore(user) {
  if (user?.role === 'developer') return null;
  const db = getDb();
  const allowed = storesOf(user);
  const wanted = user.activeStoreId || db.meta.currentStoreId;
  return allowed.find((s) => s.id === wanted) || allowed[0] || null;
}

/** Vérifie qu'une boutique est accessible, sinon 403 */
function assertStore(user, storeId) {
  const allowed = storesOf(user);
  if (!storeId) return currentStore(user);
  if (!allowed.some((s) => s.id === storeId)) {
    fail(403, 'Vous n’avez pas accès à cette boutique');
  }
  return allowed.find((s) => s.id === storeId);
}

/**
 * Boutique ciblée par une requête :
 *  - le paramètre ?store= s'il est fourni (et autorisé)
 *  - sinon la boutique courante de l'utilisateur
 */
function scopeOf(req) {
  const wanted = req.query?.store || req.body?.storeId || req.headers['x-store-id'] || '';
  const store = wanted ? assertStore(req.user, String(wanted)) : currentStore(req.user);
  req.store = store;
  return { id: store?.id || '', name: store?.name || '' };
}

/** Filtre une collection sur la boutique ciblée */
function inStore(rows, scope) {
  return (rows || []).filter((r) => (r.storeId || scope.defaultId) === scope.id);
}

/** Boutique à utiliser pour l'écriture (en-tête X-Store ou boutique courante) */
function writeStore(req) {
  const header = req.headers['x-store-id'];
  if (header) return assertStore(req.user, String(header));
  return currentStore(req.user);
}

const mainStoreOut = (st) => ({ id: st.id, name: st.name, activity: normalizeActivity(st.activity, getDb().settings.activity) });

function effectiveActivity(store) {
  return normalizeActivity(store?.activity, normalizeActivity(getDb().settings.activity));
}

function requestedActivity(value, fallback = DEFAULT_ACTIVITY) {
  if (value === undefined) return normalizeActivity(fallback);
  if (!isActivity(value)) fail(400, 'Activité inconnue : choisissez Commerçant, Boutique ou Pressing.');
  return value;
}

function storeOut(s, extra = {}) {
  const db = getDb();
  return {
    ...s,
    activity: effectiveActivity(s),
    ...extra,
    sales: db.sales.filter((x) => x.storeId === s.id && !x.cancelled).length,
    products: db.products.filter((x) => x.storeId === s.id && x.active !== false).length,
  };
}

/* Limitation simple des tentatives de connexion */
const attempts = new Map();
function throttle(key) {
  const now = Date.now();
  const rec = attempts.get(key) || { count: 0, first: now };
  if (now - rec.first > 5 * 60 * 1000) {
    rec.count = 0;
    rec.first = now;
  }
  rec.count += 1;
  attempts.set(key, rec);
  if (rec.count > 12) fail(429, 'Trop de tentatives. Patientez quelques minutes.');
}

/* ------------------------------------------------------------------ */
/*  Santé & configuration initiale                                     */
/* ------------------------------------------------------------------ */
app.get('/api/health', (req, res) => {
  const healthy = storageHealthy();
  const relational = relationalMirrorStatus();
  res.status(healthy ? 200 : 503).json({
    ok: healthy, app: 'GestiStock', version: APP_VERSION,
    versionLabel: '1.0', time: nowISO(), online: onlineCount(), storage: storageMode(),
    relational: { enabled: relational.enabled, syncedAt: relational.lastResult?.at || null, error: relational.lastError || null },
  });
});

/* Version en ligne : les applications déjà ouvertes l’interrogent pour
   appliquer automatiquement une nouvelle version dès sa mise en ligne. */
app.get('/api/version', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json({ version: APP_VERSION, swVersion: `gestistock-v${APP_VERSION}`, time: nowISO() });
});

app.get('/api/setup/status', wrap((req, res) => {
  const db = getDb();
  const owner = db.users.find((u) => u.role === 'owner' && u.active !== false);
  res.json({
    needsSetup: db.users.length === 0,
    needsPassword: !!(owner && owner.passwordHash && db.settings.passwordRequiredForOwner !== false),
    businessName: db.settings.businessName,
    currency: db.settings.currency,
    activity: normalizeActivity(db.settings.activity),
    activities: ACTIVITY_IDS,
    version: 1,
  });
}));

app.post('/api/setup', wrap(async (req, res) => {
  const db = getDb();
  if (db.users.length > 0) fail(400, 'L’application est déjà configurée');
  const { businessName, ownerName, pin, address, phone, currency,
    ownerPhone, ownerPhoneCountry, alertsChannel } = req.body || {};
  const settings = db.settings;
  const activity = requestedActivity(req.body?.activity, settings.activity);
  if (businessName) settings.businessName = String(businessName).trim();
  if (address) settings.address = String(address).trim();
  if (phone) settings.phone = String(phone).trim();
  if (currency) settings.currency = String(currency).trim().toUpperCase().slice(0, 6);

  // --- numéro du propriétaire : indispensable pour les alertes WhatsApp/SMS ---
  settings.ownerPhoneCountry = String(ownerPhoneCountry || 'CI').toUpperCase().slice(0, 2);
  const rawOwnerPhone = ownerPhone || phone || '';
  settings.ownerPhone = normalizePhone(rawOwnerPhone, settings.ownerPhoneCountry);
  if (!isValidPhone(rawOwnerPhone, settings.ownerPhoneCountry)) {
    fail(400, 'Numéro du propriétaire incomplet : saisissez 8 à 10 chiffres (ex : 07 00 00 00 00)');
  }
  settings.alertsChannel = ['app', 'whatsapp', 'sms', 'both'].includes(alertsChannel)
    ? alertsChannel : (settings.ownerPhone ? 'whatsapp' : 'app');
  const strength = secretStrength(String(pin || ''), { minLength: Math.max(4, Number(settings.minPinLength || 4)) });
  if (!strength.ok) {
    fail(400, `Code PIN refusé (${strength.label}) : ${strength.issues.join(', ') || 'choisissez un code moins évident'}`);
  }
  const ownerPassword = String(req.body?.password || '');
  if (ownerPassword) {
    const pw = secretStrength(ownerPassword, { minLength: 8, password: true });
    if (!pw.ok) fail(400, `Mot de passe refusé : ${pw.issues.join(', ')}`);
  }
  const owner = await createUserAsync({
    name: ownerName || 'Propriétaire',
    pin: pin || '1234',
    role: 'owner',
    phone,
  });
  db.settings.ownerName = owner.name;
  db.settings.activity = activity;
  db.stores = [{
    id: uid('str_'),
    name: settings.businessName,
    address: settings.address,
    phone: settings.phone,
    manager: owner.name,
    activity,
    active: true,
    createdAt: nowISO(),
  }];
  owner.pinWeak = !strength.ok ? true : strength.score < 2;
  if (ownerPassword) {
    owner.passwordHash = await hashSecretAsync(ownerPassword);
    owner.passwordSetAt = nowISO();
  }
  owner.storeIds = [db.stores[0].id];
  owner.activeStoreId = db.stores[0].id;
  db.meta.currentStoreId = db.stores[0].id;
  db.meta.schema = 2;
  /* Abonnement : l’application est un péage — sans code d’essai accordé
     par le concepteur, la boutique créée doit régler l’abonnement avant
     d’ouvrir les menus. */
  if (paywallEnabled(db.settings)) {
    db.subscription = null;
    startOrResumeSubscription(db);
  }
  db.categories = (activity === 'pressing'
    ? [['Vêtements', '#0d9488'], ['Maison', '#3b82f6'], ['Autres services', '#8b5cf6']]
    : [['Alimentation', '#f59e0b'], ['Boissons', '#3b82f6'], ['Hygiène', '#10b981'], ['Divers', '#8b5cf6']])
    .map(([name, color]) => ({ id: uid('cat_'), name, color, createdAt: nowISO() }));
  save({ immediate: true });
  notify({
    type: 'info',
    title: 'Bienvenue sur GestiStock',
    message: `Le commerce « ${settings.businessName} » est prêt.`
      + (settings.ownerPhone
        ? ` Les alertes seront envoyées au ${displayPhone(settings.ownerPhone)}.`
        : ' Ajoutez votre numéro dans les paramètres pour recevoir les alertes WhatsApp.'),
    severity: 'success',
  });
  const session = createSession(owner, { ip: clientIp(req), agent: clientAgent(req), hours: settings.sessionHours || 168 });
  const token = issueToken(owner, Number(settings.sessionHours || 168) / 24, { sessionId: session.id });
  res.status(201).json({
    token,
    user: publicUser(owner),
    store: mainStoreOut(db.stores[0]),
    stores: [mainStoreOut(db.stores[0])],
    settings: { businessName: settings.businessName, currency: settings.currency, activity },
  });
}));

/* Liste publique minimale (nom + rôle) pour l'écran de connexion.
   Aucun code PIN, aucun identifiant sensible n'est exposé. */
app.get('/api/auth/users-public', wrap((req, res) => {
  const db = getDb();
  if (!db.users.length) return res.json({ users: [] });
  res.json({
    users: db.users
      .filter((u) => u.active !== false && u.role !== 'developer')
      .map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role,
        roleLabel: ROLES[u.role]?.label || u.role,
      })),
  });
}));

/* Création d’un nouveau compte propriétaire depuis l’écran de connexion.
   Sécurité : aucun compte public libre — il faut connaître le code PIN
   d’un propriétaire actuel, vérifié ici (tentatives limitées par IP).
   Le nouveau propriétaire est connecté aussitôt après création. */
app.post('/api/auth/register-owner', wrap(async (req, res) => {
  const db = getDb();
  if (!db.users.length) fail(400, 'Aucune boutique configurée : utilisez d’abord la création du commerce');
  const ip = clientIp(req);
  throttle(`register-owner:${ip}`);
  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim();
  let pin = String(req.body?.pin || '').trim();
  const ownerPin = String(req.body?.ownerPin || '').trim();
  if (name.length < 2) fail(400, 'Le nom du nouveau propriétaire est trop court');
  if (!ownerPin) fail(400, 'Indiquez le code PIN d’un propriétaire actuel pour autoriser la création');
  if (pin && !/^\d{4,8}$/.test(pin)) fail(400, 'Le code d’accès doit contenir 4 à 8 chiffres');
  const owners = db.users.filter((u) => u.role === 'owner' && u.active !== false);
  let authorizer = null;
  for (const owner of owners) {
    if (await verifyPinAsync(ownerPin, owner.pinHash)) { authorizer = owner; break; }
  }
  if (!authorizer) {
    audit({
      action: 'firewall_block', actor: null, label: `Création de propriétaire refusée (${name.slice(0, 30)})`,
      reason: 'Code du propriétaire actuel incorrect', severity: 'warning',
    });
    fail(403, 'Code du propriétaire actuel incorrect : création refusée');
  }
  if (!pin) pin = generateAccessCode();
  const user = await createUserAsync({ name, pin, role: 'owner', phone });
  const allStoreIds = db.stores.map((s) => s.id);
  user.storeIds = allStoreIds;
  user.activeStoreId = db.meta.currentStoreId && allStoreIds.includes(db.meta.currentStoreId)
    ? db.meta.currentStoreId : (allStoreIds[0] || '');
  save();
  audit({
    action: 'user_create',
    actor: authorizer,
    target: user.id,
    label: `${user.name} (Propriétaire, créé depuis l’écran de connexion)`,
    after: { role: 'owner', storeIds: allStoreIds },
    ownerAuthorized: true,
  });
  notify({
    type: 'info',
    title: 'Nouveau compte propriétaire',
    message: `${user.name} a créé un compte propriétaire sur GestiStock (autorisé par ${authorizer.name}).`,
    actor: authorizer.name,
    severity: 'warning',
  });
  const session = createSession(user, { ip, agent: clientAgent(req), hours: db.settings.sessionHours || 168 });
  const token = issueToken(user, Number(db.settings.sessionHours || 168) / 24, { sessionId: session.id });
  res.status(201).json({ code: pin, token, user: publicUser(user) });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const db = getDb();
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const pin = String(b.pin || '');
  const password = b.password === undefined ? null : String(b.password || '');
  const code2fa = String(b.code2fa || '').replace(/\s/g, '');
  const ip = clientIp(req);
  if (!name || !pin) fail(400, 'Nom et code PIN requis');

  /* 1) Pare-feu : blocage des rafales, par compte et par adresse */
  const keyIp = `ip:${ip}`;
  const keyUser = `user:${name.toLowerCase()}`;
  for (const key of [keyIp, keyUser]) {
    const fw = firewallCheck(key);
    if (fw.blocked) {
      audit({
        action: 'firewall_block',
        actor: null,
        label: `Connexion bloquée par le pare-feu (${name.slice(0, 30)})`,
        reason: `Nouvelle tentative pendant le blocage (${fw.retryAfter} s)`,
        severity: 'danger',
      });
      fail(429, `Trop de tentatives. Réessayez dans ${Math.ceil(fw.retryAfter / 60)} minute(s).`);
    }
  }
  throttle(`${ip}:${name.toLowerCase()}`);

  const user = db.users.find(
    (u) => u.name.toLowerCase() === name.toLowerCase(),
  );

  /* 2) Verrouillage temporaire du compte */
  if (user && user.lockedAt) {
    const left = Number(user.lockedUntil ? new Date(user.lockedUntil).getTime() - Date.now() : 0);
    if (left > 0) {
      fail(423, `Compte temporairement bloqué. Réessayez dans ${Math.ceil(left / 60000)} minute(s).`);
    }
    user.lockedAt = null;
    user.lockedUntil = null;
    save();
  }

  if (!user || user.active === false || user.role === 'developer' || !await verifyPinAsync(pin, user.pinHash)) {
    if (user) {
      user.failedLogins = Number(user.failedLogins || 0) + 1;
      const max = Number(db.settings.maxLoginAttempts || 6);
      if (user.failedLogins >= max) {
        user.lockedAt = nowISO();
        user.lockedUntil = new Date(Date.now() + Number(db.settings.lockoutMinutes || 15) * 60000).toISOString();
        user.failedLogins = 0;
        audit({
          action: 'firewall_block',
          actor: user,
          label: `Compte de ${user.name} bloqué après ${max} échecs`,
          reason: `Blocage de ${db.settings.lockoutMinutes || 15} minutes`,
          severity: 'danger',
        });
      }
    }
    /* Deux niveaux : le compte visé se bloque vite, l'adresse (partagée par
       toute la boutique) ne se bloque qu'en cas d'attaque massive. */
    const fw = firewallHit(keyIp, { limit: 30, blockMs: 5 * 60000 });
    firewallHit(keyUser, { limit: 8 });
    if (fw.newlyBlocked) {
      audit({
        action: 'firewall_block',
        actor: null,
        label: `Pare-feu : adresse ${ip} bloquée`,
        reason: 'Trop de codes PIN incorrects',
        severity: 'danger',
      });
    }
    audit({
      action: 'login_failed',
      actor: null,
      label: `Tentative de connexion refusée (${String(name).slice(0, 40)})`,
      reason: 'Nom ou code PIN incorrect',
      severity: 'warning',
    });
    fail(401, 'Nom ou code PIN incorrect');
  }
  /* 3) Mot de passe du propriétaire (deuxième facteur) */
  if (user.passwordHash && db.settings.passwordRequiredForOwner !== false) {
    if (password === null) {
      return res.status(401).json({
        error: 'Mot de passe requis',
        needsPassword: true,
        name: user.name,
      });
    }
    if (!await verifySecretAsync(password, user.passwordHash)) {
      firewallHit(keyIp);
      firewallHit(keyUser, { limit: 8 });
      audit({
        action: 'login_failed',
        actor: user,
        label: `Mot de passe incorrect (${user.name})`,
        severity: 'warning',
      });
      return res.status(401).json({ error: 'Mot de passe incorrect', needsPassword: true, name: user.name });
    }
  }

  /* 4) Double authentification (code à 6 chiffres) */
  if (user.totpEnabled) {
    if (!code2fa) {
      return res.status(401).json({
        error: 'Code de double authentification requis',
        needs2fa: true,
        name: user.name,
      });
    }
    if (!verifyTotp(user.totpSecret, code2fa)) {
      firewallHit(keyIp);
      firewallHit(keyUser, { limit: 8 });
      audit({
        action: 'two_factor_failed',
        actor: user,
        label: `Code 2FA refusé (${user.name})`,
        severity: 'danger',
      });
      return res.status(401).json({
        error: 'Code de double authentification incorrect ou expiré',
        needs2fa: true,
        name: user.name,
      });
    }
  }

  /* 5) Succès : compteurs remis à zéro, session créée */
  firewallReset(keyIp);
  firewallReset(keyUser);
  clearFailures(`${ip}:${user.name.toLowerCase()}`);
  user.failedLogins = 0;
  user.lockedAt = null;
  user.lockedUntil = null;
  user.lastLoginAt = nowISO();
  clearOwnerGrants(user.id);
  const allowedStores = storesOf(user);
  if (!user.activeStoreId || !allowedStores.some((st) => st.id === user.activeStoreId)) {
    user.activeStoreId = allowedStores[0]?.id || '';
  }
  save();
  audit({
    action: 'login',
    actor: user,
    storeId: user.activeStoreId || '',
    label: `${user.name} s’est connecté(e)`,
  });
  if (db.settings.notifyOnLogin && user.role !== 'owner') {
    notify({
      type: 'login',
      title: 'Ouverture de caisse',
      message: `${user.name} s’est connecté(e).`,
      actor: user.name,
      severity: 'info',
    });
  }
  const st = allowedStores.find((x) => x.id === user.activeStoreId) || allowedStores[0];
  const session = createSession(user, {
    ip,
    agent: clientAgent(req),
    hours: db.settings.sessionHours || 168,
  });
  res.json({
    token: issueToken(user, Math.max(1, Number(db.settings.sessionHours || 168)) / 24, { sessionId: session.id }),
    session: { id: session.id, device: deviceLabel(clientAgent(req)), expiresAt: session.expiresAt },
    user: publicUser(user),
    store: st ? mainStoreOut(st) : null,
    stores: allowedStores.map(mainStoreOut),
    settings: { businessName: db.settings.businessName, currency: db.settings.currency, activity: effectiveActivity(st) },
  });
}));

app.get('/api/auth/me', requireAuth, wrap((req, res) => {
  const perms = [...(ROLES[req.user.role]?.perms || [])];
  if (can(req.user, 'support.instance')) perms.push('support.instance');
  res.json({
    user: { ...publicUser(req.user), perms },
    stores: storesOf(req.user).map((st) => ({ ...mainStoreOut(st), address: st.address || '' })),
    currentStore: currentStore(req.user)?.id || '',
    activity: req.user.role === 'developer' ? null : effectiveActivity(currentStore(req.user)),
    subscription: req.user.role === 'developer'
      ? { enabled: false, status: 'free', blocked: false, active: true }
      : subscriptionSummary(getDb()),
    roles: Object.fromEntries(Object.entries(ROLES).filter(([, v]) => !v.internal).map(([k, v]) => [k, {
      label: v.label, description: v.description,
    }])),
  });
}));

app.post('/api/auth/logout', requireAuth, wrap((req, res) => {
  const sid = req.tokenData?.sid;
  if (sid) revokeSession(sid, req.user.id);
  if (req.user.role === 'developer') {
    endSupportSession(req.user.supportInviteId, sid);
    audit({ action: 'support_session_ended', actor: req.user, target: req.user.supportInviteId,
      label: 'Session développeur fermée' });
  } else {
    audit({ action: 'logout', actor: req.user, label: `${req.user.name} s’est déconnecté(e)` });
  }
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Support développeur : invitation temporaire, lecture seule         */
/* ------------------------------------------------------------------ */
app.get('/api/support/source', requireAuth, requirePerm('support.view'), (req, res) => res.json(publicSupportInfo()));

app.get('/api/support/invites', requireAuth, wrap((req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  res.json({ invites: listSupportInvites() });
}));

app.post('/api/support/invites', requireAuth, wrap(async (req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  const key = `support-owner:${req.user.id}:${clientIp(req)}`;
  const fw = firewallCheck(key);
  if (fw.blocked) fail(429, `Trop de tentatives. Réessayez dans ${Math.ceil(fw.retryAfter / 60)} minute(s).`);
  if (!await verifyPinAsync(String(req.body?.pin || ''), req.user.pinHash)) {
    firewallHit(key, { limit: 5, blockMs: 10 * 60000 });
    fail(403, 'Code propriétaire incorrect');
  }
  firewallReset(key);
  const { invite, code } = createSupportInvite({ ownerId: req.user.id, minutes: req.body?.minutes ?? 60, scope: req.body?.scope ?? 'diagnostic' });
  audit({ action: 'support_invite_created', actor: req.user, target: invite.id,
    label: 'Invitation développeur créée', after: { sessionMinutes: invite.sessionMinutes, scope: invite.scope } });
  await save({ immediate: true });
  res.status(201).json({ code, invite: publicSupportInvite(invite) });
}));

app.delete('/api/support/invites/:id', requireAuth, wrap(async (req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  const invite = getSupportInvite(req.params.id);
  if (!invite) fail(404, 'Invitation introuvable');
  const alreadyRevoked = !!invite.revokedAt;
  revokeSupportInvite(invite.id);
  if (invite.sessionId) revokeSession(invite.sessionId, `dev_${invite.id}`);
  if (!alreadyRevoked) audit({ action: 'support_invite_revoked', actor: req.user, target: invite.id,
    label: 'Accès développeur révoqué', severity: 'warning' });
  await save({ immediate: true });
  res.json({ ok: true, invite: publicSupportInvite(invite) });
}));

app.post('/api/support/redeem', wrap(async (req, res) => {
  const key = `support-redeem:${clientIp(req)}`;
  const fw = firewallCheck(key);
  if (fw.blocked) fail(429, `Trop de tentatives. Réessayez dans ${Math.ceil(fw.retryAfter / 60)} minute(s).`);
  const code = String(req.body?.code || '').trim();
  const invite = findWaitingSupportInvite(code);
  if (!invite) {
    firewallHit(key, { limit: 5, blockMs: 10 * 60000 });
    fail(400, 'Code invalide, expiré ou déjà utilisé.');
  }
  const user = supportUser(invite);
  const session = createSession(user, { ip: clientIp(req), agent: clientAgent(req), hours: invite.sessionMinutes / 60 });
  const redeemed = redeemSupportInvite(code, session.id);
  if (!redeemed) {
    revokeSession(session.id, user.id);
    firewallHit(key, { limit: 5, blockMs: 10 * 60000 });
    fail(400, 'Code invalide, expiré ou déjà utilisé.');
  }
  firewallReset(key);
  session.expiresAt = redeemed.sessionExpiresAt;
  const activeUser = supportUser(redeemed);
  const token = issueToken(activeUser, 0, {
    sessionId: session.id, kind: 'support', inviteId: redeemed.id, expiresAt: redeemed.sessionExpiresAt,
  });
  audit({ action: 'support_invite_used', actor: activeUser, target: redeemed.id,
    label: 'Accès développeur activé', after: { sessionMinutes: redeemed.sessionMinutes, scope: redeemed.scope || 'diagnostic' } });
  await save({ immediate: true });
  const perms = [...ROLES.developer.perms];
  if (can(activeUser, 'support.instance')) perms.push('support.instance');
  res.json({
    token,
    user: { ...publicUser(activeUser), perms },
    stores: [],
    settings: { businessName: getDb().settings.businessName, currency: getDb().settings.currency },
  });
}));

app.get('/api/support/diagnostics', requireAuth, requirePerm('support.view'), wrap(async (req, res) => {
  const db = getDb();
  const backups = await listBackups();
  const diagnostics = buildSupportDiagnostics({
    db, dataDir: dataDir(), backups, auditIntegrity: verifyAuditChain(), firewall: firewallStatus(),
  });
  if (req.user.role === 'developer') {
    audit({ action: 'support_diagnostics', actor: req.user, target: req.user.supportInviteId,
      label: 'Diagnostic technique consulté' });
    await save({ immediate: true });
  }
  res.json({
    ...diagnostics,
    relational: relationalMirrorStatus(),
    session: req.user.role === 'developer' ? { expiresAt: req.user.supportExpiresAt, scope: req.user.supportScope || 'diagnostic', readOnly: true } : null,
  });
}));

/* Miroir relationnel PostgreSQL : état et synchronisation manuelle (propriétaire). */
const ownerStorageOnly = (req, res, next) => {
  if (req.user?.role !== 'owner') return res.status(403).json({ error: 'Réservé au propriétaire' });
  return next();
};
app.get('/api/storage/relational', requireAuth, ownerStorageOnly, wrap(async (req, res) => {
  res.json({ ...relationalMirrorStatus(), storage: storageMode() });
}));

app.post('/api/storage/relational/sync', requireAuth, ownerStorageOnly, wrap(async (req, res) => {
  if (!relationalRequested()) {
    return res.status(409).json({ error: 'Miroir PostgreSQL inactif : activez le stockage Supabase (GESTISTOCK_STORAGE=supabase) et appliquez la migration relationnelle.' });
  }
  const result = await mirrorNow();
  audit({ action: 'relational_sync', actor: req.user, label: `Miroir PostgreSQL synchronisé (${result?.rows ?? 0} lignes)` });
  res.json({ ok: true, ...result, status: relationalMirrorStatus() });
}));

app.get('/api/support/instance', requireAuth, requirePerm('support.instance'), wrap(async (req, res) => {
  const section = String(req.query.section || 'overview');
  const data = buildSupportInstance({ db: getDb(), section, storeId: String(req.query.store || ''), limit: req.query.limit });
  audit({ action: 'support_instance_view', actor: req.user, target: req.user.supportInviteId,
    storeId: data.store?.id || '', label: 'Données de l’instance consultées en lecture seule', after: { section } });
  await save({ immediate: true });
  res.json(data);
}));
app.all('/api/support/instance', requireAuth, (req, res) => res.status(405).json({ error: 'Consultation uniquement' }));

/* ------------------------------------------------------------------ */
/*  Double authentification (2FA) — mise en place par le propriétaire  */
/* ------------------------------------------------------------------ */
app.get('/api/security/2fa/setup', requireAuth, wrap((req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  const secret = newTotpSecret();
  const issuer = getDb().settings.businessName || 'GestiStock';
  req.user.totpPending = secret;
  save();
  res.json({
    secret,
    otpauth: totpUri({ secret, account: req.user.name, issuer }),
    manual: secret.match(/.{1,4}/g).join(' '),
  });
}));

app.post('/api/security/2fa/enable', requireAuth, wrap(async (req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  const secret = req.user.totpPending;
  if (!secret) fail(400, 'Commencez par générer un secret');
  const code = String(req.body?.code || '').replace(/\s/g, '');
  if (!verifyTotp(secret, code)) {
    fail(400, 'Code incorrect : vérifiez l’horloge de votre téléphone et réessayez');
  }
  req.user.totpSecret = secret;
  req.user.totpEnabled = true;
  req.user.totpPending = '';
  // codes de secours à usage unique (si le téléphone est perdu)
  const backup = Array.from({ length: 8 }, () => {
    const [random] = globalThis.crypto.getRandomValues(new Uint32Array(1));
    return String(random % 100_000_000).padStart(8, '0');
  });
  req.user.backupCodes = await Promise.all(backup.map((codeValue) => hashBackupCodeAsync(codeValue)));
  save();
  audit({
    action: 'two_factor_enabled',
    actor: req.user,
    label: 'Double authentification activée',
    severity: 'info',
  });
  res.json({ ok: true, backupCodes: backup });
}));

app.post('/api/security/2fa/disable', requireAuth, wrap((req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  const code = String(req.body?.code2fa || '').replace(/\s/g, '');
  if (req.user.totpEnabled && !verifyTotp(req.user.totpSecret, code)) {
    fail(400, 'Code de double authentification incorrect');
  }
  req.user.totpEnabled = false;
  req.user.totpSecret = '';
  req.user.backupCodes = [];
  save();
  audit({
    action: 'two_factor_disabled',
    actor: req.user,
    label: 'Double authentification désactivée',
    severity: 'warning',
  });
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Appareils connectés (sessions)                                     */
/* ------------------------------------------------------------------ */
app.get('/api/security/sessions', requireAuth, wrap((req, res) => {
  const current = req.tokenData?.sid || '';
  res.json({
    current,
    sessions: sessionsOf(req.user.id).map((s) => ({
      id: s.id,
      device: deviceLabel(s.agent),
      agent: s.agent,
      ip: s.ip,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: s.expiresAt,
      current: s.id === current,
    })),
  });
}));

app.post('/api/security/sessions/:id/revoke', requireAuth, wrap((req, res) => {
  const ok = revokeSession(req.params.id, req.user.id);
  if (!ok) fail(404, 'Session introuvable');
  audit({
    action: 'session_revoked',
    actor: req.user,
    label: 'Appareil déconnecté à distance',
    target: req.params.id,
    severity: 'warning',
  });
  res.json({ ok: true });
}));

app.post('/api/security/sessions/revoke-all', requireAuth, wrap((req, res) => {
  const keep = req.body?.keepCurrent === false ? '' : (req.tokenData?.sid || '');
  const n = revokeAllSessions(req.user.id, keep);
  audit({
    action: 'sessions_revoked_all',
    actor: req.user,
    label: `${n} appareil(s) déconnecté(s)`,
    severity: 'warning',
  });
  res.json({ ok: true, revoked: n, keptCurrent: !!keep });
}));

/* ------------------------------------------------------------------ */
/*  Mot de passe du propriétaire                                       */
/* ------------------------------------------------------------------ */
app.post('/api/security/password', requireAuth, wrap(async (req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  const current = String(req.body?.currentPassword || '');
  const next = String(req.body?.password || '');
  if (req.user.passwordHash && !await verifySecretAsync(current, req.user.passwordHash)) {
    fail(400, 'Mot de passe actuel incorrect');
  }
  const strength = secretStrength(next, { minLength: 8, password: true });
  if (!strength.ok) {
    fail(400, `Mot de passe trop faible : ${strength.issues.join(', ')}`);
  }
  req.user.passwordHash = await hashSecretAsync(next);
  req.user.passwordSetAt = nowISO();
  req.user.tokenVersion = Number(req.user.tokenVersion || 0) + 1; // ferme les anciennes sessions
  save();
  audit({
    action: req.user.passwordHash ? 'password_change' : 'password_set',
    actor: req.user,
    label: 'Mot de passe propriétaire enregistré',
    severity: 'info',
  });
  res.json({ ok: true, strength });
}));

app.post('/api/security/password/remove', requireAuth, wrap(async (req, res) => {
  if (req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  if (!await verifySecretAsync(String(req.body?.currentPassword || ''), req.user.passwordHash)) {
    fail(400, 'Mot de passe incorrect');
  }
  req.user.passwordHash = '';
  save();
  audit({
    action: 'password_change',
    actor: req.user,
    label: 'Mot de passe propriétaire supprimé',
    severity: 'warning',
  });
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Changement de code PIN (soi-même ou par le propriétaire)           */
/* ------------------------------------------------------------------ */
app.post('/api/security/pin', requireAuth, wrap(async (req, res) => {
  const targetId = String(req.body?.userId || req.user.id);
  const isSelf = targetId === req.user.id;
  if (!isSelf && req.user.role !== 'owner') fail(403, 'Réservé au propriétaire');
  const target = getDb().users.find((u) => u.id === targetId);
  if (!target) fail(404, 'Utilisateur introuvable');
  if (isSelf && !await verifyPinAsync(String(req.body?.currentPin || ''), target.pinHash)) {
    fail(400, 'Code PIN actuel incorrect');
  }
  const next = String(req.body?.pin || '');
  const min = Number(getDb().settings.minPinLength || 4);
  const strength = secretStrength(next, { minLength: min });
  if (!strength.ok) fail(400, `Code refusé : ${strength.issues.join(', ')}`);
  target.pinHash = await hashPinAsync(next);
  target.pinWeak = strength.score < 2;
  target.pinChangedAt = nowISO();
  if (isSelf) target.tokenVersion = Number(target.tokenVersion || 0) + 1;
  save();
  audit({
    action: 'user_update',
    actor: req.user,
    label: `Code PIN modifié pour ${target.name}`,
    target: target.id,
    severity: 'info',
  });
  res.json({ ok: true, strength });
}));

/* ------------------------------------------------------------------ */
/*  Déverrouillage propriétaire temporaire                             */
/* ------------------------------------------------------------------ */
app.post('/api/security/unlock', requireAuth, wrap(async (req, res) => {
  if (req.user.role === 'owner') return res.json({ ok: true, owner: true });
  const owner = getDb().users.find((u) => u.role === 'owner' && u.active !== false);
  if (!owner) fail(400, 'Aucun propriétaire actif');
  const pin = String(req.body?.pin || '').trim();
  const key = `unlock:${clientIp(req)}:${req.user.id}`;
  const fw = firewallCheck(key);
  if (fw.blocked) fail(429, `Trop de tentatives. Réessayez dans ${Math.ceil(fw.retryAfter / 60)} minute(s).`);
  if (!await verifyPinAsync(pin, owner.pinHash)) {
    const hit = firewallHit(key, { limit: 5, blockMs: 10 * 60000 });
    audit({
      action: `owner_unlock_denied`,
      actor: req.user,
      label: 'Code propriétaire refusé (déverrouillage)',
      severity: 'danger',
    });
    if (hit.newlyBlocked) {
      audit({
        action: 'firewall_block',
        actor: req.user,
        label: 'Pare-feu : déverrouillage bloqué',
        reason: '5 codes propriétaires refusés',
        severity: 'danger',
      });
    }
    fail(403, 'Code du propriétaire incorrect');
  }
  firewallReset(key);
  const grant = createOwnerGrant(req.user, {
    minutes: getDb().settings.ownerUnlockMinutes || 10,
    action: 'owner_unlock',
  });
  audit({
    action: 'owner_unlock',
    actor: req.user,
    label: `Déverrouillage propriétaire accordé à ${req.user.name}`,
    reason: `Valable jusqu’à ${new Date(grant.expiresAt).toLocaleTimeString('fr-FR')}`,
    ownerAuthorized: true,
    severity: 'warning',
  });
  res.json({ ok: true, grant: { id: grant.id, expiresAt: grant.expiresAt } });
}));

app.post('/api/security/lock', requireAuth, wrap((req, res) => {
  clearOwnerGrants(req.user.id);
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Contrôle d'intégrité du journal                                    */
/* ------------------------------------------------------------------ */
app.get('/api/security/audit-integrity', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const result = verifyAuditChain();
  if (!result.ok) {
    audit({
      action: 'audit_tamper',
      actor: req.user,
      label: 'Le journal de sécurité a été modifié',
      reason: result.detail,
      severity: 'danger',
    });
  }
  res.json(result);
}));

/* ------------------------------------------------------------------ */
/*  Flux temps réel (Server-Sent Events)                               */
/* ------------------------------------------------------------------ */
app.get('/api/events', (req, res) => {
  const user = authOptional(req);
  if (!user) return res.status(401).json({ error: 'Non autorisé' });
  if (user.role === 'developer') return res.status(403).json({ error: 'Le flux métier est indisponible en mode support' });
  const sid = req.tokenData?.sid;
  if (!sid || !sessionValid(sid, user)) {
    return res.status(401).json({ error: 'Session expirée, reconnectez-vous' });
  }
  /* Le flux direct est un service métier : il est fermé comme le reste
     quand l’abonnement est requis ou expiré (propriétaire compris). Le
     support (developer) a déjà été écarté ci-dessus. */
  if (!isSubscriptionExempt('GET', '/api/events') && isSubscriptionBlocked(getDb())) {
    return res.status(402).json({
      error: 'Abonnement requis : réglez l’abonnement pour retrouver le direct.',
      code: 'SUBSCRIPTION_REQUIRED', subscription: subscriptionSummary(getDb()),
    });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 3000\n\n`);
  res.write(`event: ready\ndata: ${JSON.stringify({ user: publicUser(user), at: nowISO() })}\n\n`);
  const remove = addClient(res, {
    userId: user.id,
    sessionId: req.tokenData?.sid,
    tokenVersion: req.tokenData?.tv,
  });
  const keepAlive = setInterval(() => {
    try { res.write(': keep-alive\n\n'); } catch { /* ignore */ }
  }, 20000);
  req.on('close', () => {
    clearInterval(keepAlive);
    remove();
  });
});

/* ------------------------------------------------------------------ */
/*  Catégories                                                         */
/* ------------------------------------------------------------------ */
app.get('/api/categories', requireAuth, wrap((req, res) => {
  const scope = scopeOf(req);
  res.json(getDb().categories.filter((c) => (c.storeId || scope.id) === scope.id));
}));

app.post('/api/categories', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  if (!name) fail(400, 'Nom de catégorie requis');
  if (db.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    fail(409, 'Cette catégorie existe déjà');
  }
  const store = writeStore(req);
  const cat = {
    id: uid('cat_'), name, color: req.body?.color || '#64748b',
    storeId: store?.id || '', createdAt: nowISO(),
  };
  db.categories.push(cat);
  save();
  res.status(201).json(cat);
}));

app.delete('/api/categories/:id', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const db = getDb();
  const used = db.products.some((p) => p.categoryId === req.params.id);
  if (used) fail(400, 'Catégorie utilisée par des produits');
  db.categories = db.categories.filter((c) => c.id !== req.params.id);
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Sources publiques gratuites (catalogue produit + prix observés)    */
/* ------------------------------------------------------------------ */
app.get('/api/public-data/:barcode', requireAuth, requirePerm('products.view'), wrap(async (req, res) => {
  // Le proxy serveur évite d'exposer l'API tierce au navigateur, garde une
  // liste d'hôtes fixe (pas de SSRF) et respecte les quotas publics par IP.
  const limit = firewallHit('public-data:shared', { limit: 120, blockMs: 60_000 });
  if (limit.blocked) fail(429, 'Trop de consultations des sources publiques. Réessayez dans une minute.');
  const countryCode = String(req.query.country || '').trim();
  try {
    res.json(await lookupPublicData(req.params.barcode, { countryCode }));
  } catch (error) {
    if (error instanceof PublicDataError) fail(error.status, error.message);
    throw error;
  }
}));

/* ------------------------------------------------------------------ */
/*  Produits                                                           */
/* ------------------------------------------------------------------ */
/** Accepte une URL http(s) ou une image en data URI (photo prise au téléphone, ≤ 3 Mo) */
function normalizeImage(raw) {
  const v = String(raw || '').trim();
  if (!v) return '';
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(v)) {
    if (v.length > 4_200_000) fail(413, 'Photo trop lourde (3 Mo maximum après compression)');
    return v;
  }
  if (/^https?:\/\//i.test(v)) return v.slice(0, 2000);
  fail(400, 'Photo invalide : utilisez une URL ou téléversez une image');
}

function productOut(p, req = null) {
  const state = stockState(p);
  const qty = Number(p.stock || 0);
  const min = thresholdOf(p);
  return {
    ...p,
    state,
    stockAvailable: qty,                 // ce qui est réellement en rayon
    stockMinimum: min,                   // stock mini : en dessous, on réapprovisionne
    stockAlert: state === 'low',         // disponible mais sous le minimum
    alertThreshold: min,
    imageUrl: req ? publicImageUrl(req, p) : '',
  };
}

app.get('/api/products', requireAuth, requirePerm('products.view'), wrap((req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const category = req.query.category || '';
  const state = req.query.state || '';
  const kind = req.query.kind || '';
  const scope = scopeOf(req);
  let items = db.products
    .filter((p) => (p.storeId || scope.id) === scope.id)
    .map((p) => productOut(p, req));
  if (req.query.active === '0') items = items.filter((p) => p.active === false);
  else items = items.filter((p) => p.active !== false);
  if (q) {
    items = items.filter((p) =>
      p.name.toLowerCase().includes(q) ||
      (p.sku || '').toLowerCase().includes(q) ||
      (p.barcode || '').includes(q));
  }
  if (category) items = items.filter((p) => p.categoryId === category);
  if (kind === 'service') items = items.filter((p) => p.kind === 'service');
  if (kind === 'product') items = items.filter((p) => p.kind !== 'service');
  if (state === 'low') items = items.filter((p) => p.state !== 'ok');
  if (state === 'out') items = items.filter((p) => p.state === 'out');
  items.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  res.json(items);
}));

app.get('/api/products/lookup/:code', requireAuth, requirePerm('products.view'), wrap((req, res) => {
  const code = String(req.params.code || '').trim();
  const scope = scopeOf(req);
  const p = getDb().products.find(
    (x) => (x.storeId || scope.id) === scope.id && (x.barcode === code || x.sku?.toLowerCase() === code.toLowerCase()),
  );
  if (!p) fail(404, 'Produit inconnu');
  res.json(productOut(p, req));
}));

app.post('/api/products', requireAuth, requirePerm('products.view'), wrap(async (req, res) => {
  const db = getDb();
  await ownerAuthorization(req, { action: 'product_create', pin: req.body?.ownerPin });
  const b = req.body || {};
  const name = String(b.name || '').trim();
  if (name.length < 2) fail(400, 'Le nom du produit est trop court');
  const price = Number(b.price || 0);
  if (!(price >= 0)) fail(400, 'Prix de vente invalide');
  const kind = b.kind === 'service' ? 'service' : 'product';
  const product = {
    id: uid('prd_'),
    name,
    storeId: writeStore(req)?.id || '',
    sku: String(b.sku || '').trim() || `P${String(inStore(db.products, { id: writeStore(req)?.id }).length + 1).padStart(4, '0')}`,
    barcode: String(b.barcode || '').trim(),
    categoryId: b.categoryId || '',
    unit: String(b.unit || 'pièce').trim(),
    brand: String(b.brand || '').trim().slice(0, 120),
    packaging: String(b.packaging || '').trim().slice(0, 120),
    price,
    cost: Number(b.cost || 0),
    kind,
    stock: kind === 'service' ? 0 : Number(b.stock || 0),
    alertThreshold: b.alertThreshold === '' || b.alertThreshold == null
      ? null : Number(b.alertThreshold),
    supplierId: b.supplierId || '',
    image: normalizeImage(b.image),
    active: b.active !== false,
    createdAt: nowISO(),
    updatedAt: nowISO(),
  };
  db.products.push(product);
  save();
  if (product.stock > 0) {
    db.movements.unshift({
      storeId: product.storeId,
      id: uid('mvt_'), productId: product.id, productName: product.name,
      type: 'in', qty: product.stock, before: 0, after: product.stock,
      reason: 'Stock initial', actor: userLabel(req.user), ref: null, createdAt: nowISO(),
    });
    save();
  }
  res.status(201).json(productOut(product, req));
}));

app.put('/api/products/:id', requireAuth, requirePerm('products.view'), wrap(async (req, res) => {
  const p = productById(req.params.id);
  if (!p) fail(404, 'Produit introuvable');
  if (p.storeId) assertStore(req.user, p.storeId);
  const b = req.body || {};
  const authz = await ownerAuthorization(req, { action: 'product_update', pin: b.ownerPin });
  const snapshot = {
    name: p.name, brand: p.brand || '', packaging: p.packaging || '',
    price: p.price, cost: p.cost, stock: p.stock, unit: p.unit,
  };
  for (const key of ['name', 'sku', 'barcode', 'categoryId', 'unit', 'supplierId']) {
    if (b[key] !== undefined) p[key] = String(b[key]);
  }
  for (const key of ['brand', 'packaging']) {
    if (b[key] !== undefined) p[key] = String(b[key]).trim().slice(0, 120);
  }
  for (const key of ['price', 'cost']) {
    if (b[key] !== undefined) p[key] = Number(b[key]);
  }
  if (b.alertThreshold !== undefined) {
    p.alertThreshold = b.alertThreshold === '' || b.alertThreshold == null
      ? null : Number(b.alertThreshold);
  }
  if (b.image !== undefined) p.image = normalizeImage(b.image);
  if (b.active !== undefined) p.active = !!b.active;
  if (b.kind === 'service' || b.kind === 'product') p.kind = b.kind;
  if (p.kind === 'service') p.stock = 0;
  if (p.kind !== 'service' && b.stock !== undefined && Number(b.stock) !== Number(p.stock)) {
    setStock({
      productId: p.id,
      newQty: Number(b.stock),
      reason: 'Correction depuis la fiche produit',
      actor: userLabel(req.user),
    });
  }
  p.updatedAt = nowISO();
  save();
  audit({
    action: 'product_update',
    actor: authz.delegatedTo || authz.actor,
    storeId: p.storeId,
    target: p.id,
    label: p.name,
    before: snapshot,
    after: {
      name: p.name, brand: p.brand || '', packaging: p.packaging || '',
      price: p.price, cost: p.cost, stock: p.stock, unit: p.unit,
    },
    ownerAuthorized: authz.byOwner || !!b.ownerPin,
    reason: b.reason || '',
  });
  res.json(productOut(p, req));
}));

/* ------------------------------------------------------------------ */
/*  Photos des articles (affichées dans l'app et envoyées sur WhatsApp)*/
/* ------------------------------------------------------------------ */
/** URL publique absolue d'une photo d'article (requise par l'API WhatsApp) */
function publicImageUrl(req, product) {
  if (!product?.image) return '';
  if (/^https?:\/\//i.test(product.image)) return product.image;
  const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  return `${base}/api/public/product-image/${product.id}.png`;
}

app.post('/api/products/:id/photo', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const p = productById(req.params.id);
  if (!p) fail(404, 'Produit introuvable');
  if (p.storeId) assertStore(req.user, p.storeId);
  p.image = normalizeImage(req.body?.image);
  p.updatedAt = nowISO();
  save();
  res.json({ ok: true, image: p.image });
}));

app.delete('/api/products/:id/photo', requireAuth, requirePerm('products.manage'), wrap((req, res) => {
  const p = productById(req.params.id);
  if (!p) fail(404, 'Produit introuvable');
  if (p.storeId) assertStore(req.user, p.storeId);
  p.image = '';
  save();
  res.json({ ok: true });
}));

/* Sert la photo d'un article (URL publique utilisable par WhatsApp Cloud API) */
app.get('/api/public/product-image/:id.png', (req, res) => {
  const p = productById(req.params.id);
  if (!p || !p.image) return res.status(404).send('Image introuvable');
  const m = /^data:(image\/(png|jpe?g|webp|gif));base64,(.+)$/i.exec(p.image);
  if (m) {
    const buf = Buffer.from(m[3], 'base64');
    res.type(m[1]).set('Cache-Control', 'public, max-age=86400').send(buf);
    return undefined;
  }
  return res.redirect(p.image);
});

app.delete('/api/products/:id', requireAuth, requirePerm('products.view'), wrap(async (req, res) => {
  const db = getDb();
  const p = productById(req.params.id);
  if (!p) fail(404, 'Produit introuvable');
  if (p.storeId) assertStore(req.user, p.storeId);
  const authz = await ownerAuthorization(req, { action: 'product_delete', pin: req.body?.ownerPin || req.query?.ownerPin });
  p.active = false;
  p.archivedAt = nowISO();
  save();
  audit({
    action: 'product_delete',
    actor: authz.delegatedTo || authz.actor,
    storeId: p.storeId,
    target: p.id,
    label: p.name,
    ownerAuthorized: authz.byOwner || !!req.body?.ownerPin,
  });
  res.json({ ok: true, archived: true });
}));

/* Ajustement de stock / inventaire */
app.post('/api/stock/adjust', requireAuth, requirePerm('stock.view'), wrap(async (req, res) => {
  const { productId, newQty, reason } = req.body || {};
  const p = productById(productId);
  if (!p) fail(404, 'Produit introuvable');
  if (p.storeId) assertStore(req.user, p.storeId);
  if (p.kind === 'service') fail(400, 'Un service n’a pas de stock à ajuster.');
  const authz = await ownerAuthorization(req, {
    action: 'stock_adjust',
    pin: req.body?.ownerPin,
    always: !!getDb().settings.requirePinForStockAdjust,
  });
  const mv = setStock({
    productId, newQty, reason: reason || 'Inventaire', actor: userLabel(authz.delegatedTo || authz.actor),
  });
  audit({
    action: 'stock_adjust',
    actor: authz.delegatedTo || authz.actor,
    storeId: p.storeId,
    target: p.id,
    label: p.name,
    before: { stock: mv.before },
    after: { stock: mv.after },
    reason: reason || 'Inventaire',
    ownerAuthorized: authz.byOwner || !!req.body?.ownerPin,
  });
  notify({
    type: 'inventory',
    title: 'Stock ajusté',
    message: `${p.name} : ${mv.before} → ${mv.after} (${reason || 'inventaire'}) par ${userLabel(req.user)}.`,
    actor: userLabel(req.user),
    severity: 'info',
    meta: { productId, before: mv.before, after: mv.after },
  });
  res.json({ movement: mv, product: productOut(p, req) });
}));

app.get('/api/movements', requireAuth, requirePerm('stock.view'), wrap((req, res) => {
  const db = getDb();
  const limit = Math.min(Number(req.query.limit || 200), 1000);
  const scope = scopeOf(req);
  let items = db.movements.filter((m) => (m.storeId || scope.id) === scope.id);
  if (req.query.productId) items = items.filter((m) => m.productId === req.query.productId);
  res.json(items.slice(0, limit));
}));

/* ------------------------------------------------------------------ */
/*  Fournisseurs                                                       */
/* ------------------------------------------------------------------ */
app.get('/api/suppliers', requireAuth, wrap((req, res) => res.json(getDb().suppliers)));

app.post('/api/suppliers', requireAuth, requirePerm('suppliers.manage'), wrap((req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  if (!name) fail(400, 'Nom du fournisseur requis');
  const s = {
    id: uid('sup_'), name,
    phone: String(req.body?.phone || ''),
    note: String(req.body?.note || ''),
    createdAt: nowISO(),
  };
  db.suppliers.push(s);
  save();
  res.status(201).json(s);
}));

app.delete('/api/suppliers/:id', requireAuth, requirePerm('suppliers.manage'), wrap((req, res) => {
  const db = getDb();
  db.suppliers = db.suppliers.filter((s) => s.id !== req.params.id);
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Clients & crédits                                                  */
/* ------------------------------------------------------------------ */
function clientOut(c) {
  const db = getDb();
  const dues = db.sales
    .filter((s) => s.clientId === c.id && !s.cancelled && s.storeId === c.storeId)
    .map((s) => ({ sale: s, ...saleTotals(s) }))
    .filter((x) => x.due > 0);
  const debt = dues.reduce((sum, x) => sum + x.due, 0);
  return { ...c, debt, openSales: dues.length };
}

app.get('/api/clients', requireAuth, wrap((req, res) => {
  const scope = scopeOf(req);
  res.json(getDb().clients
    .filter((c) => (c.storeId || scope.id) === scope.id)
    .map(clientOut)
    .sort((a, b) => b.debt - a.debt || a.name.localeCompare(b.name)));
}));

app.post('/api/clients', requireAuth, requirePerm('clients.manage'), wrap((req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  if (!name) fail(400, 'Nom du client requis');
  const c = {
    id: uid('cli_'), name,
    storeId: writeStore(req)?.id || '',
    phone: String(req.body?.phone || ''),
    note: String(req.body?.note || ''),
    createdAt: nowISO(),
  };
  db.clients.push(c);
  save();
  res.status(201).json(clientOut(c));
}));

app.put('/api/clients/:id', requireAuth, requirePerm('clients.manage'), wrap((req, res) => {
  const c = getDb().clients.find((x) => x.id === req.params.id);
  if (!c) fail(404, 'Client introuvable');
  for (const k of ['name', 'phone', 'note']) if (req.body?.[k] !== undefined) c[k] = String(req.body[k]);
  save();
  res.json(clientOut(c));
}));

app.post('/api/clients/:id/pay', requireAuth, requirePerm('clients.manage'), wrap((req, res) => {
  const db = getDb();
  const client = db.clients.find((x) => x.id === req.params.id);
  if (!client) fail(404, 'Client introuvable');
  let amount = Number(req.body?.amount || 0);
  if (!(amount > 0)) fail(400, 'Montant invalide');
  const debts = db.sales
    .filter((s) => s.clientId === client.id && !s.cancelled)
    .map((s) => ({ s, ...saleTotals(s) }))
    .filter((x) => x.due > 0)
    .sort((a, b) => String(a.s.createdAt).localeCompare(String(b.s.createdAt)));
  let remaining = amount;
  for (const { s, due } of debts) {
    if (remaining <= 0) break;
    const pay = Math.min(due, remaining);
    s.paid = Number(s.paid || 0) + pay;
    s.payments = s.payments || [];
    s.payments.push({ id: uid('pay_'), amount: pay, at: nowISO(), by: userLabel(req.user) });
    remaining -= pay;
  }
  save();
  notify({
    type: 'payment',
    title: 'Dette réglée',
    message: `${client.name} a réglé ${money(amount - remaining, db.settings.currency)}.`,
    actor: userLabel(req.user),
    severity: 'success',
    meta: { clientId: client.id },
    alert: {
      total: amount - remaining,
      paid: amount - remaining,
      clientName: client.name,
      extraLines: [
        `👥 Client : ${client.name}`,
        `💰 Montant reçu : ${money(amount - remaining, db.settings.currency)}`,
        `⏳ Restant dû : ${money(Math.max(0, clientOut(client).debt), db.settings.currency)}`,
      ],
    },
  });
  res.json({ applied: amount - remaining, remaining, client: clientOut(client) });
}));

/* ------------------------------------------------------------------ */
/*  Ventes (caisse)                                                    */
/* ------------------------------------------------------------------ */
function buildSaleItems(rawItems, storeId = '') {
  const db = getDb();
  if (!Array.isArray(rawItems) || rawItems.length === 0) fail(400, 'Le panier est vide');
  const items = [];
  for (const raw of rawItems) {
    const p = productById(raw.productId);
    if (!p || p.active === false || (storeId && p.storeId && p.storeId !== storeId)) fail(400, `Produit introuvable : ${raw.name || raw.productId}`);
    const qty = Number(raw.qty);
    if (!(qty > 0)) fail(400, `Quantité invalide pour ${p.name}`);
    const variant = raw.variantId ? (p.variants || []).find((v) => v.id === raw.variantId) : null;
    if (raw.variantId && !variant) fail(400, `Variante introuvable pour ${p.name}`);
    if (variant && variant.active === false) fail(400, `La variante « ${variant.name} » de ${p.name} n’est plus proposée`);
    const rawPrice = raw.price !== undefined && raw.price !== null && raw.price !== ''
      ? Number(raw.price)
      : (variant && variant.price !== null && variant.price !== undefined ? Number(variant.price) : Number(p.price || 0));
    const listed = rawPrice;
    if (!(listed >= 0)) fail(400, `Prix invalide pour ${p.name}`);
    /* Promotion active : elle s'applique automatiquement (sauf prix forcé
       par un responsable), et le ticket indique l'économie réalisée. */
    const promo = promoForProduct(p, db);
    let price = listed;
    let promoLabel = '';
    if (promo && raw.price === undefined && !(variant && variant.price !== null && variant.price !== undefined)) {
      price = promo.price;
      promoLabel = promo.label;
    }
    items.push({
      productId: p.id,
      name: variant ? `${p.name} — ${variant.name}` : p.name,
      variantId: variant ? variant.id : undefined,
      variantName: variant ? variant.name : undefined,
      qty,
      price,
      cost: Number((variant && variant.cost !== null && variant.cost !== undefined ? variant.cost : p.cost) || 0),
      kind: p.kind || 'product',
      promoLabel,
      saved: promoLabel ? Math.round((listed - price) * qty) : 0,
      lineTotal: Math.round(qty * price),
    });
  }
  return items;
}

function stockCheck(items) {
  const db = getDb();
  if (db.settings.allowNegativeStock) return;
  for (const it of items) {
    const p = productById(it.productId);
    if (!p || p.kind === 'service') continue;
    const variant = it.variantId ? (p.variants || []).find((v) => v.id === it.variantId) : null;
    if (variant && variant.stock !== null && variant.stock !== undefined && variant.stock !== '' && Number(variant.stock || 0) < it.qty) {
      fail(409, `Stock insuffisant pour « ${p.name} — ${variant.name} » (disponible : ${variant.stock})`, {
        productId: p.id, variantId: variant.id, available: Number(variant.stock || 0), requested: it.qty,
      });
    }
    if (Number(p.stock || 0) < it.qty) {
      fail(409, `Stock insuffisant pour « ${p.name} » (disponible : ${p.stock})`, {
        productId: p.id, available: Number(p.stock || 0), requested: it.qty,
      });
    }
  }
}

app.post('/api/sales', requireAuth, requirePerm('sales.create'), wrap(async (req, res) => {
  const db = getDb();
  const b = req.body || {};
  /* Vente rejouée après une coupure réseau : on renvoie la vente déjà
     enregistrée au lieu de créer un doublon. */
  const idem = String(b.idempotencyKey || '').slice(0, 60);
  if (idem) {
    const existing = db.sales.find((s) => s.idempotencyKey === idem);
    if (existing) {
      if (existing.storeId) assertStore(req.user, existing.storeId);
      return res.status(200).json({ sale: { ...existing, ...saleTotals(existing) }, replay: true });
    }
  }
  const store = writeStore(req);
  if (!store) fail(403, 'Aucune boutique autorisée.');
  const items = buildSaleItems(b.items, store.id);
  stockCheck(items);
  const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
  let discount = Number(b.discount || 0);
  if (discount < 0) discount = 0;
  const maxPct = Number(db.settings.maxDiscountPercent ?? 100);
  if (discount > 0 && !can(req.user, 'sales.discount')) {
    const pct = subtotal ? (discount / subtotal) * 100 : 0;
    if (pct > maxPct && db.settings.requirePinForDiscount) {
      if (!await verifyPinAsync(b.ownerPin || '', db.users.find((u) => u.role === 'owner')?.pinHash)) {
        fail(403, `Remise supérieure à ${maxPct}% : code du propriétaire requis`);
      }
    }
  }
  if (discount > subtotal) fail(400, 'La remise dépasse le total');
  const taxRate = Number(db.settings.taxRate || 0);
  const base = subtotal - discount;
  const tax = Math.round(base * (taxRate / 100));
  const total = base + tax;
  const paymentMethod = ['espèces', 'mobile money', 'carte', 'crédit', 'mixte']
    .includes(b.paymentMethod) ? b.paymentMethod : 'espèces';
  let paid = b.paid === undefined || b.paid === null || b.paid === ''
    ? total : Number(b.paid);
  if (paymentMethod === 'crédit' && (b.paid === undefined || b.paid === '')) paid = 0;
  paid = Math.max(0, Math.min(paid, 100000000));
  let clientId = b.clientId || '';
  if ((paymentMethod === 'crédit' || paid < total) && !clientId) {
    fail(400, 'Sélectionnez un client pour une vente à crédit');
  }
  const cashReceived = paymentMethod === 'espèces' && b.cashReceived !== undefined
    ? Math.max(0, Math.min(Number(b.cashReceived) || 0, 100000000)) : null;
  const seq = db.sales.filter((x) => x.storeId === store?.id).length + 1;
  const sale = {
    id: uid('sal_'),
    storeId: store?.id || '',
    storeName: store?.name || '',
    number: `${db.settings.receiptPrefix || 'VT'}-${String(seq).padStart(4, '0')}`,
    items,
    subtotal,
    discount,
    tax,
    taxRate,
    total,
    paid,
    change: Math.max(0, (cashReceived ?? paid) - total),
    ...(cashReceived !== null ? { cashReceived } : {}),
    paymentMethod,
    clientId,
    clientName: db.clients.find((c) => c.id === clientId)?.name || '',
    clientPhone: db.clients.find((c) => c.id === clientId)?.phone || '',
    cashierId: req.user.id,
    cashierName: req.user.name,
    note: String(b.note || ''),
    cancelled: false,
    createdAt: nowISO(),
  };
  /* --- Fidélité : cumul de points et remise par points ---------------- */
  const client = clientId ? db.clients.find((c) => c.id === clientId) : null;
  let loyaltyUsed = 0;
  if (client && db.settings.loyaltyEnabled) {
    const redeemPoints = Math.max(0, Number(b.redeemPoints || 0));
    if (redeemPoints > 0) {
      const value = Math.round(redeemPoints * Number(db.settings.loyaltyPointValue || 5));
      if (Number(client.points || 0) < redeemPoints || value > sale.total) {
        fail(400, 'Points de fidélité insuffisants pour cette remise');
      }
      loyaltyUsed = value;
      client.points = Number(client.points || 0) - redeemPoints;
      sale.total = Math.max(0, sale.total - value);
      sale.paid = Math.min(sale.paid, sale.total);
      sale.change = Math.max(0, (cashReceived ?? sale.paid) - sale.total);
    }
    const earned = Math.floor(Math.max(0, sale.total) / Math.max(1, Number(db.settings.loyaltyPointPerAmount || 1000)));
    client.points = Number(client.points || 0) + earned;
    client.loyaltyJoined = true;
    client.lastVisitAt = nowISO();
    sale.loyalty = { earned, used: loyaltyUsed, balance: client.points, tier: tierOf(client.points, db) };
  }
  sale.savedByPromo = items.reduce((s2, it) => s2 + Number(it.saved || 0), 0);
  sale.sessionId = (db.cashSessions || []).find((x) => x.storeId === sale.storeId && x.status === 'open')?.id || '';
  if (idem) sale.idempotencyKey = idem;
  if (b.offline) sale.offline = true;
  if (b.clientCreatedAt) sale.clientCreatedAt = String(b.clientCreatedAt).slice(0, 40);
  db.sales.unshift(sale);
  audit({
    action: 'sale_create',
    actor: req.user,
    storeId: sale.storeId,
    target: sale.id,
    label: `Vente ${sale.number} · ${money(total, cur0())}`,
    after: { total, paid, due: total - paid },
    severity: 'info',
  });
  for (const it of items) {
    if (it.kind === 'service') continue;
    addMovement({
      productId: it.productId,
      type: 'out',
      qty: it.qty,
      reason: `Vente ${sale.number}`,
      actor: req.user.name,
      ref: sale.id,
    });
    if (it.variantId) variantStockMove(productById(it.productId), it.variantId, it.qty, 'out');
    consumeLots(it.productId, it.qty, { storeId: sale.storeId, actor: req.user.name, ref: sale.id });
  }
  /* Écriture comptable équilibrée (comptabilité SYSCOHADA simplifiée) */
  try { postSale(db, sale, { vatAmount: vatOf(sale.total, db) }); } catch (e) { console.error('Comptabilité vente :', e.message); }
  save();

  const cur = db.settings.currency;
  const due = total - paid;
  const articleCount = items.reduce((s, it) => s + it.qty, 0);
  const summary = items.map((it) => `${it.qty}× ${it.name}`).join(', ');

  const alertImage = (() => {
    for (const it of items) {
      const p = productById(it.productId);
      const url = publicImageUrl(req, p);
      if (url) return url;
    }
    return '';
  })();

  /* Détail complet pour WhatsApp/SMS : article, quantité, prix unitaire, stock */
  const alertItems = items.map((it) => {
    const p = productById(it.productId);
    const stock = Number(p?.stock ?? 0);
    return {
      name: it.name,
      qty: it.qty,
      unit: p?.unit || '',
      price: it.price,
      lineTotal: it.lineTotal,
      stock,
      note: p?.kind === 'service' ? undefined : stock <= 0 ? 'Réapprovisionnement urgent' : undefined,
    };
  });

  if (db.settings.notifyOnEverySale) {
    notify({
      type: 'sale',
      title: `Vente ${sale.number} — ${money(total, cur)}`,
      message: `${summary}\nEncaissé par ${sale.cashierName} · ${paymentMethod}${due > 0 ? ` · reste ${money(due, cur)}` : ''}`,
      actor: sale.cashierName,
      severity: 'success',
      meta: { saleId: sale.id, total, items: articleCount },
      alert: {
        items: alertItems,
        total,
        paid,
        due,
        clientName: sale.clientName,
        extraLines: [`💳 Paiement : ${paymentMethod}`, `🧾 Reçu : ${sale.number}`],
        imageUrl: alertImage,
      },
    });
  }
  if (total >= Number(db.settings.largeSaleThreshold || 0) && db.settings.largeSaleThreshold > 0) {
    notify({
      type: 'large_sale',
      title: `Grosse vente : ${money(total, cur)}`,
      message: `${sale.cashierName} a encaissé ${money(total, cur)} (${articleCount} article(s)).`,
      actor: sale.cashierName,
      severity: 'success',
      meta: { saleId: sale.id, total },
      alert: {
        items: alertItems,
        total,
        paid,
        due,
        clientName: sale.clientName,
        extraLines: [`🧾 Reçu : ${sale.number}`],
        imageUrl: alertImage,
      },
    });
  }
  if (due > 0 && db.settings.notifyOnCredit) {
    notify({
      type: 'credit',
      title: `Crédit accordé — ${money(due, cur)}`,
      message: `${sale.clientName || 'Client'} doit ${money(due, cur)} sur la vente ${sale.number}.`,
      actor: sale.cashierName,
      severity: 'warning',
      meta: { saleId: sale.id, clientId, due },
      alert: {
        items: alertItems,
        total,
        paid,
        due,
        clientName: sale.clientName,
        extraLines: [
          `👥 Client : ${sale.clientName || 'non renseigné'}`,
          '⏳ Montant à recouvrer',
        ],
        imageUrl: alertImage,
      },
    });
  }

  /* Caisse en direct : les écrans du propriétaire (même à l'étranger)
     reçoivent la vente à la seconde où elle est encaissée. */
  broadcastSale(db, sale);

  res.status(201).json({
    sale,
    items,
    receiptFooter: db.settings.receiptFooter,
    business: {
      name: db.settings.businessName,
      address: db.settings.address,
      phone: db.settings.phone,
    },
    currency: cur,
  });
}));

app.get('/api/sales', requireAuth, wrap((req, res) => {
  const db = getDb();
  if (!can(req.user, 'sales.view.own') && !can(req.user, 'reports.view')) {
    fail(403, 'Accès non autorisé');
  }
  const scope = scopeOf(req);
  let items = db.sales.filter((s) => (s.storeId || scope.id) === scope.id);
  if (!can(req.user, 'reports.view') && !can(req.user, 'reports.store')) {
    // Un caissier voit la caisse du jour (caisse partagée) + ses propres ventes passées.
    items = items.filter((s) => sameDay(s.createdAt, new Date()) || s.cashierId === req.user.id);
  }
  if (req.query.from) items = items.filter((s) => s.createdAt >= req.query.from);
  if (req.query.to) items = items.filter((s) => s.createdAt <= req.query.to);
  if (req.query.cashierId) items = items.filter((s) => s.cashierId === req.query.cashierId);
  if (req.query.clientId) items = items.filter((s) => s.clientId === req.query.clientId);
  if (req.query.today === '1') items = items.filter((s) => sameDay(s.createdAt, new Date()));
  const limit = Math.min(Number(req.query.limit || 100), 1000);
  res.json(items.slice(0, limit).map((s) => ({ ...s, ...saleTotals(s) })));
}));

app.post('/api/sales/:id/cancel', requireAuth, wrap(async (req, res) => {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === req.params.id);
  if (!sale) fail(404, 'Vente introuvable');
  if (sale.storeId) assertStore(req.user, sale.storeId);
  if (sale.cancelled) fail(400, 'Vente déjà annulée');
  /* Annulation = correction du logiciel : validation du propriétaire, tracée. */
  const authz = await ownerAuthorization(req, {
    action: 'sale_cancel',
    pin: req.body?.ownerPin,
    always: db.settings.requirePinForCancel !== false,
  });
  sale.cancelled = true;
  sale.cancelledAt = nowISO();
  sale.cancelledBy = req.user.name;
  sale.cancelReason = String(req.body?.reason || '');
  for (const it of sale.items) {
    if (it.kind === 'service') continue;
    addMovement({
      productId: it.productId,
      type: 'in',
      qty: it.qty,
      reason: `Annulation ${sale.number}`,
      actor: req.user.name,
      ref: sale.id,
    });
    if (it.variantId) variantStockMove(productById(it.productId), it.variantId, it.qty, 'in');
  }
  save();
  audit({
    action: 'sale_cancel',
    actor: authz.delegatedTo || authz.actor,
    storeId: sale.storeId,
    target: sale.id,
    label: `Vente ${sale.number}`,
    before: { total: sale.total, paid: sale.paid },
    after: { cancelled: true },
    reason: sale.cancelReason,
    ownerAuthorized: authz.byOwner || !!req.body?.ownerPin,
    severity: 'warning',
  });
  notify({
    type: 'cancel',
    title: `Vente annulée — ${sale.number}`,
    message: `${req.user.name} a annulé la vente de ${money(sale.total, db.settings.currency)}.${sale.cancelReason ? ` Motif : ${sale.cancelReason}` : ''}`,
    actor: req.user.name,
    severity: 'danger',
    meta: { saleId: sale.id },
    alert: {
      items: sale.items.map((it) => {
        const p = productById(it.productId);
        return {
          name: it.name, qty: it.qty, unit: p?.unit || '', price: it.price,
          lineTotal: it.lineTotal, stock: Number(p?.stock ?? 0),
        };
      }),
      total: sale.total,
      extraLines: [
        `🧾 Reçu annulé : ${sale.number}`,
        `📝 Motif : ${sale.cancelReason || 'non précisé'}`,
        '♻️ Stock réintégré automatiquement',
      ],
    },
  });
  broadcastCancelled(db, sale);
  res.json({ ok: true, sale });
}));

/* ------------------------------------------------------------------ */
/*  Achats / réception marchandise                                     */
/* ------------------------------------------------------------------ */
app.post('/api/purchases', requireAuth, requirePerm('purchases.manage'), wrap(async (req, res) => {
  const db = getDb();
  const b = req.body || {};
  /* Réception de marchandise = modification du stock : validation du propriétaire */
  const authz = await ownerAuthorization(req, { action: 'stock_adjust', pin: b.ownerPin });
  const items = [];
  for (const raw of Array.isArray(b.items) ? b.items : []) {
    const p = productById(raw.productId);
    if (!p) fail(400, 'Produit introuvable');
    const qty = Number(raw.qty);
    if (!(qty > 0) || qty > 100000000) fail(400, `Quantité invalide pour ${p.name}`);
    const unitCost = Number(raw.unitCost ?? p.cost ?? 0);
    const lotNumber = String(raw.lotNumber || '').trim().slice(0, 60);
    const expiresAt = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.expiresAt || '')) ? String(raw.expiresAt) : '';
    items.push({ productId: p.id, name: p.name, qty, unitCost, lineTotal: qty * unitCost, ...(lotNumber || expiresAt ? { lotNumber, expiresAt } : {}) });
  }
  if (items.length === 0) fail(400, 'Ajoutez au moins un produit');
  const total = items.reduce((s, it) => s + it.lineTotal, 0);
  const supplierNameFromBody = String(b.supplierName || '').trim().slice(0, 200);
  const source = b.source === 'capture' ? 'capture' : '';
  const purchase = {
    id: uid('pur_'),
    storeId: writeStore(req)?.id || '',
    number: `AC-${String(inStore(db.purchases, { id: writeStore(req)?.id }).length + 1).padStart(4, '0')}`,
    supplierId: b.supplierId || '',
    supplierName: db.suppliers.find((s) => s.id === b.supplierId)?.name || supplierNameFromBody,
    items,
    total,
    paid: Number(b.paid ?? total),
    note: String(b.note || ''),
    ...(source ? {
      source,
      sourceRef: String(b.sourceRef || '').trim().slice(0, 80),
      sourceDate: String(b.sourceDate || '').trim().slice(0, 20),
      sourceFileName: String(b.sourceFileName || '').trim().slice(0, 120),
    } : {}),
    createdBy: req.user.name,
    createdAt: nowISO(),
  };
  db.purchases.unshift(purchase);
  try { postPurchase(db, purchase); } catch (e) { console.error('Comptabilité achat :', e.message); }
  for (const it of items) {
    const p = productById(it.productId);
    if (it.unitCost > 0) p.cost = it.unitCost;
    addMovement({
      productId: it.productId,
      type: 'in',
      qty: it.qty,
      reason: `Achat ${purchase.number}`,
      actor: req.user.name,
      ref: purchase.id,
    });
    if (it.lotNumber || it.expiresAt) {
      createLot({
        product: p, storeId: purchase.storeId, number: it.lotNumber, expiresAt: it.expiresAt,
        qty: it.qty, cost: it.unitCost, supplierName: purchase.supplierName, purchaseId: purchase.id, actor: req.user.name,
      });
      const last = getDb().lots?.[0];
      if (last && last.purchaseId === purchase.id) it.lotId = last.id;
    }
  }
  save();
  audit({
    action: 'stock_adjust',
    actor: authz.delegatedTo || authz.actor,
    storeId: purchase.storeId,
    target: purchase.id,
    label: `Réception ${purchase.number}`,
    before: { stock: null },
    after: {
      items: items.map((it) => `${it.name} +${it.qty}`).join(', '),
      ...(purchase.source ? { source: purchase.source, sourceRef: purchase.sourceRef, sourceDate: purchase.sourceDate } : {}),
    },
    reason: 'Réception de marchandise',
    ownerAuthorized: authz.byOwner || !!b.ownerPin,
  });
  notify({
    type: 'purchase',
    title: `Réception ${purchase.number}`,
    message: `${items.length} produit(s) reçus${purchase.supplierName ? ` de ${purchase.supplierName}` : ''} pour ${money(total, db.settings.currency)}.`,
    actor: req.user.name,
    severity: 'info',
    meta: { purchaseId: purchase.id, total },
    alert: {
      items: items.map((it) => {
        const p = productById(it.productId);
        return {
          name: it.name, qty: it.qty, unit: p?.unit || '', price: it.unitCost,
          lineTotal: it.lineTotal, stock: Number(p?.stock ?? 0),
        };
      }),
      total,
      paid: purchase.paid,
      extraLines: [`🚚 Fournisseur : ${purchase.supplierName || 'non renseigné'}`],
    },
  });
  res.status(201).json(purchase);
}));

app.get('/api/purchases', requireAuth, requirePerm('stock.view'), wrap((req, res) => {
  const scope = scopeOf(req);
  const rows = getDb().purchases.filter((p) => (p.storeId || scope.id) === scope.id);
  res.json(rows.slice(0, Math.min(Number(req.query.limit || 100), 500)));
}));

/* ------------------------------------------------------------------ */
/*  Dépenses                                                           */
/* ------------------------------------------------------------------ */
app.get('/api/expenses', requireAuth, requirePerm('expenses.create'), wrap((req, res) => {
  const scope = scopeOf(req);
  const rows = getDb().expenses.filter((e) => (e.storeId || scope.id) === scope.id);
  res.json(rows.slice(0, Math.min(Number(req.query.limit || 100), 500)));
}));

app.post('/api/expenses', requireAuth, requirePerm('expenses.create'), wrap(async (req, res) => {
  const db = getDb();
  const label = String(req.body?.label || '').trim();
  const amount = Number(req.body?.amount || 0);
  if (!label) fail(400, 'Libellé requis');
  if (!(amount > 0)) fail(400, 'Montant invalide');
  /* Un employé ne peut enregistrer une dépense qu'en dessous du plafond
     (ou avec le code du propriétaire) */
  if (req.user.role !== 'owner') {
    const cap = Number(db.settings.maxExpenseEmployee || 0);
    if (db.settings.requirePinForExpense && cap > 0 && amount > cap) {
      await ownerAuthorization(req, { action: 'expense_create', pin: req.body?.ownerPin, always: true });
    }
  }
  const expense = {
    id: uid('exp_'),
    storeId: writeStore(req)?.id || '',
    label,
    category: String(req.body?.category || 'Divers'),
    amount,
    paymentMethod: ['espèces', 'mobile money', 'carte', 'banque'].includes(req.body?.paymentMethod)
      ? req.body.paymentMethod : 'espèces',
    note: String(req.body?.note || ''),
    createdBy: req.user.name,
    createdAt: nowISO(),
  };
  db.expenses.unshift(expense);
  try { postExpense(db, expense); } catch (e) { console.error('Comptabilité dépense :', e.message); }
  save();
  if (db.settings.notifyOnExpense) {
    notify({
      type: 'expense',
      title: `Dépense : ${money(amount, db.settings.currency)}`,
      message: `${label} enregistrée par ${req.user.name}.`,
      actor: req.user.name,
      severity: 'warning',
      meta: { expenseId: expense.id, amount },
      alert: {
        items: [{
          name: label,
          qty: 1,
          price: amount,
          lineTotal: amount,
          note: req.body?.note ? `Note : ${req.body.note}` : undefined,
        }],
        total: amount,
        paid: amount,
        extraLines: [`🗂️ Catégorie : ${expense.category}`],
      },
    });
  }
  res.status(201).json(expense);
}));

/* ------------------------------------------------------------------ */
/*  Notifications                                                      */
/* ------------------------------------------------------------------ */
app.get('/api/notifications', requireAuth, wrap((req, res) => {
  /* Les employés ne voient que les alertes utiles à leur boutique et à leur rôle. */
  const db = getDb();
  const limit = Math.min(Number(req.query.limit || 60), 300);
  const unreadOnly = req.query.unread === '1';
  const scope = scopeOf(req);
  const canViewAll = can(req.user, 'reports.view');
  const inScope = (n) => (n.storeId || scope.id) === scope.id;
  const visible = (n) => canViewAll
    || ['low_stock', 'out_of_stock', 'sale'].includes(n.type)
    || n.actor === req.user.name;
  let items = db.notifications.filter((n) => inScope(n) && visible(n));
  if (unreadOnly) items = items.filter((n) => !n.read);
  const unread = db.notifications.filter((n) => inScope(n) && visible(n) && !n.read).length;
  res.json({ items: items.slice(0, limit), unread });
}));

app.post('/api/notifications/read', requireAuth, wrap((req, res) => {
  const db = getDb();
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  const scope = scopeOf(req);
  const canViewAll = can(req.user, 'reports.view');
  const visible = (n) => (n.storeId || scope.id) === scope.id
    && (canViewAll || ['low_stock', 'out_of_stock', 'sale'].includes(n.type) || n.actor === req.user.name);
  let count = 0;
  for (const n of db.notifications) {
    if (!visible(n) || (ids && !ids.includes(n.id))) continue;
    if (!n.read) {
      n.read = true;
      count += 1;
    }
  }
  save();
  res.json({ ok: true, marked: count });
}));

app.delete('/api/notifications', requireAuth, requirePerm('*'), wrap((req, res) => {
  const db = getDb();
  db.notifications = [];
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Tableau de bord & rapports                                         */
/* ------------------------------------------------------------------ */
app.get('/api/stats/dashboard', requireAuth, wrap((req, res) => {
  const db = getDb();
  const now = new Date();
  const scope = scopeOf(req);
  const salesAll = db.sales.filter((s) => (s.storeId || scope.id) === scope.id);
  const productsAll = db.products.filter((p) => (p.storeId || scope.id) === scope.id);
  const expensesAll = db.expenses.filter((e) => (e.storeId || scope.id) === scope.id);
  const notifsAll = db.notifications.filter((n) => (n.storeId || scope.id) === scope.id);
  const today = salesAll.filter((s) => !s.cancelled && sameDay(s.createdAt, now));
  const yesterday = salesAll.filter((s) => {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    return !s.cancelled && sameDay(s.createdAt, d);
  });
  const sum = (arr) => arr.reduce((s, x) => s + Number(x.total || 0), 0);
  const inRange = (days) => {
    const from = startOfDay(now);
    from.setDate(from.getDate() - (days - 1));
    return salesAll.filter((s) => !s.cancelled && new Date(s.createdAt) >= from);
  };
  const todaySales = today;
  const todayExpenses = expensesAll.filter((e) => sameDay(e.createdAt, now));
  const creditDue = salesAll
    .filter((s) => !s.cancelled)
    .reduce((s, x) => s + saleTotals(x).due, 0);

  // ventes 7 derniers jours
  const series = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const daySales = salesAll.filter((s) => !s.cancelled && sameDay(s.createdAt, d));
    series.push({
      date: d.toISOString().slice(0, 10),
      label: d.toLocaleDateString('fr-FR', { weekday: 'short' }),
      total: sum(daySales),
      count: daySales.length,
    });
  }

  const salesOne = inRange(30);
  const revenue30 = sum(salesOne);
  const margin30 = salesOne.reduce((acc, s) => acc + s.items.reduce(
    (a, it) => a + (Number(it.price) - Number(it.cost || 0)) * Number(it.qty), 0,
  ) - Number(s.discount || 0), 0);

  const topProducts = productsAll.map((p) => {
    const sold = salesOne.reduce((acc, s) => acc + s.items
      .filter((it) => it.productId === p.id)
      .reduce((a, it) => a + Number(it.qty), 0), 0);
    return { id: p.id, name: p.name, sold, revenue: sold * Number(p.price || 0) };
  }).sort((a, b) => b.sold - a.sold).slice(0, 5);

  const alerts = productsAll.filter((product) => product.active !== false && product.kind !== 'service' && stockState(product) !== 'ok')
    .map((product) => ({ ...product, state: stockState(product) }));
  res.json({
    business: {
      name: db.settings.businessName,
      currency: db.settings.currency,
      ownerName: db.settings.ownerName,
    },
    today: {
      revenue: sum(todaySales),
      collected: todaySales.reduce((s, x) => s + Number(x.paid || 0), 0),
      creditGranted: todaySales.reduce((s, x) => s + saleTotals(x).due, 0),
      count: todaySales.length,
      items: todaySales.reduce((s, x) => s + x.items.reduce((a, it) => a + it.qty, 0), 0),
      expenses: todayExpenses.reduce((s, e) => s + e.amount, 0),
      averageTicket: todaySales.length ? Math.round(sum(todaySales) / todaySales.length) : 0,
    },
    yesterday: { revenue: sum(yesterday), count: yesterday.length },
    month: { revenue: revenue30, margin: margin30, sales: salesOne.length },
    stock: {
      products: productsAll.filter((p) => p.active !== false && p.kind !== 'service').length,
      units: productsAll.filter((p) => p.kind !== 'service').reduce((s, p) => s + Math.max(0, Number(p.stock || 0)), 0),
      value: productsAll.filter((p) => p.kind !== 'service').reduce((s, p) => s + Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0), 0),
      alerts: alerts.length,
    },
    creditDue,
    series,
    topProducts,
    alerts: alerts.slice(0, 8),
    unreadNotifications: notifsAll.filter((n) => !n.read).length,
    recentSales: salesAll.slice(0, 6).map((s) => ({ ...s, ...saleTotals(s) })),
    store: scope,
    online: onlineCount(),
  });
}));

/* Mes ventes : chaque caissier/gérant peut vérifier ce qu'il a lui-même
   encaissé aujourd'hui (jamais les ventes des autres). */
app.get('/api/sales/mine', requireAuth, wrap((req, res) => {
  const db = getDb();
  const now = new Date();
  const rows = db.sales
    .filter((s) => s.cashierId === req.user.id && !s.cancelled && sameDay(s.createdAt, now))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({
    count: rows.length,
    revenue: rows.reduce((a, s) => a + Number(s.total || 0), 0),
    collected: rows.reduce((a, s) => a + Number(s.paid || 0), 0),
    credit: rows.reduce((a, s) => a + saleTotals(s).due, 0),
    items: rows.reduce((a, s) => a + (s.items || []).reduce((x, it) => x + Number(it.qty || 0), 0), 0),
    last: rows[0] ? { ...rows[0], ...saleTotals(rows[0]) } : null,
    sales: rows.slice(0, 50).map((s) => ({ ...s, ...saleTotals(s) })),
  });
}));

/* Ventes par encaisseur : le gérant suit son équipe, le propriétaire voit
   toutes ses boutiques. On ne renvoie que des totaux de vente (jamais les
   marges ni les dépenses). */
app.get('/api/sales/by-cashier', requireAuth, wrap((req, res) => {
  if (!can(req.user, 'reports.store') && !can(req.user, 'reports.view')) {
    fail(403, 'Accès non autorisé');
  }
  const db = getDb();
  const stores = storesOf(req.user);
  const scope = scopeOf(req);
  const only = req.query.store ? [scope] : stores.map((s) => ({ id: s.id, name: s.name }));
  const allowed = only.filter((s) => s.id);
  const days = Math.min(31, Math.max(1, Number(req.query.days || 1)));
  const from = startOfDay(new Date());
  from.setDate(from.getDate() - (days - 1));
  const rows = db.sales.filter((s) => !s.cancelled && s.createdAt >= from.toISOString()
    && allowed.some((st) => st.id === s.storeId));
  const by = {};
  for (const s of rows) {
    const key = `${s.storeId}|${s.cashierName || 'Inconnu'}`;
    by[key] = by[key] || {
      storeId: s.storeId,
      storeName: allowed.find((st) => st.id === s.storeId)?.name || s.storeName || '',
      cashier: s.cashierName || 'Inconnu',
      count: 0,
      revenue: 0,
      collected: 0,
      credit: 0,
      lastAt: '',
    };
    by[key].count += 1;
    by[key].revenue += Number(s.total || 0);
    by[key].collected += Number(s.paid || 0);
    by[key].credit += saleTotals(s).due;
    if (s.createdAt > by[key].lastAt) by[key].lastAt = s.createdAt;
  }
  res.json({
    days,
    from: from.toISOString(),
    rows: Object.values(by).sort((a, b) => b.revenue - a.revenue),
    total: {
      count: rows.length,
      revenue: rows.reduce((a, s) => a + Number(s.total || 0), 0),
    },
  });
}));

app.get('/api/sales/:id', requireAuth, wrap((req, res) => {
  const sale = getDb().sales.find((s) => s.id === req.params.id);
  if (!sale) fail(404, 'Vente introuvable');
  if (sale.storeId) assertStore(req.user, sale.storeId);
  if (!can(req.user, 'reports.view') && !can(req.user, 'reports.store') && sale.cashierId !== req.user.id) {
    fail(403, 'Accès non autorisé');
  }
  res.json({ ...sale, ...saleTotals(sale) });
}));

app.get('/api/stats/report', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
  const db = getDb();
  const days = Math.min(Number(req.query.days || 7), 365);
  const from = startOfDay(new Date());
  from.setDate(from.getDate() - (days - 1));
  const scope = scopeOf(req);
  const sales = db.sales.filter((s) => (s.storeId || scope.id) === scope.id
    && !s.cancelled && new Date(s.createdAt) >= from);
  const expenses = db.expenses.filter((e) => (e.storeId || scope.id) === scope.id
    && new Date(e.createdAt) >= from);
  const purchases = db.purchases.filter((p) => (p.storeId || scope.id) === scope.id
    && new Date(p.createdAt) >= from);
  const revenue = sales.reduce((s, x) => s + Number(x.total || 0), 0);
  const cost = sales.reduce((s, x) => s + x.items.reduce(
    (a, it) => a + Number(it.cost || 0) * Number(it.qty), 0,
  ), 0);
  const discounts = sales.reduce((s, x) => s + Number(x.discount || 0), 0);
  const expenseTotal = expenses.reduce((s, x) => s + x.amount, 0);
  const purchaseTotal = purchases.reduce((s, x) => s + x.total, 0);
  const byCashier = {};
  for (const s of sales) {
    const key = s.cashierName || 'Inconnu';
    byCashier[key] = byCashier[key] || { name: key, count: 0, revenue: 0 };
    byCashier[key].count += 1;
    byCashier[key].revenue += Number(s.total || 0);
  }
  const byPayment = {};
  for (const s of sales) {
    const key = s.paymentMethod || 'espèces';
    byPayment[key] = (byPayment[key] || 0) + Number(s.total || 0);
  }
  const byDay = {};
  for (const s of sales) {
    const key = s.createdAt.slice(0, 10);
    byDay[key] = byDay[key] || { date: key, total: 0, count: 0 };
    byDay[key].total += Number(s.total || 0);
    byDay[key].count += 1;
  }
  res.json({
    period: { days, from: from.toISOString() },
    revenue,
    grossMargin: revenue - cost - discounts,
    cost,
    discounts,
    expenses: expenseTotal,
    purchases: purchaseTotal,
    netEstimate: revenue - cost - discounts - expenseTotal,
    salesCount: sales.length,
    averageTicket: sales.length ? Math.round(revenue / sales.length) : 0,
    byCashier: Object.values(byCashier).sort((a, b) => b.revenue - a.revenue),
    byPayment,
    byDay: Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date)),
    cancelled: db.sales.filter((s) => (s.storeId || scope.id) === scope.id
      && s.cancelled && new Date(s.createdAt) >= from).length,
  });
}));

/* Analyse intelligente (règles) */
app.get('/api/insights', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
  const db = getDb();
  const cur = db.settings.currency;
  const insights = [];
  const now = new Date();
  const scope = scopeOf(req);
  const salesAll = db.sales.filter((s) => (s.storeId || scope.id) === scope.id);
  const productsAll = db.products.filter((p) => (p.storeId || scope.id) === scope.id);
  const todaySales = salesAll.filter((s) => !s.cancelled && sameDay(s.createdAt, now));
  const todayRevenue = todaySales.reduce((s, x) => s + Number(x.total || 0), 0);
  const isLate = now.getHours() >= 17;
  if (isLate && todayRevenue < 5000) {
    insights.push({ severity: 'warning', icon: '📉', text: `Journée faible : ${money(todayRevenue, cur)} aujourd’hui. Proposez une promotion ou relancez vos clients habituels.` });
  }
  if (todaySales.length > 0) {
    insights.push({ severity: 'success', icon: '🧾', text: `${todaySales.length} vente(s) aujourd’hui pour ${money(todayRevenue, cur)}.` });
  }
  const alerts = productsAll
    .filter((p) => p.active !== false)
    .map((p) => ({ ...p, state: stockState(p) }))
    .filter((p) => p.state !== 'ok')
    .sort((a, b) => (a.stock || 0) - (b.stock || 0));
  const out = alerts.filter((p) => p.state === 'out');
  if (out.length) {
    insights.push({ severity: 'danger', icon: '🚫', text: `${out.length} produit(s) en rupture : ${out.slice(0, 3).map((p) => p.name).join(', ')}. Réapprovisionnez vite.` });
  }
  const low = alerts.filter((p) => p.state === 'low');
  if (low.length) {
    insights.push({ severity: 'warning', icon: '⚠️', text: `${low.length} produit(s) sous le seuil d’alerte.` });
  }
  // produits dormants
  const from30 = new Date();
  from30.setDate(from30.getDate() - 30);
  const dormants = productsAll.filter((p) => p.active !== false && Number(p.stock || 0) > 0)
    .filter((p) => !salesAll.some((s) => !s.cancelled && new Date(s.createdAt) >= from30 &&
      s.items.some((it) => it.productId === p.id)));
  if (dormants.length) {
    insights.push({ severity: 'info', icon: '😴', text: `${dormants.length} produit(s) invendus depuis 30 jours (${dormants.slice(0, 3).map((p) => p.name).join(', ')}). Envisagez une promo.` });
  }
  const due = salesAll.filter((s) => !s.cancelled).reduce((s, x) => s + saleTotals(x).due, 0);
  if (due > 0) {
    insights.push({ severity: 'warning', icon: '📝', text: `${money(due, cur)} de crédits clients en attente de règlement.` });
  }
  // meilleur jour de la semaine
  const byDow = Array(7).fill(0).map(() => ({ total: 0, count: 0 }));
  for (const s of salesAll) {
    if (s.cancelled) continue;
    const d = new Date(s.createdAt);
    byDow[d.getDay()].total += Number(s.total || 0);
    byDow[d.getDay()].count += 1;
  }
  const best = byDow.map((v, i) => ({ ...v, i })).sort((a, b) => b.total - a.total)[0];
  if (best && best.total > 0) {
    const names = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    insights.push({ severity: 'info', icon: '📅', text: `Votre meilleur jour est le ${names[best.i]}. Prévoyez du stock supplémentaire ces jours-là.` });
  }
  const value = productsAll.reduce((acc, p) => acc + Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0), 0);
  insights.push({ severity: 'info', icon: '🏷️', text: `Valeur du stock au prix d’achat : ${money(value, cur)}.` });
  res.json({ insights, generatedAt: nowISO() });
}));

/* ------------------------------------------------------------------ */
/*  Boutiques (multi-boutiques)                                        */
/* ------------------------------------------------------------------ */
app.get('/api/stores', requireAuth, wrap((req, res) => {
  const db = getDb();
  const allowed = storesOf(req.user);
  res.json({
    stores: allowed.map((st) => storeOut(st)),
    current: currentStore(req.user)?.id || '',
    stats: isOwner(req.user) ? allowed.map((st) => {
      const rows = db.sales.filter((x) => x.storeId === st.id && !x.cancelled && sameDay(x.createdAt, new Date()));
      return {
        id: st.id,
        name: st.name,
        today: rows.reduce((a, b) => a + Number(b.total || 0), 0),
        count: rows.length,
        stockValue: db.products.filter((p) => p.storeId === st.id)
          .reduce((a, p) => a + Math.max(0, Number(p.stock || 0)) * Number(p.cost || 0), 0),
        alerts: db.products.filter((p) => p.storeId === st.id && p.active !== false)
          .filter((p) => stockState(p) !== 'ok').length,
      };
    }) : [],
  });
}));

app.post('/api/stores', requireAuth, requirePerm('stores.manage'), wrap((req, res) => {
  const db = getDb();
  const name = String(req.body?.name || '').trim();
  if (name.length < 2) fail(400, 'Le nom de la boutique est trop court');
  if (db.stores.some((st) => st.name.toLowerCase() === name.toLowerCase())) {
    fail(409, 'Une boutique porte déjà ce nom');
  }
  const store = {
    id: uid('str_'),
    name,
    address: String(req.body?.address || '').trim(),
    phone: String(req.body?.phone || '').trim(),
    manager: String(req.body?.manager || '').trim(),
    activity: requestedActivity(req.body?.activity, db.settings.activity),
    active: true,
    createdAt: nowISO(),
  };
  db.stores.push(store);
  req.user.storeIds = [...new Set([...(req.user.storeIds || []), store.id])];
  save();
  notify({
    type: 'info',
    title: 'Nouvelle boutique',
    message: `« ${store.name} » a été créée.`,
    actor: userLabel(req.user),
    severity: 'success',
  });
  res.status(201).json(storeOut(store));
}));

app.put('/api/stores/:id', requireAuth, requirePerm('stores.manage'), wrap((req, res) => {
  const db = getDb();
  const store = db.stores.find((x) => x.id === req.params.id);
  if (!store) fail(404, 'Boutique introuvable');
  const activity = req.body?.activity === undefined ? undefined : requestedActivity(req.body.activity);
  for (const k of ['name', 'address', 'phone', 'manager']) {
    if (req.body?.[k] !== undefined) store[k] = String(req.body[k]).trim();
  }
  if (req.body?.active !== undefined) {
    if (store.id === db.meta.currentStoreId && req.body.active === false) {
      fail(400, 'Impossible de désactiver la boutique courante');
    }
    store.active = !!req.body.active;
  }
  if (activity) {
    const before = effectiveActivity(store);
    store.activity = activity;
    if (db.stores[0]?.id === store.id) db.settings.activity = activity;
    if (before !== activity) audit({ action: 'store_activity_update', actor: req.user, storeId: store.id,
      target: store.id, label: `Activité de ${store.name}`, before: { activity: before }, after: { activity } });
  }
  save();
  res.json(storeOut(store));
}));

app.post('/api/stores/:id/switch', requireAuth, wrap((req, res) => {
  const store = assertStore(req.user, req.params.id);
  req.user.activeStoreId = store.id;
  save();
  res.json({ ok: true, store: mainStoreOut(store) });
}));

app.delete('/api/stores/:id', requireAuth, requirePerm('stores.manage'), wrap((req, res) => {
  const db = getDb();
  if (db.stores.length <= 1) fail(400, 'Il doit rester au moins une boutique');
  const store = db.stores.find((x) => x.id === req.params.id);
  if (!store) fail(404, 'Boutique introuvable');
  const hasSales = db.sales.some((x) => x.storeId === store.id);
  if (hasSales) fail(400, 'Cette boutique a des ventes : désactivez-la plutôt que de la supprimer');
  db.stores = db.stores.filter((x) => x.id !== store.id);
  db.products = db.products.filter((p) => p.storeId !== store.id);
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Alertes WhatsApp / SMS                                             */
/* ------------------------------------------------------------------ */
app.get('/api/alerts/status', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const s = db.settings;
  const outbox = (db.outbox || []).filter((o) => (o.storeId || '') === '' || true).slice(0, 50);
  res.json({
    ownerPhone: s.ownerPhone || '',
    ownerPhoneDisplay: displayPhone(s.ownerPhone || ''),
    ownerPhoneCountry: s.ownerPhoneCountry || 'CI',
    channel: s.alertsChannel || 'app',
    provider: s.smsProvider || 'simule',
    configured: !!(s.ownerPhone),
    canAutoSend: s.smsProvider === 'twilio'
      ? !!(s.twilioSid && s.twilioToken && s.twilioFrom)
      : s.smsProvider === 'webhook' ? !!s.smsWebhookUrl : false,
    minAmount: Number(s.alertMinAmount || 0),
    quietHours: { start: Number(s.alertQuietStart || 0), end: Number(s.alertQuietEnd || 0) },
    outbox,
    counts: {
      ready: (db.outbox || []).filter((o) => o.status === 'ready').length,
      sent: (db.outbox || []).filter((o) => o.status === 'sent').length,
      failed: (db.outbox || []).filter((o) => o.status === 'failed').length,
    },
  });
}));

/* Aperçu d'un message d'alerte (pour tester avant d'activer) */
app.get('/api/alerts/preview', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const s = getDb().settings;
  const message = `[${s.businessName}] Vente VT-0001 — 5 000 ${s.currency}\n2× Riz parfumé 5 kg, 1× Sucre 1 kg\nEncaissé par Koffi · espèces`;
  res.json({
    message,
    whatsapp: whatsappLink({ phone: s.ownerPhone, message }),
    sms: smsLink({ phone: s.ownerPhone, message }),
    ownerPhoneDisplay: displayPhone(s.ownerPhone || ''),
  });
}));

/* Lien WhatsApp/SMS pour une notification donnée */
app.get('/api/notifications/:id/link', requireAuth, wrap((req, res) => {
  const db = getDb();
  const n = db.notifications.find((x) => x.id === req.params.id);
  if (!n) fail(404, 'Notification introuvable');
  const s = db.settings;
  /* On renvoie le texte détaillé déjà préparé (article, qté, PU, stock) */
  const queued = (db.outbox || []).find((o) => o.meta?.notifId === n.id);
  const message = queued?.message || `[${s.businessName}] ${n.title}\n${n.message}`;
  res.json({
    whatsapp: whatsappLink({ phone: s.ownerPhone, message }),
    sms: smsLink({ phone: s.ownerPhone, message }),
    phone: displayPhone(s.ownerPhone || ''),
    hasPhone: !!s.ownerPhone,
  });
}));

/* Alerte libre envoyée par un employé (ex. stock insuffisant en caisse).
   Contenu encadré : jamais de modification, seulement une information au propriétaire. */
app.post('/api/alerts/manual', requireAuth, wrap(async (req, res) => {
  const s = getDb().settings;
  const raw = String(req.body?.message || '').trim().slice(0, 800);
  if (!raw) fail(400, 'Message vide');
  const isOwner = req.user.role === 'owner';
  const label = userLabel(req.user);
  const message = `🔔 SIGNALEMENT — ${s.businessName}\n\n${raw}\n\n👤 Signalé par : ${label} (${req.user.role})\n`
    + `🗓️ ${new Date().toLocaleString('fr-FR')}`;
  const entry = await queueAlert({
    type: String(req.body?.type || 'info').slice(0, 20),
    message,
    shortMessage: raw.slice(0, 140),
    meta: { manual: true, from: label, ownerRequested: isOwner },
  });
  audit({
    action: 'stock_guard',
    actor: req.user,
    label: raw.split('\n')[0].slice(0, 120),
    reason: 'Signalement envoyé au propriétaire',
    severity: 'warning',
  });
  res.status(201).json({ ok: true, entry: entry || null, queued: !!entry });
}));

app.post('/api/alerts/test', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const s = getDb().settings;
  if (!s.ownerPhone) fail(400, 'Renseignez d’abord le numéro du propriétaire');
  const entry = await queueAlert({
    type: 'test',
    message: `[${s.businessName}] Test d’alerte GestiStock : si vous recevez ce message, vos alertes WhatsApp/SMS fonctionnent. ✅`,
    meta: { test: true },
  });
  if (!entry) fail(400, 'Les alertes hors application sont désactivées (canal « application »).');
  res.status(201).json({
    entry,
    whatsapp: whatsappLink({ phone: s.ownerPhone, message: entry.message }),
    sms: smsLink({ phone: s.ownerPhone, message: entry.message }),
  });
}));

app.post('/api/alerts/:id/resend', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const entry = await resendAlert(req.params.id);
  res.json({ ok: true, entry });
}));

app.post('/api/alerts/clear', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const keep = (db.outbox || []).filter((o) => o.status === 'pending');
  db.outbox = keep;
  save();
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  API WhatsApp Business (Cloud API)                                  */
/* ------------------------------------------------------------------ */
app.get('/api/whatsapp/status', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const s = db.settings;
  res.json({
    ...waStatus(),
    phoneNumberId: s.waPhoneNumberId || '',
    ownerPhone: displayPhone(s.ownerPhone || ''),
    apiVersion: s.waApiVersion || 'v20.0',
    templateName: s.waTemplateName || '',
    templateLang: s.waTemplateLang || 'fr',
    useTemplate: !!s.waUseTemplate,
    sendPhoto: s.waSendPhoto !== false,
    hasToken: !!s.waToken,
    channel: s.alertsChannel || 'app',
    provider: s.smsProvider || 'simule',
    webhookPath: '/api/whatsapp/webhook',
  });
}));

app.post('/api/whatsapp/test', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const result = await testConnection();
  res.json({ ok: true, ...result });
}));

/* Envoi d'un message de test réel vers le numéro du propriétaire */
app.post('/api/whatsapp/test-message', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const db = getDb();
  if (!waConfigured()) fail(400, 'Renseignez le Phone number ID et le jeton d’accès, puis activez l’envoi automatique');
  const s = db.settings;
  if (!s.ownerPhone) fail(400, 'Renseignez le numéro du propriétaire');
  const w = whenText();
  const text = [
    '✅ TEST GESTISTOCK',
    `🏪 ${s.businessName}`,
    `🗓️ ${w.date}`,
    `🕒 ${w.time}`,
    '',
    'Si vous lisez ce message, les alertes WhatsApp sont bien branchées.',
    'Vous recevrez désormais : ventes, crédits, ruptures de stock.',
    '',
    !s.waUseTemplate
      ? 'Rappel Meta : pour écrire hors de la fenêtre de 24 h, répondez « bonjour » à ce message pour ouvrir la conversation, ou utilisez un modèle approuvé.'
      : `Modèle utilisé : ${s.waTemplateName || '—'}`,
  ].join('\n');
  const result = await sendRich({
    to: s.ownerPhone,
    text,
    templateVars: [s.businessName, w.full, 'Test de connexion'],
  });
  const db2 = getDb();
  db2.outbox = db2.outbox || [];
  const entry = {
    id: uid('out_'), type: 'test', to: normalizePhone(s.ownerPhone, s.ownerPhoneCountry),
    channel: 'whatsapp-api', message: text, shortMessage: 'GestiStock : test OK',
    meta: {}, status: 'sent', provider: 'cloud',
    providerMessageId: result?.messages?.[0]?.id || '',
    attempts: 1, lastError: '', createdAt: nowISO(), sentAt: nowISO(),
  };
  db2.outbox.unshift(entry);
  save();
  res.status(201).json({ ok: true, entry, result });
}));

/* Journal des messages WhatsApp entrants (utile pour le support) */
app.get('/api/whatsapp/webhook/log', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const meta = getDb().meta;
  res.json({
    lastWebhookAt: meta.waLastWebhookAt || null,
    events: (meta.waWebhook?.events || []).slice(0, 10),
    messages: (meta.waWebhook?.messages || []).slice(0, 20),
  });
}));

/* Envoyer une notification (ou un rappel de stock) sur WhatsApp, avec photo */
app.post('/api/whatsapp/send-individual', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  if (!waConfigured()) fail(400, 'API WhatsApp non configurée');
  const { to, text, imageUrl } = req.body || {};
  if (!text) fail(400, 'Message vide');
  const result = await sendRich({ to: to || getDb().settings.ownerPhone, text, imageUrl });
  res.json({ ok: true, result });
}));

/* Envoi automatique immédiat de toutes les alertes en attente */
app.post('/api/alerts/deliver', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const db = getDb();
  if (!waConfigured()) fail(400, 'API WhatsApp non configurée');
  const pending = (db.outbox || []).filter((o) => o.status !== 'sent');
  const results = { sent: 0, failed: 0, errors: [] };
  for (const entry of pending.slice(0, 25)) {
    try {
      const result = await sendRich({
        to: entry.to,
        text: entry.message,
        imageUrl: entry.meta?.imageUrl || '',
        templateVars: entry.meta?.templateVars || [entry.message],
      });
      entry.status = 'sent';
      entry.sentAt = nowISO();
      entry.lastError = '';
      entry.provider = 'cloud';
      entry.providerMessageId = result?.messages?.[0]?.id || '';
      results.sent += 1;
    } catch (err) {
      entry.status = 'failed';
      entry.lastError = String(err.message || err).slice(0, 240);
      results.failed += 1;
      results.errors.push(err.message);
    }
  }
  save();
  res.json(results);
}));

/* ------------------------------------------------------------------ */
/*  Impression thermique 58 / 80 mm                                    */
/* ------------------------------------------------------------------ */
app.get('/api/print/thermal/:saleId', requireAuth, wrap((req, res) => {
  const db = getDb();
  const sale = db.sales.find((x) => x.id === req.params.saleId);
  if (!sale) fail(404, 'Vente introuvable');
  const s = db.settings;
  const width = String(req.query.width || s.thermalWidth || '58');
  const mm = width === '80' ? 80 : 58;
  const store = db.stores.find((x) => x.id === sale.storeId);
  const money2 = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${s.currency}`;
  const line = (a, b, cls = '') => `<div class="l ${cls}"><span>${a}</span><span>${b}</span></div>`;
  const esc2 = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const qrData = encodeURIComponent(`${store?.name || s.businessName}|${sale.number}|${sale.total}|${sale.createdAt}`);
  /* Détail complet pour le client : HT, TVA avec son taux figé à la vente,
     et l’éventuelle réduction fidélité (points utilisés) déduite après TVA —
     de sorte que HT + TVA − fidélité = Total affiché. */
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const taxRateSnap = Number(sale.taxRate ?? s.taxRate ?? 0);
  const htBase = Math.max(0, r2(sale.subtotal) - r2(sale.discount || 0));
  const loyaltyAdj = r2(htBase + r2(sale.tax || 0) - r2(sale.total));
  const legalIds = [
    s.companyTaxId ? `IFU/NIF : ${esc2(s.companyTaxId)}` : '',
    s.companyRccm ? `RCCM : ${esc2(s.companyRccm)}` : '',
    s.vatNumber ? `N° TVA : ${esc2(s.vatNumber)}` : '',
  ].filter(Boolean);
  const html = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8" />
<title>Reçu ${esc2(sale.number)}</title>
<style>
  @page { size: ${mm}mm auto; margin: 2mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0; font-family: 'Courier New', ui-monospace, monospace; color: #000; width: ${mm}mm; font-size: ${mm === 58 ? '10px' : '12px'}; line-height: 1.35; }
  .wrap { padding: 1mm 1.5mm; }
  .c { text-align: center; }
  .b { font-weight: 700; }
  .name { font-size: ${mm === 58 ? '13px' : '15px'}; font-weight: 700; letter-spacing: .5px; }
  .sep { border-top: 1px dashed #000; margin: 2mm 0; }
  .l { display: flex; justify-content: space-between; gap: 3mm; }
  .l span:last-child { text-align: right; white-space: nowrap; }
  .item { margin-bottom: 1mm; }
  .item .n { font-weight: 700; }
  .item .d { display: flex; justify-content: space-between; }
  .total { font-size: ${mm === 58 ? '13px' : '15px'}; font-weight: 700; }
  img.qr { width: ${mm === 58 ? '28mm' : '34mm'}; height: auto; margin: 2mm auto 0; display: block; }
  .foot { margin-top: 2mm; font-size: ${mm === 58 ? '9px' : '11px'}; text-align: center; }
  .muted { color: #333; }
  .btn { display: block; width: 100%; padding: 6px; margin-top: 6px; font-size: 12px; }
  @media print { .no-print { display: none !important; } }
</style></head>
<body>
<div class="wrap">
  <div class="c">
    <div class="name">${esc2(store?.name || s.businessName)}</div>
    ${store?.address || s.address ? `<div>${esc2(store?.address || s.address)}</div>` : ''}
    ${store?.phone || s.phone ? `<div>Tél : ${esc2(store?.phone || s.phone)}</div>` : ''}
    ${legalIds.map((t) => `<div>${t}</div>`).join('')}
  </div>
  <div class="sep"></div>
  ${line('Reçu', esc2(sale.number), 'b')}
  ${line('Date', new Date(sale.createdAt).toLocaleString('fr-FR'))}
  ${line('Caissier', esc2(sale.cashierName))}
  ${sale.clientName ? line('Client', esc2(sale.clientName)) : ''}
  ${sale.clientPhone ? line('Tél. client', esc2(sale.clientPhone)) : ''}
  <div class="sep"></div>
  ${sale.items.map((it) => `
    <div class="item">
      <div class="n">${esc2(it.name)}</div>
      <div class="d"><span>${it.qty} x ${money2(it.price)}</span><span>${money2(it.lineTotal)}</span></div>
      ${Number(it.saved) > 0 ? `<div class="d muted"><span>Promotion${it.promoLabel ? ` (${esc2(it.promoLabel)})` : ''}</span><span>- ${money2(it.saved)}</span></div>` : ''}
    </div>`).join('')}
  <div class="sep"></div>
  ${line('Sous-total', money2(sale.subtotal))}
  ${sale.discount ? line('Remise', `- ${money2(sale.discount)}`) : ''}
  ${line('Total HT', money2(htBase), 'b')}
  ${sale.tax ? line(`TVA${taxRateSnap ? ` (${taxRateSnap} %)` : ''}`, money2(sale.tax)) : ''}
  ${loyaltyAdj > 0 ? line('Réduction fidélité', `- ${money2(loyaltyAdj)}`) : ''}
  ${line('TOTAL', money2(sale.total), 'total')}
  ${line(`Payé (${esc2(sale.paymentMethod)})`, money2(sale.paid))}
  ${sale.change > 0 ? line('Rendu', money2(sale.change)) : ''}
  ${sale.total - sale.paid > 0 ? line('RESTE À PAYER', money2(sale.total - sale.paid), 'b') : ''}
  ${Number(sale.loyalty?.earned) > 0 ? line('Points fidélité gagnés', `+${sale.loyalty.earned}`) : ''}
  ${s.printQrReceipt !== false ? `
  <img class="qr" alt="QR" src="https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${qrData}" />` : ''}
  <div class="foot">${esc2(s.receiptFooter || 'Merci de votre visite !')}</div>
  <div class="foot muted">GestiStock · ${new Date(sale.createdAt).toLocaleDateString('fr-FR')}</div>
</div>
<button class="btn no-print" onclick="window.print()">🖨️ Imprimer</button>
</body></html>`;
  res.type('html').send(html);
}));

/* ------------------------------------------------------------------ */
/*  Facture A4 de la vente (grand format, imprimable sur imprimante   */
/*  classique) : le document remis au client par défaut. Le ticket    */
/*  thermique reste une option secondaire, jamais imposé.             */
/* ------------------------------------------------------------------ */
app.get('/api/print/invoice/:saleId', requireAuth, wrap((req, res) => {
  const db = getDb();
  const sale = db.sales.find((x) => x.id === req.params.saleId);
  if (!sale) fail(404, 'Vente introuvable');
  if (sale.storeId) assertStore(req.user, sale.storeId);
  if (!can(req.user, 'reports.view') && !can(req.user, 'reports.store') && sale.cashierId !== req.user.id) {
    fail(403, 'Accès non autorisé');
  }
  const s = db.settings || {};
  const store = db.stores.find((x) => x.id === sale.storeId);
  const esc3 = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money3 = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/ | /g, ' ')} ${esc3(s.currency || 'FCFA')}`;
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  /* Même détail que le reçu : HT, TVA au taux figé à la vente, fidélité. */
  const taxRateSnap = Number(sale.taxRate ?? s.taxRate ?? 0);
  const htBase = Math.max(0, r2(sale.subtotal) - r2(sale.discount || 0));
  const loyaltyAdj = r2(htBase + r2(sale.tax || 0) - r2(sale.total));
  const client = sale.clientId ? (db.clients || []).find((c) => c.id === sale.clientId) : null;
  const official = (db.invoices || []).find((i) => i.saleId === sale.id) || null;
  const sellerName = store?.name || s.businessName || 'Entreprise';
  const sellerAddress = store?.address || s.address || '';
  const sellerPhone = store?.phone || s.phone || '';
  const legalIds = [
    s.companyTaxId ? `IFU/NIF : ${esc3(s.companyTaxId)}` : '',
    s.companyRccm ? `RCCM : ${esc3(s.companyRccm)}` : '',
    s.vatNumber ? `N° TVA : ${esc3(s.vatNumber)}` : '',
  ].filter(Boolean);
  const due = r2(sale.total) - r2(sale.paid);
  const statusLabel = sale.cancelled ? 'VENTE ANNULÉE' : (due > 0 ? 'PARTIELLEMENT PAYÉE' : 'PAYÉE');
  const rows = (sale.items || []).map((it, idx) => {
    const lineHt = r2(it.lineTotal ?? Number(it.qty || 0) * Number(it.price || 0));
    const promo = Number(it.saved) > 0
      ? `<br/><span class="muted">Promotion${it.promoLabel ? ` (${esc3(it.promoLabel)})` : ''} : −${money3(it.saved)} (déjà déduite du prix)</span>`
      : '';
    return `<tr><td class="c">${idx + 1}</td><td><strong>${esc3(it.name || 'Article')}</strong>${promo}</td><td class="c">${esc3(it.qty)}</td><td class="r">${money3(it.price)} HT</td><td class="c">${taxRateSnap ? `${taxRateSnap} %` : '—'}</td><td class="r">${money3(lineHt)}</td></tr>`;
  }).join('');
  const html = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Facture ${esc3(sale.number || '')} — ${esc3(sellerName)}</title>
<style>
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;padding:24px;background:#e8edf3;color:#0f172a;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  .sheet{max-width:820px;margin:0 auto;background:#fff;border-radius:10px;padding:40px 44px;box-shadow:0 10px 34px rgba(15,23,42,.14);position:relative}
  .sheet:before{content:"";position:absolute;inset:0 0 auto 0;height:6px;border-radius:10px 10px 0 0;background:#0f766e}
  header{display:flex;justify-content:space-between;gap:24px;padding-top:6px}
  .seller{font-size:24px;font-weight:800;margin:0}
  .doc{font-size:32px;font-weight:800;letter-spacing:.06em;text-align:right;margin:0}
  .muted{color:#64748b;font-size:13px;line-height:1.55}
  .legal{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;font-size:12px}.legal span{border:1px solid #e2e8f0;border-radius:999px;padding:2px 10px;background:#f8fafc}
  .badge{display:inline-block;margin-top:8px;padding:4px 12px;border-radius:999px;background:#dcfce7;color:#166534;font-size:12px;font-weight:700}
  .badge.partial{background:#fef9c3;color:#854d0e}.badge.cancelled{background:#fee2e2;color:#991b1b}
  .parties{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:26px 0 18px}
  .box{border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px}.box h2{font-size:12px;text-transform:uppercase;color:#64748b;margin:0 0 8px;letter-spacing:.06em}.box p{margin:0;line-height:1.55}
  .meta{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;border:1px solid #e2e8f0;border-radius:10px;padding:12px 16px;margin-bottom:20px;font-size:13px}
  .meta .k{color:#64748b;font-size:11px;text-transform:uppercase;letter-spacing:.05em}.meta .v{font-weight:700;margin-top:2px}
  table{width:100%;border-collapse:collapse;margin:8px 0 18px;font-size:14px}
  th{font-size:12px;text-transform:uppercase;color:#64748b;text-align:left;padding:8px;border-bottom:2px solid #0f172a}
  td{padding:9px 8px;border-bottom:1px solid #eef2f7;vertical-align:top}.c{text-align:center}.r{text-align:right;white-space:nowrap}
  .bottom{display:flex;justify-content:space-between;gap:28px;align-items:flex-start}
  .totals{width:340px;flex:none}
  .tot{display:flex;justify-content:space-between;gap:16px;padding:6px 0;font-size:14px}
  .tot.grand{font-size:19px;font-weight:800;border-top:2px solid #0f172a;margin-top:6px;padding-top:10px}
  .note{border-left:4px solid #0f766e;background:#f0fdf4;padding:10px 12px;border-radius:0 8px 8px 0;font-size:13px;max-width:420px}
  .sig{margin-top:26px;width:280px;margin-left:auto;text-align:center}
  .sig .zone{border:1px solid #cbd5e1;border-radius:8px;height:96px;margin-top:8px}
  footer{margin-top:30px;padding-top:14px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;line-height:1.6;text-align:center}
  .actions{text-align:center;margin-top:18px}.btn{border:0;border-radius:10px;background:#0f766e;color:#fff;padding:12px 22px;font-size:15px;font-weight:700;cursor:pointer}
  @media(max-width:640px){body{padding:10px}.sheet{padding:24px}header,.parties,.bottom{grid-template-columns:1fr;display:block}.doc{text-align:left;margin-top:12px}.meta{grid-template-columns:1fr 1fr}.totals{width:100%}}
  @page{size:A4;margin:12mm}
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border-radius:0;max-width:none;padding:0}.sheet:before{display:none}.actions{display:none}}
</style></head><body>
<main class="sheet">
  <header>
    <div>
      <p class="seller">${esc3(sellerName)}</p>
      ${sellerAddress ? `<p class="muted" style="margin:4px 0 0">${esc3(sellerAddress)}</p>` : ''}
      ${sellerPhone ? `<p class="muted" style="margin:0">Tél : ${esc3(sellerPhone)}</p>` : ''}
      ${legalIds.length ? `<div class="legal">${legalIds.map((t) => `<span>${t}</span>`).join('')}</div>` : ''}
    </div>
    <div>
      <h1 class="doc">FACTURE</h1>
      <p style="margin:4px 0 0;text-align:right"><strong>N° ${esc3(sale.number || '')}</strong></p>
      <p class="muted" style="margin:2px 0 0;text-align:right">Émise le ${new Date(sale.createdAt).toLocaleString('fr-FR')}</p>
      <p style="margin:6px 0 0;text-align:right"><span class="badge ${sale.cancelled ? 'cancelled' : (due > 0 ? 'partial' : '')}">${esc3(statusLabel)}</span></p>
    </div>
  </header>

  <section class="parties">
    <div class="box"><h2>Facturé à</h2><p><strong>${esc3(sale.clientName || client?.name || 'Client comptant')}</strong>
      ${sale.clientPhone || client?.phone ? `<br/>Tél : ${esc3(sale.clientPhone || client?.phone || '')}` : ''}</p></div>
    <div class="box"><h2>Émetteur</h2><p><strong>${esc3(sellerName)}</strong>
      ${sellerAddress ? `<br/>${esc3(sellerAddress)}` : ''}
      ${sellerPhone ? `<br/>Tél : ${esc3(sellerPhone)}` : ''}
      ${legalIds.length ? `<br/>${legalIds.join('<br/>')}` : ''}</p></div>
  </section>

  <section class="meta">
    <div><div class="k">Date de vente</div><div class="v">${new Date(sale.createdAt).toLocaleString('fr-FR')}</div></div>
    <div><div class="k">Vendeur</div><div class="v">${esc3(sale.cashierName || '—')}</div></div>
    <div><div class="k">Mode de paiement</div><div class="v">${esc3(sale.paymentMethod || 'espèces')}</div></div>
    <div><div class="k">Référence</div><div class="v">Vente ${esc3(sale.number || '')}${official ? `<br/><span class="muted">Facture comptable ${esc3(official.number || '')}</span>` : ''}</div></div>
  </section>

  <table>
    <thead><tr><th class="c">N°</th><th>Désignation</th><th class="c">Qté</th><th class="r">Prix unit. HT</th><th class="c">TVA</th><th class="r">Montant HT</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="bottom">
    <div>
      ${Number(sale.savedByPromo) > 0 ? `<div class="note">Économies promotions : <strong>${money3(sale.savedByPromo)}</strong> (déjà déduites des prix ci-dessus).</div>` : ''}
      ${sale.cancelled ? `<div class="note" style="border-left-color:#dc2626;background:#fef2f2"><strong>Vente annulée.</strong>${sale.cancelledAt ? ` Le ${new Date(sale.cancelledAt).toLocaleString('fr-FR')}` : ''}${sale.cancelReason ? ` — motif : ${esc3(sale.cancelReason)}` : ''}</div>` : ''}
      ${due > 0 && !sale.cancelled ? `<div class="note" style="border-left-color:#d97706;background:#fffbeb"><strong>Reste à payer : ${money3(due)}</strong> — merci de régler le solde au plus vite.</div>` : ''}
    </div>
    <section class="totals" aria-label="Totaux">
      <div class="tot"><span>Sous-total HT</span><span>${money3(sale.subtotal)}</span></div>
      ${sale.discount ? `<div class="tot"><span>Remise</span><span>− ${money3(sale.discount)}</span></div>` : ''}
      <div class="tot"><span>Total HT</span><span><strong>${money3(htBase)}</strong></span></div>
      ${sale.tax ? `<div class="tot"><span>TVA${taxRateSnap ? ` (${taxRateSnap} %)` : ''}</span><span>${money3(sale.tax)}</span></div>` : ''}
      ${loyaltyAdj > 0 ? `<div class="tot"><span>Réduction fidélité</span><span>− ${money3(loyaltyAdj)}</span></div>` : ''}
      <div class="tot grand"><span>Total TTC</span><span>${money3(sale.total)}</span></div>
      <div class="tot"><span>Payé (${esc3(sale.paymentMethod || 'espèces')})</span><span>${money3(sale.paid)}</span></div>
      ${Number(sale.change) > 0 ? `<div class="tot"><span>Rendu</span><span>${money3(sale.change)}</span></div>` : ''}
      ${due > 0 && !sale.cancelled ? `<div class="tot"><span>Reste à payer</span><strong>${money3(due)}</strong></div>` : ''}
      ${Number(sale.loyalty?.earned) > 0 ? `<div class="tot"><span>Points fidélité gagnés</span><span>+${esc3(sale.loyalty.earned)}</span></div>` : ''}
    </section>
  </div>

  <div class="sig"><div class="muted">Signature / cachet de la boutique</div><div class="zone"></div></div>

  <footer>
    ${esc3(s.receiptFooter || 'Merci de votre visite !')}<br/>
    Facture ${esc3(sale.number || '')} émise le ${new Date(sale.createdAt).toLocaleString('fr-FR')} — document généré par GestiStock.
  </footer>
</main>
<div class="actions"><button class="btn" onclick="window.print()">🖨️ Imprimer la facture (A4)</button></div>
</body></html>`;
  res.type('html').send(html);
}));

/* ------------------------------------------------------------------ */
/*  Intelligence (prévisions, réappro, anomalies, assistant)           */
/* ------------------------------------------------------------------ */
const aiScope = (req) => scopeOf(req).id;

/**
 * Un employé n'a pas à voir les marges, le capital immobilisé ni les dettes
 * des clients : son écran IA se limite à ce qui l'aide à vendre et à ranger.
 */
function sanitizeAiForStaff(req, data) {
  if (req.user?.role === 'owner') return data;
  const strip = (r) => ({ ...r, marginPct: null, capital: null, suggestedCost: null, cost: null });
  const plan = {
    ...data.plan,
    rows: data.plan.rows.map(strip),
    toOrder: data.plan.toOrder.map(strip),
    deadStock: [],
    deadCapital: 0,
    investment: 0,
    potentialRevenue: 0,
  };
  return {
    ...data,
    briefing: {
      ...data.briefing,
      text: 'Le briefing détaillé (recettes, marges, crédits) est réservé au propriétaire.\n'
        + `À traiter aujourd'hui : ${data.plan.alerts.length} produit(s) à réapprovisionner.`,
      due: 0,
      stockValue: 0,
      yesterdayRevenue: 0,
    },
    plan,
    anomalies: data.anomalies.filter((a) => a.code === 'negative_stock' || a.code === 'inventory_gap'),
    clients: [],
    metrics: {
      ...data.metrics,
      deadCapital: 0,
      last30Revenue: 0,
      weekForecastRevenue: 0,
    },
  };
}

app.get('/api/ai/overview', requireAuth, wrap((req, res) => {
  const data = aiOverview(aiScope(req));
  res.json(sanitizeAiForStaff(req, data));
}));

app.get('/api/ai/forecast', requireAuth, wrap((req, res) => {
  const data = reorderPlan(aiScope(req));
  res.json({
    generatedAt: data.generatedAt,
    currency: data.currency,
    horizonDays: data.horizonDays,
    rows: data.rows,
    investment: data.investment,
    potentialRevenue: data.potentialRevenue,
  });
}));

app.get('/api/ai/reorder', requireAuth, wrap((req, res) => {
  res.json(reorderPlan(aiScope(req)));
}));

app.get('/api/ai/anomalies', requireAuth, wrap((req, res) => {
  const days = Math.min(Math.max(Number(req.query.days || 14), 1), 120);
  res.json({ days, anomalies: detectAnomalies(aiScope(req), days), generatedAt: nowISO() });
}));

app.get('/api/ai/rhythm', requireAuth, wrap((req, res) => {
  res.json(rhythmAnalysis(aiScope(req)));
}));

app.get('/api/ai/clients', requireAuth, wrap((req, res) => {
  res.json({ clients: clientLoyalty(aiScope(req)) });
}));

app.get('/api/ai/briefing', requireAuth, wrap((req, res) => {
  if (!can(req.user, 'reports.view')) fail(403, 'Réservé au propriétaire');
  res.json(buildBriefing(aiScope(req)));
}));

/* Envoi du briefing par WhatsApp (bouton « recevoir le résumé ») */
app.post('/api/ai/briefing/send', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const db = getDb();
  const summary = buildBriefing(aiScope(req));
  const entry = await queueAlert({
    type: 'info',
    message: `📊 RÉSUMÉ DU JOUR — ${db.settings.businessName}\n\n${summary.text}`,
    shortMessage: `Résumé : ${summary.todayRevenue} ${summary.currency} aujourd'hui, ${summary.alerts} produit(s) à commander.`,
    meta: { amount: 0, summary: true },
  });
  if (!entry) fail(400, 'Activez WhatsApp/SMS et vérifiez le numéro du propriétaire');
  res.status(201).json({
    ok: true,
    entry,
    whatsapp: whatsappLink({ phone: db.settings.ownerPhone, message: entry.message }),
  });
}));

/* Assistant en langage naturel */
app.post('/api/ai/ask', requireAuth, wrap(async (req, res) => {
  const question = String(req.body?.question || '').slice(0, 500);
  if (!question.trim()) fail(400, 'Posez une question');
  const scope = aiScope(req);
  const local = answerQuestion(question, scope);
  const db = getDb();

  /* Un employé ne voit que les réponses de caisse (pas les marges ni les crédits) */
  if (!can(req.user, 'reports.view')) {
    const allowed = /stock|reste|rupture|commander|reappro|produit/i.test(question);
    if (!allowed) {
      fail(403, 'Les questions financières sont réservées au propriétaire');
    }
  }

  let provider = 'local';
  let answer = local.answer;
  if (db.settings.aiProvider === 'openai' && db.settings.aiApiKey) {
    const plan = reorderPlan(scope);
    const context = [
      `Chiffre d'affaires du jour : ${buildBriefing(scope).todayRevenue}`,
      `Produits à commander : ${plan.toOrder.slice(0, 8).map((p) => `${p.name} x${p.suggestedQty}`).join(', ') || 'aucun'}`,
      `Ruptures : ${plan.alerts.filter((p) => p.urgency === 'rupture').map((p) => p.name).join(', ') || 'aucune'}`,
      `Réponse locale calculée : ${local.answer}`,
    ].join('\n');
    const gen = await askGenerative(question, context, db.settings);
    if (gen) {
      provider = 'openai';
      answer = gen;
    }
  }
  res.json({ question, answer, provider, data: local.data || null, at: nowISO() });
}));

app.put('/api/ai/settings', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const b = req.body || {};
  if (b.aiEnabled !== undefined) db.settings.aiEnabled = !!b.aiEnabled;
  if (b.aiProvider !== undefined && ['local', 'openai'].includes(b.aiProvider)) {
    db.settings.aiProvider = b.aiProvider;
  }
  for (const k of ['aiApiKey', 'aiModel', 'aiBaseUrl']) {
    if (b[k] !== undefined) db.settings[k] = String(b[k]).slice(0, 300);
  }
  for (const k of ['aiCoverageDays', 'aiSafetyDays']) {
    if (b[k] !== undefined) db.settings[k] = Math.max(0, Math.min(180, Number(b[k]) || 0));
  }
  if (b.aiBriefingHour !== undefined) {
    const m = String(b.aiBriefingHour).match(/^(\d{1,2}):(\d{2})$/);
    if (m) db.settings.aiBriefingHour = `${String(Math.min(23, Number(m[1]))).padStart(2, '0')}:${m[2]}`;
  }
  if (b.aiBriefingEnabled !== undefined) db.settings.aiBriefingEnabled = !!b.aiBriefingEnabled;
  if (b.aiAutoSend !== undefined) db.settings.aiBriefingEnabled = !!b.aiAutoSend;
  save();
  res.json({
    aiEnabled: db.settings.aiEnabled,
    aiProvider: db.settings.aiProvider,
    aiCoverageDays: db.settings.aiCoverageDays,
    aiSafetyDays: db.settings.aiSafetyDays,
    hasKey: !!db.settings.aiApiKey,
  });
}));

app.post('/api/ai/test', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const db = getDb();
  if (db.settings.aiProvider !== 'openai' || !db.settings.aiApiKey) {
    return res.json({ ok: true, provider: 'local', message: 'Moteur local actif (hors ligne, gratuit).' });
  }
  const text = await askGenerative(
    'Réponds simplement : « connexion OK ».',
    `Boutique ${db.settings.businessName}`,
    db.settings,
  );
  if (!text) fail(502, 'Connexion au fournisseur IA refusée (clé, modèle ou réseau)');
  return res.json({ ok: true, provider: 'openai', message: text });
}));

/* ------------------------------------------------------------------ */
/*  Journal d'audit (propriétaire uniquement)                          */
/* ------------------------------------------------------------------ */
app.get('/api/audit', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const scope = scopeOf(req);
  const limit = Math.min(Number(req.query.limit || 200), 1000);
  const actions = String(req.query.actions || '').split(',').filter(Boolean);
  let rows = db.audit.filter((a) => !scope.id || !a.storeId || a.storeId === scope.id || String(a.action || '').startsWith('support_'));
  if (actions.length) rows = rows.filter((a) => actions.includes(a.action));
  if (req.query.actor) rows = rows.filter((a) => a.actorId === req.query.actor);
  res.json({
    entries: rows.slice(0, limit).map(sanitizeAuditEntry),
    total: rows.length,
    labels: { ...AUDIT_LABELS, ...SECURITY_ACTIONS },
    actors: [...new Map(db.audit.map((a) => [a.actorId, { id: a.actorId, name: a.actorName, role: a.actorRole }])).values()],
  });
}));

/* ------------------------------------------------------------------ */
/*  État du verrouillage des employés                                  */
/* ------------------------------------------------------------------ */
app.get('/api/security/state', requireAuth, wrap((req, res) => {
  const db = getDb();
  const state = securityState(req.user);
  res.json({
    ...state,
    rules: {
      productEdit: db.settings.requirePinForProductEdit !== false,
      stockAdjust: db.settings.requirePinForStockAdjust !== false,
      expensePin: db.settings.requirePinForExpense !== false,
      maxExpenseEmployee: Number(db.settings.maxExpenseEmployee || 0),
      cancel: db.settings.requirePinForCancel !== false,
      reprint: !!db.settings.requirePinForReprint,
    },
    auditSize: (db.audit || []).length,
    lastAudit: db.audit?.[0]?.createdAt || null,
    firewall: req.user.role === 'owner' ? firewallStatus() : null,
    integrity: req.user.role === 'owner' ? verifyAuditChain() : null,
    devices: sessionsOf(req.user.id).length,
  });
}));

/* Vérification du code propriétaire (utilisée par les écrans de correction) */
app.post('/api/security/verify-owner', requireAuth, wrap(async (req, res) => {
  const db = getDb();
  const owner = db.users.find((u) => u.role === 'owner' && u.active !== false);
  if (!owner) fail(400, 'Aucun propriétaire actif');
  const ok = await verifyPinAsync(String(req.body?.pin || ''), owner.pinHash);
  audit({
    action: ok ? 'owner_pin_ok' : 'owner_pin_refused',
    actor: req.user,
    label: ok ? 'Code propriétaire validé' : 'Code propriétaire refusé',
    severity: ok ? 'info' : 'danger',
  });
  if (!ok) fail(403, 'Code du propriétaire incorrect');
  res.json({ ok: true, owner: { id: owner.id, name: owner.name } });
}));

/* ------------------------------------------------------------------ */
/*  Paramètres & utilisateurs                                          */
/* ------------------------------------------------------------------ */
app.get('/api/settings', requireAuth, wrap((req, res) => {
  const db = getDb();
  if (req.user.role === 'developer') return res.json({ businessName: db.settings.businessName, currency: db.settings.currency });
  const scope = scopeOf(req);
  const activity = effectiveActivity(db.stores.find((store) => store.id === scope.id));
  if (can(req.user, 'settings.manage')) return res.json({ ...db.settings, activity, defaultActivity: normalizeActivity(db.settings.activity) });
  res.json({
    businessName: db.settings.businessName,
    currency: db.settings.currency,
    activity,
    address: db.settings.address,
    phone: db.settings.phone,
    receiptFooter: db.settings.receiptFooter,
    autoPrintReceipt: db.settings.autoPrintReceipt,
    taxRate: db.settings.taxRate,
    allowNegativeStock: db.settings.allowNegativeStock,
    maxDiscountPercent: db.settings.maxDiscountPercent,
    requirePinForDiscount: db.settings.requirePinForDiscount,
    requirePinForCancel: db.settings.requirePinForCancel,
    thermalEnabled: db.settings.thermalEnabled,
    thermalWidth: db.settings.thermalWidth,
    autoPrintThermal: db.settings.autoPrintThermal,
    subscriptionEnabled: !!db.settings.subscriptionEnabled,
  });
}));

app.put('/api/settings', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const allowed = Object.keys(defaultSettings());
  const hadSubscription = !!db.settings.subscriptionEnabled;
  /* Abonnement imposé par l’éditeur (GESTISTOCK_BILLING=1) : ni le
     propriétaire ni personne ne peut le désactiver, changer les prix,
     l’essai ou la grâce — ces réglages viennent de l’environnement. */
  /* Tant que l’abonnement est bloqué, le propriétaire ne peut pas modifier
     les réglages d’abonnement (prix, essai, activation) : il doit payer
     d’abord — impossible de contourner le péage par l’API. */
  const billingLocked = billingEnv().enforced || isSubscriptionBlocked(db);
  if (billingLocked) {
    const lockedKeys = ['subscriptionEnabled', 'subscriptionGraceDays', 'subscriptionReminderDays', 'subscriptionMonthlyPrice', 'subscriptionAnnualPrice'];
    for (const key of lockedKeys) delete req.body?.[key];
  }
  /* Aucun réglage d’essai côté propriétaire : seule une période d’essai
     accordée par le concepteur (code signé) ouvre l’application sans
     paiement. Toute tentative d’envoi de subscriptionTrialDays est ignorée. */
  if (req.body && 'subscriptionTrialDays' in req.body) delete req.body.subscriptionTrialDays;
  const beforeSnapshot = { businessName: db.settings.businessName, currency: db.settings.currency, activity: normalizeActivity(db.settings.activity) };
  const activity = req.body?.activity === undefined ? undefined : requestedActivity(req.body.activity);
  const numeric = ['defaultAlertThreshold', 'largeSaleThreshold', 'maxDiscountPercent', 'taxRate',
    'dailyReportHour', 'aiCoverageDays', 'aiSafetyDays', 'aiBriefingHour', 'aiBriefingEnabled',
    'maxExpenseEmployee',
    'sessionHours', 'maxLoginAttempts', 'lockoutMinutes', 'ownerUnlockMinutes',
    'minPinLength', 'passwordRequiredForOwner', 'twoFactorRequired', 'autoBackupHours',
    'thermalCopies', 'paymentAutoExpireMinutes', 'expiryAlertDays',
    'subscriptionGraceDays', 'subscriptionReminderDays',
    'subscriptionMonthlyPrice', 'subscriptionAnnualPrice'];
  const bools = ['lowStockAlerts', 'notifyOnEverySale', 'notifyOnCredit', 'notifyOnExpense',
    'notifyOnLogin', 'dailyReportEnabled', 'allowNegativeStock', 'requirePinForCancel',
    'requirePinForDiscount', 'autoPrintReceipt', 'thermalEnabled', 'autoPrintThermal',
    'printQrReceipt', 'waUseTemplate', 'waSendPhoto', 'alertIncludeHour',
    'aiEnabled', 'employeeLock', 'requirePinForStockAdjust', 'requirePinForProductEdit',
    'requirePinForExpense', 'requirePinForReprint', 'onlinePaymentsEnabled', 'paymentReserveStock', 'demoPaymentsEnabled',
    'pushEnabled', 'requirePinForReturn', 'subscriptionEnabled'];
  if (req.body?.ownerPhone !== undefined) {
    const country = String(req.body.ownerPhoneCountry || db.settings.ownerPhoneCountry || 'CI').toUpperCase();
    if (!isValidPhone(req.body.ownerPhone, country)) {
      fail(400, 'Numéro du propriétaire incomplet : saisissez 8 à 10 chiffres');
    }
    db.settings.ownerPhoneCountry = country;
    db.settings.ownerPhone = normalizePhone(req.body.ownerPhone, country);
  }
  for (const key of allowed) {
    if (req.body?.[key] === undefined || key === 'createdAt') continue;
    if (key === 'ownerPhone' || key === 'ownerPhoneCountry' || key === 'activity') continue;
    if (key === 'dailyReportHour') {
      // Accepte « 20 » (heure) ou « 20:30 » (heure:minutes)
      const raw = String(req.body[key]).trim();
      const m = raw.match(/^(\d{1,2})(?::(\d{2}))?$/);
      if (m) {
        const hh = Math.max(0, Math.min(23, Number(m[1])));
        db.settings[key] = m[2] ? `${String(hh).padStart(2, '0')}:${String(Math.min(59, Number(m[2]))).padStart(2, '0')}` : hh;
      } else db.settings[key] = Number(raw) || 0;
      continue;
    }
    if (numeric.includes(key)) db.settings[key] = Math.max(0, Number(req.body[key]) || 0);
    else if (bools.includes(key)) db.settings[key] = !!req.body[key];
    else db.settings[key] = String(req.body[key]).slice(0, 400);
  }
  db.settings.subscriptionGraceDays = Math.max(0, Math.min(60, Number(db.settings.subscriptionGraceDays) || 0));
  db.settings.subscriptionReminderDays = Math.max(1, Math.min(60, Number(db.settings.subscriptionReminderDays) || 7));
  /* Activation de l’abonnement (passage de désactivé à activé) :
     l’abonnement est à payer (aucun essai automatique) ; une période
     d’essai ne s’obtient que par un code du concepteur. */
  if (paywallEnabled(db.settings) && !hadSubscription && req.body?.subscriptionEnabled !== undefined) {
    startOrResumeSubscription(db);
  }
  if (activity) {
    db.settings.activity = activity;
    if (db.stores[0]) db.stores[0].activity = activity;
  }
  save({ immediate: true });
  audit({
    action: 'settings_update',
    actor: req.user,
    label: 'Paramètres du logiciel',
    before: beforeSnapshot,
    after: Object.fromEntries(Object.keys(req.body || {}).slice(0, 12).map((k) => [k, db.settings[k]])),
    reason: req.body?.reason || '',
  });
  const scope = scopeOf(req);
  res.json({ ...db.settings, activity: effectiveActivity(db.stores.find((store) => store.id === scope.id)), defaultActivity: normalizeActivity(db.settings.activity) });
}));

app.get('/api/users', requireAuth, wrap((req, res) => {
  if (!can(req.user, 'users.manage')) fail(403, 'Accès non autorisé');
  const db = getDb();
  res.json(db.users.filter((u) => u.role !== 'developer').map((u) => ({
    ...publicUser(u),
    lastLoginAt: u.lastLoginAt || null,
    createdAt: u.createdAt,
    sales: db.sales.filter((s) => s.cashierId === u.id && !s.cancelled).length,
    storeIds: u.role === 'owner' ? db.stores.map((st) => st.id) : (u.storeIds || []),
    storeNames: db.stores.filter((st) => u.role === 'owner' || (u.storeIds || []).includes(st.id)).map((st) => st.name),
  })));
}));

app.post('/api/users', requireAuth, requirePerm('users.manage'), wrap(async (req, res) => {
  const user = await createUserAsync({
    name: req.body?.name,
    pin: req.body?.pin,
    role: req.body?.role || 'caissier',
    phone: req.body?.phone,
  });
  const allStores = getDb().stores.map((st) => st.id);
  /* Un gérant est rattaché à UNE boutique : c'est celle du propriétaire
     qui le crée (boutique courante), sauf choix explicite. Un caissier ou
     un magasinier peut être autorisé sur plusieurs boutiques. */
  const fallback = user.role === 'gerant'
    ? [currentStore(req.user)?.id || allStores[0]]
    : allStores;
  const wanted = Array.isArray(req.body?.storeIds) && req.body.storeIds.length
    ? req.body.storeIds.filter((id) => allStores.includes(id))
    : fallback;
  user.storeIds = wanted;
  user.activeStoreId = wanted[0] || '';
  save();
  audit({
    action: 'user_create',
    actor: req.user,
    target: user.id,
    label: `${user.name} (${ROLES[user.role]?.label || user.role})`,
    after: { role: user.role, storeIds: wanted },
  });
  notify({
    type: 'info',
    title: 'Nouvel utilisateur',
    message: `${user.name} a été ajouté(e) comme ${ROLES[user.role].label}.`,
    actor: req.user.name,
    severity: 'info',
  });
  res.status(201).json(publicUser(user));
}));

app.put('/api/users/:id', requireAuth, wrap(async (req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) fail(404, 'Utilisateur introuvable');
  const isSelf = user.id === req.user.id;
  if (!isSelf && !can(req.user, 'users.manage')) fail(403, 'Accès non autorisé');
  const b = req.body || {};
  if (b.name && can(req.user, 'users.manage')) {
    const exists = db.users.some((u) => u.id !== user.id && u.name.toLowerCase() === String(b.name).trim().toLowerCase());
    if (exists) fail(409, 'Ce nom est déjà utilisé');
    user.name = String(b.name).trim();
  }
  if (b.role && can(req.user, 'users.manage')) {
    if (!ROLES[b.role] || b.role === 'developer') fail(400, 'Rôle invalide : le développeur utilise une invitation temporaire');
    if (user.role === 'owner' && b.role !== 'owner') {
      const owners = db.users.filter((u) => u.role === 'owner' && u.active !== false);
      if (owners.length <= 1) fail(400, 'Il doit rester au moins un propriétaire');
    }
    user.role = b.role;
  }
  if (b.phone !== undefined) user.phone = String(b.phone);
  if (Array.isArray(b.storeIds) && can(req.user, 'users.manage')) {
    const valid = b.storeIds.filter((id) => db.stores.some((st) => st.id === id));
    user.storeIds = valid;
    if (user.activeStoreId && !valid.includes(user.activeStoreId)) {
      user.activeStoreId = valid[0] || '';
    }
  }
  if (b.pin) {
    if (String(b.pin).length < 4) fail(400, 'Code PIN trop court');
    user.pinHash = await hashPinAsync(b.pin);
  }
  if (b.active !== undefined && can(req.user, 'users.manage')) {
    if (user.id === req.user.id && b.active === false) fail(400, 'Impossible de vous désactiver');
    user.active = !!b.active;
  }
  save();
  res.json(publicUser(user));
}));

/* Régénération du code d’accès d’un employé par le propriétaire.
   Le code en clair n’est renvoyé qu’une fois (à communiquer à l’employé) ;
   l’ancien code et les sessions ouvertes avec lui cessent de fonctionner. */
app.post('/api/users/:id/access-code', requireAuth, requirePerm('users.manage'), wrap(async (req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) fail(404, 'Utilisateur introuvable');
  if (user.role === 'developer') fail(400, 'Le développeur utilise une invitation temporaire');
  if (user.id === req.user.id) fail(400, 'Pour votre propre code, utilisez « Changer mon code PIN »');
  let code = String(req.body?.pin || '').trim();
  if (code && !/^\d{4,8}$/.test(code)) fail(400, 'Le code d’accès doit contenir 4 à 8 chiffres');
  if (!code) code = generateAccessCode();
  user.pinHash = await hashPinAsync(code);
  user.tokenVersion = Number(user.tokenVersion || 0) + 1;
  save();
  audit({
    action: 'access_code_reset',
    actor: req.user,
    target: user.id,
    label: `Nouveau code d’accès généré — ${user.name} (${ROLES[user.role]?.label || user.role})`,
    after: { role: user.role },
    severity: 'warning',
  });
  notify({
    type: 'info',
    title: 'Code d’accès régénéré',
    message: `Un nouveau code d’accès a été généré pour ${user.name} (${ROLES[user.role]?.label || user.role}). Communiquez-le-lui directement — l’ancien ne fonctionne plus.`,
    actor: req.user.name,
    severity: 'warning',
  });
  res.json({ code, user: publicUser(user) });
}));

app.delete('/api/users/:id', requireAuth, requirePerm('users.manage'), wrap((req, res) => {
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) fail(404, 'Utilisateur introuvable');
  if (user.id === req.user.id) fail(400, 'Vous ne pouvez pas supprimer votre propre compte');
  if (user.role === 'owner' && db.users.filter((u) => u.role === 'owner').length <= 1) {
    fail(400, 'Il doit rester au moins un propriétaire');
  }
  db.users = db.users.filter((u) => u.id !== user.id);
  save();
  audit({
    action: 'user_delete',
    actor: req.user,
    target: user.id,
    label: user.name,
    severity: 'warning',
  });
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/*  Sauvegardes                                                        */
/* ------------------------------------------------------------------ */
app.get('/api/backups', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  res.json({ backups: await listBackups(), dataDir: dataDir() });
}));

app.post('/api/backups', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  const db = getDb();
  const file = await backupNow('manuel');
  db.settings.lastBackupAt = nowISO();
  save();
  audit({ action: 'backup_create', actor: req.user, label: 'Sauvegarde manuelle créée' });
  res.status(201).json({ ok: true, file: path.basename(file || ''), at: db.settings.lastBackupAt });
}));

app.post('/api/backups/restore', requireAuth, requirePerm('settings.manage'), wrap(async (req, res) => {
  /* Restaurer écrase toutes les données : code propriétaire obligatoire */
  const owner = getDb().users.find((u) => u.role === 'owner' && u.active !== false);
  const code = String(req.body?.ownerPin || '');
  const isOwner = req.user.role === 'owner';
  if (!isOwner && !await verifyPinAsync(code, owner?.pinHash)) {
    fail(403, 'Code du propriétaire requis pour restaurer une sauvegarde', { needsOwnerPin: true, action: 'backup_restore' });
  }
  await restoreBackup(req.body?.file);
  audit({ action: 'backup_restore', actor: req.user, label: `Restauration de ${req.body?.file}`, severity: 'warning' });
  res.json({ ok: true });
}));

/* Export complet : réservé au propriétaire, sans aucun secret (ni hachage,
   ni jeton, ni clé d'API) pour qu'un fichier égaré ne compromette rien. */
app.get('/api/export', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
  const db = getDb();
  const clean = JSON.parse(JSON.stringify(db));
  const SECRET_FIELDS = ['pinHash', 'passwordHash', 'totpSecret', 'totpPending', 'backupCodes',
    'waToken', 'waAppSecret', 'twilioToken', 'aiApiKey', 'smsWebhookUrl'];
  clean.users = (clean.users || []).map((u) => {
    const copy = { ...u };
    for (const f of SECRET_FIELDS) delete copy[f];
    return copy;
  });
  delete clean.meta?.secret;
  clean.sessions = [];
  clean.grants = [];
  delete clean.supportInvites;
  for (const f of ['waToken', 'waAppSecret', 'twilioToken', 'aiApiKey', 'smsWebhookUrl']) {
    if (clean.settings && clean.settings[f]) clean.settings[f] = '••••••';
  }
  res.setHeader('Content-Disposition', `attachment; filename="export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(clean);
}));

/* ------------------------------------------------------------------ */
/*  Fichiers statiques + SPA                                          */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/*  Installation sur téléphone / ordinateur (PWA)                      */
/* ------------------------------------------------------------------ */
app.get('/manifest.webmanifest', (req, res) => {
  const db = getDb();
  const name = db.settings.businessName || 'GestiStock';
  res.set('Cache-Control', 'no-cache').type('application/manifest+json').send(JSON.stringify({
    name: `${name} — GestiStock`,
    short_name: 'GestiStock',
    description: 'Gestion de stock, caisse et alertes en direct pour votre commerce.',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#f6f7f9',
    theme_color: '#0f766e',
    lang: 'fr',
    categories: ['business', 'productivity', 'finance'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Caisse', short_name: 'Caisse', url: '/?view=pos', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Notifications', short_name: 'Alertes', url: '/?view=notifications', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Intelligence', short_name: 'IA', url: '/?view=ai', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  }));
});

app.get('/sw.js', (req, res) => {
  res.set('Cache-Control', 'no-cache').type('application/javascript').sendFile(path.join(PUBLIC_DIR, 'sw.js'), { maxAge: 0 });
});

/* Icônes d'installation : vraies images PNG (obligatoires pour installer
   l'application sur un téléphone). Servies depuis public/icons, avec repli
   sur une icône générée si les fichiers sont absents. */
app.get('/icons/:file', (req, res) => {
  const file = String(req.params.file || '');
  const m = /^(icon-192|icon-512|icon-maskable-512)\.png$/.exec(file);
  const legacy = /^(192|512|maskable-512)\.png$/.exec(file); // anciennes adresses
  const name = m ? m[1] : (legacy ? `icon-${legacy[1]}` : null);
  if (!name) return res.status(404).end();
  const onDisk = path.join(PUBLIC_DIR_ICONS, `${name}.png`);
  res.type('image/png').set('Cache-Control', 'public, max-age=604800');
  if (fs.existsSync(onDisk)) return res.sendFile(onDisk);
  return res.send(fallbackIcon(name));
});

/* Icône de secours (SVG) utilisée seulement si public/icons est vide */
function fallbackIcon(name) {
  const size = name.includes('192') ? 192 : 512;
  const maskable = name.includes('maskable');
  const pad = maskable ? size * 0.16 : 0;
  const inner = size - pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#10b981"/><stop offset="1" stop-color="#064e3b"/>
    </linearGradient></defs>
    <rect width="${size}" height="${size}" rx="${maskable ? 0 : size * 0.22}" fill="url(#g)"/>
    <g transform="translate(${pad + inner * 0.14} ${pad + inner * 0.14}) scale(${(inner * 0.72) / 100})">
      <path d="M50 6 L92 28 L92 72 L50 94 L8 72 L8 28 Z" fill="rgba(255,255,255,.16)" stroke="#fff" stroke-width="5" stroke-linejoin="round"/>
      <path d="M8 28 L50 50 L92 28 M50 50 L50 94" stroke="#fff" stroke-width="5" fill="none" stroke-linejoin="round"/>
      <circle cx="72" cy="30" r="9" fill="#fbbf24"/>
    </g>
  </svg>`;
}

/* Pack commerce : fidélité, sessions de caisse, inventaires, promotions,
   dépenses, reçus publics, statistiques avancées. */
mountCommerce(app, { requireAuth, requirePerm, writeStore, scopeOf, inStore });
mountPressing(app, { requireAuth, requirePerm, scopeOf, writeStore });
/* Transferts de stock suivis entre boutiques (owner only) */
mountTransfers(app, { requireAuth, requirePerm });
/* Comptabilité SYSCOHADA, factures, multi-devises */
mountAccounting(app, { requireAuth, requirePerm, scopeOf, writeStore, inStore });

/* Caisse en direct : ventes du jour, boutique par boutique */
mountLive(app, { requireAuth, requirePerm, storesOf });

/* Paiements en ligne (commandes hébergées, webhooks signés, rapprochement) */
mountPayments(app, { requireAuth, requirePerm, writeStore, scopeOf, ownerAuthorization });
/* Abonnement mensuel / annuel (offres, paiement, échéances, accès) */
mountBilling(app, { requireAuth, requirePerm, writeStore, clientIp });
/* Réassort inter-boutiques (demandes, approbation, transfert automatique) */
mountReplenish(app, { requireAuth, requirePerm, scopeOf, writeStore });
/* Catalogue avancé : variantes, lots & péremption, retours, KPI stock */
mountCatalog(app, { requireAuth, requirePerm, writeStore, scopeOf, ownerAuthorization });
/* Notifications push PWA */
mountPush(app, { requireAuth, requirePerm });

/* ---------------------- Reçu public (sans connexion) ----------------- */
/* Un lien /r/<token> permet d'envoyer le ticket par WhatsApp : il ne
   contient que les lignes de la vente, aucun autre accès aux données. */
app.get('/r/:token', wrap((req, res) => {
  const db = getDb();
  const sale = db.sales.find((x) => x.publicToken && x.publicToken === req.params.token);
  if (!sale) return res.status(404).type('html').send(receiptPage(null, db, 'Reçu introuvable ou expiré'));
  return res.type('html').send(receiptPage(sale, db));
}));

/* ---------------------- Page publique de paiement en ligne ------------ */
/* Un lien /p/<token> montre la commande à payer et redirige vers le
   paiement hébergé du prestataire (Stripe, Mollie, Paystack) ou, en
   mode démonstration, permet de simuler un paiement réussi/refusé.
   Aucune donnée sensible n’est exposée : uniquement la commande.  */
const PAY_STATUS_TEXT = { pending: 'En attente de paiement', paid: 'Payée — merci !', failed: 'Paiement refusé ou abandonné', expired: 'Commande expirée', refunded: 'Commande remboursée' };
function paymentPage(order, db) {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cur = db.settings.currency || 'FCFA';
  const money = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR')} ${esc(order.currency || cur)}`;
  if (!order) {
    return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Paiement</title><body style="font-family:system-ui;padding:40px;text-align:center;color:#334155"><h2>Paiement</h2><p>Commande introuvable ou expirée.</p></body></html>`;
  }
  const isSubscription = order.purpose === 'subscription';
  const rows = (order.items || []).map((it) => `<tr><td>${esc(it.productName)}${it.variantName ? ` — ${esc(it.variantName)}` : ''}${isSubscription && order.periodDays ? `<br/><span class="muted">${esc(order.periodDays)} jours d’accès à GestiStock</span>` : ''}</td><td class="c">${esc(it.qty)}</td><td class="r">${money((Number(it.unitPrice) || 0) * (Number(it.qty) || 0) - (Number(it.discount) || 0))}</td></tr>`).join('');
  const pending = order.status === 'pending';
  const demo = order.provider === 'demo';
  /* Une commande démo ne peut être « payée » que si la démo a été
     explicitement autorisée ; sinon la page refuse tout encaissement. */
  const demoAllowed = demoPaymentsAllowed(isSubscription ? billingSettings(db.settings) : db.settings);
  const checkout = order.checkoutUrl || '';
  const safeCheckout = /^https?:\/\//.test(checkout) ? checkout.replace(/"/g, '%22') : '';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(isSubscription ? 'Abonnement GestiStock' : (db.settings.businessName || 'GestiStock'))} — ${esc(order.number)}</title>
  <style>
    :root{color-scheme:light}
    body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:18px;background:#f1f5f9;color:#0f172a}
    .card{max-width:440px;margin:0 auto;background:#fff;border-radius:16px;padding:22px;box-shadow:0 10px 30px rgba(15,23,42,.08)}
    h1{font-size:18px;margin:0 0 2px} .muted{color:#64748b;font-size:13px;margin:0}
    table{width:100%;border-collapse:collapse;margin:14px 0;font-size:14px}
    td,th{padding:7px 0;border-bottom:1px dashed #e2e8f0;vertical-align:top}
    th{text-align:left;font-size:12px;text-transform:uppercase;color:#64748b}
    .c{text-align:center;width:44px} .r{text-align:right;white-space:nowrap}
    .tot{display:flex;justify-content:space-between;padding:4px 0;font-size:14px}
    .tot.big{font-size:19px;font-weight:700;border-top:2px solid #0f172a;margin-top:8px;padding-top:10px}
    .badge{display:inline-block;padding:3px 9px;border-radius:999px;background:#e0f2fe;color:#075985;font-size:12px;font-weight:600}
    .cta{display:block;text-align:center;background:#0f766e;color:#fff;text-decoration:none;padding:13px;border-radius:10px;font-weight:700;margin-top:16px;border:0;width:100%;font-size:15px;cursor:pointer}
    .cta.ghost{background:#fff;color:#0f766e;border:1px solid #0f766e}
    .cta.danger{background:#b91c1c}
    .cta+.cta{margin-top:8px}
    .msg{margin-top:14px;padding:11px 13px;border-radius:10px;font-size:13px;background:#ecfdf5;color:#065f46}
    .msg.warn{background:#fef3c7;color:#92400e}
    @media print{body{background:#fff;padding:0}.card{box-shadow:none}.cta{display:none}}
  </style></head><body><div class="card">
    <h1>${esc(isSubscription ? 'Abonnement GestiStock' : (db.settings.businessName || 'GestiStock'))}</h1>
    <p class="muted">${isSubscription ? `${esc(order.sellerName || 'GestiStock')} · ${esc(db.settings.businessName || '')}` : `${esc(db.settings.address || '')}${db.settings.phone ? ` · ${esc(db.settings.phone)}` : ''}`}</p>
    <p style="margin:14px 0 0"><strong>${isSubscription ? 'Abonnement' : 'Commande'} ${esc(order.number)}</strong> <span class="badge">${esc(PAY_STATUS_TEXT[order.status] || order.status)}</span></p>
    ${isSubscription ? `<p class="muted" style="margin-top:2px">${esc(order.planName || order.planItemName || 'Abonnement GestiStock')}</p>` : ''}
    <table><thead><tr><th>${isSubscription ? 'Offre' : 'Article'}</th><th class="c">Qté</th><th class="r">Montant</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="tot"><span>Sous-total</span><span>${money(order.subtotal)}</span></div>
    ${order.discount ? `<div class="tot"><span>Remise</span><span>-${money(order.discount)}</span></div>` : ''}
    <div class="tot big"><span>Total à payer</span><span>${money(order.total)}</span></div>
    ${pending && safeCheckout && !demo ? `<a class="cta" href="${safeCheckout}">Payer ${money(order.total)} maintenant</a>` : ''}
    ${pending && demo && demoAllowed ? `<button class="cta" id="demo-pay">Payer ${money(order.total)} (démonstration)</button>
      <button class="cta ghost" id="demo-fail">Simuler un refus</button>` : ''}
    ${pending && demo && !demoAllowed ? `<div class="msg warn">⛔ Paiements simulés désactivés sur cette boutique : aucun paiement ne peut être validé sans un vrai prestataire (Stripe, Mollie, Paystack). Contactez le commerçant.</div>` : ''}
    ${order.status === 'paid' ? (isSubscription
    ? `<div class="msg${demo ? ' warn' : ''}">${demo ? '⚠️ Paiement SIMULÉ confirmé (démonstration) — aucun montant réel n’a été encaissé.' : `✅ Paiement confirmé${order.paidAt ? ` le ${new Date(order.paidAt).toLocaleString('fr-FR')}` : ''}.`} Votre abonnement est actif${order.subscriptionUntil ? ` jusqu’au ${new Date(order.subscriptionUntil).toLocaleDateString('fr-FR')}` : ''}. Revenez dans l’application : l’accès est rouvert.</div>`
    : `<div class="msg${demo ? ' warn' : ''}">${demo ? '⚠️ Paiement SIMULÉ confirmé (démonstration) — aucun montant réel n’a été encaissé.' : `✅ Paiement confirmé${order.paidAt ? ` le ${new Date(order.paidAt).toLocaleString('fr-FR')}` : ''}.`} Votre commande est enregistrée${order.saleNumber ? ` (reçu ${esc(order.saleNumber)})` : ''}.</div>`) : ''}
    ${order.status === 'failed' ? `<div class="msg warn">${isSubscription ? 'Le paiement n’a pas abouti. Relancez le paiement de l’abonnement depuis l’application.' : 'Le paiement n’a pas abouti. Vous pouvez demander un nouveau lien au commerçant.'}</div>` : ''}
    ${order.status === 'expired' ? `<div class="msg warn">${isSubscription ? 'Cette demande d’abonnement a expiré. Relancez le paiement depuis l’application pour ouvrir les menus.' : 'Cette commande a expiré. Contactez le commerçant pour recevoir un nouveau lien de paiement.'}</div>` : ''}
    ${order.status === 'refunded' ? `<div class="msg warn">${isSubscription ? 'Ce paiement d’abonnement a été remboursé : l’accès à l’application est suspendu.' : 'Cette commande a été remboursée.'}</div>` : ''}
    ${pending ? `<p class="muted" style="margin-top:12px">${isSubscription ? 'Lien de paiement valable jusqu’à' : 'Commande réservée jusqu’à'} ${new Date(order.expiresAt).toLocaleString('fr-FR')}.</p>` : ''}
    <p class="muted" style="margin-top:14px;text-align:center">${esc(order.provider === 'demo' ? 'Paiement de démonstration — aucun montant réel n’est débité.' : `Paiement sécurisé via ${esc({ stripe: 'Stripe', mollie: 'Mollie', paystack: 'Paystack' }[order.provider] || order.provider)}.`)}</p>
  </div>
  ${demo ? `<script>
    async function pay(outcome){const b=document.querySelectorAll('button');b.forEach(x=>x.disabled=true);
      try{const r=await fetch('/api/payment-orders/public/'+encodeURIComponent(${JSON.stringify(order.token)})+'/demo-pay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({outcome})});const d=await r.json();
      if(!r.ok) throw new Error(d.error||'Erreur'); location.reload();}catch(e){alert(e.message);b.forEach(x=>x.disabled=false);} }
    document.getElementById('demo-pay')?.addEventListener('click',()=>pay('paid'));
    document.getElementById('demo-fail')?.addEventListener('click',()=>pay('fail'));
  </script>` : ''}
  </body></html>`;
}
app.get('/p/:token', wrap((req, res) => {
  const db = getDb();
  const order = (db.paymentOrders || []).find((o) => o.token === req.params.token);
  res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex, nofollow');
  return res.status(order ? 200 : 404).type('html').send(paymentPage(order, db));
}));

const PUBLIC_DIR = path.join(ROOT, 'public');

/* L'application doit pouvoir tourner dans une iframe (aperçus en ligne) :
   on autorise l'intégration et on n'ajoute pas X-Frame-Options. */
app.use((req, res, next) => {
  res.set('X-Frame-Options', 'ALLOWALL');
  res.set('Content-Security-Policy', "frame-ancestors *");
  next();
});

/* Portails non annoncés dans l’application normale. L’authentification reste
   assurée par le serveur ; ces pages ne sont ni mises en cache ni indexées. */
app.get(['/', '/index.html', DEVELOPER_PATH, OWNER_SUPPORT_PATH, '/developer', '/developer/authorize'], (req, res, next) => {
  const search = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  if (!supportPortal({ pathname: req.path, search })) return next();
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Referrer-Policy', 'no-referrer');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'), { maxAge: 0 });
});

app.use(express.static(PUBLIC_DIR, { maxAge: '1h', etag: true, setHeaders: (res, file) => {
  if (/\.(html|js|css|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
} }));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.set('Cache-Control', 'no-cache').sendFile(path.join(PUBLIC_DIR, 'index.html'), { maxAge: 0 });
});

/* 404 API */
app.use('/api', (req, res) => res.status(404).json({ error: 'Route inconnue' }));

/* Gestion d'erreurs */
app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Données trop volumineuses' });
  }
  /* Les erreurs métier portent un statut (400, 403, 409…) : on le respecte. */
  const status = Number(err?.status) || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? 'Erreur serveur' : (err?.message || 'Requête refusée'),
    ...(err?.extra || {}),
  });
});

/* ------------------------------------------------------------------ */
/*  Briefing automatique du matin                                      */
/*  À l'heure choisie (aiBriefingHour), le propriétaire reçoit le      */
/*  résumé du jour sur WhatsApp/SMS. Aucun doublon dans la journée.    */
/* ------------------------------------------------------------------ */
const BRIEFING_KEY = 'lastBriefingDay';

async function sendDailyBriefingIfDue() {
  const db = getDb();
  const s = db.settings;
  if (s.aiEnabled === false || !s.aiBriefingEnabled) return;
  if (!s.ownerPhone || s.alertsChannel === 'app') return;
  const raw = s.aiBriefingHour;
  const [hh, mm] = (typeof raw === 'number' ? `${raw}:00` : String(raw || '07:00'))
    .split(':').map((x) => Number(x) || 0);
  const now = new Date();
  const due = now.getHours() * 60 + now.getMinutes();
  const day = now.toISOString().slice(0, 10);
  db.meta = db.meta || {};
  if (db.meta[BRIEFING_KEY] === day) return;
  if (due < hh * 60 + (mm || 0)) return;
  db.meta[BRIEFING_KEY] = day;
  save();
  if (typeof buildBriefing !== 'function') return;
  const summary = buildBriefing(db.meta.currentStoreId || '');
  const entry = await queueAlert({
    type: 'info',
    message: `📊 BRIEFING DU MATIN — ${s.businessName}\n\n${summary.text}`,
    shortMessage: `Résumé : ${summary.todayRevenue} ${summary.currency} hier, ${summary.alerts} produit(s) à commander.`,
    meta: { briefing: true },
  });
  if (entry) {
    audit({ action: 'alert_test', actor: null, label: 'Briefing du matin envoyé', severity: 'info' });
  }
}

/* ------------------------------------------------------------------ */
/*  Résumé quotidien (notifications push + in-app)                     */
/*  À l’heure choisie (dailyReportHour), un récapitulatif de la       */
/*  journée est publié : ventes, encaissements, ruptures, paiements    */
/*  en ligne, lots à retirer. Un seul envoi par jour.                  */
/* ------------------------------------------------------------------ */
const DAILY_REPORT_KEY = 'lastDailyReportDay';

async function sendDailyReportIfDue() {
  const db = getDb();
  const s = db.settings;
  if (!s.dailyReportEnabled) return;
  const raw = s.dailyReportHour;
  const [hh, mm] = (typeof raw === 'number' ? `${raw}:00` : String(raw || '20:00'))
    .split(':').map((x) => Number(x) || 0);
  const now = new Date();
  const due = now.getHours() * 60 + now.getMinutes();
  const day = now.toISOString().slice(0, 10);
  db.meta = db.meta || {};
  if (db.meta[DAILY_REPORT_KEY] === day) return;
  if (due < hh * 60 + (mm || 0)) return;
  db.meta[DAILY_REPORT_KEY] = day;
  const cur = s.currency || 'FCFA';
  const todaySales = (db.sales || []).filter((x) => sameDay(x.createdAt, now) && !x.cancelled);
  const revenue = Math.round(todaySales.reduce((sum, x) => sum + Number(x.total || 0), 0));
  const cash = Math.round(todaySales.reduce((sum, x) => sum + Number(x.paid || 0), 0));
  const online = (db.paymentOrders || []).filter((o) => o.paidAt && sameDay(o.paidAt, now) && o.status === 'paid');
  const onlineTotal = Math.round(online.reduce((sum, o) => sum + Number(o.total || 0), 0));
  const low = (db.products || []).filter((p) => p.active !== false && p.kind !== 'service' && stockState(p) !== 'ok');
  const out = low.filter((p) => stockState(p) === 'out').length;
  const pending = db.paymentOrders || [];
  const expiring = (db.lots || []).filter((l) => l.expiresAt && l.status !== 'disposed' && Number(l.remainingQty ?? l.qty ?? 0) > 0
    && (new Date(`${l.expiresAt}T23:59:59`).getTime() - now.getTime()) / 86400000 <= Number(s.expiryAlertDays ?? 7));
  const top = [...todaySales].sort((a, b) => Number(b.total || 0) - Number(a.total || 0))[0];
  const lines = [
    `Ventes du jour : ${revenue.toLocaleString('fr-FR')} ${cur} (${todaySales.length} ticket(s))`,
    cash ? `Encaissé : ${cash.toLocaleString('fr-FR')} ${cur}` : '',
    onlineTotal ? `Paiements en ligne : ${onlineTotal.toLocaleString('fr-FR')} ${cur} (${online.length})` : '',
    top ? `Meilleure vente : ${top.number} · ${Math.round(Number(top.total || 0)).toLocaleString('fr-FR')} ${cur}` : 'Aucune vente enregistrée aujourd’hui.',
    low.length ? `Stock : ${out} rupture(s), ${low.length - out} produit(s) sous le seuil` : 'Stock : aucun produit sous le seuil',
    expiring.length ? `Lots à retirer : ${expiring.length} lot(s) périmé(s) ou proches de l’expiration` : '',
    pending.filter((o) => o.status === 'pending').length ? `Paiements en ligne en attente : ${pending.filter((o) => o.status === 'pending').length}` : '',
  ].filter(Boolean);
  const message = lines.join('\n');
  const notification = notify({
    type: 'daily_summary',
    title: `Résumé du ${now.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`,
    message,
    actor: 'Résumé quotidien',
    severity: low.length || expiring.length ? 'warning' : 'info',
    meta: { revenue, sales: todaySales.length, onlineTotal, low: low.length, expiring: expiring.length },
  });
  try { await dispatchPush(notification); } catch { /* jamais bloquant */ }
  audit({ action: 'daily_summary', actor: null, label: `Résumé quotidien envoyé (${revenue.toLocaleString('fr-FR')} ${cur})`, severity: 'info' });
  save();
}

function startBriefingScheduler() {
  const tick = () => {
    sendDailyBriefingIfDue().catch((e) => console.error('Briefing :', e.message));
    sendDailyReportIfDue().catch((e) => console.error('Résumé quotidien :', e.message));
    try { expirePendingOrders(); } catch (e) { console.error('Expiration paiements :', e.message); }
    try { checkExpiringLots(); } catch (e) { console.error('Péremption des lots :', e.message); }
    try { runSubscriptionCheck(); } catch (e) { console.error('Abonnement :', e.message); }
    runDailyReconcile().catch((e) => console.error('Rapprochement :', e.message));
  };
  setTimeout(tick, 20 * 1000);
  setInterval(tick, 10 * 60 * 1000).unref?.();
}

/* ------------------------------------------------------------------ */
/*  Entretien automatique : sauvegardes, sessions, ménage du journal   */
/* ------------------------------------------------------------------ */
async function securityHousekeeping() {
  const db = getDb();
  const s = db.settings;
  const now = Date.now();

  // a) purge des sessions expirées (et révocation des jetons orphelins)
  db.sessions = (db.sessions || []).filter((x) => {
    if (x.revokedAt) return now - new Date(x.revokedAt).getTime() < 7 * 86400000;
    return !x.expiresAt || new Date(x.expiresAt).getTime() > now - 86400000;
  });

  // b) purge des déverrouillages périmés
  db.grants = (db.grants || []).filter((g) => new Date(g.expiresAt).getTime() > now - 86400000);

  // c) sauvegarde automatique
  const hours = Number(s.autoBackupHours || 0);
  if (hours > 0) {
    const last = s.lastBackupAt ? new Date(s.lastBackupAt).getTime() : 0;
    if (!last || now - last > hours * 3600000) {
      try {
        await backupNow('auto');
        s.lastBackupAt = nowISO();
        audit({ action: 'backup_create', actor: null, label: 'Sauvegarde automatique' });
      } catch (e) {
        console.error('Sauvegarde automatique :', e.message);
      }
    }
  }

  // d) rappel de sauvegarde après 7 jours
  const last = s.lastBackupAt ? new Date(s.lastBackupAt).getTime() : 0;
  if (last && now - last > 7 * 86400000 && !s.backupReminderSent) {
    s.backupReminderSent = nowISO();
    notify({
      type: 'info',
      title: 'Sauvegarde à faire',
      message: 'Aucune sauvegarde depuis plus de 7 jours. Paramètres → Sauvegardes.',
      severity: 'warning',
      actor: 'Sécurité',
    });
  }
  if (last && now - last < 7 * 86400000) s.backupReminderSent = '';

  save();
}

function startHousekeeping() {
  const tick = () => {
    securityHousekeeping().catch((e) => console.error('Entretien :', e.message));
  };
  setTimeout(tick, 15 * 1000);
  setInterval(tick, 30 * 60 * 1000).unref?.();
}

export async function runCloudflareScheduledTasks() {
  try {
    await sendDailyBriefingIfDue();
  } catch (e) {
    console.error('Briefing planifié :', e.message);
  }
  try { await sendDailyReportIfDue(); } catch (e) { console.error('Résumé quotidien planifié :', e.message); }
  try { expirePendingOrders(); } catch (e) { console.error('Expiration paiements :', e.message); }
  try { checkExpiringLots(); } catch (e) { console.error('Péremption des lots :', e.message); }
  try { runSubscriptionCheck(); } catch (e) { console.error('Abonnement planifié :', e.message); }
  try { await runDailyReconcile(); } catch (e) { console.error('Rapprochement planifié :', e.message); }
  await securityHousekeeping();
}

/* Nouveaux réglages / tables du pack commerce */


/* Nettoyage de sécurité au démarrage (anciennes entrées de journal) */
function cleanupAudit() {
  try {
    const cleaned = scrubAudit();
    if (cleaned) console.log(`   Journal : ${cleaned} entrée(s) nettoyée(s) (secrets retirés)`);
  } catch (e) {
    console.error('Nettoyage du journal :', e.message);
  }
}
if (storageMode() !== 'supabase') cleanupAudit();

/* ------------------------------------------------------------------ */
/*  Robustesse : le serveur ne doit jamais s'arrêter sur une erreur    */
/* ------------------------------------------------------------------ */
process.on('unhandledRejection', (err) => {
  console.error('Promesse rejetée (ignorée) :', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('Exception non capturée (serveur maintenu) :', err?.stack || err);
  try {
    audit({
      action: 'server_error',
      actor: null,
      label: 'Erreur interne interceptée',
      reason: String(err?.message || err).slice(0, 200),
      severity: 'warning',
    });
  } catch { /* la journalisation ne doit pas faire tomber le serveur */ }
});

let serverStartPromise = null;

export function startCloudflareServer() {
  if (!serverStartPromise) {
    serverStartPromise = new Promise((resolve, reject) => {
      const server = app.listen(PORT, HOST, () => {
        console.log('✅ GestiStock démarré dans le Durable Object Cloudflare');
        resolve(server);
      });
      server.once('error', reject);
    });
  }
  return serverStartPromise;
}

async function startLocalServer() {
  try {
    await initializeStore();
    if (storageMode() === 'supabase') cleanupAudit();
    await persistStore();
    app.listen(PORT, HOST, () => {
      console.log(`✅ GestiStock en ligne sur http://${HOST}:${PORT}`);
      console.log(`   Données : ${dataDir()}`);
      startBriefingScheduler();
      startHousekeeping();
    });
  } catch (error) {
    console.error('Démarrage GestiStock refusé :', error.message);
    process.exitCode = 1;
  }
}

if (process.env.GESTISTOCK_RUNTIME !== 'cloudflare') startLocalServer();

/* ------------------------------------------------------------------ */
/*  Reçu public : page HTML autonome (aucun script, aucune donnée      */
/*  sensible), partageable par WhatsApp ou imprimable.                 */
/* ------------------------------------------------------------------ */
function receiptPage(sale, db, message = '') {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
  const money = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR')} ${esc(db.settings.currency || 'FCFA')}`;
  const s = db.settings;
  if (!sale) {
    return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Reçu</title><body style="font-family:system-ui;padding:40px;text-align:center;color:#334155">
      <h2>Reçu</h2><p>${esc(message)}</p></body></html>`;
  }
  /* Détail complet : HT, TVA avec taux figé à la vente, réduction fidélité
     éventuelle — HT + TVA − fidélité = Total. */
  const r2p = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const taxRateSnapP = Number(sale.taxRate ?? s.taxRate ?? 0);
  const htBaseP = Math.max(0, r2p(sale.subtotal) - r2p(sale.discount || 0));
  const loyaltyAdjP = r2p(htBaseP + r2p(sale.tax || 0) - r2p(sale.total));
  const legalIdsP = [
    s.companyTaxId ? `IFU/NIF : ${esc(s.companyTaxId)}` : '',
    s.companyRccm ? `RCCM : ${esc(s.companyRccm)}` : '',
    s.vatNumber ? `N° TVA : ${esc(s.vatNumber)}` : '',
  ].filter(Boolean);
  const rows = (sale.items || []).map((it) => `
    <tr><td>${esc(it.name)}${it.promoLabel ? ` <span class="promo">promo</span>` : ''}${Number(it.saved) > 0 ? `<br/><span class="muted">Promotion : −${money(it.saved)}</span>` : ''}</td>
    <td class="c">${esc(it.qty)}</td><td class="r">${money(it.price)}</td><td class="r">${money(it.lineTotal)}</td></tr>`).join('');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(s.businessName)} — ${esc(sale.number)}</title>
  <style>
    :root{color-scheme:light}
    body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:18px;background:#f1f5f9;color:#0f172a}
    .card{max-width:420px;margin:0 auto;background:#fff;border-radius:16px;padding:22px;box-shadow:0 10px 30px rgba(15,23,42,.08)}
    h1{font-size:18px;margin:0 0 2px} .muted{color:#64748b;font-size:13px;margin:0}
    table{width:100%;border-collapse:collapse;margin:14px 0;font-size:14px}
    td,th{padding:7px 0;border-bottom:1px dashed #e2e8f0;vertical-align:top}
    th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#64748b}
    .c{text-align:center;width:44px} .r{text-align:right;white-space:nowrap}
    .tot{display:flex;justify-content:space-between;padding:4px 0;font-size:14px}
    .tot.big{font-size:19px;font-weight:700;border-top:2px solid #0f172a;margin-top:8px;padding-top:10px}
    .promo{background:#dcfce7;color:#166534;font-size:10px;padding:1px 5px;border-radius:6px;text-transform:uppercase}
    .badge{display:inline-block;padding:3px 9px;border-radius:999px;background:#e0f2fe;color:#075985;font-size:12px;font-weight:600}
    .cta{margin-top:16px;display:block;text-align:center;background:#0f766e;color:#fff;text-decoration:none;padding:12px;border-radius:10px;font-weight:600}
    @media print{body{background:#fff;padding:0}.card{box-shadow:none}.cta{display:none}}
  </style></head><body><div class="card">
    <h1>${esc(s.businessName)}</h1>
    <p class="muted">${esc(s.address || '')}${s.phone ? ` · ${esc(s.phone)}` : ''}</p>
    ${legalIdsP.length ? `<p class="muted">${legalIdsP.join(' · ')}</p>` : ''}
    <p style="margin:14px 0 0"><strong>${esc(sale.number)}</strong> ·
      <span class="badge">${esc(sale.paymentMethod || 'espèces')}</span></p>
    <p class="muted">${new Date(sale.createdAt).toLocaleString('fr-FR')} · Vendeur : ${esc(sale.cashierName || '')}</p>
    ${sale.clientName ? `<p class="muted">Client : ${esc(sale.clientName)}${sale.clientPhone ? ` · Tél : ${esc(sale.clientPhone)}` : ''}</p>` : ''}
    <table><thead><tr><th>Article</th><th class="c">Qté</th><th class="r">Prix unit.</th><th class="r">Montant</th></tr></thead>
      <tbody>${rows}</tbody></table>
    <div class="tot"><span>Sous-total</span><span>${money(sale.subtotal)}</span></div>
    ${sale.discount ? `<div class="tot"><span>Remise</span><span>-${money(sale.discount)}</span></div>` : ''}
    <div class="tot"><span>Total HT</span><span><strong>${money(htBaseP)}</strong></span></div>
    ${sale.tax ? `<div class="tot"><span>TVA${taxRateSnapP ? ` (${taxRateSnapP} %)` : ''}</span><span>${money(sale.tax)}</span></div>` : ''}
    ${loyaltyAdjP > 0 ? `<div class="tot"><span>Réduction fidélité</span><span>-${money(loyaltyAdjP)}</span></div>` : ''}
    <div class="tot big"><span>Total</span><span>${money(sale.total)}</span></div>
    <div class="tot"><span>Total payé</span><span>${money(sale.paid)}</span></div>
    ${Number(sale.savedByPromo) > 0 ? `<p class="muted" style="margin-top:8px">Économies promotions : ${money(sale.savedByPromo)} (déjà déduites des prix)</p>` : ''}
    ${Number(sale.paid) < Number(sale.total) ? `<p class="muted" style="color:#b91c1c">Reste à payer : ${money(Number(sale.total) - Number(sale.paid))}</p>` : ''}
    ${sale.cancelled ? '<p class="badge" style="background:#fee2e2;color:#991b1b">Vente annulée</p>' : ''}
    ${sale.loyalty ? `<p class="muted" style="margin-top:12px">Fidélité : +${esc(sale.loyalty.earned)} point(s) · solde ${esc(sale.loyalty.balance)} (${esc(sale.loyalty.tier?.label || '')})</p>` : ''}
    <p class="muted" style="margin-top:14px;text-align:center">${esc(s.receiptFooter || '')}</p>
    <a class="cta" href="javascript:window.print()">Imprimer / Enregistrer en PDF</a>
  </div></body></html>`;
}
