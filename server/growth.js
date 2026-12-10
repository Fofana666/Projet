/* ==================================================================
   Croissance : être vu, être partagé, faire revenir
   ------------------------------------------------------------------
   1. SEO        : title/description/Open Graph, sitemap.xml, robots.txt,
                   pages produit indexables, données structurées Google
                   (produit, prix, disponibilité, note).
   2. Partage    : aperçu riche dans WhatsApp/Facebook, lien produit
                   individuel, message prêt à envoyer.
   3. Campagnes  : promo envoyée aux clients (WhatsApp), ciblage par
                   palier de fidélité ou par dernier achat.
   4. Parrainage : chaque client a un code, 500 FCFA pour le parrain et
                   le filleul (montants réglables), 100 % local.
   ================================================================== */
import crypto from 'node:crypto';
import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';
import { notify } from './events.js';

const fail = (status, message, extra) => {
  const err = new Error(message);
  err.status = status;
  err.extra = extra;
  throw err;
};
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status) || 500;
  if (status >= 500) console.error(err);
  return res.status(status).json({ error: status >= 500 ? 'Erreur serveur' : (err?.message || 'Requête refusée'), ...(err?.extra || {}) });
});
const round = (n) => Math.round(Number(n) || 0);
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
export function slugify(text) {
  return String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'article';
}

/* ------------------------------------------------------------------ */
/*  Utilitaires publics                                                */
/* ------------------------------------------------------------------ */
export function baseUrl(db, req = null) {
  const configured = String(db.settings.publicUrl || process.env.PUBLIC_URL || '').trim().replace(/\/$/, '');
  if (configured) return configured;
  if (req) {
    const host = req.headers['x-forwarded-host'] || req.headers.host || '';
    const proto = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
    if (host) return `${proto}://${host}`;
  }
  return '';
}

export function productSlug(product) {
  if (!product.slug) product.slug = slugify(product.name);
  return product.slug;
}

export function storeSlug(store) {
  if (!store.publicSlug) store.publicSlug = slugify(store.name);
  return store.publicSlug;
}

/** Image d'aperçu (Open Graph). Les aperçus exigent une grande image :
    on sert une carte 1200×630 rendue en SVG. */
