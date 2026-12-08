import { getDb, uid, nowISO, save } from './store.js';
import { waConfigured, deliverWhatsApp } from './whatsapp.js';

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
export async function queueAlert({ type = 'info', message, shortMessage = '', meta = {} }) {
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
    shortMessage,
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

  /* --- 1) API WhatsApp Business : envoi automatique (photo + légende) --- */
  const wantsWhatsAppApi = (entry.provider === 'cloud' || s.smsProvider === 'cloud' || s.waProvider === 'cloud')
    && waConfigured();
  if (wantsWhatsAppApi) {
    try {
      entry.attempts += 1;
      await deliverWhatsApp(entry);
      return entry;
    } catch (err) {
      entry.status = 'failed';
      entry.lastError = String(err.message || err).slice(0, 240);
      save();
      return entry;
    }
  }

  // --- 2) Autres fournisseurs (Twilio / webhook) ---
  const canAutoSend = entry.provider === 'twilio'
    ? !!(s.twilioSid && s.twilioToken && s.twilioFrom)
    : entry.provider === 'webhook' ? !!s.smsWebhookUrl : false;

  if (canAutoSend) {
    try {
      entry.attempts += 1;
      if (entry.provider === 'twilio') await sendViaTwilio(s, entry.to, shortMessage || message);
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
    if ((s.waProvider === 'cloud' || entry.channel === 'whatsapp-api') && waConfigured()) {
      await deliverWhatsApp(entry);
      return entry;
    }
    if (entry.provider === 'twilio') await sendViaTwilio(s, entry.to, entry.shortMessage || entry.message);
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

export const CURRENCY_SYMBOLS = { FCFA: 'FCFA', '€': '€', $: '$', MAD: 'MAD', GNF: 'GNF', CDF: 'CDF' };

export function moneyText(n, currency = 'FCFA') {
  const value = Math.round(Number(n) || 0);
  return `${value.toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} ${currency}`;
}

export function whenText(at = new Date()) {
  const d = at instanceof Date ? at : new Date(at);
  const date = d.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return { date, time, full: `${date} à ${time}` };
}

/**
 * Construit un message d'alerte détaillé lisible sur WhatsApp / SMS.
 * Le propriétaire voit : date, heure, boutique, article, quantité,
 * prix unitaire, stock restant (ou rupture) et le caissier.
 */
export function buildDetailedAlert({
  type = 'sale',
  businessName = 'GestiStock',
  storeName = '',
  actor = '',
  at = new Date(),
  currency = 'FCFA',
  items = [],
  total = null,
  paid = null,
  due = null,
  clientName = '',
  extraLines = [],
  title = '',
} = {}) {
  const w = whenText(at);
  const head = {
    sale: '🧾 NOUVELLE VENTE',
    large_sale: '💰 GROSSE VENTE',
    credit: '📝 VENTE À CRÉDIT',
    low_stock: '⚠️ STOCK BAS',
    out_of_stock: '🚫 RUPTURE DE STOCK',
    purchase: '📦 RÉCEPTION DE MARCHANDISE',
    expense: '💸 DÉPENSE',
    cancel: '↩️ VENTE ANNULÉE',
    payment: '✅ DETTE RÉGLÉE',
    inventory: '📋 INVENTAIRE',
    test: '✅ TEST D’ALERTE',
  }[type] || 'ℹ️ ALERTE';

  const lines = [];
  lines.push(`${head}${title ? ` — ${title}` : ''}`);
  lines.push(`🏪 ${businessName}${storeName && storeName !== businessName ? ` (${storeName})` : ''}`);
  lines.push(`🗓️ ${w.date}`);
  lines.push(`🕒 ${w.time}`);
  if (actor) lines.push(`👤 Caissier : ${actor}`);

  if (items.length) {
    lines.push('');
    lines.push('📋 DÉTAIL :');
    for (const it of items) {
      lines.push(`• ${it.name}`);
      const qty = Number(it.qty || 0);
      const unit = it.unit ? ` ${it.unit}` : '';
      lines.push(`   Quantité : ${qty}${unit}`);
      if (it.price !== undefined && it.price !== null) {
        lines.push(`   Prix unitaire : ${moneyText(it.price, currency)}`);
      }
      if (it.lineTotal !== undefined && qty > 1) {
        lines.push(`   Sous-total : ${moneyText(it.lineTotal, currency)}`);
      }
      if (it.stock !== undefined && it.stock !== null) {
        const stock = Number(it.stock);
        lines.push(stock <= 0
          ? '   Stock : ❌ RUPTURE (0 disponible)'
          : `   Stock restant : ${stock}${unit}`);
      }
      if (it.note) lines.push(`   ${it.note}`);
    }
  }

  if (total !== null && total !== undefined) {
    lines.push('');
    lines.push(`💰 TOTAL : ${moneyText(total, currency)}`);
    if (paid !== null && paid !== undefined) lines.push(`💵 Payé : ${moneyText(paid, currency)}`);
    if (due) lines.push(`⏳ Reste à payer : ${moneyText(due, currency)}`);
    if (clientName) lines.push(`👥 Client : ${clientName}`);
  }

  for (const l of extraLines.filter(Boolean)) lines.push(l);

  lines.push('');
  lines.push(`— GestiStock · ${w.time} ${w.date.split(' ').slice(0, 3).join(' ')}`);
  return lines.join('\n');
}

/** Version courte (SMS : 160 caractères par segment) */
export function buildShortAlert({ type = 'sale', businessName = '', at = new Date(), items = [], total, currency = 'FCFA' } = {}) {
  const h = new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const d = new Date(at).toLocaleDateString('fr-FR');
  const first = items[0];
  if (!first) return `${businessName} ${h} ${d} : ${type}`;
  return `${businessName} ${d} ${h} - ${first.qty}x ${first.name} a ${moneyText(first.price, currency)}`
    + `${total ? ` = ${moneyText(total, currency)}` : ''}`
    + `${first.stock !== undefined ? (Number(first.stock) <= 0 ? ' RUPTURE' : ` stock ${first.stock}`) : ''}`;
}

export function buildAlertText({ businessName, title, message, at = new Date() }) {
  const w = whenText(at);
  return `[${businessName}] ${title}\n${message}\n🗓️ ${w.date} · 🕒 ${w.time}`;
}
