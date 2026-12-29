import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ACTIVITY, normalizeActivity } from '../public/js/activities.js';
import {
  createBackup as createD1Backup,
  listBackups as listD1Backups,
  loadBackup as loadD1Backup,
  saveState as saveD1State,
} from '../cloudflare/persistence.js';
import { createSupabaseClient, supabaseConfig, supabaseRequested } from './supabase.js';
import { relationalRequested, scheduleRelationalMirror, flushRelationalMirror, relationalStatus } from './supabase-relational.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.GESTISTOCK_DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

const cloudflareRuntime = () => {
  const runtime = globalThis.__GESTISTOCK_CLOUDFLARE_RUNTIME;
  return runtime?.mode === 'cloudflare' ? runtime : null;
};

export const uid = (prefix = '') =>
  prefix + crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, '');

export const nowISO = () => new Date().toISOString();

/* ------------------------------------------------------------------ */
/*  Valeurs par défaut                                                 */
/* ------------------------------------------------------------------ */
export function defaultSettings() {
  return {
    businessName: 'Ma Boutique',
    activity: DEFAULT_ACTIVITY,
    ownerName: 'Propriétaire',
    address: 'Abidjan, Côte d’Ivoire',
    phone: '',
    currency: 'FCFA',
    receiptFooter: 'Merci de votre visite !',
    // Alertes
    lowStockAlerts: true,
    defaultAlertThreshold: 5,
    notifyOnEverySale: true,
    notifyOnCredit: true,
    notifyOnExpense: true,
    notifyOnLogin: false,
    largeSaleThreshold: 25000, // alerte "grosse vente"
    dailyReportEnabled: false,
    dailyReportHour: 20,
    // Alertes hors de l'application
    ownerPhone: '',            // numéro du propriétaire (saisi à l'installation)
    ownerPhoneCountry: 'CI',
    alertsChannel: 'app',      // app | whatsapp | sms | both
    smsProvider: 'simule',     // simule | twilio | autre webhook
    twilioSid: '',
    twilioToken: '',
    twilioFrom: '',
    smsWebhookUrl: '',
    alertMinAmount: 0,         // n'alerter hors app qu'au-delà de ce montant (0 = tout)
    alertQuietStart: 0,        // heures calmes (22 = 22h)
    alertQuietEnd: 0,
    // API WhatsApp Business (Cloud API — Meta)
    waProvider: 'link',        // link (wa.me) | cloud (envoi automatique)
    waPhoneNumberId: '',       // "Phone number ID" du tableau de bord Meta
    waToken: '',               // jeton permanent d'accès
    waVerifyToken: '',         // mot choisi pour vérifier le webhook
    waAppSecret: '',           // optionnel : vérification de signature
    waApiVersion: 'v20.0',
    waTemplateName: '',        // modèle approuvé (hors fenêtre 24 h)
    waTemplateLang: 'fr',
    waUseTemplate: false,
    waSendPhoto: true,         // envoyer la photo de l'article
    alertIncludeHour: true,
    // Impression thermique
    thermalEnabled: false,
    thermalWidth: '58',        // 58 | 80 mm
    thermalCopies: 1,
    autoPrintThermal: false,
    printQrReceipt: true,
    // Caisse
    allowNegativeStock: false,
    requirePinForCancel: true,
    requirePinForDiscount: false,
    maxDiscountPercent: 20,
    taxRate: 0,
    autoPrintReceipt: false,
    // Moteur IA (prévisions, réappro, anomalies, assistant)
    aiEnabled: true,
    aiProvider: 'local',        // local (hors ligne) | openai (optionnel)
    aiApiKey: '',
    aiModel: 'gpt-4o-mini',
    aiBaseUrl: 'https://api.openai.com/v1',
    aiCoverageDays: 14,         // couverture visée pour le réapprovisionnement
    aiSafetyDays: 3,            // stock de sécurité (jours de vente)
    aiBriefingHour: '07:00',     // heure d'envoi du briefing (HH:MM)
    aiBriefingEnabled: true,     // briefing automatique du matin
    // Sécurité renforcée
    sessionHours: 168,           // inactivité avant déconnexion (heures) — session renouvelée à chaque utilisation
    maxLoginAttempts: 6,         // tentatives avant blocage
    lockoutMinutes: 15,          // durée du blocage
    ownerUnlockMinutes: 10,      // validité du déverrouillage propriétaire
    minPinLength: 4,             // longueur minimale d'un code
    passwordRequiredForOwner: true,
    twoFactorRequired: false,    // imposer la 2FA au propriétaire
    autoBackupHours: 0,          // sauvegarde automatique (0 = désactivée)
    httpsEnabled: false,         // renseigné automatiquement si HTTPS détecté
    lastBackupAt: '',
    // Verrouillage employé (seul le propriétaire corrige le logiciel)
    employeeLock: true,
    requirePinForStockAdjust: true,
    requirePinForProductEdit: true,
    requirePinForExpense: true,
    maxExpenseEmployee: 5000,
    requirePinForReprint: false,
    // Paiements en ligne (checkout hébergé : Stripe, Mollie, Paystack ou démonstration)
    onlinePaymentsEnabled: false,
    demoPaymentsEnabled: false,   // paiements SIMULÉS (démo) : test uniquement, JAMAIS en production
    paymentProvider: 'auto',      // auto | stripe | mollie | paystack | demo
    paymentCountry: '',           // code ISO à 2 lettres (vide = pays du numéro propriétaire)
    paymentAutoExpireMinutes: 30, // durée de réservation du stock
    paymentReserveStock: true,    // bloquer le stock dès la demande de paiement
    paymentPublicBaseUrl: '',     // URL publique utilisée dans les liens de retour (sinon PUBLIC_URL)
    stripeSecretKey: '',
    stripeWebhookSecret: '',
    mollieApiKey: '',
    paystackSecretKey: '',
    // Abonnement GestiStock (offres mensuelle et annuelle)
    subscriptionEnabled: true,      // true = péage : payer l'abonnement avant d'ouvrir les menus
    subscriptionGraceDays: 3,       // délai de grâce après l'échéance
    subscriptionReminderDays: 7,    // premier rappel avant l'échéance (jours)
    subscriptionMonthlyPrice: 5000, // prix de l'offre mensuelle (30 jours)
    subscriptionAnnualPrice: 50000, // prix de l'offre annuelle (365 jours)
    // Notifications push PWA & résumé quotidien
    pushEnabled: true,
    expiryAlertDays: 7,           // alerte de péremption des lots (jours avant)
    requirePinForReturn: true,    // retour marchandise validé par le propriétaire
    // Divers
    theme: 'light',
    receiptPrefix: 'VT',
    createdAt: nowISO(),
  };
}