export function socialImageSvg({ title, subtitle = '', price = '', business = '', accent = '#0f766e' }) {
  const cut = (t, n) => (String(t).length > n ? `${String(t).slice(0, n - 1)}…` : String(t));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="#064e3b"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <circle cx="1080" cy="90" r="220" fill="#ffffff" opacity="0.06"/>
  <circle cx="120" cy="560" r="180" fill="#ffffff" opacity="0.05"/>
  <g transform="translate(80 92)">
    <rect x="0" y="0" width="86" height="86" rx="20" fill="#ffffff" opacity="0.16"/>
    <path d="M43 14 L70 28 L70 58 L43 72 L16 58 L16 28 Z" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>
    <path d="M16 28 L43 43 L70 28 M43 43 L43 72" stroke="#fff" stroke-width="4" fill="none" stroke-linejoin="round"/>
  </g>
  <text x="188" y="150" font-family="system-ui,Segoe UI,sans-serif" font-size="34" fill="#d1fae5" font-weight="600">${esc(cut(business, 34))}</text>
  <text x="80" y="300" font-family="system-ui,Segoe UI,sans-serif" font-size="72" fill="#ffffff" font-weight="800">${esc(cut(title, 26))}</text>
  <text x="80" y="372" font-family="system-ui,Segoe UI,sans-serif" font-size="38" fill="#a7f3d0">${esc(cut(subtitle, 46))}</text>
  ${price ? `<g transform="translate(80 430)"><rect width="${Math.min(720, 90 + String(price).length * 30)}" height="92" rx="18" fill="#ffffff"/>
    <text x="30" y="62" font-family="system-ui,Segoe UI,sans-serif" font-size="46" fill="#065f46" font-weight="800">${esc(cut(price, 24))}</text></g>` : ''}
  <text x="80" y="590" font-family="system-ui,Segoe UI,sans-serif" font-size="28" fill="#6ee7b7">Commander en ligne · paiement à la livraison ou Mobile Money</text>
</svg>`;
}

/* ------------------------------------------------------------------ */
/*  Base de clients joignables (campagnes)                             */
/* ------------------------------------------------------------------ */
function reachableClients(db, storeId, { tier = '', inactiveDays = 0, minPoints = 0 } = {}) {
  const now = Date.now();
  const tierMin = { bronze: 0, argent: 500, or: 1500, platine: 4000 };
  return db.clients.filter((c) => {
    if ((c.storeId || storeId) !== storeId) return false;
    if (!String(c.phone || '').replace(/\D/g, '').match(/^\d{8,}$/)) return false;
    if (minPoints && Number(c.points || 0) < minPoints) return false;
    if (tier && Number(c.points || 0) < (tierMin[tier] ?? 0)) return false;
    if (inactiveDays) {
      const ref = c.lastVisitAt || c.createdAt || '';
      const days = ref ? (now - new Date(ref).getTime()) / 864e5 : 999;
      if (days < inactiveDays) return false;
    }
    return true;
  });
}

function waLink(phone, message) {
  const p = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
  return `https://wa.me/${p}?text=${encodeURIComponent(message)}`;
}

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */
export function mountGrowth(app, { requireAuth, requirePerm, scopeOf, writeStore }) {
  const owner = (req) => req.user?.role === 'owner' || req.user?.role === 'owner';

  /* ------------------------ Tableau de bord croissance ----------- */
  app.get('/api/growth/overview', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const store = db.stores.find((s) => s.id === scope.id);
    const slug = storeSlug(store);
    const url = baseUrl(db, req);
    const products = db.products.filter((p) => p.storeId === store.id && p.active !== false);
    const inStock = products.filter((p) => Number(p.stock || 0) > 0);
    /* Toutes les commandes en ligne de la boutique publique affichée
       (le suivi de visibilité porte sur la vitrine, pas sur un dépôt). */
    const orders = (db.onlineOrders || []);
    const ordersMonth = orders.filter((o) => o.createdAt >= new Date(Date.now() - 30 * 864e5).toISOString());
    const cl = reachableClients(db, store.id);
    const campaigns = (db.campaigns || []).filter((c) => c.storeId === store.id);
    const referrals = (db.referrals || []).filter((r) => r.storeId === store.id);

    /* Score de visibilité : une note claire, avec ce qu'il reste à faire. */
    const checks = [
      { id: 'shop', ok: !!db.settings.onlineStoreActive, label: 'Boutique en ligne ouverte', points: 25,
        action: 'Ouvrir la boutique' },
      { id: 'photos', ok: products.filter((p) => p.image || p.photo).length >= Math.max(3, Math.ceil(products.length * 0.3)),
        label: 'Photos sur au moins 30 % des produits', points: 20,
        action: 'Ajouter des photos' },
      { id: 'stock', ok: inStock.length >= 5, label: 'Au moins 5 produits en vitrine', points: 10,
        action: 'Réapprovisionner' },
      { id: 'contact', ok: !!String(db.settings.ownerPhone || db.settings.phone || '').replace(/\D/g, ''),
        label: 'Numéro WhatsApp de la boutique', points: 10, action: 'Renseigner le numéro' },
      { id: 'desc', ok: products.filter((p) => String(p.description || '').length > 20).length >= Math.max(2, Math.ceil(products.length * 0.2)),
        label: 'Descriptions sur les produits phares', points: 10, action: 'Écrire des descriptions' },
      { id: 'seo', ok: !!db.settings.publicUrl, label: 'Adresse publique renseignée (liens Google corrects)', points: 10,
        action: 'Renseigner l’adresse' },
      { id: 'share', ok: campaigns.length > 0, label: 'Au moins une campagne envoyée', points: 5,
        action: 'Lancer une campagne' },
      { id: 'loyalty', ok: !!db.settings.loyaltyEnabled, label: 'Fidélité activée (clients qui reviennent)', points: 5,
        action: 'Activer la fidélité' },
      { id: 'referral', ok: !!db.settings.referralEnabled, label: 'Parrainage activé', points: 5,
        action: 'Activer le parrainage' },
    ];
    const score = checks.reduce((s, c) => s + (c.ok ? c.points : 0), 0);

    res.json({
      score,
      level: score >= 80 ? 'excellent' : score >= 55 ? 'bon' : score >= 30 ? 'moyen' : 'faible',
      checks,
      url: `${url}/boutique/${slug}`,
      shop: { slug, active: !!db.settings.onlineStoreActive, products: inStock.length },
      orders: { total: orders.length, month: ordersMonth.length, revenue: ordersMonth.reduce((s, o) => s + Number(o.total || 0), 0) },
      clients: { reachable: cl.length, total: db.clients.filter((c) => c.storeId === store.id).length },
      campaigns: campaigns.slice(0, 10),
      referral: {
        enabled: !!db.settings.referralEnabled,
        reward: Number(db.settings.referralReward || 500),
        signups: referrals.length,
        rewarded: referrals.filter((r) => r.status === 'récompensé').length,
        recent: referrals.slice(0, 10),
      },
      seo: {
        publicUrl: db.settings.publicUrl || '',
        sitemap: `${url}/sitemap.xml`,
        robots: `${url}/robots.txt`,
        productsWithSlug: products.filter((p) => p.slug).length,
      },
    });
  }));

  /* ------------------- Adresse publique de la boutique ------------ */
  /* Sert aux liens Google, aux aperçus WhatsApp et au plan du site. */
  app.put('/api/growth/public-url', requireAuth, wrap((req, res) => {
    if (req.user?.role !== 'owner') fail(403, 'Réglages réservés au propriétaire');
    const db = getDb();
    let url = String(req.body?.url || '').trim().replace(/\/$/, '');
    if (url && !/^https?:\/\/[^\s]+$/i.test(url)) fail(400, 'Adresse invalide (commencez par https://)');
    db.settings.publicUrl = url;
    save({ immediate: true });
    audit({ action: 'settings_update', actor: req.user, label: `Adresse publique : ${url || '(auto)'}` });
    res.json({ ok: true, publicUrl: db.settings.publicUrl, sitemap: `${url || baseUrl(db, req)}/sitemap.xml` });
  }));

  /* ---------------------------- Campagnes ----------------------- */
  app.get('/api/campaigns', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    res.json({
      campaigns: (db.campaigns || []).filter((c) => c.storeId === scope.id).slice(0, 30),
      segments: [
        { id: 'all', label: 'Tous les clients joignables' },
        { id: 'loyal', label: 'Clients fidèles (20 points et +)' },
        { id: 'vip', label: 'Meilleurs clients (Or et Platine)' },
        { id: 'sleeping', label: 'Clients qui ne viennent plus (30 jours)' },
      ],
    });
  }));

  app.post('/api/campaigns/preview', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const b = req.body || {};
    const segment = String(b.segment || 'all');
    const opts = segment === 'loyal' ? { minPoints: 20 }
      : segment === 'vip' ? { tier: 'or' }
        : segment === 'sleeping' ? { inactiveDays: 30 } : {};
    const clients = reachableClients(db, scope.id, opts);
    const message = String(b.message || '').slice(0, 700);
    res.json({
      count: clients.length,
      sample: clients.slice(0, 5).map((c) => ({ name: c.name, phone: c.phone })),
      message,
      estimatedRevenue: round(clients.length * Number(db.settings.campaignLift || 1500)),
    });
  }));

  app.post('/api/campaigns', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const store = db.stores.find((s) => s.id === scope.id);
    const b = req.body || {};
    const label = String(b.label || 'Campagne').slice(0, 70);
    const segment = String(b.segment || 'all');
    const message = String(b.message || '').slice(0, 700);
    if (message.trim().length < 10) fail(400, 'Écrivez le message à envoyer');
    const opts = segment === 'loyal' ? { minPoints: 20 }
      : segment === 'vip' ? { tier: 'or' }
        : segment === 'sleeping' ? { inactiveDays: 30 } : {};
    const clients = reachableClients(db, scope.id, opts);
    if (!clients.length) fail(400, 'Aucun client joignable dans ce segment (il faut un numéro de téléphone)');
    const campaign = {
      id: uid('cmp_'), storeId: store.id, label, segment, message,
      targets: clients.map((c) => ({ clientId: c.id, name: c.name, phone: c.phone, sent: false })),
      createdAt: nowISO(), createdBy: req.user.name, status: 'prête',
      sentCount: 0,
    };
    if (!Array.isArray(db.campaigns)) db.campaigns = [];
    db.campaigns.unshift(campaign);
    save({ immediate: true });
    audit({ action: 'campaign_create', actor: req.user, storeId: store.id, target: campaign.id,
      label: `Campagne « ${label} » — ${clients.length} client(s)` });
    notify({
      type: 'campaign',
      title: `📣 Campagne prête : ${label}`,
      message: `${clients.length} client(s) ciblé(s). Ouvrez la campagne pour envoyer les messages WhatsApp.`,
      severity: 'info',
    });
    res.status(201).json({
      campaign,
      links: campaign.targets.slice(0, 50).map((t) => ({
        name: t.name, phone: t.phone, link: waLink(t.phone, message),
      })),
    });
  }));

  app.post('/api/campaigns/:id/send', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const c = (db.campaigns || []).find((x) => x.id === req.params.id);
    if (!c) fail(404, 'Campagne introuvable');
    c.status = 'envoyée';
    c.sentAt = nowISO();
    c.sentCount = c.targets.length;
    c.targets = c.targets.map((t) => ({ ...t, sent: true }));
    save();
    audit({ action: 'campaign_send', actor: req.user, storeId: c.storeId, target: c.id,
      label: `Campagne « ${c.label} » envoyée à ${c.sentCount} client(s)` });
    res.json({ ok: true, sent: c.sentCount });
  }));

  /* ---------------------------- Parrainage ---------------------- */
  app.get('/api/referrals', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const store = db.stores.find((s) => s.id === scope.id);
    const slug = storeSlug(store);
    const url = baseUrl(db, req);
    const rows = (db.referrals || []).filter((r) => r.storeId === store.id);
    const clients = db.clients.filter((c) => c.storeId === store.id && String(c.phone || '').replace(/\D/g, '').length >= 8);
    res.json({
      enabled: !!db.settings.referralEnabled,
      reward: Number(db.settings.referralReward || 500),
      signupBonus: Number(db.settings.referralSignupBonus || 0),
      total: rows.length,
      rewarded: rows.filter((r) => r.status === 'récompensé').length,
      recent: rows.slice(0, 20),
      codes: clients.slice(0, 200).map((c) => ({
        clientId: c.id,
        name: c.name,
        phone: c.phone,
        code: referralCode(c),
        link: `${url}/boutique/${slug}?ref=${referralCode(c)}`,
        uses: rows.filter((r) => r.referrerId === c.id).length,
      })),
    });
  }));

  app.put('/api/referrals/settings', requireAuth, wrap((req, res) => {
    if (!owner(req)) fail(403, 'Réglages réservés au propriétaire');
    const db = getDb();
    const b = req.body || {};
    if (b.enabled !== undefined) db.settings.referralEnabled = !!b.enabled;
    if (b.reward !== undefined) db.settings.referralReward = Math.min(50000, Math.max(0, round(b.reward)));
    if (b.signupBonus !== undefined) db.settings.referralSignupBonus = Math.min(50000, Math.max(0, round(b.signupBonus)));
    save();
    audit({ action: 'settings_update', actor: req.user, label: `Parrainage ${db.settings.referralEnabled ? 'activé' : 'désactivé'} (${db.settings.referralReward} FCFA)` });
    res.json({ ok: true, enabled: db.settings.referralEnabled, reward: db.settings.referralReward });
  }));

  /* ------------------------------ SEO --------------------------- */
  app.get('/robots.txt', (req, res) => {
    const db = getDb();
    const base = baseUrl(db, req);
    res.type('text/plain').send([
      'User-agent: *',
      'Allow: /boutique/',
      'Allow: /produit/',
      'Disallow: /api/',
      'Disallow: /parametres',
      '',
      `Sitemap: ${base}/sitemap.xml`,
      '',
    ].join('\n'));
  });

  app.get('/sitemap.xml', (req, res) => {
    const db = getDb();
    const base = baseUrl(db, req);
    const urls = [];
    if (db.settings.onlineStoreActive) {
      for (const store of db.stores) {
        const slug = storeSlug(store);
        urls.push({ loc: `${base}/boutique/${slug}`, priority: '1.0' });
        for (const p of db.products.filter((x) => x.storeId === store.id && x.active !== false && Number(x.stock || 0) > 0)) {
          urls.push({
            loc: `${base}/boutique/${slug}/produit/${productSlug(p)}`,
            lastmod: String(p.updatedAt || p.createdAt || '').slice(0, 10),
            priority: '0.8',
          });
        }
      }
    }
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n')}
</urlset>`);
  });

  /* ------------------- Affiche / QR de la boutique --------------- */
  app.get('/api/growth/poster', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const store = db.stores.find((s) => s.id === scope.id);
    const url = `${baseUrl(db, req)}/boutique/${storeSlug(store)}`;
    res.json({
      url,
      qr: `/qr?data=${encodeURIComponent(url)}&size=520`,
      poster: `/affiche/${storeSlug(store)}`,
      message: `Commandez chez ${db.settings.businessName} en ligne : ${url}`,
    });
  }));

  /* ---------------------- Image d'aperçu social ----------------- */
  app.get('/og/:type.png', wrap((req, res) => {
    const db = getDb();
    const type = String(req.params.type);
    let title = db.settings.businessName;
    let subtitle = db.settings.onlineStoreIntro || 'Commandez en ligne';
    let price = '';
    if (type === 'produit' && req.query.p) {
      const p = db.products.find((x) => x.id === req.query.p);
      if (p) {
        title = p.name;
        subtitle = p.description ? String(p.description).slice(0, 90) : (db.stores.find((s) => s.id === p.storeId)?.name || '');
        price = `${round(p.price).toLocaleString('fr-FR')} ${db.settings.currency || 'FCFA'}`;
      }
    }
    if (type === 'boutique' && req.query.s) {
      const store = db.stores.find((x) => x.publicSlug === req.query.s);
      if (store) {
        title = store.name;
        subtitle = db.settings.onlineStoreIntro || store.address || '';
      }
    }
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(socialImageSvg({
      title, subtitle, price, business: db.settings.businessName,
    }));
  }));

  /* ------------------------- QR code (SVG) ---------------------- */
  /* Génération locale, sans service externe : le lien de la boutique
     peut être collé sur une affiche, un sac, une vitrine. */
  app.get('/qr', wrap((req, res) => {
    const data = String(req.query.data || '').slice(0, 300);
    if (!data) return res.status(400).send('Données manquantes');
    const size = Math.min(1024, Math.max(160, Number(req.query.size || 400)));
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(qrSvg(data, size));
  }));
}

/* ------------------------------------------------------------------ */
/*  Codes de parrainage                                                */
/* ------------------------------------------------------------------ */
export function referralCode(client) {
  if (client.referralCode) return client.referralCode;
  const base = slugify(client.name).replace(/-/g, '').slice(0, 6).toUpperCase() || 'CLIENT';
  client.referralCode = `${base}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  return client.referralCode;
}

/* ------------------------------------------------------------------ */
/*  QR code : encodeur minimal (octets, correction M, version auto)     */
/*  Assez robuste pour une URL, sans dépendance ni appel réseau.        */
/* ------------------------------------------------------------------ */
export function qrSvg(text, size = 400) {
  const modules = qrMatrix(text);
  const n = modules.length;
  const quiet = 4;
  const total = n + quiet * 2;
  const scale = size / total;
  let path = '';
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (modules[y][x]) {
        path += `M${(x + quiet) * scale} ${(y + quiet) * scale}h${scale}v${scale}h-${scale}z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">
  <rect width="${size}" height="${size}" fill="#ffffff"/>
  <path d="${path}" fill="#0f172a"/>
</svg>`;
}

/* --- Encodage QR (byte mode, version 1-10, niveau M) --------------- */
/* Version n : capacité utile (octets), codewords de données, codewords
   correcteurs, nombre de blocs — niveau de correction M. On reste
   volontairement jusqu'à la version 7 (122 octets utiles) : largement
   assez pour une adresse de boutique, et blocs de taille régulière. */
const QR_CAPACITY_M = [0, 14, 26, 42, 62, 84, 106, 122];
const QR_DATA_CW = [0, 16, 28, 44, 64, 86, 108, 124];
const QR_EC_CW = [0, 10, 16, 26, 36, 48, 64, 72];
const QR_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4];
const QR_ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38]];

