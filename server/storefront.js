/* ==================================================================
   Boutique en ligne publique + commandes
   ------------------------------------------------------------------
   Chaque boutique possède une adresse publique /boutique/<slug> que le
   propriétaire peut partager sur WhatsApp, Facebook ou sa carte de
   visite. Le client remplit un panier, laisse son nom et son numéro :
   la commande arrive dans GestiStock (notification + WhatsApp) et le
   paiement se fait en espèces, Mobile Money ou à la livraison.
   Aucune inscription, aucune donnée de gestion exposée.
   ================================================================== */
import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';
import { notify } from './events.js';
import { baseUrl, productSlug, socialImageSvg, referralCode } from './growth.js';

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
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function slugify(text) {
  return String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'boutique';
}

function publicProducts(db, store) {
  return db.products
    .filter((p) => p.storeId === store.id && p.active !== false && Number(p.stock || 0) > 0)
    .map((p) => ({
      id: p.id,
      name: p.name,
      price: p.price,
      unit: p.unit || '',
      description: String(p.description || '').slice(0, 400),
      barcode: p.barcode || '',
      slug: productSlug(p),
      category: db.categories.find((c) => c.id === p.categoryId)?.name || 'Divers',
      stock: Number(p.stock || 0),
      hasPhoto: !!(p.image || p.photo),
      updatedAt: p.updatedAt || p.createdAt || '',
      photo: p.image ? `/api/public/product-image/${p.id}.png` : '',
    }));
}

function publicSettings(db) {
  const s = db.settings;
  return {
    businessName: s.businessName,
    address: s.address,
    phone: s.phone,
    currency: s.currency,
    intro: s.onlineStoreIntro,
    note: s.onlineStoreNote,
    whatsapp: s.ownerPhone || s.phone,
    secondaryCurrency: s.secondaryEnabled ? s.secondaryCurrency : '',
    secondaryRate: s.secondaryEnabled ? Number(s.secondaryRate || 0) : 0,
  };
}

/* ------------------------------------------------------------------ */
/*  Référencement et partage                                           */
/* ------------------------------------------------------------------ */
function statsOf(db) {
  if (!db.stats) db.stats = { shops: {}, products: {}, days: {} };
  if (!db.stats.shops) db.stats.shops = {};
  if (!db.stats.products) db.stats.products = {};
  return db.stats;
}

function countsFor(db, slug, ids = []) {
  const st = statsOf(db);
  return {
    shop: Number(st.shops[slug]?.views || 0),
    shopOrders: Number(st.shops[slug]?.orders || 0),
    byProduct: Object.fromEntries(ids.map((id) => [id, Number(st.products[id]?.views || 0)])),
    totalProductViews: ids.reduce((s, id) => s + Number(st.products[id]?.views || 0), 0),
  };
}

function countView(db, kind, key, slug = '') {
  const st = statsOf(db);
  if (kind === 'shop') {
    const row = st.shops[key] || { views: 0, orders: 0 };
    row.views = (row.views || 0) + 1;
    row.lastViewAt = nowISO();
    st.shops[key] = row;
  } else {
    const row = st.products[key] || { views: 0, orders: 0 };
    row.views = (row.views || 0) + 1;
    row.lastViewAt = nowISO();
    if (slug) row.slug = slug;
    st.products[key] = row;
  }
  /* Écriture différée : les vues ne doivent pas ralentir la page. */
  save();
}

function askPhone(db) {
  return String(db.settings.ownerPhone || db.settings.phone || '').replace(/[^0-9]/g, '');
}

/** Bloc <head> commun : titre, description, Open Graph, Twitter, JSON-LD. */
function seoHead(db, { base, title, description, path, image, jsonLd = [] }) {
  const canonical = `${base}${path}`;
  const img = image?.startsWith('http') ? image : `${base}${image || ''}`;
  return `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(db.settings.businessName || '')}">
<meta property="og:locale" content="fr_FR">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(img)}">
<meta name="theme-color" content="#0f766e">
<link rel="icon" href="/icons/icon-192.png">
${jsonLd.map((j) => `<script type="application/ld+json">${jsonLdScript(j)}</script>`).join('\n')}`;
}

/* JSON destiné à un <script> : on neutralise toute tentative de fermeture
   de balise (un nom de produit saisi par l'utilisateur ne doit jamais
   pouvoir exécuter de code sur la page publique). */
function jsonLdScript(obj) {
  const U2028 = String.fromCharCode(0x2028);
  const U2029 = String.fromCharCode(0x2029);
  return JSON.stringify(obj)
    .split("<").join("\\u003c")
    .split(">").join("\\u003e")
    .split("&").join("\\u0026")
    .split(U2028).join("\\u2028")
    .split(U2029).join("\\u2029");
}

function storeJsonLd(db, store, items, url, base = '') {
  const s = db.settings;
  return {
    '@context': 'https://schema.org',
    '@type': 'GroceryStore',
    name: s.businessName,
    alternateName: store.name,
    description: s.onlineStoreIntro || `Boutique en ligne de ${s.businessName}`,
    url,
    image: `${base}/og/boutique.png?s=${store.publicSlug}`,
    telephone: askPhone(db) ? `+${askPhone(db)}` : undefined,
    currenciesAccepted: s.currency || 'XOF',
    paymentAccepted: 'Espèces, Mobile Money, Carte bancaire',
    openingHours: s.openingHours || 'Mo-Sa 08:00-19:00',
    address: s.address ? { '@type': 'PostalAddress', streetAddress: s.address, addressCountry: 'CI' } : undefined,
    makesOffer: items.slice(0, 20).map((p) => ({
      '@type': 'Offer',
      itemOffered: { '@type': 'Product', name: p.name },
      price: round(p.price),
      priceCurrency: s.currency === 'FCFA' ? 'XOF' : (s.currency || 'XOF'),
      availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    })),
  };
}

