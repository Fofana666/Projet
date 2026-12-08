import crypto from 'node:crypto';
import { getDb, nowISO, save } from './store.js';
import { normalizePhone } from './alerts.js';

/* =================================================================
   WhatsApp Business — Cloud API (Meta)
   -----------------------------------------------------------------
   Documentation : https://developers.facebook.com/docs/whatsapp/cloud-api
   - envoi de texte (fenêtre de 24 h)
   - envoi d'image avec légende (photo de l'article)
   - envoi de modèle (template) hors fenêtre de 24 h
   Tout échoue proprement si la configuration est incomplète.
   ================================================================= */

export const GRAPH = process.env.WA_GRAPH_URL || 'https://graph.facebook.com';

export function waConfig() {
  const s = getDb().settings;
  const version = String(s.waApiVersion || 'v20.0').replace(/[^v0-9.]/g, '');
  return {
    enabled: s.waProvider === 'cloud',
    phoneNumberId: String(s.waPhoneNumberId || '').trim(),
    token: String(s.waToken || '').trim(),
    verifyToken: String(s.waVerifyToken || '').trim(),
    appSecret: String(s.waAppSecret || '').trim(),
    apiVersion: version || 'v20.0',
    templateName: String(s.waTemplateName || '').trim(),
    templateLang: String(s.waTemplateLang || 'fr').trim(),
    useTemplate: !!s.waUseTemplate,
    sendPhoto: s.waSendPhoto !== false,
    baseUrl: `${GRAPH}/${version || 'v20.0'}`,
  };
}

export function waConfigured() {
  const c = waConfig();
  return !!(c.enabled && c.phoneNumberId && c.token);
}

export function waStatus() {
  const c = waConfig();
  return {
    enabled: c.enabled,
    configured: waConfigured(),
    hasPhoneNumberId: !!c.phoneNumberId,
    hasToken: !!c.token,
    hasVerifyToken: !!c.verifyToken,
    hasAppSecret: !!c.appSecret,
    apiVersion: c.apiVersion,
    templateName: c.templateName,
    templateLang: c.templateLang,
    useTemplate: c.useTemplate,
    sendPhoto: c.sendPhoto,
    webhookUrl: '/api/whatsapp/webhook',
    lastTest: getDb().meta.lastWaTest || null,
  };
}

