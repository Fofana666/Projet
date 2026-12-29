/* ==================================================================
   Paiements en ligne (commandes hébergées)
   ------------------------------------------------------------------
   Une commande en ligne est distincte de la vente caisse :
     pending  → un prestataire de paiement hébergé encaisse le client
     paid     → la vente est créée (stock, comptabilité, fidélité,
                notifications) et la commande la référence
     failed   → l’encaissement a échoué (le stock réservé est rendu)
     expired  → le délai de réservation est dépassé
     refunded → remboursée (stock réintégré, sortie comptable)

   Prestataires (choisis selon le pays et la devise) :
     - Stripe   : carte bancaire, zone euro, États-Unis…
     - Mollie   : carte bancaire / wallets, zone euro
     - Paystack : cartes et Mobile Money en Afrique de l’Ouest
     - Démo     : page locale `/p/:token` qui simule l’encaissement
                  pour tester le parcours complet sans compte.

   Webhook signé et idempotent : chaque événement est enregistré dans
   `db.paymentEvents` avec l’identifiant fourni par le prestataire ;
   un événement déjà traité est ignoré sans erreur (les prestataires
   renvoient les notifications tant qu’ils ne reçoivent pas de 200).
   ================================================================== */
import crypto from 'node:crypto';
import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';
import { notify } from './events.js';
import { addMovement, checkStockAlerts } from './logic.js';
import { postSale, postExpense, vatOf } from './accounting.js';
import { promoForProduct } from './commerce.js';
import { variantStockMove } from './catalog.js';
import { broadcastSale } from './live.js';

const TXT = {
  pending: 'En attente de paiement',
  paid: 'Payée',
  failed: 'Échouée',
  expired: 'Expirée',
  refunded: 'Remboursée',
};

const PRIMARY_ZONE = new Set(['FR', 'BE', 'LU', 'NL', 'IE', 'PT', 'ES', 'IT', 'AT', 'DE', 'FI', 'GR', 'SK', 'SI', 'EE', 'LV', 'LT', 'CY', 'MT', 'HR', 'US', 'GB', 'CH', 'NO', 'SE', 'DK', 'CA', 'AU', 'NZ', 'JP', 'SG']);
const PAYSTACK_ZONE = new Set(['NG', 'GH', 'KE', 'ZA', 'EG', 'RW', 'UG', 'TZ', 'ZM', 'ZW', 'SN', 'CI', 'CM', 'BJ', 'BF', 'ML', 'NE', 'TG', 'GN', 'CD', 'CG', 'GA', 'MG', 'MU', 'MW', 'NA', 'BW', 'LS', 'SZ', 'AO', 'MZ', 'CV', 'GM', 'SL', 'LR', 'SD', 'ET', 'TN', 'MA', 'DZ', 'LY', 'DJ', 'SO', 'BI', 'TD', 'CF', 'MR', 'KM', 'SC', 'ST', 'RE']);

const ZERO_DECIMAL = new Set(['FCFA', 'XOF', 'XAF', 'GNF', 'RWF', 'BIF', 'DJF', 'KMF', 'UGX', 'VND', 'IDR', 'KRW', 'CLP', 'PYG', 'ISK', 'VUV']);
const TO_CURRENCY = {
  XOF: 'XOF', FCFA: 'XOF', XAF: 'XAF', GNF: 'GNF', RWF: 'RWF', BIF: 'BIF', UGX: 'UGX', DJF: 'DJF',
  NGN: 'NGN', GHS: 'GHS', KES: 'KES', ZAR: 'ZAR', USD: 'USD', GBP: 'GBP', CHF: 'CHF', CAD: 'CAD',
  MGA: 'MGA', TZS: 'TZS', ZMW: 'ZMW', MWK: 'MWK', MZN: 'MZN', SLL: 'SLL', LRD: 'LRD', GMD: 'GMD',
};

export function isoCurrency(currency) {
  const cur = String(currency || 'FCFA').trim().toUpperCase();
  return TO_CURRENCY[cur] || cur || 'XOF';
}
export function isZeroDecimal(currency) {
  return ZERO_DECIMAL.has(isoCurrency(currency)) || ZERO_DECIMAL.has(String(currency || '').toUpperCase());
}
export function minorUnits(amount, currency) {
  return isZeroDecimal(currency) ? Math.round(Number(amount) || 0) : Math.round((Number(amount) || 0) * 100);
}
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;

/* ------------------------------------------------------------------ */
/*  Choix du prestataire                                                */
/* ------------------------------------------------------------------ */
/* Paiements simulés (« démo ») : INTERDITS par défaut. Un paiement simulé
   ne doit jamais valider une vente ni un abonnement dans une boutique
   réelle sans que quelqu’un l’ait explicitement activé pour tester :
   soit par la variable serveur GESTISTOCK_DEMO_PAYMENTS=1 (opérateur de
   l’instance), soit par le réglage « Autoriser les paiements simulés »
   de la boutique. Sans cela, aucun repli automatique vers la démo. */
/* Autorisation globale (opérateur du serveur uniquement, variable
   d’environnement). C’est la SEULE qui peut valoir pour l’abonnement
   GestiStock : le réglage « paiements simulés » d’une boutique ne doit
   jamais permettre de valider l’abonnement dû à l’éditeur. */
export function envDemoPaymentsAllowed() {
  return ['1', 'true', 'yes'].includes(String(process.env.GESTISTOCK_DEMO_PAYMENTS || '').toLowerCase());
}

export function demoPaymentsAllowed(settings = {}) {
  return envDemoPaymentsAllowed() || settings?.demoPaymentsEnabled === true;
}

export function providerFor(settings = getDb().settings) {
  const configured = String(settings.paymentProvider || 'auto');
  const country = String(settings.paymentCountry || settings.ownerPhoneCountry || '').toUpperCase();
  const baseCurrency = isoCurrency(settings.currency);
  if (configured && configured !== 'auto') return configured;
  if (country) {
    if (PAYSTACK_ZONE.has(country)) return 'paystack';
    if (PRIMARY_ZONE.has(country)) {
      return baseCurrency === 'EUR' && settings.mollieApiKey && !settings.stripeSecretKey ? 'mollie' : 'stripe';
    }
  }
  if (['EUR', 'USD', 'GBP', 'CHF', 'CAD'].includes(baseCurrency)) return 'stripe';
  if (['NGN', 'GHS', 'KES', 'ZAR'].includes(baseCurrency)) return 'paystack';
  /* Devises d’Afrique de l’Ouest / centrale (FCFA…) : Paystack.
     Dernier repli : Stripe — sans ses clés, la création de commande est
     bloquée. Jamais la démo en implicite : elle validerait un paiement
     que personne n’a réellement encaissé. */
  if (['XOF', 'XAF', 'GNF', 'MGA', 'RWF', 'BIF', 'DJF', 'KMF', 'UGX'].includes(baseCurrency)) return 'paystack';
  return 'stripe';
}

export function providerLabel(provider) {
  return { stripe: 'Stripe', mollie: 'Mollie', paystack: 'Paystack', demo: 'Démonstration (simulé)' }[provider] || provider;
}

export function providerStatus(settings = getDb().settings) {
  const provider = providerFor(settings);
  /* La démo n’est « prête » que si un humain l’a explicitement autorisée
     (variable serveur ou réglage boutique) : sinon, pas de clés = bloqué. */
  const ready = {
    stripe: !!settings.stripeSecretKey,
    mollie: !!settings.mollieApiKey,
    paystack: !!settings.paystackSecretKey,
    demo: demoPaymentsAllowed(settings),
  }[provider] || false;
  const missing = {
    stripe: ['stripeSecretKey', 'stripeWebhookSecret'],
    mollie: ['mollieApiKey'],
    paystack: ['paystackSecretKey'],
    demo: [],
  }[provider] || [];
  return {
    provider, label: providerLabel(provider), ready,
    missing: ready ? [] : missing,
    country: settings.paymentCountry || settings.ownerPhoneCountry || '',
  };
}

