import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  createBackup as createD1Backup,
  listBackups as listD1Backups,
  loadBackup as loadD1Backup,
  saveState as saveD1State,
} from '../cloudflare/persistence.js';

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
    sessionHours: 12,            // durée de vie d'une session (heures)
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
    // Divers
    theme: 'light',
    receiptPrefix: 'VT',
    createdAt: nowISO(),
  };
}

export function bindTenantId(meta = {}, configured = process.env.GESTISTOCK_TENANT_ID) {
  const expected = String(configured || '').trim();
  const requireTenant = String(process.env.GESTISTOCK_REQUIRE_TENANT_ID || '').toLowerCase() === 'true';
  if (!expected) {
    if (requireTenant) {
      const error = new Error('GESTISTOCK_TENANT_ID doit être défini pour cette instance.');
      error.code = 'TENANT_ID_REQUIRED';
      throw error;
    }
    return meta;
  }
  if (!/^[A-Za-z0-9_-]{3,100}$/.test(expected)) {
    const error = new Error('GESTISTOCK_TENANT_ID doit contenir entre 3 et 100 caractères alphanumériques.');
    error.code = 'TENANT_ID_INVALID';
    throw error;
  }
  const existing = String(meta.tenantId || '').trim();
  if (existing && existing !== expected) {
    const error = new Error('Le disque de données est associé à une autre entreprise. Démarrage refusé.');
    error.code = 'TENANT_MISMATCH';
    throw error;
  }
  return { ...meta, tenantId: expected };
}

export function defaultDb() {
  return {
    meta: {
      version: 2,
      schema: 2,
      secret: crypto.randomBytes(32).toString('hex'),
      tenantId: String(process.env.GESTISTOCK_TENANT_ID || '').trim(),
      createdAt: nowISO(),
    },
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
    cashSessions: [], // sessions de caisse (ouverture / clôture / écart)
    stockCounts: [],  // inventaires physiques
    promotions: [],   // remises automatiques
    transfers: [],    // transferts de stock entre boutiques
    supportTickets: [], // demandes d’aide centralisées (aucune donnée métier jointe)
    supportTenants: [], // installations clientes autorisées au centre de support
    expenses: [],     // dépenses (créées ici pour éviter tout doublon)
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

const ARRAY_COLLECTIONS = [
  'users', 'stores', 'categories', 'products', 'movements', 'sales', 'purchases',
  'suppliers', 'clients', 'expenses', 'notifications', 'audit', 'sessions', 'grants',
  'cashSessions', 'stockCounts', 'promotions', 'transfers', 'supportTickets', 'supportTenants',
];

function ensureDirs() {
  if (cloudflareRuntime()) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function normalizeDatabase(source) {
  const defaults = defaultDb();
  const input = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  db = { ...defaults, ...input };
  db.meta = bindTenantId({ ...defaults.meta, ...(input.meta || {}) });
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
  if (!Array.isArray(db2.stores)) db2.stores = [];

  if (db2.stores.length === 0) {
    const firstStore = {
      id: 'str_principale',
      name: db2.settings?.businessName || 'Ma boutique',
      address: db2.settings?.address || '',
      phone: db2.settings?.phone || '',
      manager: db2.settings?.ownerName || '',
      active: true,
      createdAt: db2.meta.createdAt || nowISO(),
    };
    db2.stores.push(firstStore);
  }
  const mainId = db2.stores[0].id;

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

  ensureDirs();
  if (!fs.existsSync(DB_FILE)) {
    db = defaultDb();
    db.meta = bindTenantId(db.meta);
    return db;
  }

  try {
    return normalizeDatabase(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } catch (err) {
    if (['TENANT_ID_REQUIRED', 'TENANT_ID_INVALID', 'TENANT_MISMATCH'].includes(err.code)) throw err;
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

export function save({ immediate = false } = {}) {
  if (!db) return;
  if (cloudflareRuntime()) {
    cloudflareDirty = true;
    if (immediate) return persistStore();
    return cloudflareRuntime().schedulePersist?.();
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
  return cloudflareRuntime() ? 'Cloudflare D1' : DATA_DIR;
}

load();

/* Aide : recherche générique */
export function find(collection, id) {
  return (getDb()[collection] || []).find((x) => x.id === id);
}

/* Les écritures disque sont groupées pour rester rapides sur mobile. */
export const dbFile = DB_FILE;
