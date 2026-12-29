import crypto from 'node:crypto';
import {
  hashWorkerSecret, hashWorkerToken, verifyWorkerSecret, verifyWorkerToken,
} from './worker-kdf.js';
import { getDb, save, uid, nowISO } from './store.js';

const cloudflareRuntime = () => {
  const runtime = globalThis.__GESTISTOCK_CLOUDFLARE_RUNTIME;
  return runtime?.mode === 'cloudflare' ? runtime : null;
};

/* =================================================================
   Sécurité — le cœur du blindage
   -----------------------------------------------------------------
   • mots de passe (scrypt) en plus du code PIN
   • double authentification TOTP (Google Authenticator, Authy…)
   • sessions révocables (appareil par appareil)
   • déverrouillage propriétaire limité dans le temps
   • politique de codes solides, anti-force brute, verrouillage
   • note de sécurité calculée sur des règles vérifiables
   ================================================================= */

const HOUR = 3600000;

/* Durée de vie par défaut d’une session (heures) : elle est RENOUVELÉE à
   chaque utilisation (session coulissante) — l’application reprend la
   session ouverte quand on revient, sans renvoyer à la connexion. Seuls
   la déconnexion, la révocation par appareil ou l’inactivité prolongée
   (ce délai) la ferment. Réglable dans Paramètres → Sécurité. */
export const DEFAULT_SESSION_HOURS = 168;

/* ------------------------------------------------------------------ */
/*  Mots de passe : scrypt, format lisible et vérifiable               */
/* ------------------------------------------------------------------ */
export function hashSecret(secret) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(secret), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifySecret(secret, stored) {
  if (!stored || typeof stored !== 'string') return false;
  try {
    const [algo, salt, hash] = stored.split(':');
    if (algo !== 'scrypt' || !salt || !hash) return false;
    const calc = crypto.scryptSync(String(secret), salt, 64);
    const ref = Buffer.from(hash, 'hex');
    if (calc.length !== ref.length) return false;
    return crypto.timingSafeEqual(calc, ref);
  } catch {
    return false;
  }
}

export async function hashSecretAsync(secret) {
  const runtime = cloudflareRuntime();
  if (!runtime) return hashSecret(secret);
  return hashWorkerSecret(String(secret), runtime.authPepper, 'secret');
}