export function defaultDb() {
  return {
    meta: { version: 2, schema: 2, secret: crypto.randomBytes(32).toString('hex'), createdAt: nowISO() },
    stores: [],
    settings: defaultSettings(),
    users: [],
    categories: [],
    products: [],
    movements: [],
    sales: [],
    purchases: [],
    suppliers: [],
    clients: [],
    notifications: [],
    audit: [],
    sessions: [],     // appareils connectés (révocables)
    grants: [],       // déverrouillages propriétaire temporaires
    supportInvites: [], // invitations développeur à usage unique (hachage uniquement)
    cashSessions: [], // sessions de caisse (ouverture / clôture / écart)
    stockCounts: [],  // inventaires physiques
    promotions: [],   // remises automatiques
    transfers: [],    // transferts de stock entre boutiques
    expenses: [],     // dépenses (créées ici pour éviter tout doublon)
    pressingOrders: [], // commandes de linge, isolées par boutique
    paymentOrders: [], // demandes de paiement en ligne (commandes distinctes des ventes)
    paymentEvents: [], // webhooks reçus (déduplication idempotente)
    pushSubscriptions: [], // appareils abonnés aux notifications push PWA
    replenishments: [], // demandes de réassort inter-boutiques
    lots: [],          // lots de marchandises (traçabilité et péremption)
    returns: [],       // retours et échanges
    subscription: null, // abonnement de l'instance (essai, échéance, offre en cours)
  };
}