/* ------------------------------------------------------------------ */
/*  Appels Graph API                                                   */
/* ------------------------------------------------------------------ */
async function graph(path, body) {
  const c = waConfig();
  if (!c.phoneNumberId || !c.token) {
    const err = new Error('API WhatsApp non configurée (Phone number ID et jeton requis)');
    err.status = 400;
    throw err;
  }
  const url = `${c.baseUrl}/${c.phoneNumberId}/${path}`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${c.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(`Réseau WhatsApp injoignable : ${err.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.error?.message || `HTTP ${res.status}`;
    const code = data?.error?.code ? ` (code ${data.error.code})` : '';
    const err = new Error(`WhatsApp : ${detail}${code}`);
    err.status = 502;
    err.waError = data?.error || null;
    throw err;
  }
  return data;
}

const toWa = (phone) => normalizePhone(phone).replace(/[^\d]/g, '');

/* ------------------------------------------------------------------ */
/*  Envois                                                             */
/* ------------------------------------------------------------------ */
/** Message texte simple (nécessite une conversation ouverte par le client) */
export async function sendText({ to, body, previewUrl = true }) {
  return graph('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toWa(to),
    type: 'text',
    text: { preview_url: !!previewUrl, body: String(body || '').slice(0, 4096) },
  });
}

/** Photo + légende (la photo de l'article, hébergée sur une URL publique) */
export async function sendImage({ to, imageUrl, caption = '' }) {
  if (!imageUrl) return sendText({ to, body: caption });
  if (String(imageUrl).startsWith('data:')) {
    // L'API Cloud exige une URL hébergée : on retombe sur le texte
    return sendText({ to, body: caption });
  }
  return graph('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toWa(to),
    type: 'image',
    image: { link: imageUrl, caption: String(caption || '').slice(0, 1024) },
  });
}

/**
 * Modèle approuvé. Les variables sont fournies dans l'ordre du modèle créé
 * dans le gestionnaire Meta : {{1}}, {{2}}, …
 */
export async function sendTemplate({ to, name, lang, variables = [] }) {
  const c = waConfig();
  const templateName = name || c.templateName;
  if (!templateName) {
    const err = new Error('Aucun modèle WhatsApp configuré (Paramètres → API WhatsApp)');
    err.status = 400;
    throw err;
  }
  const body = {
    messaging_product: 'whatsapp',
    to: toWa(to),
    type: 'template',
    template: {
      name: templateName,
      language: { code: lang || c.templateLang || 'fr' },
    },
  };
  if (variables.length) {
    body.template.components = [{
      type: 'body',
      parameters: variables.map((v) => ({ type: 'text', text: String(v ?? '').slice(0, 1024) })),
    }];
  }
  return graph('messages', body);
}

/** Envoi intelligent : image + légende, texte, ou modèle selon la config */
export async function sendRich({ to, text, imageUrl, templateVars = null }) {
  const c = waConfig();
  if (c.useTemplate) {
    return sendTemplate({ to, variables: templateVars || [text] });
  }
  if (imageUrl && c.sendPhoto && !String(imageUrl).startsWith('data:')) {
    return sendImage({ to, imageUrl, caption: text });
  }
  return sendText({ to, body: text });
}

/* ------------------------------------------------------------------ */
/*  Livraison des alertes préparées (outbox)                          */
/* ------------------------------------------------------------------ */
export async function deliverWhatsApp(entry) {
  const db = getDb();
  const meta = entry.meta || {};
  const imageUrl = meta.imageUrl || '';
  const result = await sendRich({
    to: entry.to,
    text: entry.message,
    imageUrl,
    templateVars: meta.templateVars || [entry.message],
  });
  entry.providerMessageId = result?.messages?.[0]?.id || '';
  entry.status = 'sent';
  entry.sentAt = nowISO();
  entry.lastError = '';
  entry.channel = 'whatsapp-api';
  save();
  if (meta.notifId) {
    const notif = db.notifications.find((n) => n.id === meta.notifId);
    if (notif) {
      notif.alertStatus = 'sent';
      save();
    }
  }
  return entry;
}

/* ------------------------------------------------------------------ */
/*  Webhook : statuts de livraison et messages entrants               */
/* ------------------------------------------------------------------ */
export function verifyWebhookSignature(rawBody, signature, appSecret) {
  if (!appSecret) return true; // pas de secret configuré : on accepte
  if (!signature || !rawBody) return false;
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)));
  } catch {
    return false;
  }
}

export function handleWebhookEvent(payload) {
  const db = getDb();
  db.meta.waWebhook = db.meta.waWebhook || { events: [], messages: [] };
  const summary = { statuses: [], messages: [], phoneNumberId: '' };

  for (const entry of payload?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value || {};
      summary.phoneNumberId = value?.metadata?.phone_number_id || summary.phoneNumberId;

      // statuts de livraison : sent / delivered / read / failed
      for (const st of value?.statuses || []) {
        summary.statuses.push({ id: st.id, status: st.status, to: st.recipient_id, at: st.timestamp });
        const out = (db.outbox || []).find((o) => o.providerMessageId === st.id);
        if (out) {
          if (st.status === 'failed') {
            out.status = 'failed';
            out.lastError = st?.errors?.[0]?.title || 'Échec côté WhatsApp';
          } else if (['sent', 'delivered', 'read'].includes(st.status)) {
            out.status = 'sent';
            out.deliveryStatus = st.status;
          }
          out.updatedAt = nowISO();
        }
      }

      // messages entrants (le propriétaire peut répondre « stock », « jour », …)
      for (const msg of value?.messages || []) {
        summary.messages.push({ from: msg.from, type: msg.type, text: msg.text?.body || '' });
        db.meta.waWebhook.messages.unshift({
          from: msg.from,
          text: msg.text?.body || '',
          type: msg.type,
          at: nowISO(),
        });
      }
    }
  }

  db.meta.waWebhook.events.unshift({ at: nowISO(), summary });
  db.meta.waWebhook.events = db.meta.waWebhook.events.slice(0, 30);
  db.meta.waWebhook.messages = db.meta.waWebhook.messages.slice(0, 50);
  db.meta.waLastWebhookAt = nowISO();
  save();
  return summary;
}

/* ------------------------------------------------------------------ */
/*  Test de connexion                                                  */
/* ------------------------------------------------------------------ */
export async function testConnection() {
  const c = waConfig();
  if (!c.phoneNumberId || !c.token) {
    const err = new Error('Renseignez le Phone number ID et le jeton d’accès');
    err.status = 400;
    throw err;
  }
  // Lecture des informations du numéro : valide jeton + identifiant
  const url = `${c.baseUrl}/${c.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${c.token}` } });
  const data = await res.json().catch(() => ({}));
  const db = getDb();
  if (!res.ok) {
    db.meta.lastWaTest = {
      ok: false,
      at: nowISO(),
      error: data?.error?.message || `HTTP ${res.status}`,
    };
    save();
    const err = new Error(`Connexion refusée : ${data?.error?.message || `HTTP ${res.status}`}`);
    err.status = 502;
    throw err;
  }
  db.meta.lastWaTest = {
    ok: true,
    at: nowISO(),
    displayPhoneNumber: data.display_phone_number || '',
    verifiedName: data.verified_name || '',
    quality: data.quality_rating || '',
  };
  save();
  return db.meta.lastWaTest;
}