export function publicBaseUrl(req, settings = getDb().settings) {
  const configured = String(settings.paymentPublicBaseUrl || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const proto = String(req?.protocol || 'http');
  return `${proto}://${req?.get?.('host') || 'localhost'}`;
}

/* ------------------------------------------------------------------ */
/*  Accès aux collections                                               */
/* ------------------------------------------------------------------ */
const orders = () => { const d = getDb(); if (!Array.isArray(d.paymentOrders)) d.paymentOrders = []; return d.paymentOrders; };
const events = () => { const d = getDb(); if (!Array.isArray(d.paymentEvents)) d.paymentEvents = []; return d.paymentEvents; };
const findOrder = (idOrToken) => orders().find((o) => o.id === idOrToken || o.token === idOrToken || o.number === idOrToken);

/* Objets de commande particuliers (ex. abonnement) : au paiement confirmé
   ils ne deviennent pas une vente caisse, mais déclenchent leur propre
   traitement (activation de l’abonnement…). Enregistrés par les modules
   (server/billing.js). Une commande sans « purpose » reste une vente. */
const orderPurposes = new Map();
export function registerOrderPurpose(purpose, handlers = {}) {
  if (purpose) orderPurposes.set(String(purpose), handlers || {});
  return orderPurposes.has(String(purpose));
}
const purposeOf = (order) => orderPurposes.get(String(order?.purpose || '')) || null;
const isSaleOrder = (order) => !order?.purpose;

/* Clés et réglages à utiliser pour une commande : un module (abonnement)
   peut fournir ses propres identifiants d’encaissement (ceux de l’éditeur)
   à la place de ceux du commerçant. */
export function credentialsFor(order, settings = getDb().settings) {
  const purpose = purposeOf(order);
  if (purpose?.credentials) {
    try { return purpose.credentials(settings) || settings; } catch { return settings; }
  }
  return settings;
}
const purposeCredentials = (purpose, settings) => {
  try { return orderPurposes.get(String(purpose || ''))?.credentials?.(settings) || settings; } catch { return settings; };
};

function orderOut(o, d = getDb()) {
  return {
    ...o,
    simulated: o.simulated === true || o.provider === 'demo',
    statusLabel: TXT[o.status] || o.status,
    storeName: d.stores?.find((s) => s.id === o.storeId)?.name || o.storeName || '',
    saleNumber: o.saleId ? (d.sales.find((s) => s.id === o.saleId)?.number || o.saleNumber || '') : (o.saleNumber || ''),
  };
}

function nextNumber(d) {
  const prefix = d.settings.onlineOrderPrefix || 'CMD';
  const year = new Date().getFullYear();
  const last = orders().filter((o) => String(o.number || '').startsWith(`${prefix}-${year}-`))
    .reduce((m, o) => { const n = Number(String(o.number).split('-').pop()); return Number.isFinite(n) ? Math.max(m, n) : m; }, 0);
  return `${prefix}-${year}-${String(last + 1).padStart(4, '0')}`;
}

/* ------------------------------------------------------------------ */
/*  Sessions de paiement hébergées                                      */
/* ------------------------------------------------------------------ */
async function createSession(order, settings, baseUrl, fetchImpl = globalThis.fetch) {
  const provider = order.provider;
  const base = baseUrl.replace(/\/+$/, '');
  const currency = order.providerCurrency;
  const amountMinor = minorUnits(order.providerAmount, currency);
  const productLabel = order.label || `${settings.businessName || 'GestiStock'} — commande ${order.number}`;
  const metadata = {
    orderId: order.id, orderNumber: order.number, storeId: order.storeId,
    ...(order.purpose ? { purpose: order.purpose } : {}),
  };

  if (provider === 'demo') {
    /* Garde-fou : sans autorisation explicite, la démo ne doit jamais
       servir de page de paiement « prête à encaisser ». */
    if (!demoPaymentsAllowed(credentialsFor(order, settings))) {
      throw Object.assign(new Error('Paiements simulés (démo) non autorisés sur cette instance : aucun paiement réel ne serait encaissé. Configurez un prestataire réel (Stripe, Mollie, Paystack) ou, pour tester, activez explicitement la démo (réglage « Autoriser les paiements simulés » ou GESTISTOCK_DEMO_PAYMENTS=1).'), { status: 409, code: 'demo_payments_not_allowed' });
    }
    return { checkoutUrl: `${base}/p/${order.token}`, providerId: `demo_${order.id}`, kind: 'demo' };
  }
  if (provider === 'stripe') {
    const key = settings.stripeSecretKey;
    if (!key) throw new Error('Clé secrète Stripe manquante (Paramètres → Paiements en ligne).');
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('success_url', `${base}/p/${order.token}?status=success&session_id={CHECKOUT_SESSION_ID}`);
    form.set('cancel_url', `${base}/p/${order.token}?status=cancel`);
    form.set('client_reference_id', order.id);
    if (order.customerEmail) form.set('customer_email', order.customerEmail);
    form.set('line_items[0][quantity]', '1');
    form.set('line_items[0][price_data][currency]', currency.toLowerCase());
    form.set('line_items[0][price_data][unit_amount]', String(amountMinor));
    form.set('line_items[0][price_data][product_data][name]', productLabel);
    for (const [k, v] of Object.entries(metadata)) form.set(`metadata[${k}]`, v);
    const response = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Stripe : ${data?.error?.message || `erreur HTTP ${response.status}`}`);
    return { checkoutUrl: data.url, providerId: data.id, kind: 'stripe' };
  }
  if (provider === 'mollie') {
    const key = settings.mollieApiKey;
    if (!key) throw new Error('Clé API Mollie manquante (Paramètres → Paiements en ligne).');
    const response = await fetchImpl('https://api.mollie.com/v2/payments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: { currency, value: isZeroDecimal(currency) ? String(Math.round(order.providerAmount)) : Number(order.providerAmount).toFixed(2) },
        description: productLabel,
        redirectUrl: `${base}/p/${order.token}`,
        webhookUrl: `${base}/api/payments/webhook/mollie`,
        metadata,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Mollie : ${data?.detail || data?.title || `erreur HTTP ${response.status}`}`);
    const link = data?._links?.checkout?.href;
    if (!link) throw new Error('Mollie : lien de paiement absent de la réponse');
    return { checkoutUrl: link, providerId: data.id, kind: 'mollie' };
  }
  if (provider === 'paystack') {
    const key = settings.paystackSecretKey;
    if (!key) throw new Error('Clé secrète Paystack manquante (Paramètres → Paiements en ligne).');
    const response = await fetchImpl('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: order.customerEmail || 'client@gestistock.app',
        amount: amountMinor,
        currency,
        callback_url: `${base}/p/${order.token}`,
        reference: order.providerRef,
        metadata,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.status) throw new Error(`Paystack : ${data?.message || `erreur HTTP ${response.status}`}`);
    const link = data?.data?.authorization_url;
    if (!link) throw new Error('Paystack : lien de paiement absent de la réponse');
    return { checkoutUrl: link, providerId: String(data?.data?.reference || order.providerRef), kind: 'paystack' };
  }
  throw new Error(`Prestataire de paiement inconnu : ${provider}`);
}