/* ------------------------------------------------------------------ */
/*  Persistance                                                        */
/* ------------------------------------------------------------------ */
let db = null;
let writeTimer = null;
let writing = false;
let cloudflareDirty = false;
let cloudflareWritePromise = null;
let supabaseClient = null;
let supabaseReady = false;
let supabaseInitPromise = null;
let supabaseDirty = false;
let supabaseWritePromise = null;
let supabaseRevision = 0;
let supabaseRetryTimer = null;
let supabaseLastError = null;

const ARRAY_COLLECTIONS = [
  'users', 'stores', 'categories', 'products', 'movements', 'sales', 'purchases',
  'suppliers', 'clients', 'expenses', 'notifications', 'audit', 'sessions', 'grants',
  'supportInvites', 'cashSessions', 'stockCounts', 'promotions', 'transfers', 'pressingOrders',
  'paymentOrders', 'paymentEvents', 'pushSubscriptions', 'replenishments', 'lots', 'returns',
];

function supabaseRuntime() {
  if (cloudflareRuntime() || !supabaseRequested()) return null;
  if (!supabaseClient) supabaseClient = createSupabaseClient(supabaseConfig());
  return supabaseClient;
}

export function storageMode() {
  if (cloudflareRuntime()) return 'cloudflare';
  return supabaseRequested() ? 'supabase' : 'file';
}

export function storageHealthy() {
  return storageMode() !== 'supabase' || (supabaseReady && !supabaseLastError);
}

/* Miroir relationnel PostgreSQL (schéma gestistock) : vecteur d’écriture
   complémentaire du document JSON, programmé après chaque sauvegarde. */
export function relationalMirrorStatus() {
  return { ...relationalStatus(), storage: storageMode(), supported: storageMode() === 'supabase' || relationalRequested() };
}
export { flushRelationalMirror, relationalRequested };

/* Synchronisation immédiate du miroir (appelée par /api/health et le support). */
export async function mirrorNow(db = null) {
  if (!relationalRequested()) return null;
  await initializeStore();
  return flushRelationalMirror(db || getDb());
}

function sameDocument(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameDocument(a[key], b[key]));
}