function verifyLegacySecretAsync(secret, stored) {
  try {
    const [algo, salt, hash, extra] = String(stored || '').split(':');
    if (algo !== 'scrypt' || !salt || !hash || extra !== undefined || !/^[0-9a-f]{128}$/i.test(hash)) {
      return Promise.resolve(false);
    }
    const expected = Buffer.from(hash, 'hex');
    return new Promise((resolve) => {
      crypto.scrypt(String(secret), salt, 64, (error, derived) => {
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

export async function verifySecretAsync(secret, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const runtime = cloudflareRuntime();
  if (!runtime) return verifySecret(secret, stored);
  if (stored.startsWith('pbkdf2-sha256-v1:')) {
    return verifyWorkerSecret(String(secret), stored, runtime.authPepper, 'secret');
  }
  // Keep compatibility for old records; their scrypt verification is more
  // expensive and must be migrated before relying on Workers Free CPU limits.
  return verifyLegacySecretAsync(secret, stored);
}

export async function hashBackupCodeAsync(code) {
  const runtime = cloudflareRuntime();
  if (!runtime) return hashSecret(code);
  return hashWorkerToken(String(code), runtime.authPepper, 'backup-code');
}

export async function verifyBackupCodeAsync(code, stored) {
  const runtime = cloudflareRuntime();
  if (!runtime) return verifySecret(code, stored);
  if (String(stored || '').startsWith('hmac-sha256-v1:')) {
    return verifyWorkerToken(String(code), stored, runtime.authPepper, 'backup-code');
  }
  return verifyLegacySecretAsync(code, stored);
}

/* ------------------------------------------------------------------ */
/*  Robustesse d'un code (PIN ou mot de passe)                         */
/* ------------------------------------------------------------------ */
const COMMON = new Set([
  '1234', '12345', '123456', '1111', '0000', '2222', '3333', '4444', '5555',
  '6666', '7777', '8888', '9999', '1212', '123123', '654321', '000000',
  'password', 'motdepasse', 'azerty', 'qwerty', 'admin', 'boutique', 'soleil',
]);

/** @returns {{score:0..4,label:string,issues:string[],ok:boolean}} */
export function secretStrength(secret, { minLength = 4, password = false } = {}) {
  const s = String(secret || '');
  const issues = [];
  let score = 0;
  if (s.length < minLength) issues.push(`au moins ${minLength} caractères`);
  if (COMMON.has(s.toLowerCase())) issues.push('trop courant (1234, 1111, azerty…)');
  if (/^(\d)\1+$/.test(s)) issues.push('un seul chiffre répété');
  if (/^(?:0123|1234|2345|3456|4567|5678|6789|7890)+/.test(s) && s.length <= 8) {
    issues.push('suite logique');
  }
  if (password) {
    if (!/[a-zA-Z]/.test(s)) issues.push('ajoutez des lettres');
    if (!/\d/.test(s)) issues.push('ajoutez un chiffre');
    if (s.length >= 12) score += 1;
  }

  if (s.length >= minLength) score += 1;
  if (s.length >= 6) score += 1;
  if (s.length >= 10) score += 1;
  if (/[a-zA-Z]/.test(s) && /\d/.test(s)) score += 1;
  if (/[^a-zA-Z0-9]/.test(s)) score += 1;

  const ok = issues.length === 0 && score >= 2;
  const labels = ['très faible', 'faible', 'moyen', 'bon', 'excellent'];
  return {
    score: Math.min(4, score),
    label: labels[Math.min(4, score)],
    issues: [...new Set(issues)],
    ok,
  };
}

/* ------------------------------------------------------------------ */
/*  Double authentification TOTP (RFC 6238)                            */
/* ------------------------------------------------------------------ */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function totpCode(secret, time = Date.now(), step = 30) {
  const key = base32Decode(secret);
  const counter = Math.floor(time / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24)
    | ((hmac[offset + 1] & 0xff) << 16)
    | ((hmac[offset + 2] & 0xff) << 8)
    | (hmac[offset + 3] & 0xff);
  return String(bin % 1e6).padStart(6, '0');
}

/** Vérifie un code TOTP avec une tolérance de ±1 période (horloges mobiles) */
export function verifyTotp(secret, code, window = 1) {
  const clean = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  const now = Date.now();
  for (let i = -window; i <= window; i += 1) {
    const expected = totpCode(secret, now + i * 30000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(clean))) return true;
  }
  return false;
}

export function totpUri({ secret, account, issuer }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Nouveau secret (160 bits, standard) */
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));

/* ------------------------------------------------------------------ */
/*  Sessions révocables                                                */
/* ------------------------------------------------------------------ */
export function sessionsOf(userId) {
  const db = getDb();
  db.sessions = db.sessions || [];
  return db.sessions.filter((s) => s.userId === userId && !s.revokedAt);
}

export function createSession(user, { ip = '', agent = '', hours = 0 } = {}) {
  const db = getDb();
  db.sessions = db.sessions || [];
  const lifeHours = Number(hours || db.settings.sessionHours || DEFAULT_SESSION_HOURS);
  const session = {
    id: uid('ses_'),
    userId: user.id,
    ip: String(ip || '').slice(0, 60),
    agent: String(agent || '').slice(0, 200),
    createdAt: nowISO(),
    lastSeenAt: nowISO(),
    expiresAt: new Date(Date.now() + lifeHours * HOUR).toISOString(),
    revokedAt: null,
    remember: !!db.settings.rememberDevice,
  };
  db.sessions.unshift(session);
  // garde-fou : au plus 40 sessions par personne
  const mine = db.sessions.filter((s) => s.userId === user.id);
  if (mine.length > 40) {
    const drop = mine.slice(40);
    db.sessions = db.sessions.filter((s) => !drop.includes(s));
  }
  save();
  return session;
}

export function touchSession(sessionId) {
  const db = getDb();
  const s = (db.sessions || []).find((x) => x.id === sessionId);
  if (!s) return null;
  const age = Date.now() - new Date(s.lastSeenAt).getTime();
  if (age > 60000) {
    s.lastSeenAt = nowISO();
    /* Session coulissante : chaque utilisation repousse l’échéance du
       délai d’inactivité — revenir dans l’application reprend la session
       ouverte au lieu de renvoyer à la connexion. */
    const lifeMs = Number(db.settings.sessionHours || DEFAULT_SESSION_HOURS) * HOUR;
    if (lifeMs > 0) s.expiresAt = new Date(Date.now() + lifeMs).toISOString();
    save();
  }
  return s;
}

export function sessionValid(sessionId, user) {
  const db = getDb();
  const s = (db.sessions || []).find((x) => x.id === sessionId && x.userId === user.id);
  if (!s || s.revokedAt) return null;
  if (s.expiresAt && new Date(s.expiresAt).getTime() < Date.now()) return null;
  return s;
}

export function revokeSession(sessionId, userId = null) {
  const db = getDb();
  const s = (db.sessions || []).find((x) => x.id === sessionId);
  if (!s) return false;
  if (userId && s.userId !== userId) return false;
  s.revokedAt = nowISO();
  save();
  return true;
}

export function revokeAllSessions(userId, keepId = '') {
  const db = getDb();
  let n = 0;
  for (const s of db.sessions || []) {
    if (s.userId === userId && !s.revokedAt && s.id !== keepId) {
      s.revokedAt = nowISO();
      n += 1;
    }
  }
  // invalide aussi les jetons déjà émis
  const user = db.users.find((u) => u.id === userId);
  if (user) user.tokenVersion = Number(user.tokenVersion || 0) + 1;
  save();
  return n;
}

/* ------------------------------------------------------------------ */
/*  Déverrouillage propriétaire temporaire                             */
/*  (l'employé a saisi le code du patron : valable quelques minutes)   */
/* ------------------------------------------------------------------ */
export function createOwnerGrant(user, { minutes = 0, action = '' } = {}) {
  const db = getDb();
  db.grants = db.grants || [];
  const mins = Math.max(1, Math.min(120, Number(minutes || db.settings.ownerUnlockMinutes || 10)));
  const grant = {
    id: uid('grt_'),
    userId: user.id,
    action: String(action || '').slice(0, 40),
    createdAt: nowISO(),
    expiresAt: new Date(Date.now() + mins * 60000).toISOString(),
    revokedAt: null,
  };
  db.grants = [grant, ...db.grants.filter((g) => new Date(g.expiresAt).getTime() > Date.now())].slice(0, 200);
  save();
  return grant;
}

export function validOwnerGrant(user) {
  const db = getDb();
  const now = Date.now();
  return (db.grants || []).find((g) => g.userId === user.id && !g.revokedAt
    && new Date(g.expiresAt).getTime() > now) || null;
}

export function clearOwnerGrants(userId) {
  const db = getDb();
  for (const g of db.grants || []) {
    if (g.userId === userId && !g.revokedAt) g.revokedAt = nowISO();
  }
  save();
}

/* ------------------------------------------------------------------ */
/*  Anti-force brute (par compte ET par adresse)                       */
/* ------------------------------------------------------------------ */
const attempts = new Map();

export function loginBackoff(key) {
  const rec = attempts.get(key);
  if (!rec) return { blocked: false, waitMs: 0, count: 0 };
  const settings = getDb().settings;
  const max = Number(settings.maxLoginAttempts || 6);
  const windowMs = Number(settings.lockoutMinutes || 15) * 60000;
  if (rec.count < max) return { blocked: false, waitMs: 0, count: rec.count };
  const elapsed = Date.now() - rec.last;
  const remaining = windowMs - elapsed;
  if (remaining <= 0) {
    attempts.delete(key);
    return { blocked: false, waitMs: 0, count: 0 };
  }
  return { blocked: true, waitMs: remaining, count: rec.count };
}

export function registerFailure(key) {
  const rec = attempts.get(key) || { count: 0, last: Date.now(), first: Date.now() };
  const windowMs = Number(getDb().settings.lockoutMinutes || 15) * 60000;
  if (Date.now() - rec.first > windowMs) {
    rec.count = 0;
    rec.first = Date.now();
  }
  rec.count += 1;
  rec.last = Date.now();
  attempts.set(key, rec);
  return rec.count;
}

export function clearFailures(key) {
  attempts.delete(key);
}

/* ------------------------------------------------------------------ */
/*  Note de sécurité (posture)                                         */
/* ------------------------------------------------------------------ */
export function securityPosture() {
  const db = getDb();
  const s = db.settings;
  const users = (db.users || []).filter((u) => u.active !== false);
  const owner = users.find((u) => u.role === 'owner');
  const checks = [];

  const push = (id, label, ok, weight, advice, action) => {
    checks.push({ id, label, ok, weight, advice, action });
  };

  // 1. Code du propriétaire solide
  const pinWeak = owner ? !!owner.pinWeak : true;
  push('owner_pin', 'Code du propriétaire solide', !pinWeak && !!owner, 20,
    'Choisissez un code de 6 chiffres au moins, sans suite logique (évitez 1234, 1111).', 'pin');

  // 2. Mot de passe propriétaire
  push('owner_password', 'Mot de passe propriétaire', !!(owner && owner.passwordHash), 15,
    'Ajoutez un mot de passe : même si votre code est deviné, l’accès reste fermé.', 'password');

  // 3. Double authentification
  push('owner_2fa', 'Double authentification (2FA)', !!(owner && owner.totpEnabled), 20,
    'Activez la double authentification : un code à 6 chiffres change toutes les 30 s.', '2fa');

  // 4. Verrouillage employé
  push('employee_lock', 'Verrouillage des employés', s.employeeLock !== false, 10,
    'Activez le verrouillage : les employés ne corrigent rien sans votre code.', 'rules');

  // 5. Sessions courtes
  push('session_short', 'Sessions courtes', Number(s.sessionHours || 12) <= 12, 5,
    'Réduisez la durée de session (8 h recommandé) pour limiter un téléphone oublié.', 'rules');

  // 6. Anti-force brute
  push('bruteforce', 'Anti-force brute', Number(s.maxLoginAttempts || 6) <= 8, 5,
    'Limitez les tentatives de connexion (6 maximum).', 'rules');

  // 7. Sauvegardes récentes
  const lastBackup = s.lastBackupAt ? new Date(s.lastBackupAt).getTime() : 0;
  const backupOk = lastBackup && Date.now() - lastBackup < 7 * 24 * HOUR;
  push('backup', 'Sauvegarde de moins de 7 jours', backupOk, 10,
    'Créez une sauvegarde : un disque qui tombe en panne, et tout serait perdu.', 'backup');

  // 8. Codes des employés solides
  const weakStaff = users.filter((u) => u.role !== 'owner' && u.pinWeak);
  push('staff_pins', 'Codes des employés solides', weakStaff.length === 0, 5,
    weakStaff.length
      ? `Codes à changer : ${weakStaff.map((u) => u.name).join(', ')}.`
      : 'Tous les codes de l’équipe sont corrects.', 'team');

  // 9. HTTPS
  push('https', 'Connexion chiffrée (HTTPS)', !!s.httpsEnabled, 5,
    'Mettez l’application derrière HTTPS (Render, Cloudflare, certificat) pour chiffrer les échanges.', 'https');

  const total = checks.reduce((a, c) => a + c.weight, 0);
  const earned = checks.reduce((a, c) => a + (c.ok ? c.weight : 0), 0);
  const score = total ? Math.round((earned / total) * 100) : 0;
  const level = score >= 95 ? 'maximal' : score >= 80 ? 'élevé' : score >= 60 ? 'moyen' : 'faible';

  return {
    score,
    level,
    checks,
    advice: checks.filter((c) => !c.ok),
    counts: {
      users: users.length,
      sessions: (db.sessions || []).filter((x) => !x.revokedAt).length,
      failures24h: (db.audit || []).filter((a) => a.action === 'login_failed'
        && Date.now() - new Date(a.createdAt).getTime() < 24 * HOUR).length,
      lockedAccounts: users.filter((u) => u.lockedAt).length,
      twoFactor: users.filter((u) => u.totpEnabled).length,
      password: users.filter((u) => u.passwordHash).length,
    },
    generatedAt: nowISO(),
  };
}

/* ------------------------------------------------------------------ */
/*  État public de la sécurité (pour l'écran Sécurité)                 */
/* ------------------------------------------------------------------ */
export function securityState(user) {
  const db = getDb();
  const s = db.settings;
  const posture = securityPosture();
  return {
    role: user.role,
    isOwner: user.role === 'owner',
    locked: s.employeeLock !== false,
    posture,
    owner: (() => {
      const o = db.users.find((u) => u.role === 'owner' && u.active !== false);
      if (!o) return null;
      return {
        id: o.id,
        name: o.name,
        hasPassword: !!o.passwordHash,
        totpEnabled: !!o.totpEnabled,
        pinWeak: !!o.pinWeak,
        lastLoginAt: o.lastLoginAt || null,
      };
    })(),
    sessions: sessionsOf(user.id).map((x) => ({
      id: x.id,
      ip: x.ip,
      agent: x.agent,
      createdAt: x.createdAt,
      lastSeenAt: x.lastSeenAt,
      expiresAt: x.expiresAt,
    })),
    grant: (() => {
      const g = validOwnerGrant(user);
      return g ? { id: g.id, expiresAt: g.expiresAt } : null;
    })(),
    policy: {
      sessionHours: Number(s.sessionHours || 12),
      maxLoginAttempts: Number(s.maxLoginAttempts || 6),
      lockoutMinutes: Number(s.lockoutMinutes || 15),
      ownerUnlockMinutes: Number(s.ownerUnlockMinutes || 10),
      minPinLength: Number(s.minPinLength || 4),
      passwordRequiredForOwner: s.passwordRequiredForOwner !== false,
      twoFactorRequired: !!s.twoFactorRequired,
    },
  };
}