/* ------------------------------------------------------------------ */
/*  Page publique (HTML autonome, sans dépendance)                     */
/* ------------------------------------------------------------------ */
function storefrontPage(db, store, { ordersEnabled = true, req = null } = {}) {
  const s = publicSettings(db);
  const items = publicProducts(db, store);
  const cats = [...new Set(items.map((i) => i.category))];
  const money = (n) => `${round(n).toLocaleString('fr-FR')} ${esc(s.currency || 'FCFA')}`;
  const wa = String(s.whatsapp || '').replace(/[^0-9]/g, '');
  const base = baseUrl(db, req);
  const slug = store.publicSlug;
  const path = `/boutique/${slug}`;
  const url = `${base}${path}`;
  const counts = countsFor(db, slug, items.map((i) => i.id));
  const desc = (s.intro || `Commandez en ligne chez ${s.businessName}`).slice(0, 180);
  const head = seoHead(db, {
    base,
    title: `${s.businessName} — Boutique en ligne${s.address ? ` · ${s.address}` : ''}`,
    description: `${desc} ${items.length} articles disponibles. Commande en ligne, paiement à la livraison ou Mobile Money.`,
    path,
    image: `/og/boutique.png?s=${slug}`,
    jsonLd: [storeJsonLd(db, store, items, url, base)],
  });

  return `<!doctype html><html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${head}
<style>
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f8fafc;color:#0f172a}
  header{background:linear-gradient(135deg,#0f766e,#065f46);color:#fff;padding:22px 18px 26px}
  header h1{margin:0;font-size:1.32rem}
  header p{margin:6px 0 0;opacity:.9;font-size:.88rem}
  .wrap{max-width:880px;margin:0 auto;padding:0 14px 120px}
  .search{margin:-14px 0 14px;display:flex;gap:8px}
  .search input{flex:1;padding:13px 15px;border-radius:12px;border:1px solid #e2e8f0;font-size:.95rem;box-shadow:0 6px 18px rgba(15,23,42,.06)}
  .cats{display:flex;gap:6px;overflow-x:auto;padding-bottom:8px;margin-bottom:6px;scrollbar-width:none}
  .cats button{white-space:nowrap;border:1px solid #e2e8f0;background:#fff;padding:7px 13px;border-radius:999px;font-size:.82rem;font-weight:600;color:#475569}
  .cats button.on{background:#0f766e;color:#fff;border-color:#0f766e}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(158px,1fr));gap:11px}
  .card{background:#fff;border:1px solid #eef2f6;border-radius:14px;padding:11px;display:flex;flex-direction:column;gap:6px;position:relative}
  .thumb{height:92px;border-radius:10px;background:#f1f5f9;display:flex;align-items:center;justify-content:center;font-size:1.9rem;overflow:hidden}
  .thumb img{width:100%;height:100%;object-fit:cover}
  .card a.nm{color:#0f172a;text-decoration:none}
  .nm{font-size:.87rem;font-weight:650;line-height:1.25}
  .pr{font-size:.95rem;font-weight:800;color:#0f766e}
  .sec{font-size:.72rem;color:#64748b}
  .add{margin-top:auto;border:0;background:#0f766e;color:#fff;border-radius:9px;padding:9px;font-weight:700;font-size:.83rem}
  .add:active{transform:scale(.98)}
  .stock{font-size:.7rem;color:#64748b}
  .seen{position:absolute;top:8px;right:8px;background:#ecfdf5;color:#065f46;font-size:.62rem;font-weight:700;padding:2px 7px;border-radius:999px}
  .bar{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #e2e8f0;padding:12px 16px;display:flex;gap:10px;align-items:center;box-shadow:0 -6px 22px rgba(15,23,42,.08)}
  .bar .tot{font-weight:800}
  .bar button{margin-left:auto;border:0;background:#0f766e;color:#fff;padding:12px 18px;border-radius:11px;font-weight:700}
  dialog{border:0;border-radius:16px;padding:0;max-width:420px;width:92%}
  dialog form{padding:20px;display:grid;gap:11px}
  dialog h3{margin:0 0 4px;font-size:1.05rem}
  dialog input,dialog textarea,dialog select{width:100%;padding:11px;border-radius:9px;border:1px solid #e2e8f0;font:inherit;font-size:.9rem}
  dialog .primary{border:0;background:#0f766e;color:#fff;padding:13px;border-radius:11px;font-weight:700;font-size:.95rem}
  dialog .ghost{border:0;background:transparent;color:#64748b;padding:8px}
  .line{display:flex;justify-content:space-between;gap:8px;font-size:.86rem;padding:5px 0;border-bottom:1px dashed #e2e8f0}
  .ok{background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:14px;color:#065f46;font-size:.9rem}
  .share{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
  .share a,.share button{border:1px solid #e2e8f0;background:#fff;color:#0f172a;text-decoration:none;padding:9px 13px;border-radius:999px;font-size:.8rem;font-weight:650;display:inline-flex;align-items:center;gap:6px}
  .share .wa{background:#25D366;border-color:#25D366;color:#fff}
  .share .fb{background:#1877F2;border-color:#1877F2;color:#fff}
  .popular{display:flex;gap:10px;overflow-x:auto;margin:4px 0 16px;padding-bottom:6px}
  .pop{flex:0 0 200px;background:#0f766e;color:#fff;border-radius:12px;padding:12px;text-decoration:none;display:block}
  .pop small{opacity:.8;font-size:.7rem;text-transform:uppercase;letter-spacing:.06em}
  .pop div{font-weight:700;font-size:.9rem;margin-top:3px}
  .review{background:#fff;border:1px dashed #cbd5e1;border-radius:12px;padding:14px;margin-top:16px;font-size:.86rem}
  footer{text-align:center;color:#94a3b8;font-size:.76rem;padding:26px 12px 0}
  @media print{.bar,.cats,.search,.share{display:none}}
</style></head><body>
<header><h1>${esc(s.businessName)}</h1>
  <p>${esc(s.intro || '')}${s.address ? ` · ${esc(s.address)}` : ''}</p>
  <div class="share">
    ${wa ? `<a class="wa" href="https://wa.me/${wa}?text=${encodeURIComponent(`Bonjour ${s.businessName}, je souhaite commander : ${url}`)}" target="_blank" rel="noopener">💬 Commander par WhatsApp</a>` : ''}
    <button type="button" id="sharePage">🔗 Partager cette boutique</button>
  </div>
</header>
<div class="wrap">
  <div class="search"><input id="q" placeholder="Rechercher un article…" aria-label="Rechercher" /></div>
  <div class="cats" id="cats">
    <button class="on" data-cat="">Tout (${items.length})</button>
    ${cats.map((c) => `<button data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
  </div>
  <div class="grid" id="grid">
    ${items.length ? items.map((p) => `
      <div class="card" data-item data-name="${esc(`${p.name} ${p.category}`.toLowerCase())}" data-cat="${esc(p.category)}">
        ${counts.byProduct[p.id] ? `<span class="seen">👀 ${counts.byProduct[p.id]}</span>` : ''}
        <div class="thumb">${p.photo ? `<img src="${esc(p.photo)}" alt="${esc(p.name)}" loading="lazy">` : '🛍️'}</div>
        <a class="nm" href="${esc(path)}/produit/${esc(p.slug)}">${esc(p.name)}</a>
        <div class="pr">${money(p.price)}</div>
        ${s.secondaryRate ? `<div class="sec">≈ ${(Math.round(p.price * s.secondaryRate * 100) / 100).toLocaleString('fr-FR')} ${esc(s.secondaryCurrency)}</div>` : ''}
        <div class="stock">${p.stock} ${esc(p.unit || 'disponible')}${p.stock > 1 ? 's' : ''} en stock</div>
        <button class="add" data-add="${esc(p.id)}" data-price="${p.price}" data-name="${esc(p.name)}">Ajouter</button>
      </div>`).join('') : '<p>Aucun article disponible pour le moment.</p>'}
  </div>
  ${s.note ? `<div class="ok" style="margin-top:18px">${esc(s.note)}</div>` : ''}
  <div class="review">
    <strong>Vous avez commandé ici ?</strong>
    <p class="sec" style="margin:6px 0 10px">Laissez une note Google en 30 secondes : cela fait remonter la boutique dans les recherches.</p>
    ${db.settings.googleReviewUrl
      ? `<a class="cta" style="color:#0f766e;font-weight:700" href="${esc(db.settings.googleReviewUrl)}" target="_blank" rel="noopener">⭐ Laisser un avis Google</a>`
      : `<span class="sec">Demandez le lien d’avis au commerçant.</span>`}
  </div>
  <footer>Commande en ligne · ${esc(s.businessName)}${wa ? ` · WhatsApp ${esc(s.whatsapp)}` : ''}</footer>
</div>

<div class="bar" id="bar" hidden>
  <span class="tot" id="tot">0</span>
  <span id="cnt" class="sec"></span>
  <button id="order">Commander</button>
</div>

<dialog id="dlg"><form id="form" method="dialog">
  <h3>Finaliser la commande</h3>
  <div id="recap" class="sec"></div>
  <input name="name" placeholder="Votre nom" required maxlength="60" />
  <input name="phone" placeholder="Votre numéro WhatsApp" required maxlength="20" inputmode="tel" />
  <select name="payment">
    <option value="espèces">Payer en espèces (retrait / livraison)</option>
    <option value="mobile money">Mobile Money</option>
    <option value="carte">Carte bancaire</option>
  </select>
  <select name="mode">
    <option value="retrait">Je viens chercher en boutique</option>
    <option value="livraison">Livraison (frais à convenir)</option>
  </select>
  <textarea name="note" rows="2" placeholder="Précisions (adresse, heure…)" maxlength="200"></textarea>
  <button class="primary" type="submit" id="send" ${ordersEnabled ? '' : 'disabled'}>Envoyer la commande</button>
  <button class="ghost" type="button" id="cancel">Annuler</button>
  <p class="sec" style="margin:0">${ordersEnabled ? 'Vous recevrez une confirmation par WhatsApp.' : 'Les commandes en ligne sont momentanément fermées.'}</p>
</form></dialog>

<script>
  const cart = new Map();
  const cur = ${JSON.stringify(s.currency || 'FCFA')};
  const ref = new URLSearchParams(location.search).get('ref') || '';
  const fmt = (n) => Math.round(n).toLocaleString('fr-FR') + ' ' + cur;
  const bar = document.getElementById('bar');
  const totEl = document.getElementById('tot');
  const cntEl = document.getElementById('cnt');
  function paint() {
    const items = [...cart.values()];
    const total = items.reduce((s, i) => s + i.qty * i.price, 0);
    const count = items.reduce((s, i) => s + i.qty, 0);
    bar.hidden = count === 0;
    totEl.textContent = fmt(total);
    cntEl.textContent = count ? count + ' article' + (count > 1 ? 's' : '') : '';
    document.getElementById('recap').innerHTML = items.map((i) =>
      '<div class="line"><span>' + i.qty + ' × ' + i.name + '</span><span>' + fmt(i.qty * i.price) + '</span></div>').join('');
  }
  function addById(id) {
    const b = document.querySelector('[data-add="' + id + '"]');
    if (b) b.click();
  }
  document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.add;
    const cur2 = cart.get(id) || { id, name: b.dataset.name, price: Number(b.dataset.price), qty: 0 };
    cur2.qty += 1;
    cart.set(id, cur2);
    paint();
    b.textContent = 'Ajouté ✓';
    setTimeout(() => { b.textContent = 'Ajouter'; }, 900);
  }));
  document.getElementById('q').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    document.querySelectorAll('[data-item]').forEach((el) => {
      el.hidden = q && !el.dataset.name.includes(q);
    });
  });
  document.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-cat]').forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    const c = b.dataset.cat;
    document.querySelectorAll('[data-item]').forEach((el) => { el.hidden = c && el.dataset.cat !== c; });
  }));
  /* Retour depuis la page produit : on remplit le panier automatiquement. */
  const wanted = new URLSearchParams(location.search).get('add');
  if (wanted) setTimeout(() => addById(wanted), 60);
  document.getElementById('order').addEventListener('click', () => {
    paint();
    document.getElementById('dlg').showModal();
  });
  document.getElementById('cancel').addEventListener('click', () => document.getElementById('dlg').close());
  document.getElementById('sharePage').addEventListener('click', async () => {
    const data = { title: ${JSON.stringify(s.businessName)}, text: ${JSON.stringify(desc)}, url: ${JSON.stringify(url)} };
    if (navigator.share) { try { await navigator.share(data); return; } catch (e) {} }
    try { await navigator.clipboard.writeText(data.url); alert('Lien copié : ' + data.url); } catch (e) { prompt('Copiez ce lien :', data.url); }
  });
  document.getElementById('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const items = [...cart.values()].map((i) => ({ productId: i.id, qty: i.qty }));
    const btn = document.getElementById('send');
    btn.disabled = true; btn.textContent = 'Envoi…';
    try {
      const r = await fetch('/api/shop/${esc(store.publicSlug)}/order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items, name: f.get('name'), phone: f.get('phone'),
          payment: f.get('payment'), mode: f.get('mode'), note: f.get('note'), ref,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Commande refusée');
      document.getElementById('dlg').innerHTML = '<div style="padding:22px;text-align:center">'
        + '<div style="font-size:2.2rem">✅</div>'
        + '<h3>Commande envoyée</h3>'
        + '<p class="sec">Numéro <strong>' + d.order.number + '</strong> — ' + fmt(d.order.total) + '</p>'
        + '<p class="sec">' + (d.whatsappLink ? '<a href="' + d.whatsappLink + '" style="color:#0f766e;font-weight:700">Confirmer sur WhatsApp</a>' : 'La boutique vous rappelle pour confirmer.') + '</p></div>';
      cart.clear();
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Envoyer la commande';
      alert(err.message);
    }
  });