async function verifySession(order, settings = getDb().settings, fetchImpl = globalThis.fetch) {
  const provider = order.provider;
  /* La démo ne « confirme » un paiement que si elle a été explicitement
     autorisée (test). Sinon : aucun statut ne peut devenir « payé » —
     c’est ce qui empêchait un faux paiement d’être validé automatiquement. */
  if (provider === 'demo') return demoPaymentsAllowed(credentialsFor(order, settings)) ? 'paid' : 'pending';
  if (provider === 'stripe') {
    const response = await fetchImpl(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(order.providerId)}`, {
      headers: { Authorization: `Bearer ${settings.stripeSecretKey}` },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Stripe : ${data?.error?.message || `erreur HTTP ${response.status}`}`);
    if (data.payment_status === 'paid') return 'paid';
    if (data.status === 'expired') return 'expired';
    return 'pending';
  }
  if (provider === 'mollie') {
    const response = await fetchImpl(`https://api.mollie.com/v2/payments/${encodeURIComponent(order.providerId)}`, {
      headers: { Authorization: `Bearer ${settings.mollieApiKey}` },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Mollie : ${data?.detail || `erreur HTTP ${response.status}`}`);
    if (data.status === 'paid') return 'paid';
    if (['canceled', 'expired', 'failed'].includes(data.status)) return 'failed';
    return 'pending';
  }
  if (provider === 'paystack') {
    const response = await fetchImpl(`https://api.paystack.co/transaction/verify/${encodeURIComponent(order.providerRef)}`, {
      headers: { Authorization: `Bearer ${settings.paystackSecretKey}` },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.status) throw new Error(`Paystack : ${data?.message || `erreur HTTP ${response.status}`}`);
    const st = data?.data?.status;
    if (st === 'success') return 'paid';
    if (['failed', 'abandoned', 'reversed'].includes(st)) return 'failed';
    return 'pending';
  }
  return 'pending';
}

/* ------------------------------------------------------------------ */
/*  Webhooks                                                            */
/* ------------------------------------------------------------------ */
export function verifyStripeSignature(rawBody, signatureHeader, secret, nowMs = Date.now()) {
  if (!secret) return false;
  const parts = String(signatureHeader || '').split(',').map((p) => p.split('='));
  const timestamp = Number(parts.find(([k]) => k === 't')?.[1] || 0);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!timestamp || !signatures.length) return false;
  if (Math.abs(nowMs / 1000 - timestamp) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  const expectedBuf = Buffer.from(expected);
  return signatures.some((sig) => {
    try {
      const s = Buffer.from(sig);
      return s.length === expectedBuf.length && crypto.timingSafeEqual(s, expectedBuf);
    } catch { return false; }
  });
}