function existingLocalState() {
  if (String(process.env.GESTISTOCK_SUPABASE_IMPORT || '').trim() === '0') return null;
  if (!fs.existsSync(DB_FILE)) return null;
  let value;
  try { value = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { throw new Error('Fichier local GestiStock illisible; import Supabase refusé.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Fichier local GestiStock invalide; import Supabase refusé.');
  return value;
}

function ensureDirs() {
  if (cloudflareRuntime() || supabaseRequested()) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function normalizeDatabase(source) {
  const defaults = defaultDb();
  const input = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  db = { ...defaults, ...input };
  db.meta = { ...defaults.meta, ...(input.meta || {}) };
  db.settings = { ...defaultSettings(), ...(input.settings || {}) };
  for (const key of ARRAY_COLLECTIONS) {
    if (!Array.isArray(db[key])) db[key] = [];
  }
  migrate(db);
  return db;
}

/* Migration douce : mono-boutique -> multi-boutiques */
export function migrate(database) {
  const db2 = database;
  db2.meta = db2.meta || {};
  db2.settings = db2.settings || {};
  db2.settings.activity = normalizeActivity(db2.settings.activity);
  /* Abonnement : l’essai gratuit par défaut n’existe plus — l’abonnement se
     paie avant l’accès, et seule une période d’essai accordée par le
     concepteur (code signé) ouvre l’application sans paiement. Le réglage
     propriétaire subscriptionTrialDays est retiré une fois pour toutes. */
  if (Number(db2.meta.subscriptionPaywall || 0) < 3) {
    delete db2.settings.subscriptionTrialDays;
    db2.meta.subscriptionPaywall = 3;
  }
  /* Sessions coulissantes : l’ancien délai fixe de 12 h (défaut d’usine)
     renvoyait tout le monde à la connexion chaque jour. On passe au nouveau
     défaut (7 jours d’inactivité, renouvelés à chaque utilisation) et on
     prolonge les sessions ouvertes pour qu’aucune reconnexion ne soit
     exigée par cette migration. Une fois seulement. */
  if (Number(db2.meta.sessionSliding || 0) < 1) {
    if (Number(db2.settings.sessionHours || 0) === 12) db2.settings.sessionHours = 168;
    const lifeMs = Number(db2.settings.sessionHours || 168) * 3600000;
    for (const sess of db2.sessions || []) {
      if (!sess || sess.revokedAt) continue;
      const base = new Date(sess.lastSeenAt || sess.createdAt || Date.now()).getTime();
      const extended = new Date(base + lifeMs).getTime();
      const current = new Date(sess.expiresAt || 0).getTime();
      if (Number.isFinite(extended) && extended > current) sess.expiresAt = new Date(extended).toISOString();
    }
    db2.meta.sessionSliding = 1;
  }
  if (!Array.isArray(db2.stores)) db2.stores = [];

  if (db2.stores.length === 0) {
    const firstStore = {
      id: 'str_principale',
      name: db2.settings?.businessName || 'Ma boutique',
      address: db2.settings?.address || '',
      phone: db2.settings?.phone || '',
      manager: db2.settings?.ownerName || '',
      activity: db2.settings.activity,
      active: true,
      createdAt: db2.meta.createdAt || nowISO(),
    };
    db2.stores.push(firstStore);
  }
  const mainId = db2.stores[0].id;
  for (const store of db2.stores) {
    if (!store.activity) store.activity = db2.settings.activity;
    else store.activity = normalizeActivity(store.activity, db2.settings.activity);
  }

  // Rattache les données existantes à la boutique principale
  for (const key of ['products', 'sales', 'purchases', 'movements', 'expenses', 'clients', 'notifications']) {
    for (const row of db2[key] || []) {
      if (!row.storeId) row.storeId = mainId;
    }
  }
  for (const user of db2.users || []) {
    if (!Array.isArray(user.storeIds) || user.storeIds.length === 0) {
      user.storeIds = db2.stores.map((st) => st.id);
    }
  }
  db2.meta.schema = 2;
  return db2;
}

export function load() {
  const runtime = cloudflareRuntime();
  if (runtime) {
    if (runtime.initialState == null) {
      cloudflareDirty = true;
      return normalizeDatabase(defaultDb());
    }
    try {
      return normalizeDatabase(JSON.parse(String(runtime.initialState)));
    } catch (err) {
      // En cloud, ne jamais réinitialiser silencieusement une base illisible.
      throw new Error(`État GestiStock D1 illisible; initialisation refusée : ${err.message}`);
    }
  }

  if (supabaseRequested()) {
    if (!db) db = defaultDb();
    return db;
  }

  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    db = defaultDb();
    return db;
  }

  try {
    return normalizeDatabase(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch (err) {
    console.error('⚠️  Base illisible, sauvegarde puis réinitialisation :', err.message);
    try {
      fs.copyFileSync(DB_FILE, `${DB_FILE}.corrupt-${Date.now()}`);
    } catch { /* ignore */ }
    db = defaultDb();
    return db;
  }
}

export function getDb() {
  if (!db) load();
  return db;
}

export function initializeStore() {
  if (cloudflareRuntime() || !supabaseRequested()) return Promise.resolve(getDb());
  if (supabaseReady) return Promise.resolve(db);
  if (!supabaseInitPromise) {
    supabaseInitPromise = (async () => {
      const client = supabaseRuntime();
      const remote = await client.loadState();
      if (remote) {
        normalizeDatabase(remote.document);
        supabaseRevision = remote.revision;
      } else {
        const local = existingLocalState();
        if (local) {
          normalizeDatabase(local);
          supabaseDirty = true;
        } else if (!db) db = defaultDb();
        supabaseRevision = 0;
      }
      supabaseReady = true;
      supabaseLastError = null;
      if (supabaseDirty) await persistStore();
      return db;
    })().catch((error) => {
      supabaseReady = false;
      supabaseLastError = error;
      supabaseInitPromise = null;
      throw error;
    });
  }
  return supabaseInitPromise;
}

function scheduleSupabaseRetry() {
  if (supabaseRetryTimer) return;
  supabaseRetryTimer = setTimeout(() => {
    supabaseRetryTimer = null;
    persistStore().catch((error) => console.error('Supabase :', error.message));
  }, 5000);
  supabaseRetryTimer.unref?.();
}

export function save({ immediate = false } = {}) {
  if (!db) return;
  if (cloudflareRuntime()) {
    cloudflareDirty = true;
    if (immediate) return persistStore();
    return cloudflareRuntime().schedulePersist?.();
  }
  if (supabaseRequested()) {
    supabaseDirty = true;
    if (immediate) {
      const task = persistStore();
      task.catch(() => {}); // Les appelants historiques ne sont pas tous asynchrones.
      return task;
    }
    if (writeTimer) return;
    writeTimer = setTimeout(() => {
      writeTimer = null;
      persistStore().catch((error) => console.error('Supabase :', error.message));
    }, 120);
    return;
  }
  if (immediate) {
    flush();
    return;
  }
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    flush();
  }, 120);
}

export async function persistStore() {
  const runtime = cloudflareRuntime();
  if (!runtime && supabaseRequested()) {
    await initializeStore();
    if (!db || !supabaseDirty) {
      if (supabaseWritePromise) await supabaseWritePromise;
      return;
    }
    if (supabaseWritePromise) {
      await supabaseWritePromise;
      if (supabaseDirty) return persistStore();
      return;
    }
    supabaseWritePromise = (async () => {
      while (supabaseDirty) {
        const snapshot = JSON.stringify(db);
        supabaseDirty = false;
        try {
          const result = await supabaseRuntime().saveState(snapshot, supabaseRevision);
          supabaseRevision = result.revision;
          supabaseLastError = null;
          if (supabaseRetryTimer) { clearTimeout(supabaseRetryTimer); supabaseRetryTimer = null; }
          /* Miroir relationnel : programmé (groupé) après l’écriture confirmée du document. */
          scheduleRelationalMirror(db);
        } catch (error) {
          if (error.code === 'GS_SUPABASE_CONFLICT') {
            // Une réponse réseau perdue peut suivre une écriture déjà confirmée par PostgreSQL.
            try {
              const remote = await supabaseRuntime().loadState();
              if (remote?.revision === supabaseRevision + 1 && sameDocument(remote.document, JSON.parse(snapshot))) {
                supabaseRevision = remote.revision;
                supabaseLastError = null;
                continue;
              }
            } catch { /* un conflit non vérifié ne doit jamais écraser les données distantes */ }
          }
          supabaseDirty = true;
          supabaseLastError = error;
          if (error.code !== 'GS_SUPABASE_CONFLICT') scheduleSupabaseRetry();
          throw error;
        }
      }
    })();
    try { await supabaseWritePromise; }
    finally { supabaseWritePromise = null; }
    return;
  }
  if (!runtime) {
    flush();
    return;
  }
  if (!db || !cloudflareDirty) {
    if (cloudflareWritePromise) await cloudflareWritePromise;
    return;
  }
  if (cloudflareWritePromise) {
    await cloudflareWritePromise;
    if (cloudflareDirty) return persistStore();
    return;
  }

  cloudflareWritePromise = (async () => {
    while (cloudflareDirty) {
      const snapshot = JSON.stringify(db);
      cloudflareDirty = false;
      try {
        await saveD1State(runtime.database, snapshot, nowISO());
      } catch (err) {
        cloudflareDirty = true;
        throw err;
      }
    }
  })();

  try {
    await cloudflareWritePromise;
  } finally {
    cloudflareWritePromise = null;
  }
  if (cloudflareDirty) await persistStore();
}

function flush() {
  if (!db) return;
  if (writing) return;
  writing = true;
  try {
    ensureDirs();
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  } catch (err) {
    console.error('Erreur de sauvegarde :', err.message);
  } finally {
    writing = false;
  }
}

export function backupNow(label = 'auto') {
  const runtime = cloudflareRuntime();
  if (runtime) {
    return (async () => {
      await persistStore();
      const safeLabel = String(label || 'auto').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 30) || 'auto';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = `db-${safeLabel}-${stamp}.json`;
      await createD1Backup(runtime.database, {
        file, label: safeLabel, json: JSON.stringify(getDb()), createdAt: nowISO(),
      });
      return file;
    })();
  }

  if (supabaseRequested()) {
    return (async () => {
      await initializeStore();
      await persistStore();
      const safeLabel = String(label || 'auto').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 30) || 'auto';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = `db-${safeLabel}-${stamp}-${uid().toLowerCase()}.json`;
      await supabaseRuntime().createBackup({ file, label: safeLabel, json: JSON.stringify(getDb()), createdAt: nowISO() });
      return file;
    })();
  }

  ensureDirs();
  flush();
  if (!fs.existsSync(DB_FILE)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(BACKUP_DIR, `db-${label}-${stamp}.json`);
  fs.copyFileSync(DB_FILE, file);
  return file;
}

export function listBackups() {
  const runtime = cloudflareRuntime();
  if (runtime) return listD1Backups(runtime.database);
  if (supabaseRequested()) return initializeStore().then(() => supabaseRuntime().listBackups());
  ensureDirs();
  return fs.readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { file: f, size: st.size, date: st.mtime.toISOString() };
    })
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 40);
}