function gfMul(a, b) {
  let r = 0;
  for (let i = 0; i < 8; i += 1) {
    if (b & 1) r ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1d;
    b >>= 1;
  }
  return r;
}
function gfPolyMul(p, q) {
  const out = new Array(p.length + q.length - 1).fill(0);
  for (let i = 0; i < p.length; i += 1) {
    for (let j = 0; j < q.length; j += 1) out[i + j] ^= gfMul(p[i], q[j]);
  }
  return out;
}
function ecCodewords(data, count) {
  let gen = [1];
  for (let i = 0; i < count; i += 1) gen = gfPolyMul(gen, [1, gfPow(2, i)]);
  const msg = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const coef = msg[i];
    if (coef === 0) continue;
    for (let j = 0; j < gen.length; j += 1) msg[i + j] ^= gfMul(gen[j], coef);
  }
  return msg.slice(data.length);
}
function gfPow(a, n) {
  let r = 1;
  for (let i = 0; i < n; i += 1) r = gfMul(r, a);
  return r;
}

export function qrMatrix(text) {
  let bytes = [...Buffer.from(String(text), 'utf8')];
  let version = 1;
  while (version < 7 && bytes.length > QR_CAPACITY_M[version]) version += 1;
  if (bytes.length > QR_CAPACITY_M[version]) bytes = bytes.slice(0, QR_CAPACITY_M[version]);
  const n = 17 + version * 4;
  const grid = Array.from({ length: n }, () => new Array(n).fill(false));
  const reserved = Array.from({ length: n }, () => new Array(n).fill(false));

  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < n && y < n) { grid[y][x] = v; reserved[y][x] = true; } };
  const finder = (ox, oy) => {
    for (let y = -1; y <= 7; y += 1) {
      for (let x = -1; x <= 7; x += 1) {
        const inside = x >= 0 && x <= 6 && y >= 0 && y <= 6;
        const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        set(ox + x, oy + y, inside && (ring === 0 || ring === 1 || ring === 3));
      }
    }
  };
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7);

  // alignements
  const al = QR_ALIGN[version] || [];
  for (const ay of al) {
    for (const ax of al) {
      if ((ax === 6 && ay === 6) || (ax === 6 && ay === n - 7) || (ax === n - 7 && ay === 6)) continue;
      for (let y = -2; y <= 2; y += 1) {
        for (let x = -2; x <= 2; x += 1) {
          set(ax + x, ay + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
        }
      }
    }
  }
  // synchronisation
  for (let i = 9; i <= n - 9; i += 1) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  // zones de format (réservées, remplies plus tard)
  for (let i = 0; i < 9; i += 1) { set(i, 8, false); set(8, i, false); }
  reserved[8][6] = true; reserved[6][8] = true; // modules de synchronisation
  grid[8][6] = true; grid[6][8] = true; // toujours sombres
  for (let i = 0; i < 8; i += 1) { set(n - 1 - i, 8, false); set(8, n - 1 - i, false); }
  set(8, n - 8, true); // module sombre

  // données
  // flux de bits : mode octets, longueur, contenu, terminateur
  const dataBits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i -= 1) dataBits.push((val >> i) & 1); };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBytes = QR_DATA_CW[version];
  const capacityBits = maxBytes * 8;
  pushBits(0, Math.min(4, capacityBits - dataBits.length));
  while (dataBits.length % 8 !== 0) dataBits.push(0);

  const dataBytes = [];
  for (let i = 0; i < dataBits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j += 1) v = (v << 1) | (dataBits[i + j] || 0);
    dataBytes.push(v);
  }
  if (dataBytes.length > maxBytes) dataBytes.length = maxBytes;
  const pads = [0xec, 0x11];
  let pi = 0;
  while (dataBytes.length < maxBytes) { dataBytes.push(pads[pi % 2]); pi += 1; }

  // blocs + correction d'erreurs, puis entrelacement
  const blockCount = QR_BLOCKS[version];
  const ecPerBlock = QR_EC_CW[version] / blockCount;
  const dataPerBlock = maxBytes / blockCount;
  const blocks = [];
  for (let b = 0; b < blockCount; b += 1) {
    const chunk = dataBytes.slice(b * dataPerBlock, (b + 1) * dataPerBlock);
    blocks.push({ data: chunk, ec: ecCodewords(chunk, ecPerBlock) });
  }
  const finalBytes = [];
  for (let i = 0; i < dataPerBlock; i += 1) for (const b of blocks) finalBytes.push(b.data[i]);
  for (let i = 0; i < ecPerBlock; i += 1) for (const b of blocks) finalBytes.push(b.ec[i]);

  const bits = [];
  for (const byte of finalBytes) for (let i = 7; i >= 0; i -= 1) bits.push((byte >> i) & 1);

  // placement en zigzag
  let bit = 0;
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let row = 0; row < n; row += 1) {
      const y = up ? n - 1 - row : row;
      for (let dx = 0; dx < 2; dx += 1) {
        const x = col - dx;
        if (reserved[y][x]) continue;
        grid[y][x] = (bits[bit] || 0) === 1;
        bit += 1;
      }
    }
    up = !up;
  }

  // format (niveau M = 00, masque 0)
  const formatBits = formatString(0b00, 0);
  const fpos = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const fpos2 = [[n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8], [n - 8, 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1]];
  for (let i = 0; i < 15; i += 1) {
    const v = ((formatBits >> i) & 1) === 1;
    const [x1, y1] = fpos[i];
    const [x2, y2] = fpos2[i];
    grid[y1][x1] = v;
    grid[y2][x2] = v;
  }

  // masque 0 : (x + y) % 2 === 0
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      if (!reserved[y][x] && (x + y) % 2 === 0) grid[y][x] = !grid[y][x];
    }
  }
  return grid;
}

function formatString(ecLevel, mask) {
  const data = (ecLevel << 3) | mask;
  let bch = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((bch >> (i + 10)) & 1) bch ^= 0x537 << i;
  }
  const full = ((data << 10) | bch) ^ 0x5412;
  return full & 0x7fff;
}
