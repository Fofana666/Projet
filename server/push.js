/* ==================================================================
   Notifications push PWA (Web Push — protocole standard W3C)
   ------------------------------------------------------------------
   Aucune dépendance externe ni compte payant : les clés VAPID sont
   générées et conservées sur le serveur (ou fournies en variables
   d'environnement VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY). Le contenu
   est chiffré selon RFC 8291 (aes128gcm) avant l'envoi au service
   de push du navigateur (FCM, Mozilla Autopush, Apple…).
   ================================================================== */
import crypto from 'node:crypto';
import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (str) => Buffer.from(String(str || ''), 'base64url');

const hkdf = (ikm, salt, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));

/* ------------------------------------------------------------------ */
/*  Clés VAPID                                                         */
/* ------------------------------------------------------------------ */
export function vapidKeys(db = getDb()) {
  const env = process.env;
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    return { publicKey: String(env.VAPID_PUBLIC_KEY).trim(), privateKey: String(env.VAPID_PRIVATE_KEY).trim() };
  }
  db.meta = db.meta || {};
  if (!db.meta.pushKeys?.publicKey || !db.meta.pushKeys?.privateKey) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pub = publicKey.export({ format: 'jwk' });
    const priv = privateKey.export({ format: 'jwk' });
    const rawPub = Buffer.concat([Buffer.from([4]), unb64u(pub.x), unb64u(pub.y)]);
    db.meta.pushKeys = {
      publicKey: b64u(rawPub).replace(/=+$/, ''),
      privateKey: b64u(unb64u(priv.d)).replace(/=+$/, ''),
      createdAt: nowISO(),
    };
    save();
  }
  return db.meta.pushKeys;
}

/** JWT VAPID ES256 (signature brute R||S, attendue par les services de push). */
export function vapidJwt(audience, keys = vapidKeys(), subject = 'mailto:gestistock@localhost') {
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payload = b64u(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  }));
  const data = `${header}.${payload}`;
  const pub = keys.publicKey;
  const d = b64u(unb64u(keys.privateKey));
  const key = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d, x: b64u(unb64u(pub).subarray(1, 33)), y: b64u(unb64u(pub).subarray(33, 65)) },
    format: 'jwk',
  });
  const signature = crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' });
  return `${data}.${b64u(signature)}`;
}

/* ------------------------------------------------------------------ */
/*  Chiffrement RFC 8291 (aes128gcm)                                    */
/* ------------------------------------------------------------------ */
export function encryptPayload(payload, uaPublicRaw, authSecret) {
  const uaPublic = Buffer.from(uaPublicRaw);
  const auth = Buffer.from(authSecret);
  if (uaPublic.length !== 65 || auth.length !== 16) {
    throw new Error('Abonnement push invalide (clés du navigateur).');
  }
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(shared, auth, Buffer.concat([
    Buffer.from('WebPush: info\x00'), uaPublic, asPublic,
  ]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\x00'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\x00'), 12);
  const plaintext = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ciphertext]);
}

/* ------------------------------------------------------------------ */
/*  Envoi                                                              */
/* ------------------------------------------------------------------ */
export async function sendPush(subscription, payload, { keys = vapidKeys(), ttl = 86400, fetchImpl = globalThis.fetch } = {}) {
  const endpoint = String(subscription?.endpoint || '');
  if (!/^https:\/\//.test(endpoint)) throw new Error('Point de terminaison push invalide');
  const url = new URL(endpoint);
  const body = encryptPayload(JSON.stringify(payload), unb64u(subscription.keys.p256dh), unb64u(subscription.keys.auth));
  const jwt = vapidJwt(url.origin, keys);
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: 'normal',
    },
    body,
  });
  return { status: response.status, ok: response.ok };
}

function subscriptions(db = getDb()) {
  if (!Array.isArray(db.pushSubscriptions)) db.pushSubscriptions = [];
  return db.pushSubscriptions;
}

function canPush(sub, notif, db) {
  const user = (db.users || []).find((u) => u.id === sub.userId && u.active !== false);
  if (!user) return false;
  if (user.role === 'owner') return true;
  const storeId = notif.storeId || notif.meta?.storeId || '';
  if (!storeId || !(user.storeIds || []).includes(storeId)) return false;
  return ['sale', 'large_sale', 'low_stock', 'out_of_stock', 'online_payment', 'daily_summary', 'cancel'].includes(notif.type);
}