</script></body></html>`;
}

/* ------------------------------------------------------------------ */
/*  Page produit individuelle (référençable par Google)                */
/* ------------------------------------------------------------------ */
function productPage(db, store, product, items, req = null) {
  const s = publicSettings(db);
  const base = baseUrl(db, req);
  const slug = store.publicSlug;
  const pslug = product.slug || productSlug(product);
  const path = `/boutique/${slug}/produit/${pslug}`;
  const url = `${base}${path}`;
  const money = (n) => `${round(n).toLocaleString('fr-FR')} ${esc(s.currency || 'FCFA')}`;
  const wa = String(s.whatsapp || '').replace(/[^0-9]/g, '');
  const cat = db.categories.find((c) => c.id === product.categoryId)?.name || 'Divers';
  const others = items.filter((i) => i.id !== product.id).slice(0, 6);
  const counts = countsFor(db, slug, [product.id]);
  const waMsg = `Bonjour ${s.businessName}, je veux commander : ${product.name} (${money(product.price)}). ${url}`;
  const currency = s.currency === 'FCFA' ? 'XOF' : (s.currency || 'XOF');
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: (product.description || `${product.name} disponible chez ${s.businessName}`).slice(0, 300),
    sku: product.sku || product.id,
    brand: { '@type': 'Brand', name: s.businessName },
    category: cat,
    image: [`${base}/og/produit.png?p=${product.id}`],
    offers: {
      '@type': 'Offer',
      url,
      price: String(round(product.price)),
      priceCurrency: currency,
      availability: Number(product.stock) > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: s.businessName },
    },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: s.businessName, item: `${base}/boutique/${slug}` },
      { '@type': 'ListItem', position: 2, name: cat, item: `${base}/boutique/${slug}` },
      { '@type': 'ListItem', position: 3, name: product.name, item: url },
    ],
  };
  const head = seoHead(db, {
    base,
    title: `${product.name} — ${money(product.price)} | ${s.businessName}`,
    description: `${product.name} à ${money(product.price)} chez ${s.businessName}${s.address ? ` (${s.address})` : ''}. En stock : ${product.stock}. Commandez en ligne ou sur WhatsApp, livraison à Abidjan.`,
    path,
    image: `/og/produit.png?p=${product.id}`,
    jsonLd: [jsonLd, breadcrumb],
  });
  return `<!doctype html><html lang="fr"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${head}
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f8fafc;color:#0f172a}
  .wrap{max-width:820px;margin:0 auto;padding:16px 16px 60px}
  .crumbs{font-size:.78rem;color:#64748b;margin-bottom:12px}
  .crumbs a{color:#0f766e;text-decoration:none}
  .hero{display:grid;grid-template-columns:1fr 1fr;gap:18px;background:#fff;border:1px solid #eef2f6;border-radius:16px;padding:16px}
  .pic{background:#f1f5f9;border-radius:12px;display:flex;align-items:center;justify-content:center;font-size:3.2rem;min-height:210px;overflow:hidden}
  .pic img{width:100%;height:100%;object-fit:cover}
  h1{font-size:1.32rem;margin:0 0 6px}
  .price{font-size:1.6rem;font-weight:800;color:#0f766e}
  .sec{font-size:.8rem;color:#64748b}
  .cta{display:block;text-align:center;border:0;border-radius:11px;padding:14px;font-weight:800;font-size:.95rem;text-decoration:none;margin-top:10px}
  .buy{background:#0f766e;color:#fff}
  .wa{background:#25D366;color:#fff}
  .badge{display:inline-block;background:#ecfdf5;color:#065f46;font-size:.72rem;font-weight:700;padding:3px 9px;border-radius:999px}
  h2{font-size:1rem;margin:28px 0 10px}
  .desc{background:#fff;border:1px solid #eef2f6;border-radius:14px;padding:16px;font-size:.9rem;line-height:1.6}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px}
  .card{background:#fff;border:1px solid #eef2f6;border-radius:12px;padding:10px;text-decoration:none;color:inherit}
  .nm{font-size:.82rem;font-weight:650}
  .pr{font-size:.85rem;font-weight:800;color:#0f766e}
  .seen{font-size:.7rem;color:#64748b;margin-top:6px;display:block}
  @media(max-width:620px){.hero{grid-template-columns:1fr}}
</style></head><body>
<div class="wrap">
  <div class="crumbs"><a href="/boutique/${esc(slug)}">${esc(s.businessName)}</a> › ${esc(cat)} › ${esc(product.name)}</div>
  <div class="hero">
    <div class="pic">${product.photo ? `<img src="${esc(product.photo)}" alt="${esc(product.name)}">` : '🛍️'}</div>
    <div>
      <span class="badge">${Number(product.stock) > 0 ? `${product.stock} en stock` : 'Rupture'}</span>
      <h1>${esc(product.name)}</h1>
      <div class="price">${money(product.price)}</div>
      ${s.secondaryRate ? `<div class="sec">≈ ${(Math.round(product.price * s.secondaryRate * 100) / 100).toLocaleString('fr-FR')} ${esc(s.secondaryCurrency)}</div>` : ''}
      ${wa ? `<a class="cta wa" href="https://wa.me/${wa}?text=${encodeURIComponent(waMsg)}" target="_blank" rel="noopener">💬 Commander sur WhatsApp</a>` : ''}
      <a class="cta buy" href="/boutique/${esc(slug)}?add=${esc(product.id)}">🛒 Ajouter au panier</a>
      <div class="seen">👀 ${counts.byProduct[product.id] || 0} visiteurs ont vu ce produit</div>
      <p class="sec">Paiement à la livraison, en espèces ou par Mobile Money. ${s.address ? `Retrait : ${esc(s.address)}.` : ''}</p>
    </div>
  </div>
  ${product.description || s.note ? `<h2>Description</h2>
  <div class="desc">${esc(product.description || s.note || `Disponible chez ${s.businessName}.`)}</div>` : ''}
  ${others.length ? `<h2>Autres articles de ${esc(s.businessName)}</h2>
  <div class="grid">${others.map((o) => `
    <a class="card" href="/boutique/${esc(slug)}/produit/${esc(o.slug)}">
      <div class="pic" style="min-height:80px;font-size:1.6rem">${o.photo ? `<img src="${esc(o.photo)}" alt="${esc(o.name)}" loading="lazy">` : '🛍️'}</div>
      <div class="nm">${esc(o.name)}</div>
      <div class="pr">${money(o.price)}</div>
    </a>`).join('')}</div>` : ''}
  <p class="sec" style="text-align:center;margin-top:28px">© ${new Date().getFullYear()} ${esc(s.businessName)} · <a href="/boutique/${esc(slug)}" style="color:#0f766e">Toute la boutique</a></p>
</div>
<script>
  document.querySelectorAll('a[href*="?add="]').forEach((a) => a.addEventListener('click', () => {
    try { sessionStorage.setItem('gs_add', a.getAttribute('href').split('?add=')[1]); } catch (e) {}
  }));
</script>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/*  Affiche à imprimer (vitrine, comptoir, sac, WhatsApp)              */
/* ------------------------------------------------------------------ */
function posterPage(db, store, req = null) {
  const s = publicSettings(db);
  const base = baseUrl(db, req);
  const slug = store.publicSlug;
  const url = `${base}/boutique/${slug}`;
  const items = publicProducts(db, store)
    .sort((a, b) => (Number(b.price) - Number(a.price))).slice(0, 6);
  const money = (n) => `${round(n).toLocaleString('fr-FR')} ${esc(s.currency || 'FCFA')}`;
  const wa = String(s.whatsapp || '').replace(/[^0-9]/g, '');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Affiche QR — ${esc(s.businessName)}</title><meta name="robots" content="noindex">
<style>
  @page{size:A4;margin:0}
  *{box-sizing:border-box}
  body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#e2e8f0;color:#0f172a}
  .sheet{width:210mm;min-height:297mm;margin:12px auto;background:#fff;padding:18mm 16mm;display:flex;flex-direction:column;gap:8mm}
  .brand{display:flex;align-items:center;gap:10mm;border-bottom:3px solid #0f766e;padding-bottom:6mm}
  .logo{width:22mm;height:22mm;border-radius:6mm;background:#0f766e;color:#fff;display:flex;align-items:center;justify-content:center;font-size:11mm;font-weight:800}
  h1{margin:0;font-size:9mm;line-height:1.1}
  .addr{font-size:4mm;color:#475569;margin-top:2mm}
  .claim{font-size:15mm;font-weight:800;line-height:1.05;margin:2mm 0}
  .claim span{color:#0f766e}
  .sub{font-size:5mm;color:#334155}
  .qrbox{display:flex;gap:10mm;align-items:center;background:#f0fdfa;border:2px dashed #0f766e;border-radius:6mm;padding:8mm}
  .qrbox img{width:72mm;height:72mm;background:#fff;border-radius:3mm}
  .qrtext{flex:1}
  .step{font-size:4.6mm;color:#0f172a;margin-bottom:3mm;display:flex;gap:3mm;align-items:flex-start}
  .num{flex:0 0 8mm;height:8mm;border-radius:50%;background:#0f766e;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:4.4mm}
  .url{font-size:4.2mm;font-weight:700;color:#0f766e;word-break:break-all;margin-top:3mm}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:5mm}
  .card{border:1px solid #e2e8f0;border-radius:4mm;padding:4mm;text-align:center}
  .card .pic{font-size:14mm;line-height:1}
  .card .nm{font-size:3.8mm;font-weight:600;margin:2mm 0 1mm;min-height:9mm}
  .card .pr{font-size:4.6mm;font-weight:800;color:#0f766e}
  .foot{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;border-top:2px solid #e2e8f0;padding-top:5mm;font-size:4mm;color:#475569}
  .wa{font-weight:800;color:#0f172a}
  .noprint{text-align:center;margin:10px}
  @media print{body{background:#fff}.sheet{margin:0;box-shadow:none}.noprint{display:none}}
</style></head><body>
<div class="noprint"><button onclick="window.print()" style="padding:12px 20px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-weight:700;font-size:15px">🖨️ Imprimer l’affiche</button></div>
<div class="sheet">
  <div class="brand">
    <div class="logo">${esc((s.businessName || 'G').trim().charAt(0).toUpperCase())}</div>
    <div><h1>${esc(s.businessName)}</h1><div class="addr">${esc(s.address || '')}${s.phone ? ` · ${esc(s.phone)}` : ''}</div></div>
  </div>
  <div>
    <div class="claim">Commandez <span>en ligne</span><br>on vous livre.</div>
    <div class="sub">Scannez le code avec votre téléphone : tous nos articles, les prix, et vous commandez en 30 secondes.</div>
  </div>
  <div class="qrbox">
    <img src="/qr?data=${encodeURIComponent(url)}&size=520" alt="QR code de la boutique">
    <div class="qrtext">
      <div class="step"><span class="num">1</span><span>Ouvrez l’appareil photo</span></div>
      <div class="step"><span class="num">2</span><span>Visez le code QR</span></div>
      <div class="step"><span class="num">3</span><span>Choisissez, commandez, payez à la réception</span></div>
      <div class="url">${esc(url)}</div>
    </div>
  </div>
  ${items.length ? `<div class="grid">${items.map((p) => `
    <div class="card">
      <div class="pic">${p.photo ? `<img src="${esc(p.photo)}" alt="" style="width:26mm;height:26mm;object-fit:cover;border-radius:3mm">` : '🛍️'}</div>
      <div class="nm">${esc(p.name)}</div>
      <div class="pr">${money(p.price)}</div>
    </div>`).join('')}</div>` : ''}
  <div class="foot">
    <div>${s.note ? esc(s.note) : 'Paiement à la livraison · espèces · Mobile Money'}</div>
    ${wa ? `<div class="wa">WhatsApp ${esc(s.whatsapp)}</div>` : ''}
  </div>
</div>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */
export function mountStorefront(app, { requireAuth, requirePerm, scopeOf, writeStore }) {
  /* -------------------- Facture imprimable publique --------------- */
  /* Le lien contient un jeton aléatoire : seul le client qui l'a reçu
     peut ouvrir la facture. Aucune donnée de gestion n'y figure. */
  app.get('/facture/:id', wrap((req, res) => {
    const db = getDb();
    const inv = (db.invoices || []).find((i) => i.id === req.params.id);
    if (!inv) return res.status(404).type('html').send('<p style="font-family:system-ui;padding:40px">Facture introuvable.</p>');
    res.type('html').send(invoicePage(inv, db));
  }));

  /* ----------------------- Réglages boutique -------------------- */
  app.get('/api/shop/settings', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const store = db.stores.find((s) => s.id === scope.id);
    if (!store) fail(404, 'Boutique introuvable');
    if (!store.publicSlug) {
      store.publicSlug = slugify(store.name);
      save();
    }
    const orders = (db.onlineOrders || []).filter((o) => o.storeId === store.id);
    res.json({
      store: { id: store.id, name: store.name, slug: store.publicSlug },
      url: `/boutique/${store.publicSlug}`,
      active: !!db.settings.onlineStoreActive,
      intro: db.settings.onlineStoreIntro,
      note: db.settings.onlineStoreNote,
      products: publicProducts(db, store).length,
      orders: orders.slice(0, 40),
      newOrders: orders.filter((o) => o.status === 'nouvelle').length,
    });
  }));

  app.put('/api/shop/settings', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const store = db.stores.find((s) => s.id === scope.id);
    const b = req.body || {};
    if (b.slug) {
      const slug = slugify(b.slug);
      const taken = db.stores.some((s) => s.id !== store.id && s.publicSlug === slug);
      if (taken) fail(409, 'Cette adresse est déjà prise par une autre boutique');
      store.publicSlug = slug;
    }
    if (b.active !== undefined) db.settings.onlineStoreActive = !!b.active;
    if (b.intro !== undefined) db.settings.onlineStoreIntro = String(b.intro).slice(0, 200);
    if (b.note !== undefined) db.settings.onlineStoreNote = String(b.note).slice(0, 300);
    save({ immediate: true });
    audit({ action: 'settings_update', actor: req.user, storeId: store.id, label: 'Boutique en ligne modifiée' });
    res.json({ ok: true, url: `/boutique/${store.publicSlug}` });
  }));

  /* --------------------- Commandes (côté gestion) --------------- */
  app.get('/api/shop/orders', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const status = String(req.query.status || '');
    let rows = (db.onlineOrders || []).filter((o) => o.storeId === scope.id);
    if (status) rows = rows.filter((o) => o.status === status);
    res.json(rows.slice(0, 100));
  }));

  app.post('/api/shop/orders/:id/status', requireAuth, requirePerm('settings.manage'), wrap((req, res) => {
    const db = getDb();
    const order = (db.onlineOrders || []).find((o) => o.id === req.params.id);
    if (!order) fail(404, 'Commande introuvable');
    const status = ['nouvelle', 'confirmée', 'livrée', 'annulée'].includes(req.body?.status)
      ? req.body.status : 'nouvelle';
    order.status = status;
    order.updatedAt = nowISO();
    save();
    audit({ action: 'order_status', actor: req.user, storeId: order.storeId, target: order.id, label: `Commande ${order.number} : ${status}` });
    res.json(order);
  }));

  /* ----------------------- Affiche QR à imprimer ----------------- */
  app.get('/affiche/:slug', wrap((req, res) => {
    const db = getDb();
    const store = db.stores.find((s) => s.publicSlug === req.params.slug);
    if (!store) return res.status(404).type('html').send('<p style="font-family:system-ui;padding:40px">Affiche introuvable.</p>');
    if (!store.publicSlug) { store.publicSlug = slugify(store.name); save(); }
    res.type('html').send(posterPage(db, store, req));
  }));

  /* ------------------ Page publique + commande ------------------ */
  const closedPage = (res) => res.status(404).type('html').send(`<!doctype html><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Boutique indisponible</title><meta name="robots" content="noindex">
    <body style="font-family:system-ui;padding:48px;text-align:center;color:#475569">
    <h2>Boutique indisponible</h2><p>Cette boutique n'est pas (ou plus) ouverte en ligne.</p></body>`);

  app.get('/boutique/:slug', wrap((req, res) => {
    const db = getDb();
    const store = db.stores.find((s) => s.publicSlug === req.params.slug && s.active !== false);
    if (!store || !db.settings.onlineStoreActive) return closedPage(res);
    countView(db, 'shop', store.publicSlug);
    res.type('html').send(storefrontPage(db, store, { ordersEnabled: true, req }));
  }));

  /* Page produit : c'est elle que Google indexe et que le client partage.
     Chaque article a donc sa propre adresse, son titre et son aperçu. */
  app.get('/boutique/:slug/produit/:produit', wrap((req, res) => {
    const db = getDb();
    const store = db.stores.find((s) => s.publicSlug === req.params.slug && s.active !== false);
    if (!store || !db.settings.onlineStoreActive) return closedPage(res);
    const items = publicProducts(db, store);
    const product = items.find((i) => i.slug === req.params.produit)
      || items.find((i) => i.id === req.params.produit);
    if (!product) {
      return res.status(404).type('html').send(`<!doctype html><meta charset="utf-8">
        <title>Article introuvable</title><meta name="robots" content="noindex">
        <body style="font-family:system-ui;padding:48px;text-align:center;color:#475569">
        <h2>Article introuvable</h2><p><a href="/boutique/${esc(store.publicSlug)}" style="color:#0f766e">Voir toute la boutique</a></p></body>`);
    }
    countView(db, 'product', product.id, store.publicSlug);
    res.type('html').send(productPage(db, store, product, items, req));
  }));

  app.post('/api/shop/:slug/order', wrap((req, res) => {
    const db = getDb();
    const store = db.stores.find((s) => s.publicSlug === req.params.slug && s.active !== false);
    if (!store) fail(404, 'Boutique introuvable');
    if (!db.settings.onlineStoreActive) fail(403, 'Les commandes en ligne sont fermées');
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 60);
    const phone = String(b.phone || '').replace(/[^0-9+ ]/g, '').trim().slice(0, 20);
    if (name.length < 2) fail(400, 'Indiquez votre nom');
    if (phone.replace(/\D/g, '').length < 8) fail(400, 'Numéro de téléphone incomplet');
    if (!Array.isArray(b.items) || !b.items.length) fail(400, 'Votre panier est vide');
    if (b.items.length > 60) fail(400, 'Trop d’articles dans la commande');

    /* Anti-spam simple : 5 commandes max par numéro et par heure. */
    const hourAgo = new Date(Date.now() - 3600e3).toISOString();
    const recent = (db.onlineOrders || []).filter((o) => o.phone === phone && o.createdAt >= hourAgo);
    if (recent.length >= 5) fail(429, 'Trop de commandes depuis ce numéro. Patientez un peu.');

    const items = [];
    for (const raw of b.items) {
      const p = db.products.find((x) => x.id === raw.productId && x.storeId === store.id && x.active !== false);
      if (!p) continue;
      const qty = Math.min(999, Math.max(1, Math.round(Number(raw.qty || 1))));
      items.push({
        productId: p.id, name: p.name, qty,
        price: Number(p.price || 0), lineTotal: round(qty * Number(p.price || 0)),
      });
    }
    if (!items.length) fail(400, 'Aucun article disponible dans votre panier');
    const total = items.reduce((s, i) => s + i.lineTotal, 0);
    const count = ((db.onlineOrders || []).filter((o) => o.storeId === store.id).length) + 1;
    const order = {
      id: uid('ord_'),
      number: `CMD-${String(count).padStart(4, '0')}`,
      storeId: store.id,
      storeName: store.name,
      items,
      total,
      customerName: name,
      phone,
      payment: ['espèces', 'mobile money', 'carte'].includes(b.payment) ? b.payment : 'espèces',
      mode: b.mode === 'livraison' ? 'livraison' : 'retrait',
      note: String(b.note || '').slice(0, 200),
      status: 'nouvelle',
      createdAt: nowISO(),
    };
    if (!Array.isArray(db.onlineOrders)) db.onlineOrders = [];
    db.onlineOrders.unshift(order);
    statsOf(db).shops[store.publicSlug] = {
      ...(statsOf(db).shops[store.publicSlug] || { views: 0 }),
      orders: Number(statsOf(db).shops[store.publicSlug]?.orders || 0) + 1,
    };
    save({ immediate: true });

    /* Parrainage : un client recommandé par un autre laisse un code (?ref=).
       Le parrain et le filleul gagnent des points de fidélité une seule fois. */
    let referral = null;
    const refCode = String(b.ref || '').trim().toUpperCase().slice(0, 20);
    if (refCode && db.settings.referralEnabled) {
      const referrer = db.clients.find((c) => c.storeId === store.id && String(c.referralCode || '').toUpperCase() === refCode);
      const already = (db.referrals || []).some((r) => r.storeId === store.id && r.phone === phone && r.referrerId === referrer?.id);
      if (referrer && !already && referrer.phone !== phone) {
        const reward = Math.max(0, Number(db.settings.referralReward || 500));
        if (!Array.isArray(db.referrals)) db.referrals = [];
        referral = {
          id: uid('ref_'), storeId: store.id, referrerId: referrer.id, referrerName: referrer.name,
          phone, orderId: order.id, orderNumber: order.number, reward,
          status: 'récompensé', createdAt: nowISO(),
        };
        db.referrals.unshift(referral);
        referrer.points = Number(referrer.points || 0) + reward;
        referrer.referrals = Number(referrer.referrals || 0) + 1;
        const filleul = db.clients.find((c) => c.storeId === store.id && String(c.phone).replace(/\D/g, '') === phone.replace(/\D/g, ''));
        if (filleul) filleul.points = Number(filleul.points || 0) + Math.max(0, Number(db.settings.referralSignupBonus || 0));
        save();
        audit({ action: 'referral_reward', actor: { name: 'Boutique en ligne' }, storeId: store.id, target: referral.id,
          label: `${referrer.name} parraine ${name} (+${reward} points)` });
        try {
          notify({ type: 'referral', title: `🎁 Parrainage : ${referrer.name}`,
            message: `${name} est arrivé par le code ${refCode}. ${reward} points offerts au parrain.`,
            severity: 'info' });
        } catch (e) { /* notification non bloquante */ }
      }
    }

    try {
      notify({
        type: 'order',
        title: `🛒 Commande en ligne ${order.number}`,
        message: `${name} (${phone}) — ${items.length} article(s), total ${round(total).toLocaleString('fr-FR')} ${db.settings.currency}. `
          + `${order.mode === 'livraison' ? 'Livraison demandée' : 'Retrait en boutique'} · ${order.payment}`,
        severity: 'info',
      });
    } catch (e) { console.error('Notification commande :', e.message); }

    const ownerPhone = String(db.settings.ownerPhone || db.settings.phone || '').replace(/[^0-9]/g, '');
    const msg = `Nouvelle commande ${order.number}\n${name} · ${phone}\n`
      + items.map((i) => `• ${i.qty} × ${i.name}`).join('\n')
      + `\nTotal : ${round(total).toLocaleString('fr-FR')} ${db.settings.currency}\n`
      + `${order.mode === 'livraison' ? 'Livraison' : 'Retrait'} · ${order.payment}`;
    res.status(201).json({
      order: { number: order.number, total, items: items.length },
      referral: referral ? { reward: referral.reward } : null,
      whatsappLink: ownerPhone ? `https://wa.me/${ownerPhone}?text=${encodeURIComponent(msg)}` : '',
    });
  }));
}

/* ------------------------------------------------------------------ */
/*  Facture imprimable (HTML autonome)                                 */
/* ------------------------------------------------------------------ */
function invoicePage(inv, db) {
  const s = db.settings;
  const money = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR')} ${esc(s.currency || 'FCFA')}`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Facture ${esc(inv.number)} — ${esc(s.businessName)}</title>
<style>
  body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:24px;color:#0f172a;background:#f8fafc}
  .sheet{max-width:760px;margin:0 auto;background:#fff;border-radius:14px;padding:34px;box-shadow:0 12px 34px rgba(15,23,42,.08)}
  h1{font-size:1.3rem;margin:0 0 4px}
  .muted{color:#64748b;font-size:.86rem}
  .top{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap;border-bottom:2px solid #0f172a;padding-bottom:16px}
  .badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#ecfdf5;color:#065f46;font-size:.78rem;font-weight:700}
  .badge.ko{background:#fee2e2;color:#991b1b}
  table{width:100%;border-collapse:collapse;margin:20px 0;font-size:.9rem}
  th{text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:#64748b;padding:9px 0;border-bottom:1px solid #e2e8f0}
  td{padding:10px 0;border-bottom:1px dashed #e2e8f0}
  .r{text-align:right} .tot{display:flex;justify-content:space-between;padding:5px 0;font-size:.9rem}
  .tot.big{font-size:1.15rem;font-weight:800;border-top:2px solid #0f172a;margin-top:8px;padding-top:10px}
  .foot{margin-top:26px;font-size:.78rem;color:#64748b;line-height:1.6}
  .cta{display:inline-block;margin-top:18px;background:#0f766e;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:700}
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border-radius:0}.cta{display:none}}
</style></head><body><div class="sheet">
  <div class="top">
    <div>
      <h1>${esc(s.businessName)}</h1>
      <div class="muted">${esc(s.address || '')}${s.phone ? ` · ${esc(s.phone)}` : ''}</div>
      <div class="muted">${s.companyTaxId ? `IFU : ${esc(s.companyTaxId)}` : ''} ${s.companyRccm ? ` · RCCM : ${esc(s.companyRccm)}` : ''}</div>
      ${s.vatNumber ? `<div class="muted">N° TVA : ${esc(s.vatNumber)}</div>` : ''}
    </div>
    <div style="text-align:right">
      <div style="font-size:1.05rem;font-weight:800">FACTURE ${esc(inv.number)}</div>
      <div class="muted">${new Date(inv.createdAt).toLocaleDateString('fr-FR')}</div>
      <div style="margin-top:6px"><span class="badge ${inv.status === 'annulée' ? 'ko' : ''}">${esc(inv.status)}</span></div>
    </div>
  </div>
  <div style="margin-top:18px">
    <div class="muted">Facturé à</div>
    <div style="font-weight:700">${esc(inv.clientName)}</div>
    ${inv.clientAddress ? `<div class="muted">${esc(inv.clientAddress)}</div>` : ''}
    ${inv.clientPhone ? `<div class="muted">${esc(inv.clientPhone)}</div>` : ''}
  </div>
  <table><thead><tr><th>Désignation</th><th class="r">Qté</th><th class="r">P.U.</th><th class="r">Total HT</th></tr></thead>
    <tbody>${inv.items.map((it) => `<tr><td>${esc(it.name)}</td><td class="r">${it.qty}</td>
      <td class="r">${money(it.price)}</td><td class="r">${money(it.lineTotal)}</td></tr>`).join('')}</tbody></table>
  <div style="max-width:300px;margin-left:auto">
    <div class="tot"><span>Total HT</span><span>${money(inv.subtotal)}</span></div>
    ${inv.vat ? `<div class="tot"><span>TVA ${inv.vatRate}%</span><span>${money(inv.vat)}</span></div>` : ''}
    <div class="tot big"><span>Total ${s.vatMode === 'inclus' ? 'TTC' : 'à payer'}</span><span>${money(inv.total)}</span></div>
    ${inv.paid ? `<div class="tot"><span>Déjà réglé</span><span>${money(inv.paid)}</span></div>` : ''}
    ${inv.total - inv.paid > 0 ? `<div class="tot" style="color:#b91c1c;font-weight:700"><span>Reste dû</span><span>${money(inv.total - inv.paid)}</span></div>` : ''}
  </div>
  ${inv.note ? `<p class="muted" style="margin-top:18px">${esc(inv.note)}</p>` : ''}
  ${inv.status === 'annulée' ? `<p class="muted" style="color:#b91c1c">Facture annulée le ${new Date(inv.cancelledAt || inv.createdAt).toLocaleDateString('fr-FR')}${inv.cancelReason ? ` — ${esc(inv.cancelReason)}` : ''}</p>` : ''}
  <div class="foot">
    Facture émise par ${esc(inv.createdBy || s.businessName)} le ${new Date(inv.createdAt).toLocaleString('fr-FR')}.<br/>
    Paiement accepté : espèces, Mobile Money, carte. Merci de votre confiance.
  </div>
  <a class="cta" href="javascript:window.print()">Imprimer / Enregistrer en PDF</a>
</div></body></html>`;
}
