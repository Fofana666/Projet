import { getDb, save, uid, nowISO } from './store.js';
import crypto from 'node:crypto';

/* =================================================================
   Journal inviolable + pare-feu applicatif
   -----------------------------------------------------------------
   1. Chaîne d'audit : chaque entrée contient l'empreinte de la
      précédente. Modifier ou supprimer une ligne casse la chaîne,
      ce qui est détecté par `verifyAuditChain()`.
   2. Pare-feu : détecte les rafales de tentatives (connexion,
      codes propriétaire refusés) par adresse et par compte, et
      verrouille temporairement. Tout est journalisé.
   ================================================================= */

export const SECURITY_ACTIONS = {
  password_set: 'Mot de passe défini',
  password_change: 'Mot de passe modifié',
  two_factor_enabled: 'Double authentification activée',
  two_factor_disabled: 'Double authentification désactivée',
  two_factor_failed: 'Code de double authentification refusé',
  session_revoked: 'Session déconnectée',
  sessions_revoked_all: 'Toutes les sessions fermées',
  owner_unlock: 'Déverrouillage par le propriétaire',
  owner_unlock_used: 'Action validée par déverrouillage propriétaire',
  firewall_block: 'Pare-feu : tentative bloquée',
  audit_tamper: 'ALERTE : journal modifié',
  audit_verify: 'Vérification du journal',
  security_settings: 'Réglages de sécurité modifiés',
};

/* ------------------------------------------------------------------ */
/*  Empreinte chaînée                                                  */
/* ------------------------------------------------------------------ */
export function entryHash(entry, prevHash) {
  const payload = [
    prevHash || '',
    entry.id,
    entry.action,
    entry.actorId || '',
    entry.actorName || '',
    entry.target || '',
    entry.label || '',
    entry.severity || '',
    JSON.stringify(entry.before ?? null),
    JSON.stringify(entry.after ?? null),
    entry.reason || '',
    entry.createdAt,
  ].join('|');
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

/** Ajoute l'empreinte à une entrée (utilisé par server/audit.js) */
export function sealAuditEntry(entry) {
  const db = getDb();
  const list = db.audit || [];
  const previous = list.find((e) => e && e.hash) || null;
  entry.prevHash = previous ? previous.hash : '';
  entry.hash = entryHash(entry, entry.prevHash);
  db.meta = db.meta || {};
  db.meta.lastAuditHash = entry.hash;
  return entry;
}

/**
 * (Re)construit la chaîne d'empreintes, du plus ancien au plus récent.
 * Réservé à la création de données de démonstration : réécrire la chaîne
 * d'un journal existant reviendrait à effacer la preuve d'une altération.
 */
export function chainAudit() {
  const db = getDb();
  const list = [...(db.audit || [])].reverse();
  let prev = '';
  for (const e of list) {
    if (!e) continue;
    e.prevHash = prev;
    e.hash = entryHash(e, prev);
    prev = e.hash;
  }
  db.meta = db.meta || {};
  db.meta.lastAuditHash = prev;
  return list.length;
}

/** Vérifie l'intégrité de tout le journal, du plus ancien au plus récent */
export function verifyAuditChain() {
  const db = getDb();
  const list = [...(db.audit || [])].reverse(); // du plus ancien au plus récent
  let prev = '';
  let checked = 0;
  for (const e of list) {
    if (!e || !e.hash) continue; // entrées antérieures au chaînage
    const expected = entryHash(e, prev);
    if (expected !== e.hash) {
      return {
        ok: false,
        checked,
        brokenAt: e.id,
        brokenAction: e.action,
        brokenAt2: e.createdAt,
        detail: `L'entrée ${e.id} (${e.action}, ${e.createdAt}) ne correspond plus à son empreinte.`,
      };
    }
    prev = e.hash;
    checked += 1;
  }
  return { ok: true, checked, brokenAt: null, detail: null };
}

/* ------------------------------------------------------------------ */
/*  Pare-feu applicatif                                                */
/* ------------------------------------------------------------------ */
const WINDOW_MS = 10 * 60000;   // fenêtre de surveillance
const buckets = new Map();      // clé -> { hits: [timestamps], blockedUntil }

function bucket(key) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b) {
    b = { hits: [], blockedUntil: 0, strikes: 0 };
    buckets.set(key, b);
  }
  b.hits = b.hits.filter((t) => now - t < WINDOW_MS);
  return b;
}

/**
 * Enregistre un événement suspect et bloque la clé si le seuil est dépassé.
 * @returns {{blocked:boolean, until:number, count:number, newlyBlocked:boolean}}
 */
export function firewallHit(key, { limit = 10, blockMs = 10 * 60000 } = {}) {
  const b = bucket(key);
  const now = Date.now();
  b.hits.push(now);
  let newlyBlocked = false;
  if (b.hits.length >= limit && b.blockedUntil < now) {
    b.blockedUntil = now + blockMs * Math.min(6, 1 + Math.floor(b.strikes / 2));
    b.strikes += 1;
    newlyBlocked = true;
  }
  return {
    blocked: b.blockedUntil > now,
    until: b.blockedUntil,
    count: b.hits.length,
    newlyBlocked,
  };
}

export function firewallCheck(key) {
  const b = buckets.get(key);
  if (!b) return { blocked: false, until: 0, retryAfter: 0 };
  const now = Date.now();
  return {
    blocked: b.blockedUntil > now,
    until: b.blockedUntil,
    retryAfter: Math.max(0, Math.ceil((b.blockedUntil - now) / 1000)),
  };
}

export function firewallReset(key) {
  buckets.delete(key);
}

export function firewallStatus() {
  const now = Date.now();
  const rows = [...buckets.entries()]
    .map(([key, b]) => ({
      key,
      hits: b.hits.filter((t) => now - t < WINDOW_MS).length,
      blocked: b.blockedUntil > now,
      until: b.blockedUntil > now ? new Date(b.blockedUntil).toISOString() : null,
    }))
    .filter((r) => r.hits > 0 || r.blocked)
    .sort((a, b) => Number(b.blocked) - Number(a.blocked) || b.hits - a.hits);
  return {
    active: rows.filter((r) => r.blocked).length,
    watched: rows.length,
    rows: rows.slice(0, 25),
    windowMinutes: WINDOW_MS / 60000,
  };
}

/* ------------------------------------------------------------------ */
/*  Identifiant d'audit lisible                                        */
/* ------------------------------------------------------------------ */
export const auditId = () => uid('aud_');
export { nowISO };