export function verifyPaystackSignature(rawBody, signature, secret) {
  if (!secret) return false;
  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(expected); const b = Buffer.from(String(signature || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}

export function parseWebhook(provider, payload) {
  if (provider === 'stripe') {
    const event = payload?.type || 'unknown';
    const obj = payload?.data?.object || {};
    const meta = obj.metadata || {};
    if (event === 'checkout.session.completed' || event === 'checkout.session.async_payment_succeeded') {
      return { eventId: payload.id, type: 'paid', orderId: meta.orderId, providerId: obj.id, amount: obj.amount_total, currency: obj.currency, raw: event };
    }
    if (event === 'checkout.session.async_payment_failed') return { eventId: payload.id, type: 'failed', orderId: meta.orderId, providerId: obj.id, raw: event };
    if (event === 'checkout.session.expired') return { eventId: payload.id, type: 'expired', orderId: meta.orderId, providerId: obj.id, raw: event };
    if (['charge.refunded', 'refund.updated', 'charge.refund.updated'].includes(event)) {
      return { eventId: payload.id, type: 'refunded', orderId: meta.orderId, providerId: obj.payment_intent || obj.id, raw: event };
    }
    return { eventId: payload.id || `stripe:${event}:${Date.now()}`, type: 'ignored', raw: event };
  }
  if (provider === 'mollie') {
    const providerId = payload?.id;
    return { eventId: `mollie:${providerId}:${payload?.status || payload?.resource || 'update'}`, type: 'refresh', providerId, raw: payload?.resource || 'payment' };
  }
  if (provider === 'paystack') {
    const ev = payload?.event || 'unknown';
    const data = payload?.data || {};
    const orderId = data.metadata?.orderId;
    if (ev === 'charge.success') return { eventId: `paystack:${data.id}:charge.success`, type: 'paid', orderId, providerId: String(data.reference || data.id), amount: data.amount, currency: data.currency, raw: ev };
    if (ev === 'charge.failed') return { eventId: `paystack:${data.id}:charge.failed`, type: 'failed', orderId, providerId: String(data.reference || data.id), raw: ev };
    if (ev === 'refund.processed') return { eventId: `paystack:${data.id || data.transaction_reference || data.reference}:refund`, type: 'refunded', orderId, providerId: String(data.transaction_reference || data.reference || ''), raw: ev };
    return { eventId: `paystack:${payload?.event}:${data.id || data.reference || Date.now()}`, type: 'ignored', raw: ev };
  }
  return { eventId: `unknown:${Date.now()}`, type: 'ignored' };
}

/* ------------------------------------------------------------------ */
/*  Réservation de stock                                                */
/* ------------------------------------------------------------------ */
export function reservedQty(db, productId, exceptOrderId = null, now = Date.now()) {
  let qty = 0;
  for (const order of db.paymentOrders || []) {
    if (order.id === exceptOrderId) continue;
    if (order.purpose) continue;
    if (order.status !== 'pending' || !order.reservesStock) continue;
    const exp = Date.parse(order.expiresAt || 0);
    if (exp && exp < now) continue;
    for (const it of order.items || []) if (it.productId === productId) qty += Number(it.qty || 0);
  }
  return qty;
}

export function stockProblem(db, items) {
  const problems = [];
  for (const it of items) {
    const product = db.products.find((p) => p.id === it.productId);
    if (!product) { problems.push({ productId: it.productId, name: it.productName || it.name || '?', reason: 'Produit introuvable' }); continue; }
    if (product.kind === 'service') continue;
    const reserved = reservedQty(db, product.id);
    const available = Number(product.stock || 0) - reserved;
    if (it.qty > available) {
      problems.push({
        productId: product.id, name: product.name, requested: it.qty, available: Math.max(0, available),
        reason: available <= 0 ? 'Rupture de stock' : `Stock insuffisant (${Math.max(0, available)} disponible${reserved ? `, ${reserved} réservé` : ''})`,
      });
    }
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/*  Cycle de vie                                                        */
/* ------------------------------------------------------------------ */
function releaseReservation(order, reason) {
  order.reservationReleasedAt = nowISO();
  order.reservationReleasedReason = reason;
  order.reservesStock = false;
}

/* Transforme une commande payée en vente caisse (une seule fois). */
export function completeOnlineSale(order, { actorName = 'Paiement en ligne' } = {}) {
  const d = getDb();
  if (order.saleId) {
    const existing = d.sales.find((s) => s.id === order.saleId);
    if (existing) return existing;
  }
  const settings = d.settings;
  const seq = d.sales.filter((x) => x.storeId === order.storeId).length + 1;
  const items = [];
  let subtotal = 0;
  for (const it of order.items || []) {
    const product = d.products.find((p) => p.id === it.productId);
    const listed = Number(it.unitPrice ?? product?.price ?? 0);
    let price = listed;
    let promoLabel = '';
    const variant = (product?.variants || []).find((v) => v.id === it.variantId);
    if (product && !variant) {
      const promo = promoForProduct(product, d);
      if (promo) { price = promo.price; promoLabel = promo.label; }
    }
    const qty = Number(it.qty || 0);
    const discount = Number(it.discount || 0);
    const lineTotal = Math.max(0, round(qty * price - discount));
    subtotal += lineTotal;
    items.push({
      productId: it.productId,
      name: variant?.name ? `${product?.name || it.productName || 'Article'} — ${variant.name}` : (product?.name || it.productName || 'Article'),
      variantId: it.variantId || undefined,
      variantName: it.variantName || variant?.name || undefined,
      qty, price, cost: Number(variant?.cost ?? product?.cost ?? 0),
      kind: product?.kind || 'product',
      promoLabel,
      saved: promoLabel ? Math.round((listed - price) * qty) : 0,
      lineTotal,
      ...(discount ? { discount } : {}),
    });
  }
  if (!items.length) subtotal = Number(order.subtotal || 0);
  const discount = Math.max(0, Number(order.discount || 0));
  const base = Math.max(0, subtotal - discount);
  const taxRate = Number(settings.taxRate || 0);
  const tax = Math.round(base * (taxRate / 100));
  const total = base + tax;
  const sale = {
    id: uid('sal_'),
    storeId: order.storeId,
    storeName: d.stores.find((s) => s.id === order.storeId)?.name || order.storeName || '',
    number: `${settings.receiptPrefix || 'VT'}-${String(seq).padStart(4, '0')}`,
    items, subtotal, discount, tax, taxRate,
    total: total > 0 ? total : Number(order.total || 0),
    paid: total > 0 ? total : Number(order.total || 0),
    change: 0,
    paymentMethod: order.provider === 'demo' ? 'en ligne (simulé)' : 'en ligne',
    simulated: order.provider === 'demo' || order.simulated === true,
    clientId: order.clientId || '',
    clientName: order.customerName || d.clients.find((c) => c.id === order.clientId)?.name || 'Client en ligne',
    clientPhone: order.customerPhone || '',
    cashierId: 'online',
    cashierName: actorName,
    note: `Commande en ligne ${order.number} · ${providerLabel(order.provider)}`,
    onlineOrderId: order.id,
    onlineOrderNumber: order.number,
    onlineProvider: order.provider,
    onlineProviderRef: order.providerId || order.providerRef || '',
    onlinePaidAt: order.paidAt || nowISO(),
    source: 'online',
    cancelled: false,
    createdAt: order.paidAt || nowISO(),
  };
  sale.subtotal = sale.subtotal || round(sale.total + discount);
  /* Fidélité : cumul des points pour un client identifié */
  const client = order.clientId ? d.clients.find((c) => c.id === order.clientId) : null;
  if (client && settings.loyaltyEnabled) {
    const earned = Math.floor(Math.max(0, sale.total) / Math.max(1, Number(settings.loyaltyPointPerAmount || 1000)));
    client.points = Number(client.points || 0) + earned;
    client.latestVisitAt = nowISO();
    sale.loyalty = { earned, used: Math.round(Number(order.redeemPoints || 0)), balance: client.points };
  }
  sale.savedByPromo = items.reduce((s, it) => s + Number(it.saved || 0), 0);
  d.sales.unshift(sale);
  for (const it of items) {
    if (it.kind === 'service') continue;
    addMovement({
      productId: it.productId, type: 'out', qty: it.qty,
      reason: `Vente en ligne ${order.number}`, actor: actorName, ref: sale.id,
    });
    if (it.variantId) variantStockMove(d.products.find((p) => p.id === it.productId), it.variantId, it.qty, 'out');
  }
  try { postSale(d, sale, { vatAmount: vatOf(sale.total, d) }); } catch (err) { console.error('Comptabilité vente en ligne :', err.message); }
  order.saleId = sale.id;
  order.saleNumber = sale.number;
  try { broadcastSale(d, sale); } catch { /* caisse en direct indisponible */ }
  try {
    if (settings.notifyOnEverySale) {
      notify({
        type: 'sale', severity: 'success', storeId: order.storeId,
        title: `Vente en ligne ${sale.number} — ${Number(sale.total).toLocaleString('fr-FR')} ${settings.currency || ''}`,
        message: `${items.map((it) => `${it.qty}× ${it.name}`).join(', ')} · payée par ${providerLabel(order.provider)}`,
        actor: order.customerName || 'Client en ligne',
        meta: { saleId: sale.id, onlineOrderId: order.id, storeId: order.storeId },
      });
    }
  } catch { /* notification facultative */ }
  return sale;
}

export function markExpired(order, actor = 'Système') {
  if (order.status !== 'pending') return false;
  order.status = 'expired';
  order.expiredAt = nowISO();
  releaseReservation(order, 'expired');
  audit({ action: 'payment_expire', actor: { id: 'system', name: actor, role: 'owner' }, storeId: order.storeId, target: order.id, label: `Commande ${order.number} expirée`, severity: 'info' });
  return true;
}

export function markFailed(order, reason, actor = 'Système') {
  if (order.status !== 'pending') return false;
  order.status = 'failed';
  order.failedAt = nowISO();
  order.failureReason = reason || 'Paiement refusé';
  releaseReservation(order, 'failed');
  audit({ action: 'payment_failed', actor: { id: 'system', name: actor, role: 'owner' }, storeId: order.storeId, target: order.id, label: `Paiement échoué pour ${order.number}`, severity: 'warning', reason: order.failureReason });
  notify({
    type: 'online_payment', severity: 'warning', storeId: order.storeId,
    title: 'Paiement en ligne échoué',
    message: `La commande ${order.number} (${Number(order.total).toLocaleString('fr-FR')} ${order.currency}) n’a pas été payée : ${order.failureReason}. Le stock réservé est de nouveau disponible.`,
    actor, meta: { orderId: order.id, storeId: order.storeId },
  });
  return true;
}

export function markPaid(order, { providerRef = '', actorName = 'Paiement en ligne' } = {}) {
  if (order.status !== 'pending' && order.status !== 'paid') {
    order.latePaymentAt = nowISO();
    order.latePaymentRef = providerRef || '';
    audit({ action: 'payment_webhook_ignored', actor: { id: 'system', name: 'Système', role: 'owner' }, storeId: order.storeId, target: order.id, label: `Paiement reçu pour une commande ${TXT[order.status] || order.status}`, severity: 'warning' });
    save();
    return false;
  }
  const wasPending = order.status === 'pending';
  order.status = 'paid';
  if (!order.paidAt) order.paidAt = nowISO();
  if (providerRef) order.providerId = providerRef;
  releaseReservation(order, 'paid');
  const purpose = purposeOf(order);
  if (purpose?.onPaid) {
    try {
      purpose.onPaid(order, { actorName });
    } catch (err) {
      console.error('Commande ' + order.number + ' :', err.message);
      order.failureReason = 'Activation impossible : ' + err.message;
      save({ immediate: true });
      return false;
    }
    if ((order.provider === 'demo' || order.simulated) && wasPending) {
      order.simulated = true;
      audit({ action: 'payment_paid_simulated', actor: { id: 'system', name: actorName, role: 'owner' }, storeId: order.storeId, target: order.id, label: `Commande ${order.number} payée EN MODE SIMULÉ (aucun encaissement réel)`, severity: 'warning', after: { total: order.total, provider: order.provider, simulated: true } });
      notify({
        type: 'online_payment', severity: 'warning', storeId: order.storeId,
        title: '⚠️ Paiement simulé — aucun argent reçu',
        message: `La commande ${order.number} a été validée par la DÉMONSTRATION (pas de vrai paiement). Montant simulé : ${Number(order.total).toLocaleString('fr-FR')} ${order.currency}.`,
        actor: actorName, meta: { orderId: order.id, storeId: order.storeId, simulated: true },
      });
    }
    save({ immediate: true });
    return true;
  }
  let sale = null;
  try {
    sale = completeOnlineSale(order, { actorName });
  } catch (err) {
    console.error('Vente en ligne :', err.message);
    order.status = 'failed';
    order.failedAt = nowISO();
    order.failureReason = `Vente impossible : ${err.message}`;
    releaseReservation(order, 'failed');
    audit({ action: 'payment_failed', actor: { id: 'system', name: actorName, role: 'owner' }, storeId: order.storeId, target: order.id, label: `Vente impossible pour ${order.number}`, severity: 'warning', reason: order.failureReason });
    save({ immediate: true });
    return false;
  }
  if (wasPending) {
    if (order.provider === 'demo' || order.simulated) {
      /* Paiement simulé (mode démo explicitement autorisé) : il ne doit
         jamais ressembler à de l’argent réel dans les alertes et le
         journal — sinon le propriétaire croit avoir été payé. */
      order.simulated = true;
      audit({ action: 'payment_paid_simulated', actor: { id: 'system', name: actorName, role: 'owner' }, storeId: order.storeId, target: order.id, label: `Commande ${order.number} payée EN MODE SIMULÉ (aucun encaissement réel) · vente ${sale?.number || ''}`, severity: 'warning', after: { total: order.total, provider: order.provider, simulated: true } });
      notify({
        type: 'online_payment', severity: 'warning', storeId: order.storeId,
        title: '⚠️ Paiement simulé — aucun argent reçu',
        message: `La commande ${order.number} a été validée par la DÉMONSTRATION (pas de vrai paiement). Montant simulé : ${Number(order.total).toLocaleString('fr-FR')} ${order.currency}. Désactivez les paiements simulés en production.`,
        actor: actorName, meta: { orderId: order.id, saleId: order.saleId, storeId: order.storeId, simulated: true },
      });
    } else {
      audit({ action: 'payment_paid', actor: { id: 'system', name: actorName, role: 'owner' }, storeId: order.storeId, target: order.id, label: `Commande ${order.number} payée · vente ${sale?.number || ''}`, severity: 'success', after: { total: order.total, provider: order.provider } });
      notify({
        type: 'online_payment', severity: 'success', storeId: order.storeId,
        title: 'Paiement en ligne reçu',
        message: `Commande ${order.number} payée (${Number(order.total).toLocaleString('fr-FR')} ${order.currency})${sale?.number ? ` · vente ${sale.number}` : ''}.`,
        actor: actorName, meta: { orderId: order.id, saleId: order.saleId, storeId: order.storeId },
      });
    }
  }
  save({ immediate: true });
  return true;
}

export function markRefunded(order, { reason = 'Remboursement', actorName = 'Système', restock = true } = {}) {
  if (order.status === 'refunded') return false;
  const d = getDb();
  order.previousStatus = order.status;
  order.status = 'refunded';
  order.refundedAt = nowISO();
  order.refundReason = reason;
  order.refundedBy = actorName;
  const purpose = purposeOf(order);
  if (purpose?.onRefunded) {
    try {
      purpose.onRefunded(order, { reason, actorName });
    } catch (err) {
      console.error('Remboursement ' + order.number + ' :', err.message);
    }
    save({ immediate: true });
    return true;
  }
  if (restock && order.saleId) {
    const sale = d.sales.find((s) => s.id === order.saleId);
    if (sale && !sale.refundedOnline) {
      for (const it of sale.items || []) {
        const p = d.products.find((x) => x.id === it.productId);
        if (!p || p.kind === 'service') continue;
        addMovement({ productId: p.id, type: 'in', qty: Number(it.qty || 0), reason: `Remboursement ${order.number}`, actor: actorName, ref: order.id });
        if (it.variantId) variantStockMove(p, it.variantId, it.qty, 'in');
      }
      sale.cancelled = true;
      sale.cancelledAt = nowISO();
      sale.cancelReason = `Remboursement en ligne — ${reason}`;
      sale.refundedOnline = true;
      try {
        postExpense(d, {
          id: uid('exp_'), storeId: order.storeId, label: `Remboursement commande ${order.number}`, category: 'Remboursement',
          amount: order.total, paymentMethod: 'en ligne', date: new Date().toISOString().slice(0, 10),
          supplier: order.customerName || 'Client en ligne', note: reason, createdAt: nowISO(), createdBy: actorName, refundOf: order.id,
        });
      } catch (err) { console.error('Comptabilité remboursement :', err.message); }
    }
  }
  audit({ action: 'payment_refund', actor: { id: 'system', name: actorName, role: 'owner' }, storeId: order.storeId, target: order.id, label: `Commande ${order.number} remboursée`, severity: 'warning', reason });
  notify({
    type: 'online_payment', severity: 'warning', storeId: order.storeId,
    title: 'Paiement en ligne remboursé',
    message: `Commande ${order.number} remboursée (${Number(order.total).toLocaleString('fr-FR')} ${order.currency})${restock && order.saleId ? ' · stock réintégré' : ''}.`,
    actor: actorName, meta: { orderId: order.id, storeId: order.storeId },
  });
  save({ immediate: true });
  return true;
}

/* ---------- Traitement d’un webhook (idempotent) ---------- */
export async function processEvent(provider, rawPayload, { event = null, rawBody = '', fetchImpl = globalThis.fetch } = {}) {
  const d = getDb();
  const parsed = event || parseWebhook(provider, rawPayload);
  const evId = String(parsed.eventId || `${provider}:${crypto.createHash('sha1').update(rawBody || JSON.stringify(rawPayload)).digest('hex').slice(0, 16)}`);
  if (events().find((e) => e.eventId === evId)) return { ok: true, duplicate: true, eventId: evId, type: parsed.type };
  const record = {
    id: uid('pev_'), eventId: evId, provider, type: parsed.type, rawType: parsed.raw || '',
    orderId: parsed.orderId || null, providerId: parsed.providerId || '',
    receivedAt: nowISO(), outcome: 'ignored',
  };
  events().unshift(record);
  if (events().length > 600) d.paymentEvents.length = 600;

  let order = parsed.orderId ? findOrder(parsed.orderId) : null;
  if (!order && parsed.providerId) order = orders().find((o) => o.providerId === parsed.providerId || o.providerRef === parsed.providerId);
  if (!order && parsed.type !== 'ignored') {
    record.outcome = 'order_not_found';
    save();
    return { ok: true, ignored: true, eventId: evId, reason: 'Commande introuvable' };
  }
  if (parsed.type === 'refresh' && order) {
    try {
      const status = await verifySession(order, credentialsFor(order, d.settings), fetchImpl);
      if (status === 'paid') { markPaid(order, { providerRef: order.providerId, actorName: providerLabel(provider) }); record.outcome = 'paid'; }
      else if (status === 'expired') { markExpired(order, providerLabel(provider)); record.outcome = 'expired'; }
      else if (status === 'failed') { markFailed(order, 'Paiement refusé ou annulé', providerLabel(provider)); record.outcome = 'failed'; }
      else record.outcome = 'pending';
    } catch (err) {
      record.outcome = 'error'; record.error = String(err.message || err).slice(0, 200);
      save();
      throw err;
    }
  } else if (parsed.type === 'paid' && order) {
    if (order.status === 'paid') { record.outcome = 'already_paid'; }
    else record.outcome = markPaid(order, { providerRef: parsed.providerId, actorName: providerLabel(provider) }) ? 'paid' : 'late_payment';
  } else if (parsed.type === 'failed' && order) {
    record.outcome = markFailed(order, 'Paiement refusé par le prestataire', providerLabel(provider)) ? 'failed' : `already_${order.status}`;
  } else if (parsed.type === 'expired' && order) {
    record.outcome = markExpired(order, providerLabel(provider)) ? 'expired' : `already_${order.status}`;
  } else if (parsed.type === 'refunded' && order) {
    record.outcome = markRefunded(order, { reason: `Notification ${providerLabel(provider)}`, actorName: providerLabel(provider) }) ? 'refunded' : 'already_refunded';
  }
  if (record.outcome === 'ignored' || record.outcome === 'order_not_found') record.ignored = true;
  save({ immediate: true });
  return { ok: true, eventId: evId, type: parsed.type, outcome: record.outcome, duplicate: false };
}

/* ---------- Route brute (montée avant le parseur JSON) ---------- */
export function paymentWebhookRoute(req, res) {
  const provider = String(req.params.provider || '').toLowerCase();
  const settings = getDb().settings;
  const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
  let payload = {};
  try { payload = rawBody ? JSON.parse(rawBody) : {}; } catch { payload = {}; }
  const respond = (status, body) => { if (!res.headersSent) res.status(status).json(body); };
  /* Un abonnement peut être encaissé avec les clés de l’éditeur
     (GESTISTOCK_BILLING_*) : sa signature est vérifiée avec ce secret-là
     en plus de celui du commerçant (ventes en ligne). */
  const editor = purposeCredentials('subscription', settings) || settings;
  if (provider === 'stripe') {
    const sig = req.get('stripe-signature');
    const secrets = [...new Set([settings.stripeWebhookSecret, editor.stripeWebhookSecret].filter(Boolean))];
    if (secrets.length && !secrets.some((secret) => verifyStripeSignature(rawBody, sig, secret))) return respond(400, { error: 'Signature Stripe invalide' });
    if (!secrets.length && (settings.stripeSecretKey || editor.stripeSecretKey)) return respond(400, { error: 'Secret de webhook Stripe non configuré' });
  } else if (provider === 'paystack') {
    const sig = req.get('x-paystack-signature');
    const secrets = [...new Set([settings.paystackSecretKey, editor.paystackSecretKey].filter(Boolean))];
    if (secrets.length && !secrets.some((secret) => verifyPaystackSignature(rawBody, sig, secret))) return respond(401, { error: 'Signature Paystack invalide' });
  } else if (provider === 'mollie') {
    if (!payload?.id) return respond(400, { error: 'Identifiant de paiement manquant' });
  } else {
    return respond(404, { error: 'Prestataire inconnu' });
  }
  processEvent(provider, payload, { rawBody }).then((result) => respond(200, result)).catch((err) => {
    console.error(`Webhook ${provider} :`, err.message);
    respond(500, { error: 'Traitement impossible' });
  });
}

/* ---------- Tâches planifiées ---------- */
export function expirePendingOrders(now = Date.now(), actor = 'Système') {
  const changed = [];
  for (const order of orders()) {
    if (order.status !== 'pending') continue;
    const exp = Date.parse(order.expiresAt || 0);
    if (exp && exp <= now) { if (markExpired(order, actor)) changed.push(order.id); }
  }
  if (changed.length) save({ immediate: true });
  return changed;
}

export function reconcileSummary({ day, scopeId = '', role = 'owner' } = {}) {
  const d = getDb();
  const target = String(day || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const from = new Date(`${target}T00:00:00`).getTime();
  const to = from + 86400000;
  const relevant = orders().filter((o) => {
    if (!isSaleOrder(o)) return false;
    const t = Date.parse(o.paidAt || o.createdAt || 0);
    if (!(t >= from && t < to)) return false;
    if (role === 'owner' || !scopeId) return true;
    return o.storeId === scopeId;
  });
  const paid = relevant.filter((o) => o.status === 'paid');
  const refunded = relevant.filter((o) => o.status === 'refunded');
  const paidTotal = Math.round(paid.reduce((s, o) => s + Number(o.total || 0), 0));
  const refundTotal = Math.round(refunded.reduce((s, o) => s + Number(o.total || 0), 0));
  const inconsistent = [];
  for (const o of relevant) {
    if (o.status === 'paid') {
      const sale = o.saleId ? d.sales.find((s) => s.id === o.saleId) : null;
      if (!sale) inconsistent.push({ number: o.number, issue: 'Paiement reçu sans vente enregistrée', status: o.status });
      else if (sale.cancelled && !sale.refundedOnline) inconsistent.push({ number: o.number, issue: 'Vente annulée mais paiement en ligne non remboursé', status: o.status });
    }
    if (o.status === 'pending' && Date.parse(o.expiresAt || 0) < Date.now()) inconsistent.push({ number: o.number, issue: 'Commande expirée non clôturée', status: o.status });
    if (o.status === 'failed' && o.saleId) inconsistent.push({ number: o.number, issue: 'Vente existante pour un paiement échoué', status: o.status });
  }
  const byProvider = {};
  for (const o of relevant) {
    const p = byProvider[o.provider] = byProvider[o.provider] || { provider: o.provider, label: providerLabel(o.provider), count: 0, paid: 0, pending: 0, failed: 0, expired: 0, refunded: 0 };
    p.count += 1;
    if (o.status === 'paid') p.paid += Number(o.total || 0);
    else if (o.status === 'pending') p.pending += 1;
    else if (o.status === 'failed') p.failed += 1;
    else if (o.status === 'expired') p.expired += 1;
    else if (o.status === 'refunded') p.refunded += Number(o.total || 0);
  }
  return {
    day: target,
    generatedAt: nowISO(),
    counts: {
      total: relevant.length, paid: paid.length,
      pending: relevant.filter((o) => o.status === 'pending').length,
      failed: relevant.filter((o) => o.status === 'failed').length,
      expired: relevant.filter((o) => o.status === 'expired').length,
      refunded: refunded.length,
    },
    totals: { paid: paidTotal, refunded: refundTotal, net: paidTotal - refundTotal },
    byProvider: Object.values(byProvider),
    orders: relevant.slice(0, 300).map((o) => ({
      id: o.id, number: o.number, status: o.status, statusLabel: TXT[o.status] || o.status,
      total: o.total, currency: o.currency, provider: o.provider, storeId: o.storeId,
      createdAt: o.createdAt, paidAt: o.paidAt || null, saleId: o.saleId || null,
      saleNumber: o.saleId ? (d.sales.find((s) => s.id === o.saleId)?.number || '') : '',
      expiresAt: o.expiresAt,
    })),
    inconsistent,
    lastRunAt: d.meta?.lastReconcileAt || null,
    lastReconcileDay: d.meta?.lastReconcileDay || null,
  };
}

export async function runDailyReconcile(now = new Date()) {
  const d = getDb();
  d.meta = d.meta || {};
  const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  if (d.meta.lastReconcileDay === yesterday && d.meta.lastReconcileAt) return { skipped: true };
  // Filet de sécurité : une commande payée sans vente est rattrapée, une commande expirée est clôturée.
  for (const order of orders()) {
    if (!isSaleOrder(order)) continue;
    if (order.status === 'paid' && !order.saleId) {
      try { completeOnlineSale(order, { actorName: 'Rapprochement automatique' }); } catch (err) { console.error('Rapprochement : vente manquante pour', order.number, err.message); }
    }
    if (order.status === 'pending' && Date.parse(order.expiresAt || 0) < now.getTime()) markExpired(order, 'Rapprochement automatique');
  }
  const summary = reconcileSummary({ day: yesterday });
  d.meta.lastReconcileAt = nowISO();
  d.meta.lastReconcileDay = yesterday;
  d.meta.lastReconcileSummary = { day: yesterday, counts: summary.counts, totals: summary.totals, inconsistent: summary.inconsistent.length };
  audit({
    action: 'daily_summary', actor: { id: 'system', name: 'Système', role: 'owner' }, target: 'reconciliation',
    label: `Rapprochement ${yesterday} : ${summary.counts.paid} payée(s), ${summary.totals.net.toLocaleString('fr-FR')} ${d.settings.currency || ''} net${summary.inconsistent.length ? `, ${summary.inconsistent.length} anomalie(s)` : ''}`,
    severity: summary.inconsistent.length ? 'warning' : 'info',
  });
  if (summary.counts.total || summary.inconsistent.length) {
    notify({
      type: 'daily_summary', severity: summary.inconsistent.length ? 'warning' : 'info',
      title: 'Rapprochement des paiements en ligne',
      message: `${yesterday} : ${summary.counts.paid} commande(s) payée(s) pour ${summary.totals.net.toLocaleString('fr-FR')} ${d.settings.currency || ''}${summary.counts.pending ? `, ${summary.counts.pending} en attente` : ''}${summary.inconsistent.length ? ` · ${summary.inconsistent.length} anomalie(s) à vérifier` : ''}.`,
      actor: 'Rapprochement automatique', meta: { day: yesterday },
    });
  }
  save({ immediate: true });
  return summary;
}

/* ------------------------------------------------------------------ */
/*  Routes de gestion                                                   */
/* ------------------------------------------------------------------ */
export function mountPayments(app, { requireAuth, requirePerm, writeStore, scopeOf, ownerAuthorization }) {
  const raise = (status, message, extra = {}) => { const e = new Error(message); e.status = status; e.extra = extra; throw e; };
  const safe = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
    if (res.headersSent) return next(e);
    const status = Number(e?.status) || 500;
    if (status >= 500) console.error(e);
    res.status(status).json({ error: status >= 500 ? 'Erreur serveur' : (e?.message || 'Requête refusée'), ...(e?.extra || {}) });
  });
  const canSee = (req, order) => ['owner', 'developer'].includes(req.user.role) || (req.user.storeIds || []).includes(order.storeId);

  app.get('/api/payments/providers', requireAuth, safe((req, res) => {
    const d = getDb();
    res.json({
      ...providerStatus(d.settings),
      enabled: !!d.settings.onlinePaymentsEnabled,
      webhookUrls: { stripe: '/api/payments/webhook/stripe', mollie: '/api/payments/webhook/mollie', paystack: '/api/payments/webhook/paystack' },
      patterns: [
        { zone: 'Europe / Amérique du Nord (EUR, USD…)', provider: 'Stripe ou Mollie', methods: 'Carte bancaire, wallets' },
        { zone: 'Afrique de l’Ouest / Nigéria (FCFA, NGN, GHS, KES…)', provider: 'Paystack', methods: 'Carte, Mobile Money' },
        { zone: 'Sans compte prestataire', provider: 'Démonstration', methods: 'Page locale de test' },
      ],
    });
  }));

  app.get('/api/payment-orders', requireAuth, safe((req, res) => {
    const d = getDb();
    const all = orders().filter((o) => isSaleOrder(o));
    let list = all;
    if (!['owner', 'developer'].includes(req.user.role)) {
      const storeIds = req.user.storeIds || [];
      list = list.filter((o) => storeIds.includes(o.storeId));
    }
    if (req.query.storeId && ['owner', 'developer'].includes(req.user.role)) list = list.filter((o) => o.storeId === req.query.storeId);
    if (req.query.status && req.query.status !== 'all') list = list.filter((o) => o.status === req.query.status);
    if (req.query.q) {
      const q = String(req.query.q).toLowerCase();
      list = list.filter((o) => [o.number, o.customerName, o.customerPhone, o.customerEmail].some((v) => String(v || '').toLowerCase().includes(q)));
    }
    const limit = Math.min(Number(req.query.limit || 100), 500);
    res.json({
      orders: list.slice(0, limit).map((o) => orderOut(o, d)),
      counts: {
        pending: all.filter((o) => o.status === 'pending').length,
        paid: all.filter((o) => o.status === 'paid').length,
        failed: all.filter((o) => o.status === 'failed').length,
        expired: all.filter((o) => o.status === 'expired').length,
        refunded: all.filter((o) => o.status === 'refunded').length,
      },
    });
  }));

  app.post('/api/payment-orders', requireAuth, requirePerm('sales.create'), safe(async (req, res) => {
    const d = getDb();
    const settings = d.settings;
    if (!settings.onlinePaymentsEnabled) raise(400, 'Activez d’abord les paiements en ligne dans Paramètres → Paiements en ligne');
    const store = writeStore(req);
    if (!store) raise(403, 'Aucune boutique autorisée.');
    const storeId = store.id;
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!rawItems.length) raise(400, 'Ajoutez au moins un produit à la commande');
    if (rawItems.length > 60) raise(400, 'Trop de lignes dans une commande en ligne');
    const items = [];
    for (const line of rawItems) {
      const product = d.products.find((p) => p.id === (line.productId || line.id));
      if (!product) raise(400, 'Produit introuvable dans la commande');
      if (product.storeId && product.storeId !== storeId) raise(400, `Le produit « ${product.name} » n’appartient pas à cette boutique`);
      const qty = Number(line.qty);
      if (!Number.isFinite(qty) || qty <= 0) raise(400, 'Quantité invalide');
      let unitPrice = Number(line.price ?? product.price ?? 0);
      let variantName = '';
      if (line.variantId) {
        const variant = (product.variants || []).find((v) => v.id === line.variantId);
        if (!variant) raise(400, `Variante introuvable pour « ${product.name} »`);
        variantName = variant.name || '';
        if (variant.price !== null && variant.price !== undefined && variant.price !== '') unitPrice = Number(variant.price);
      }
      items.push({ productId: product.id, productName: product.name, variantId: line.variantId || null, variantName, qty, unitPrice, discount: Math.max(0, Number(line.discount || 0)) });
    }
    const subtotal = Math.round(items.reduce((s, it) => s + it.qty * it.unitPrice - it.discount, 0));
    const pointValue = Number(settings.loyaltyPointValue || 5);
    const wantedPoints = Math.max(0, Math.floor(Number(req.body?.redeemPoints || 0)));
    let redeemPoints = 0;
    if (wantedPoints > 0 && settings.loyaltyEnabled && pointValue > 0) {
      const client = d.clients.find((c) => c.id === req.body?.clientId);
      const available = client ? Number(client.points || 0) : 0;
      redeemPoints = Math.min(wantedPoints, available, Math.floor(subtotal / pointValue));
    }
    const discount = Math.min(subtotal, Math.round(Number(req.body?.discount || 0)) + redeemPoints * pointValue);
    const total = Math.max(0, subtotal - discount);
    if (total <= 0) raise(400, 'Le montant à payer doit être supérieur à zéro');
    if (isZeroDecimal(isoCurrency(settings.currency)) && !Number.isInteger(total)) raise(400, 'Le montant doit être un nombre entier dans cette devise');

    const reserveStock = settings.paymentReserveStock !== false;
    if (reserveStock && !settings.allowNegativeStock) {
      const problems = stockProblem(d, items);
      if (problems.length) {
        raise(409, `Stock insuffisant : ${problems.map((p) => `${p.name} (${p.reason})`).join(', ')}`, { problems, code: 'STOCK_INSUFFICIENT' });
      }
    }
    const provider = providerFor(settings);
    const status = providerStatus(settings);
    if (provider === 'demo' && !demoPaymentsAllowed(settings)) {
      raise(409, 'Paiements simulés (démo) non autorisés : aucun paiement réel ne serait encaissé. Configurez un prestataire réel (Stripe, Mollie, Paystack) dans Paramètres → Paiements en ligne, ou activez « Autoriser les paiements simulés » pour tester.', { code: 'demo_payments_not_allowed' });
    }
    if (!status.ready) raise(400, `Prestataire ${status.label} non configuré : renseignez ses clés dans Paramètres → Paiements en ligne`);
    const baseCurrency = settings.currency || 'FCFA';
    const currency = isoCurrency(req.body?.currency || baseCurrency);
    let providerAmount = total;
    if (currency !== isoCurrency(baseCurrency)) {
      const rate = Number(settings.secondaryRate || 0);
      if (!settings.secondaryEnabled || isoCurrency(settings.secondaryCurrency) !== currency || !(rate > 0)) raise(400, 'Devise de paiement non prise en charge par cette boutique');
      providerAmount = round(total * rate);
    }
    if (!isZeroDecimal(currency) && providerAmount < 0.5) raise(400, 'Montant trop faible pour un paiement par carte');

    const expireMinutes = Math.max(5, Math.min(24 * 60, Number(settings.paymentAutoExpireMinutes || 30)));
    const now = new Date();
    const order = {
      id: uid('pay_'),
      number: nextNumber(d),
      token: crypto.randomBytes(18).toString('base64url'),
      storeId,
      storeName: store.name || settings.businessName || '',
      status: 'pending',
      provider,
      simulated: provider === 'demo',
      providerId: '',
      providerRef: `gs_${crypto.randomBytes(10).toString('hex')}`,
      checkoutUrl: '',
      items, subtotal, discount, redeemPoints, total,
      currency: baseCurrency,
      providerCurrency: currency,
      providerAmount,
      customerName: String(req.body?.customerName || '').trim().slice(0, 120),
      customerPhone: String(req.body?.customerPhone || '').trim().slice(0, 40),
      customerEmail: String(req.body?.customerEmail || '').trim().slice(0, 200),
      clientId: req.body?.clientId || null,
      note: String(req.body?.note || '').slice(0, 400),
      reservesStock: reserveStock,
      expiresAt: new Date(now.getTime() + expireMinutes * 60000).toISOString(),
      createdAt: now.toISOString(),
      createdBy: req.user.name,
      createdById: req.user.id,
      saleId: null,
      saleNumber: '',
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.customerEmail) && provider === 'stripe') order.customerEmail = '';
    try {
      const base = publicBaseUrl(req, settings);
      const session = await createSession(order, settings, base);
      order.checkoutUrl = session.checkoutUrl;
      order.providerId = session.providerId || '';
    } catch (err) {
      audit({ action: 'payment_webhook_ignored', actor: req.user, storeId, target: order.id, label: `Échec de création du paiement ${order.number}`, severity: 'warning', reason: err.message });
      raise(502, `Paiement impossible : ${err.message}`);
    }
    orders().unshift(order);
    save({ immediate: true });
    audit({ action: 'payment_order_create', actor: req.user, storeId, target: order.id, label: `Demande de paiement ${order.number} · ${Number(total).toLocaleString('fr-FR')} ${baseCurrency}`, severity: 'info', after: { total, provider, items: items.length } });
    res.status(201).json({ ...orderOut(order, d), publicUrl: `/p/${order.token}` });
  }));

  app.get('/api/payment-orders/:id', requireAuth, safe((req, res) => {
    const order = findOrder(req.params.id);
    if (!order) raise(404, 'Commande introuvable');
    if (!canSee(req, order)) raise(403, 'Accès refusé');
    res.json(orderOut(order));
  }));

  app.post('/api/payment-orders/:id/verify', requireAuth, safe(async (req, res) => {
    const order = findOrder(req.params.id);
    if (!order) raise(404, 'Commande introuvable');
    if (!canSee(req, order)) raise(403, 'Accès refusé');
    if (order.status === 'pending' || order.status === 'paid') {
      try {
        const status = await verifySession(order, credentialsFor(order, getDb().settings));
        if (status === 'paid' && order.status === 'pending') markPaid(order, { providerRef: order.providerId, actorName: req.user.name });
        else if (status === 'expired' && order.status === 'pending') { markExpired(order, req.user.name); save({ immediate: true }); }
        else if (status === 'failed' && order.status === 'pending') { markFailed(order, 'Paiement refusé', req.user.name); save({ immediate: true }); }
      } catch (err) {
        raise(502, `Vérification impossible : ${err.message}`);
      }
    }
    res.json(orderOut(order));
  }));

  app.post('/api/payment-orders/:id/cancel', requireAuth, safe((req, res) => {
    const order = findOrder(req.params.id);
    if (!order) raise(404, 'Commande introuvable');
    if (!canSee(req, order)) raise(403, 'Accès refusé');
    if (order.status !== 'pending') raise(409, `Cette commande est déjà « ${TXT[order.status] || order.status} »`);
    order.status = 'expired';
    order.expiredAt = nowISO();
    order.cancelledBy = req.user.name;
    releaseReservation(order, 'cancelled');
    save({ immediate: true });
    audit({ action: 'payment_cancel', actor: req.user, storeId: order.storeId, target: order.id, label: `Commande ${order.number} annulée`, severity: 'info' });
    res.json(orderOut(order));
  }));

  app.post('/api/payment-orders/:id/refund', requireAuth, requirePerm('sales.cancel'), safe(async (req, res) => {
    const order = findOrder(req.params.id);
    if (!order) raise(404, 'Commande introuvable');
    if (!canSee(req, order)) raise(403, 'Accès refusé');
    if (order.status !== 'paid') raise(409, 'Seule une commande payée peut être remboursée');
    if (req.user.role !== 'owner' && ownerAuthorization) {
      await ownerAuthorization(req, { action: 'sale_cancel', pin: req.body?.ownerPin });
    }
    const d = getDb();
    const creds = credentialsFor(order, d.settings);
    let providerRefund = 'non demandé (démonstration ou manuel)';
    if (order.provider === 'stripe' && creds.stripeSecretKey && order.providerId) {
      try {
        const r = await fetch('https://api.stripe.com/v1/refunds', {
          method: 'POST',
          headers: { Authorization: `Bearer ${creds.stripeSecretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ payment_intent: order.providerId }).toString(),
        });
        providerRefund = r.ok ? 'demandé à Stripe' : 'refusé par Stripe';
      } catch { providerRefund = 'Stripe injoignable'; }
    } else if (order.provider === 'paystack' && creds.paystackSecretKey) {
      try {
        const r = await fetch('https://api.paystack.co/refund', {
          method: 'POST',
          headers: { Authorization: `Bearer ${creds.paystackSecretKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ transaction: order.providerRef, amount: minorUnits(order.providerAmount, order.providerCurrency) }),
        });
        providerRefund = r.ok ? 'demandé à Paystack' : 'refusé par Paystack';
      } catch { providerRefund = 'Paystack injoignable'; }
    }
    markRefunded(order, { reason: String(req.body?.reason || 'Remboursement demandé').slice(0, 200), actorName: req.user.name });
    res.json({ ...orderOut(order), providerRefund });
  }));

  app.get('/api/payments/reconciliation', requireAuth, requirePerm('reports.view'), safe((req, res) => {
    const scope = scopeOf ? scopeOf(req) : { id: '' };
    const day = req.query.date ? String(req.query.date).slice(0, 10) : new Date().toISOString().slice(0, 10);
    res.json({ ...reconcileSummary({ day, scopeId: scope.id, role: req.user.role }), days: 1 });
  }));

  app.post('/api/payments/reconcile', requireAuth, requirePerm('reports.view'), safe((req, res) => {
    const result = runDailyReconcile();
    result.then((summary) => res.json(summary)).catch((err) => { console.error('Rapprochement :', err.message); raise(500, 'Rapprochement impossible'); });
  }));

  /* ---------- Page publique de paiement ---------- */
  app.get('/api/payment-orders/public/:token', safe(async (req, res) => {
    const order = orders().find((o) => o.token === req.params.token);
    if (!order) raise(404, 'Commande introuvable');
    if (order.status === 'pending' && order.provider !== 'demo' && req.query.check !== '0') {
      try {
        const status = await verifySession(order, credentialsFor(order, getDb().settings));
        if (status === 'paid') markPaid(order, { providerRef: order.providerId, actorName: providerLabel(order.provider) });
        else if (status === 'expired') { markExpired(order, providerLabel(order.provider)); save(); }
      } catch { /* on répond avec l’état connu */ }
    }
    const settings = getDb().settings;
    res.json({
      order: {
        number: order.number, purpose: order.purpose || 'sale', planName: order.planName || '',
        status: order.status, statusLabel: TXT[order.status] || order.status,
        total: order.total, currency: order.currency, subtotal: order.subtotal, discount: order.discount,
        items: order.items.map((it) => ({ productName: it.productName, variantName: it.variantName || '', qty: it.qty, unitPrice: it.unitPrice, discount: it.discount || 0 })),
        customerName: order.customerName, note: order.note, createdAt: order.createdAt, paidAt: order.paidAt || null,
        expiresAt: order.expiresAt, checkoutUrl: order.status === 'pending' ? order.checkoutUrl : '',
        provider: order.provider, providerLabel: providerLabel(order.provider),
      },
      business: { name: settings.businessName || '', phone: settings.phone || '', address: settings.address || '', currency: order.currency },
    });
  }));

  app.post('/api/payment-orders/public/:token/demo-pay', safe(async (req, res) => {
    const order = orders().find((o) => o.token === req.params.token);
    if (!order) raise(404, 'Commande introuvable');
    /* Aucun paiement simulé ne peut valider une commande si la démo n’a
       pas été explicitement autorisée : sinon n’importe quel lien public
       suffirait à marquer « payé » un achat jamais encaissé. */
    if (!demoPaymentsAllowed(credentialsFor(order, getDb().settings))) {
      raise(403, 'Paiements simulés désactivés : cette commande ne peut pas être validée sans un vrai prestataire de paiement.');
    }
    if (order.provider !== 'demo') raise(400, 'Cette commande passe par un vrai prestataire de paiement');
    if (order.status !== 'pending') raise(409, `Cette commande est déjà « ${TXT[order.status] || order.status} »`);
    const outcome = String(req.body?.outcome || 'paid');
    if (outcome === 'fail') { markFailed(order, 'Paiement simulé refusé', 'Démonstration'); save({ immediate: true }); return res.json({ ok: true, status: order.status }); }
    if (outcome === 'expire') { markExpired(order, 'Démonstration'); save({ immediate: true }); return res.json({ ok: true, status: order.status }); }
    markPaid(order, { providerRef: order.providerId, actorName: 'Démonstration' });
    res.json({ ok: true, status: order.status });
  }));
}

export { TXT as PAYMENT_STATUS_LABELS, verifySession, createSession };
