/* ==================================================================
   Codes d’essai GestiStock — émis par le SEUL concepteur de l’application
   ------------------------------------------------------------------
   Le concepteur (éditeur de GestiStock) peut accorder une période
   d’essai à qui il veut, avec une durée libre à chaque octroi :
     1. il ouvre la console concepteur (/developpeur) ou lance
        `npm run trial:code -- --days 30` sur un serveur où la clé
        GESTISTOCK_EDITOR_KEY est définie ;
     2. il reçoit un code signé `gse_…` portant la durée en jours (et
        une date de péremption du code, 30 jours par défaut) ;
     3. le commerçant saisit ce code dans son application (écran
        « Abonnement requis » ou Abonnement → Code d’essai) : l’accès
        s’ouvre jusqu’à la fin de la période accordée.
   Les codes sont signés en HMAC-SHA256 avec GESTISTOCK_EDITOR_KEY : sans
   cette clé (variable d’environnement côté serveur uniquement, jamais
   exposée par l’application), impossible d’en fabriquer un. Chaque code
   est à usage unique par installation (son identifiant est conservé
   dans db.subscription.trialGrants).
   ================================================================== */
import crypto from 'node:crypto';

export const TRIAL_CODE_PREFIX = 'gse_';
export const MAX_TRIAL_GRANT_DAYS = 3650;       // 10 ans : durée libre par octroi
export const TRIAL_CODE_TTL_DAYS = 30;          // validité du code avant utilisation
export const EDITOR_SESSION_MINUTES = 120;      // durée de la session console concepteur
export const EDITOR_KEY_MIN_LENGTH = 16;
export const MAX_LABEL_LENGTH = 60;

const DAY_MS = 86400000;
const b64u = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const sign = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

function codeError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/* Clé éditeur : uniquement côté serveur (GESTISTOCK_EDITOR_KEY), jamais
   renvoyée par une API. Trop courte = non configurée. */
export function editorKey(env = process.env) {
  const value = String(env?.GESTISTOCK_EDITOR_KEY || '').trim();
  return value.length >= EDITOR_KEY_MIN_LENGTH ? value : '';
}

export function editorKeyConfigured(env = process.env) {
  return !!editorKey(env);
}

/* Comparaison à temps constant (empreintes de longueur fixe). */
export function verifyEditorKey(candidate, env = process.env) {
  const expected = editorKey(env);
  const given = String(candidate || '').trim();
  if (!expected || !given) return false;
  const digest = (text) => crypto.createHash('sha256').update(text).digest();
  return crypto.timingSafeEqual(digest(given), digest(expected));
}

export function normalizeTrialDays(value) {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > MAX_TRIAL_GRANT_DAYS) {
    throw codeError(400, `Durée invalide : indiquez un nombre entier de jours entre 1 et ${MAX_TRIAL_GRANT_DAYS}.`);
  }
  return days;
}

export function normalizeTrialLabel(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL_LENGTH);
}

/* Émet un code d’essai signé portant la durée choisie. */
export function issueTrialGrantCode({
  days, label = '', now = Date.now(), ttlDays = TRIAL_CODE_TTL_DAYS, env = process.env,
} = {}) {
  const secret = editorKey(env);
  if (!secret) {
    throw codeError(403, 'Console concepteur désactivée : définissez GESTISTOCK_EDITOR_KEY sur le serveur.');
  }
  const count = normalizeTrialDays(days);
  const cleanLabel = normalizeTrialLabel(label);
  const ttl = Math.max(1, Math.min(365, Math.trunc(Number(ttlDays) || TRIAL_CODE_TTL_DAYS)));
  const issuedAt = Math.trunc(Number(now) || Date.now());
  const payload = {
    v: 1,
    id: crypto.randomBytes(12).toString('base64url'),
    d: count,
    iat: issuedAt,
    exp: issuedAt + ttl * DAY_MS,
    ...(cleanLabel ? { l: cleanLabel } : {}),
  };
  const body = b64u(payload);
  return {
    code: `${TRIAL_CODE_PREFIX}${body}.${sign(secret, body)}`,
    grant: {
      id: payload.id,
      days: count,
      label: cleanLabel,
      issuedAt: new Date(payload.iat).toISOString(),
      expiresAt: new Date(payload.exp).toISOString(),
      usableDays: ttl,
    },
  };
}