export function restoreBackup(file) {
  const runtime = cloudflareRuntime();
  if (runtime) {
    return (async () => {
      const json = await loadD1Backup(runtime.database, file);
      if (json == null) {
        const err = new Error('Sauvegarde introuvable');
        err.status = 404;
        throw err;
      }
      let restored;
      try {
        restored = JSON.parse(json);
      } catch {
        throw new Error('Sauvegarde GestiStock illisible; restauration refusée.');
      }
      runtime.initialState = json;
      normalizeDatabase(restored);
      cloudflareDirty = true;
      await persistStore();
      return true;
    })();
  }

  if (supabaseRequested()) {
    return (async () => {
      await initializeStore();
      await persistStore();
      const backup = await supabaseRuntime().loadBackup(file);
      if (!backup) { const error = new Error('Sauvegarde introuvable'); error.status = 404; throw error; }
      let restored;
      try { restored = JSON.parse(backup.json); } catch { throw new Error('Sauvegarde GestiStock illisible; restauration refusée.'); }
      const previous = db;
      normalizeDatabase(restored);
      supabaseDirty = true;
      try { await persistStore(); } catch (error) {
        db = previous;
        supabaseDirty = false;
        if (supabaseRetryTimer) { clearTimeout(supabaseRetryTimer); supabaseRetryTimer = null; }
        throw error;
      }
      return true;
    })();
  }

  const safe = path.basename(String(file || ''));
  const full = path.join(BACKUP_DIR, safe);
  if (!safe.endsWith('.json') || !fs.existsSync(full)) {
    const err = new Error('Sauvegarde introuvable');
    err.status = 404;
    throw err;
  }
  fs.copyFileSync(full, DB_FILE);
  load();
  return true;
}

export function dataDir() {
  if (cloudflareRuntime()) return 'Cloudflare D1';
  if (supabaseRequested()) return `Supabase (instance: ${supabaseRuntime().instanceId})`;
  return DATA_DIR;
}

load();

/* Aide : recherche générique */
export function find(collection, id) {
  return (getDb()[collection] || []).find((x) => x.id === id);
}

/* Les écritures disque sont groupées pour rester rapides sur mobile. */
export const dbFile = DB_FILE;
