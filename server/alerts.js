import { getDb, uid, nowISO, save } from './store.js';

/* =================================================================
   Alertes hors application : WhatsApp (lien/Cloud API) et SMS
   -----------------------------------------------------------------
   Chaque alerte est journalisée dans db.outbox pour être renvoyée
   plus tard si l'envoi échoue (pas de crédit, pas de réseau…).
   ================================================================= */

export function normalizePhone(raw, country = 'CI') {
  let s = String(raw || '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.startsWith('+')) return `+${s.slice(1).replace(/\+/g, '')}`;
  if (s.startsWith('00')) return `+${s.slice(2)}`;
  const dial = { CI: '225', SN: '221', ML: '223', BF: '226', GN: '224', TG: '228', BJ: '229', CM: '237', FR: '33', NG: '234', GH: '233', CD: '243' };
  const code = dial[country] || '225';
  s = s.replace(/^0+/, '');
  return `+${code}${s}`;
}

const DIAL = { CI: '225', SN: '221', ML: '223', BF: '226', GN: '224', TG: '228', BJ: '229', CM: '237', FR: '33', NG: '234', GH: '233', CD: '243' };

/** Numéro local (sans indicatif) — sert à valider la saisie */
export function localDigits(raw, country = 'CI') {
  const norm = normalizePhone(raw, country);
  if (!norm) return '';
  const dial = DIAL[country] || '225';
  const digits = norm.replace(/\D/g, '');
  return digits.startsWith(dial) ? digits.slice(dial.length) : digits;
}

/** Un numéro est valide s'il a au moins 8 chiffres après l'indicatif */
export function isValidPhone(raw, country = 'CI') {
  const n = localDigits(raw, country).length;
  return n >= 8 && n <= 10;
}

export function displayPhone(raw) {
  const s = String(raw || '');
  if (!s) return '';
  const m = s.match(/^(\+\d{1,3})(\d+)$/);
  if (!m) return s;
  const [, dial, rest] = m;
  // groupage par 2 depuis la droite (lisibilité locale)
  const groups = rest.replace(/(\d{2})(?=\d)/g, '$1 ').trim();
  return `${dial} ${groups}`;
}

export function whatsappLink({ phone, message }) {
  const to = String(phone || '').replace(/[^\d]/g, '');
  return `https://wa.me/${to}?text=${encodeURIComponent(message || '')}`;
}

export function smsLink({ phone, message }) {
  return `sms:${String(phone || '').replace(/\s/g, '')}?&body=${encodeURIComponent(message || '')}`;
}

/* ------------------------------------------------------------------ */
/*  Heures calmes                                                      */
/* ------------------------------------------------------------------ */
function inQuietHours(settings, date = new Date()) {
  const start = Number(settings.alertQuietStart || 0);
  const end = Number(settings.alertQuietEnd || 0);
  if (!start && !end) return false;
  if (start === end) return false;
  const h = date.getHours();
  if (start < end) return h >= start && h < end;
  return h >= start || h < end; // plage qui passe minuit
}

/* ------------------------------------------------------------------ */
/*  Envoi réel                                                         */
/* ------------------------------------------------------------------ */
async function sendViaTwilio(settings, to, body) {
  const { twilioSid, twilioToken, twilioFrom } = settings;
  const auth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: to, From: twilioFrom, Body: body }).toString(),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Twilio ${res.status} : ${txt.slice(0, 160)}`);
  }
  return 'twilio';
}

async function sendViaWebhook(settings, to, body) {
  const res = await fetch(settings.smsWebhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, message: body, from: getDb().settings.businessName }),
  });
  if (!res.ok) throw new Error(`Webhook ${res.status}`);
  return 'webhook';
}

/**
 * Met un message en file d'envoi. Le mode « simule » n'envoie rien
 * sur Internet : le message est conservé et peut être ouvert dans
 * WhatsApp depuis l'application (mode le plus économique).
 */
export async function queueAlert({ type = 'info', message, meta = {} }) {
  const db = getDb();
  const s = db.settings;
  const channel = s.alertsChannel || 'app';
  if (channel === 'app') return null;
  if (!s.ownerPhone) return null;
  if (Number(s.alertMinAmount || 0) > 0 && Number(meta.amount || 0) < Number(s.alertMinAmount)) return null;
  if (inQuietHours(s)) return null;

  const entry = {
    id: uid('out_'),
    type,
    to: normalizePhone(s.ownerPhone, s.ownerPhoneCountry),
    channel,
    message,
    meta,
    status: 'pending',
    provider: s.smsProvider || 'simule',
    attempts: 0,
    lastError: '',
    createdAt: nowISO(),
  };
  db.outbox = db.outbox || [];
  db.outbox.unshift(entry);
  if (db.outbox.length > 300) db.outbox.length = 300;
  save();

  // Envoi automatique si un vrai fournisseur est configuré
  const canAutoSend = entry.provider === 'twilio'
    ? !!(s.twilioSid && s.twilioToken && s.twilioFrom)
    : entry.provider === 'webhook' ? !!s.smsWebhookUrl : false;

  if (canAutoSend) {
    try {
      entry.attempts += 1;
      if (entry.provider === 'twilio') await sendViaTwilio(s, entry.to, message);
      else await sendViaWebhook(s, entry.to, message);
      entry.status = 'sent';
      entry.sentAt = nowISO();
    } catch (err) {
      entry.status = 'failed';
      entry.lastError = String(err.message || err).slice(0, 240);
    }
    save();
  } else {
    entry.status = 'ready'; // prêt à envoyer depuis le téléphone (WhatsApp / SMS)
  }
  return entry;
}

export async function resendAlert(id) {
  const db = getDb();
  const entry = (db.outbox || []).find((e) => e.id === id);
  if (!entry) {
    const err = new Error('Alerte introuvable');
    err.status = 404;
    throw err;
  }
  const s = db.settings;
  try {
    entry.attempts += 1;
    if (entry.provider === 'twilio') await sendViaTwilio(s, entry.to, entry.message);
    else if (entry.provider === 'webhook') await sendViaWebhook(s, entry.to, entry.message);
    else {
      entry.status = 'ready';
      save();
      return entry;
    }
    entry.status = 'sent';
    entry.sentAt = nowISO();
    entry.lastError = '';
  } catch (err) {
    entry.status = 'failed';
    entry.lastError = String(err.message || err).slice(0, 240);
  }
  save();
  return entry;
}

export function buildAlertText({ businessName, title, message, at = new Date() }) {
  const time = at.toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  return `[${businessName}] ${title}\n${message}\n(${time})`;
}