/* Vérifie signature, format et péremption d’un code d’essai. */
export function verifyTrialGrantCode(code, { now = Date.now(), env = process.env } = {}) {
  const secret = editorKey(env);
  if (!secret) {
    throw codeError(403, 'Cette installation n’est pas configurée pour les codes d’essai : contactez le concepteur de GestiStock.');
  }
  const raw = String(code ?? '').trim().replace(/\s+/g, '');
  if (!raw.startsWith(TRIAL_CODE_PREFIX) || raw.length > 600) throw codeError(400, 'Code d’essai invalide.');
  const rest = raw.slice(TRIAL_CODE_PREFIX.length);
  const dot = rest.lastIndexOf('.');
  if (dot <= 0 || dot === rest.length - 1) throw codeError(400, 'Code d’essai invalide.');
  const body = rest.slice(0, dot);
  const signature = rest.slice(dot + 1);
  const expected = sign(secret, body);
  if (signature.length !== expected.length
    || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    throw codeError(400, 'Code d’essai invalide ou modifié.');
  }
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); }
  catch { throw codeError(400, 'Code d’essai invalide.'); }
  if (!payload || payload.v !== 1 || typeof payload.id !== 'string' || !payload.id
    || !Number.isFinite(Number(payload.exp)) || !Number.isFinite(Number(payload.iat))) {
    throw codeError(400, 'Code d’essai invalide.');
  }
  let days;
  try { days = normalizeTrialDays(payload.d); }
  catch { throw codeError(400, 'Code d’essai invalide.'); }
  if (Number(payload.exp) <= now) {
    throw codeError(400, 'Ce code d’essai a expiré : demandez-en un nouveau au concepteur.');
  }
  return {
    id: payload.id,
    days,
    label: normalizeTrialLabel(payload.l),
    issuedAt: new Date(Number(payload.iat)).toISOString(),
    expiresAt: new Date(Number(payload.exp)).toISOString(),
  };
}

/* Session courte de la console concepteur : le navigateur ne conserve
   jamais la clé GESTISTOCK_EDITOR_KEY, seulement ce jeton signé. */
export function issueEditorToken({ now = Date.now(), minutes = EDITOR_SESSION_MINUTES, env = process.env } = {}) {
  const secret = editorKey(env);
  if (!secret) throw codeError(403, 'Console concepteur désactivée : définissez GESTISTOCK_EDITOR_KEY sur le serveur.');
  const exp = Math.trunc(now) + Math.max(1, Math.min(720, Math.trunc(Number(minutes) || EDITOR_SESSION_MINUTES))) * 60000;
  const body = b64u({ k: 'editor', exp });
  return { token: `${body}.${sign(secret, body)}`, expiresAt: new Date(exp).toISOString() };
}

export function readEditorToken(token, { now = Date.now(), env = process.env } = {}) {
  const secret = editorKey(env);
  if (!secret || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = sign(secret, body);
  if (signature.length !== expected.length
    || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload?.k !== 'editor' || !Number.isFinite(Number(payload.exp)) || Number(payload.exp) <= now) return null;
    return { mode: 'editor', expiresAt: new Date(Number(payload.exp)).toISOString() };
  } catch { return null; }
}

/* ------------------------------------------------------------------ */
/*  Utilitaire en ligne de commande :                                 */
/*    GESTISTOCK_EDITOR_KEY=… npm run trial:code -- --days 30          */
/*        [--label "Boutique Awa"] [--ttl-days 30]                    */
/* ------------------------------------------------------------------ */
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('/trial-codes.js')) {
  const args = process.argv.slice(2);
  const valueOf = (flag) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  try {
    const { code, grant } = issueTrialGrantCode({
      days: valueOf('--days'),
      label: valueOf('--label') || '',
      ttlDays: valueOf('--ttl-days'),
    });
    console.log(`Code d’essai GestiStock · ${grant.days} jour(s)${grant.label ? ` · ${grant.label}` : ''}`);
    console.log(`Utilisable une fois jusqu’au ${grant.expiresAt} :`);
    console.log(code);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
