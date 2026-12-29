import crypto from 'node:crypto';
import { hashWorkerSecret, verifyWorkerSecret } from './worker-kdf.js';
import { getDb, uid, nowISO, save } from './store.js';
import { supportSessionActive } from './support.js';

const cloudflareRuntime = () => {
  const runtime = globalThis.__GESTISTOCK_CLOUDFLARE_RUNTIME;
  return runtime?.mode === 'cloudflare' ? runtime : null;
};

/* ------------------------------------------------------------------ */
/*  Mots de passe / PIN                                                */
/* ------------------------------------------------------------------ */
export function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPin(pin, stored) {
  if (!stored) return false;
  try {
    const [algo, salt, hash] = String(stored).split(':');
    if (algo !== 'scrypt') return false;
    const calc = crypto.scryptSync(String(pin), salt, 32).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(calc, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

export async function hashPinAsync(pin) {
  const runtime = cloudflareRuntime();
  if (!runtime) return hashPin(pin);
  return hashWorkerSecret(String(pin), runtime.authPepper, 'pin');
}

function verifyLegacyPinAsync(pin, stored) {
  try {
    const [algo, salt, hash, extra] = String(stored || '').split(':');
    if (algo !== 'scrypt' || !salt || !hash || extra !== undefined || !/^[0-9a-f]{64}$/i.test(hash)) {
      return Promise.resolve(false);
    }
    const expected = Buffer.from(hash, 'hex');
    return new Promise((resolve) => {
      crypto.scrypt(String(pin), salt, 32, (error, derived) => {
        if (error || !derived || derived.length !== expected.length) return resolve(false);
        try {
          resolve(crypto.timingSafeEqual(derived, expected));
        } catch {
          resolve(false);
        }
      });
    });
  } catch {
    return Promise.resolve(false);
  }
}

export async function verifyPinAsync(pin, stored) {
  if (!stored) return false;
  const runtime = cloudflareRuntime();
  if (!runtime) return verifyPin(pin, stored);
  if (String(stored).startsWith('pbkdf2-sha256-v1:')) {
    return verifyWorkerSecret(String(pin), stored, runtime.authPepper, 'pin');
  }
  // Compatibility for legacy data; reset/migrate these hashes before relying
  // on the Workers Free CPU limit in production.
  return verifyLegacyPinAsync(pin, stored);
}

/* Code d’accès employé : 6 chiffres aléatoires, jamais un code faible
   ou devinable (123456, 111111…). Généré côté serveur quand le
   propriétaire régénère le code d’un employé depuis l’écran Équipe. */
const WEAK_ACCESS_CODES = new Set([
  '123456', '654321', '12345', '1234', '1111', '0000', '2222', '3333',
  '4444', '5555', '6666', '7777', '8888', '9999', '112233', '121212', '123123',
]);

export function generateAccessCode() {
  let code = '';
  do {
    code = String(crypto.randomInt(100000, 1000000));
  } while (
    WEAK_ACCESS_CODES.has(code)
    || /^(\d)\1+$/.test(code)
    || [...code].every((d, i) => i === 0 || Number(d) === Number(code[i - 1]) + 1)
    || [...code].every((d, i) => i === 0 || Number(d) === Number(code[i - 1]) - 1)
  );
  return code;
}

/* ------------------------------------------------------------------ */
/*  Jetons signés (sans dépendance externe)                            */
/* ------------------------------------------------------------------ */
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const unb64 = (str) => JSON.parse(Buffer.from(str, 'base64url').toString('utf8'));

function sign(payload) {
  const secret = getDb().meta.secret || 'fallback';
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function issueToken(user, days = 30, extra = {}) {
  const expiresAt = extra.expiresAt ? new Date(extra.expiresAt).getTime() : Date.now() + days * 86400000;
  const payload = b64({
    sub: user.id,
    role: user.role,
    name: user.name,
    tv: Number(user.tokenVersion || 0),   // révocation globale des jetons
    sid: extra.sessionId || '',            // session suivie (appareils)
    exp: expiresAt,
    ...(extra.kind ? { kind: extra.kind } : {}),
    ...(extra.inviteId ? { inviteId: extra.inviteId } : {}),
  });
  return `${payload}.${sign(payload)}`;
}

export function readToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  try {
    const expected = sign(payload);
    if (sig.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const data = unb64(payload);
    if (!data.exp || data.exp < Date.now()) {
      /* Jeton de session suivie (appareil connecté) : l’expiration est
         portée par l’enregistrement de session côté serveur — renouvelée
         à chaque utilisation, révocable par appareil. L’ancien jeton reste
         donc acceptable tant que la session est active : revenir dans
         l’application reprend la session au lieu de reconnecter.
         Les jetons sans session et les jetons support gardent leur
         expiration intégrée. */
      if (!data.sid || data.kind) return null;
    }
    if (data.kind === 'support') {
      if (data.role !== 'developer' || !data.inviteId || !data.sid) return null;
      return supportSessionActive(data.inviteId, data.sid) ? data : null;
    }
    if (data.kind || data.role === 'developer') return null;
    // le jeton doit correspondre à la version de sécurité du compte
    const user = getDb().users.find((u) => u.id === data.sub);
    if (!user || user.active === false) return null;
    if (Number(data.tv || 0) !== Number(user.tokenVersion || 0)) return null;
    return data;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Permissions                                                        */
/* ------------------------------------------------------------------ */
export const ROLES = {
  owner: {
    label: 'Propriétaire',
    description: 'Accès complet : réglages, équipe et codes d’accès, comptabilité, marges et rapports',
    perms: ['*', 'stores.manage', 'settings.manage', 'users.manage', 'reports.view'],
  },
  caissier: {
    label: 'Caissier',
    description: 'Encaisse les ventes ; voit ses ventes et le stock en consultation. Pas de réglages, pas de marges',
    perms: [
      'pos.use', 'sales.create', 'sales.view.own',
      'products.view', 'stock.view', 'clients.manage', 'notifications.view.own',
      'reports.daily',
    ],
  },
  /* Gérant : bras droit du propriétaire dans SA boutique — tient la caisse
     ET suit les ventes de sa boutique et son équipe, voit le stock (hors
     marges, dépenses, comptabilité et réglages, réservés au propriétaire). */
  gerant: {
    label: 'Gérant',
    description: 'Bras droit dans sa boutique : encaisse, suit les ventes de sa boutique et l’équipe, voit le stock. Pas de marges ni de comptabilité',
    perms: [
      'pos.use', 'sales.create', 'sales.view.own',
      'products.view', 'stock.view', 'clients.manage', 'notifications.view.own',
      'reports.daily', 'reports.store', 'reports.stock', 'pressing.manage',
    ],
  },
  /* Magasinier : stock uniquement — réceptions, inventaire, lots,
     fournisseurs. Aucun accès caisse/ventes (rôle distinct du caissier). */
  magasinier: {
    label: 'Magasinier',
    description: 'Réception marchandises, inventaire, lots et stock. Pas de caisse',
    perms: [
      'products.view', 'stock.view', 'stock.manage',
      'purchases.manage', 'suppliers.manage', 'reports.stock', 'notifications.view.own',
    ],
  },
  developer: {
    label: 'Développeur (support)',
    description: 'Accès temporaire en lecture seule autorisé par le propriétaire',
    perms: ['support.view'],
    internal: true,
  },
};

export function can(user, perm) {
  if (!user) return false;
  const role = ROLES[user.role];
  if (!role) return false;
  if (perm === 'support.instance') return user.role === 'developer' && user.supportScope === 'instance';
  if (role.perms.includes('*')) return true;
  return role.perms.includes(perm);
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, role: u.role, phone: u.phone || '',
    active: u.active !== false, isOwner: u.role === 'owner',
    ...(u.support ? { support: true, supportExpiresAt: u.supportExpiresAt || null, supportScope: u.supportScope || 'diagnostic' } : {}),
  };
}

/* ------------------------------------------------------------------ */
/*  Droits : l'employé consulte, le propriétaire corrige               */
/* ------------------------------------------------------------------ */
/** L'employé peut-il modifier le logiciel (produits, stock, réglages) ? */
export function employeeCanEdit(user) {
  if (!user) return false;
  if (user.role === 'owner') return true;
  // un magasinier gère la marchandise, mais uniquement si le propriétaire l'a autorisé
  return false;
}

/** Boutiques autorisées (rappel : le propriétaire voit tout) */
export function isOwnerRole(role) {
  return role === 'owner';
}

/** Contrôle simple partagé (évite un import circulaire avec security.js) */
function secretStrengthLite(pin) {
  const s = String(pin || '');
  const common = ['1234', '123456', '1111', '0000', '2222', '12345', '4321', 'azerty'];
  if (s.length < 4) return false;
  if (common.includes(s)) return false;
  if (/^(\d)\1+$/.test(s)) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/*  Création d'utilisateurs                                            */
/* ------------------------------------------------------------------ */
function prepareNewUser({ name, pin, role = 'caissier', phone = '' }) {
  const db = getDb();
  const cleanName = String(name || '').trim();
  const cleanPin = String(pin || '');
  if (cleanName.length < 2) {
    const e = new Error('Le nom est trop court');
    e.status = 400;
    throw e;
  }
  if (cleanPin.length < 4) {
    const e = new Error('Le code PIN doit contenir au moins 4 chiffres');
    e.status = 400;
    throw e;
  }
  if (!ROLES[role] || role === 'developer') {
    const e = new Error(role === 'developer' ? 'Le développeur utilise uniquement une invitation temporaire' : 'Rôle inconnu');
    e.status = 400;
    throw e;
  }
  if (db.users.some((u) => u.name.toLowerCase() === cleanName.toLowerCase())) {
    const e = new Error('Ce nom est déjà utilisé');
    e.status = 409;
    throw e;
  }
  return { db, cleanName, cleanPin, role, phone: String(phone || '').trim() };
}

function buildUserRecord({ cleanName, cleanPin, role, phone, pinHash }) {
  return {
    id: uid('usr_'),
    name: cleanName,
    phone,
    role,
    pinHash,
    pinWeak: !secretStrengthLite(cleanPin),
    active: true,
    storeIds: [],
    activeStoreId: '',
    createdAt: nowISO(),
  };
}

function insertUser(db, user) {
  // Re-check after asynchronous key derivation to avoid concurrent duplicates.
  if (db.users.some((existing) => existing.name.toLowerCase() === user.name.toLowerCase())) {
    const e = new Error('Ce nom est déjà utilisé');
    e.status = 409;
    throw e;
  }
  db.users.push(user);
  save();
  return user;
}

export function createUser({ name, pin, role = 'caissier', phone = '' }) {
  const data = prepareNewUser({ name, pin, role, phone });
  const user = buildUserRecord({ ...data, pinHash: hashPin(data.cleanPin) });
  return insertUser(data.db, user);
}

export async function createUserAsync({ name, pin, role = 'caissier', phone = '' }) {
  const data = prepareNewUser({ name, pin, role, phone });
  const pinHash = await hashPinAsync(data.cleanPin);
  const user = buildUserRecord({ ...data, pinHash });
  return insertUser(data.db, user);
}