/**
 * Envoie une notification à tous les appareils abonnés autorisés.
 * Jamais bloquant : les erreurs réseau sont avalées et les abonnements
 * expirés (404/410) sont supprimés.
 */
export async function dispatchPush(notif) {
  try {
    const db = getDb();
    if (db.settings.pushEnabled === false) return { sent: 0, failed: 0 };
    const list = subscriptions(db).filter((sub) => canPush(sub, notif, db));
    if (!list.length) return { sent: 0, failed: 0 };
    const payload = {
      title: notif.title || 'GestiStock',
      body: String(notif.message || '').slice(0, 280),
      type: notif.type || 'info',
      severity: notif.severity || 'info',
      tag: notif.id || uid('push_'),
      url: '/?view=notifications',
      at: notif.createdAt || nowISO(),
    };
    let sent = 0; let failed = 0; const expired = [];
    await Promise.all(list.map(async (sub) => {
      try {
        const result = await sendPush(sub, payload);
        if (result.ok) { sent += 1; sub.lastSentAt = nowISO(); }
        else {
          failed += 1;
          sub.lastError = `HTTP ${result.status}`;
          if ([404, 410].includes(result.status)) expired.push(sub);
        }
      } catch (err) {
        failed += 1;
        sub.lastError = String(err?.message || err).slice(0, 160);
      }
    }));
    if (expired.length) {
      db.pushSubscriptions = subscriptions(db).filter((sub) => !expired.includes(sub));
    }
    if (sent || failed) save();
    return { sent, failed };
  } catch (err) {
    console.error('Push :', err.message);
    return { sent: 0, failed: 0 };
  }
}

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */
export function mountPush(app, { requireAuth, requirePerm }) {
  const fail = (status, message, extra = {}) => {
    const err = new Error(message); err.status = status; err.extra = extra; throw err;
  };
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
    if (res.headersSent) return next(err);
    const status = Number(err?.status) || 500;
    if (status >= 500) console.error(err);
    return res.status(status).json({ error: status >= 500 ? 'Erreur serveur' : (err?.message || 'Requête refusée'), ...(err?.extra || {}) });
  });

  app.get('/api/push/public-key', requireAuth, wrap((req, res) => {
    res.json({ publicKey: vapidKeys().publicKey, enabled: getDb().settings.pushEnabled !== false });
  }));

  app.post('/api/push/subscribe', requireAuth, wrap((req, res) => {
    const db = getDb();
    const b = req.body || {};
    const endpoint = String(b.endpoint || '').trim();
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 600) fail(400, 'Abonnement push invalide');
    const p256dh = String(b.keys?.p256dh || '').trim();
    const auth = String(b.keys?.auth || '').trim();
    if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) fail(400, 'Clés de l’appareil invalides');
    const list = subscriptions(db);
    const existing = list.find((sub) => sub.endpoint === endpoint);
    const record = {
      endpoint, keys: { p256dh, auth },
      userId: req.user.id,
      userAgent: String(req.get('user-agent') || '').slice(0, 200),
      updatedAt: nowISO(),
    };
    if (existing) Object.assign(existing, record);
    else list.unshift({ id: uid('psh_'), createdAt: nowISO(), ...record });
    if (list.length > 60) db.pushSubscriptions = list.slice(0, 60);
    save();
    res.status(201).json({ ok: true, subscriptions: db.pushSubscriptions.filter((sub) => sub.userId === req.user.id).length });
  }));

  app.delete('/api/push/subscribe', requireAuth, wrap((req, res) => {
    const db = getDb();
    const endpoint = String(req.body?.endpoint || req.query?.endpoint || '');
    db.pushSubscriptions = subscriptions(db).filter((sub) => sub.endpoint !== endpoint || sub.userId !== req.user.id);
    save();
    res.json({ ok: true });
  }));

  app.post('/api/push/test', requireAuth, requirePerm('reports.view'), wrap(async (req, res) => {
    const db = getDb();
    const notif = {
      id: uid('push_'), type: 'info', severity: 'info',
      title: 'Test de notification push',
      message: 'Les notifications push de GestiStock fonctionnent sur cet appareil.',
      storeId: req.header('x-store-id') || db.stores?.[0]?.id || '',
      createdAt: nowISO(),
    };
    const result = await dispatchPush(notif);
    res.json({ ok: true, ...result, devices: subscriptions(db).length });
  }));
}

