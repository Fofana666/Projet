import { api, state, loadProducts, loadClients } from '../api.js';
import { offline } from '../offline.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState,
  statePill, initials, downloadText, debounce,
} from '../ui.js';
import { activityOf, isSimpleShop } from '../activities.js';
import { openReturnModal } from '../return-modal.js';

export async function renderPos(root, ctx) {
  let products = [];
  let clients = [];
  let redeemPoints = 0;      // points de fidélité utilisés sur ce ticket
  let loyaltyCfg = null;
  const cart = new Map(); // productId -> { product, qty, price }
  let discount = 0;
  let paymentMethod = 'espèces';
  let selectedClientId = '';
  let paidInput = '';
  let search = '';
  let activeCategory = '';
  let busy = false;
  let lastReceipt = null;
  let showAdvanced = false;
  const simple = isSimpleShop(state);
  const pressing = activityOf(state.settings, state.stores, state.store) === 'pressing';

  const cur = () => state.settings.currency || 'FCFA';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  try {
    [products, clients] = await Promise.all([loadProducts(), loadClients()]);
    if (pressing) products = products.filter((product) => product.kind === 'service');
    try {
      const ly = await api.get('/api/loyalty');
      loyaltyCfg = { enabled: !!ly.enabled, pointValue: Number(ly.pointValue || 5), minRedeem: Number(ly.minRedeem || 20), pointPerAmount: Number(ly.pointPerAmount || 1000) };
    } catch { loyaltyCfg = null; }
  } catch (err) {
    root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    return;
  }

  if (!root.isConnected) return;
  if (!state.categories.length && !pressing) {
    try { state.categories = await api.get('/api/categories'); } catch { /* ignore */ }
  }

  root.innerHTML = `
    <div class="pos ${simple ? 'simple-pos' : ''} ${pressing ? 'pressing-pos' : ''}">
      <div class="stack">
        <div class="card card-pad" style="padding:12px 14px">
          <div class="row" style="gap:9px">
            <div class="search-wrap" style="flex:1">
              ${icon('search')}
              <input class="input" id="pos-search" aria-label="${simple ? 'Chercher un produit' : pressing ? 'Chercher un service' : 'Rechercher un produit'}" placeholder="${simple ? 'Chercher un produit' : pressing ? 'Chercher un service' : 'Rechercher un produit, code-barres…'}" autocomplete="off" />
            </div>
            ${!simple && !pressing ? `<button class="btn btn-icon" id="scan-btn" title="Saisir un code-barres">${icon('barcode')}</button>` : ''}
            <button class="btn btn-icon" id="refresh-btn" title="Actualiser" aria-label="Actualiser">${icon('refresh')}</button>
          </div>
          ${!pressing ? `<div class="row" style="gap:6px;margin-top:10px;overflow-x:auto;flex-wrap:nowrap;padding-bottom:2px">
            <button class="pill ${!activeCategory ? 'pill-success' : ''}" data-cat="" style="cursor:pointer;border:0">Tous</button>
            ${state.categories.map((c) => `<button class="pill ${activeCategory === c.id ? 'pill-success' : ''}" data-cat="${esc(c.id)}" style="cursor:pointer;border:0">${esc(c.name)}</button>`).join('')}
            ${!simple ? `<button class="pill ${activeCategory === '__low' ? 'pill-danger' : ''}" data-cat="__low" style="cursor:pointer;border:0">Stock bas</button>` : ''}
          </div>` : ''}
        </div>

        ${!simple ? `<div id="mine-strip" class="card card-pad" style="padding:10px 14px">
          <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">
            <span class="small muted">${icon('bill')} Mes ventes aujourd’hui</span>
            <strong id="mine-count">—</strong>
            <span class="small" id="mine-revenue"></span>
            <div class="spacer"></div>
            <button class="btn btn-sm btn-ghost" id="mine-detail">Voir le détail</button>
          </div>
        </div>` : ''}

        <div id="product-area"></div>
      </div>

      <div class="cart" id="cart">
        <div class="cart-head">
          <strong style="font-size:.95rem">${simple ? 'Mon panier' : 'Panier'}</strong>
          <span class="pill" id="cart-count">0 article</span>
          <div class="spacer"></div>
          <button class="btn btn-ghost btn-sm" id="clear-cart" title="Vider le panier" aria-label="Vider le panier">${icon('trash')}${simple ? ' Vider' : ''}</button>
        </div>
        <div class="cart-items" id="cart-items"></div>
        <div class="cart-totals" id="cart-totals"></div>
        <div class="cart-foot" id="cart-foot"></div>
      </div>
      ${simple ? `<button class="btn btn-primary simple-cart-jump" id="simple-cart-jump" type="button">🛒 Voir mon panier <span id="simple-cart-jump-count">0</span></button>` : ''}
    </div>`;

  /* Mes ventes du jour : le caissier ou le gérant garde son propre compte. */
  async function refreshMine() {
    try {
      const m = await api.get('/api/sales/mine');
      const c = root.querySelector('#mine-count');
      const r = root.querySelector('#mine-revenue');
      if (c) c.textContent = `${num(m.count)} vente${m.count > 1 ? 's' : ''}`;
      if (r) r.innerHTML = `${money(m.revenue)} encaissés${m.credit ? ` · <span class="muted">crédit ${money(m.credit)}</span>` : ''}`;
      root.querySelector('#mine-detail')?.addEventListener('click', () => showMine());
    } catch { /* le bandeau reste discret en cas d'erreur */ }
  }

  async function showMine() {
    try {
      const m = await api.get('/api/sales/mine');
      const m2 = openModal({
        title: 'Mes ventes aujourd’hui',
        wide: true,
        body: `
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <span class="pill">${num(m.count)} vente(s)</span>
            <span class="pill">${money(m.revenue)}</span>
            <span class="pill">${num(m.items)} article(s)</span>
          </div>
          ${m.sales.length ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>Reçu</th><th>Heure</th><th>Paiement</th><th class="r">Total</th></tr></thead>
            <tbody>${m.sales.map((x) => `<tr>
              <td><strong class="small">${esc(x.number)}</strong></td>
              <td class="small">${new Date(x.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</td>
              <td class="small">${esc(x.paymentMethod || '')}</td>
              <td class="r"><strong>${money(x.total)}</strong></td></tr>`).join('')}</tbody>
          </table></div>` : '<p class="small muted">Aucune vente pour le moment.</p>'}`,
        footer: '<button class="btn" data-close>Fermer</button>',
      });
      m2.overlay.querySelector('[data-close]').addEventListener('click', () => m2.close());
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  if (!simple) refreshMine();

  const searchInput = root.querySelector('#pos-search');
  const productArea = root.querySelector('#product-area');
  const cartItems = root.querySelector('#cart-items');
  const cartTotals = root.querySelector('#cart-totals');
  const cartFoot = root.querySelector('#cart-foot');
  const cartCount = root.querySelector('#cart-count');

  /* ------------------------- Produits ------------------------- */
  function filteredProducts() {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => p.active !== false)
      .filter((p) => {
        if (!q) return true;
        return p.name.toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q) || (p.barcode || '').includes(q);
      })
      .filter((p) => {
        if (!activeCategory) return true;
        if (activeCategory === '__low') return p.state !== 'ok';
        return p.categoryId === activeCategory;
      })
      .sort((a, b) => {
        const rank = (p) => (p.kind === 'service' ? 0 : p.state === 'out' ? 2 : p.stock <= 3 ? 1 : 0);
        return rank(a) - rank(b) || a.name.localeCompare(b.name, 'fr');
      });
  }

  function emojiFor(p) {
    const n = p.name.toLowerCase();
    if (pressing) return '🧺';
    if (/riz|sucre|huile|lait|pâtes|spaghetti|pain|thon|farine/.test(n)) return '🍚';
    if (/coca|eau|jus|bière|boisson|soda/.test(n)) return '🥤';
    if (/savon|dentifrice|papier|détergent|hygiène|omo/.test(n)) return '🧼';
    if (/pile|bougie|gaz/.test(n)) return '🔋';
    return '📦';
  }

  function renderProducts() {
    const list = filteredProducts();
    if (!list.length) {
      productArea.innerHTML = `<div class="card">${emptyState('🔍', pressing ? 'Aucun service trouvé' : 'Aucun produit trouvé',
    search ? 'Essayez un autre mot.' : pressing ? 'Ajoutez vos services dans Services & tarifs.' : simple ? 'Demandez au propriétaire d’ajouter des produits.' : 'Ajoutez des produits dans Produits & stock.')}</div>`;
      return;
    }
    productArea.innerHTML = `<div class="product-grid">
      ${list.map((p) => `
        <button class="product-tile ${p.state === 'out' ? 'out' : ''}" data-pid="${esc(p.id)}" aria-label="${esc(p.name)}, ${esc(money(p.price))}">
          <div class="row" style="gap:6px">
            ${p.image
    ? `<img src="${esc(p.image)}" alt="" style="width:34px;height:34px;border-radius:8px;object-fit:cover;border:1px solid var(--border)" />`
    : `<span class="pemoji">${emojiFor(p)}</span>`}
            ${p.state !== 'ok' ? `<span class="pill ${p.state === 'out' ? 'pill-danger' : 'pill-warning'}" style="font-size:.62rem;padding:1px 6px">${p.state === 'out' ? 'rupture' : `reste ${p.stock}`}</span>` : ''}
          </div>
          <div class="pname">${esc(p.name)}</div>
          <div class="pprice">${money(p.price)}</div>
          <div class="pstock">${p.kind === 'service' ? 'Service' : simple ? (p.state === 'out' ? 'Plus rien' : p.state === 'low' ? `Il reste ${num(p.stock)}` : '') : p.state === 'ok' ? `Stock : ${num(p.stock)} ${esc(p.unit || '')}` : `${num(p.stock)} en stock`}</div>
        </button>`).join('')}
    </div>`;
    productArea.querySelectorAll('[data-pid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const product = products.find((p) => p.id === btn.dataset.pid);
        if (!product) return;
        const variants = (product.variants || []).filter((v) => v.active !== false);
        if (variants.length > 1 || (variants.length === 1 && variants[0].name)) return openVariantPick(product);
        if (variants.length === 1) return addToCart(product.id, 1, variants[0].id);
        addToCart(product.id);
      });
    });
  }

  /* Choix de la variante (taille, couleur, contenance…) avant la mise au panier */
  function openVariantPick(product) {
    const variants = (product.variants || []).filter((v) => v.active !== false);
    const m = openModal({
      title: `${product.name} — choisir une variante`,
      narrow: true,
      body: `
        <div class="user-pick">
          ${variants.map((v) => {
            const price = v.price !== null && v.price !== undefined ? Number(v.price) : Number(product.price || 0);
            const stock = v.stock !== null && v.stock !== undefined ? Number(v.stock) : Number(product.stock || 0);
            return `<button class="user-option" data-variant="${esc(v.id)}" ${stock <= 0 ? 'disabled' : ''}>
              <div style="flex:1;min-width:0">
                <div class="strong" style="font-size:.9rem">${esc(v.name)}</div>
                <div class="small muted">${money(price)}${product.kind === 'service' ? '' : ` · ${stock > 0 ? `stock ${num(stock)}` : 'rupture'}`}</div>
              </div>
              ${stock <= 0 ? '<span class="pill pill-danger">rupture</span>' : ''}
            </button>`;
          }).join('')}
          ${product.kind === 'service' ? '' : `<button class="user-option" data-variant="">
            <div style="flex:1"><div class="strong" style="font-size:.9rem">Sans préciser</div>
              <div class="small muted">${money(product.price)} · stock ${num(product.stock)}</div></div>
          </button>`}
        </div>`,
      footer: `<button class="btn" data-close>Annuler</button>`,
    });
    m.overlay.querySelectorAll('[data-variant]').forEach((b) => b.addEventListener('click', () => {
      m.close();
      addToCart(product.id, 1, b.dataset.variant || undefined);
    }));
  }

  /* ------------------------- Panier -------------------------- */
  function lineKey(productId, variantId) { return variantId ? `${productId}::${variantId}` : productId; }

  function addToCart(productId, qty = 1, variantId = undefined) {
    const product = products.find((p) => p.id === productId);
    if (!product) return;
    const variant = variantId ? (product.variants || []).find((v) => v.id === variantId) : null;
    const key = lineKey(productId, variant?.id);
    const line = cart.get(key);
    const allowNegative = state.settings.allowNegativeStock;
    const maxQty = variant && variant.stock !== null && variant.stock !== undefined ? Number(variant.stock) : Number(product.stock || 0);
    const nextQty = (line?.qty || 0) + qty;
    if (product.kind !== 'service' && !allowNegative && nextQty > maxQty) {
      toast(`Stock insuffisant : ${maxQty} ${product.unit || ''} disponible(s)`, { type: 'warning' });
      return;
    }
    const price = variant && variant.price !== null && variant.price !== undefined ? Number(variant.price) : Number(product.price || 0);
    if (line) line.qty = nextQty;
    else cart.set(key, { product, variant, qty, price, key });
    renderCart();
    renderProducts();
  }

  function setQty(lineKeyValue, qty) {
    const line = cart.get(lineKeyValue);
    if (!line) return;
    if (qty <= 0) { cart.delete(lineKeyValue); renderCart(); renderProducts(); return; }
    const product = line.product;
    const variant = line.variant;
    const max = variant && variant.stock !== null && variant.stock !== undefined ? Number(variant.stock) : Number(product.stock || 0);
    const allowNegative = state.settings.allowNegativeStock;
    if (product.kind !== 'service' && !allowNegative && qty > max) {
      /* Ne jamais contourner le stock : un employé ne peut pas vendre plus que le stock connu.
         Seul le propriétaire peut forcer (code demandé), et l'écart devient une alerte. */
      if (isOwner()) {
        qty = max;
        toast(`Stock maximum atteint (${max}) — corrigez le stock dans Produits si c'est une erreur.`,
          { type: 'warning' });
      } else {
        qty = max;
        toast(`Stock maximum atteint (${max}). Demandez au propriétaire de vérifier le stock.`,
          { type: 'warning' });
        ownerAlertFor(product, max);
      }
    }
    line.qty = qty;
    renderCart();
    renderProducts();
  }

  function isOwner() {
    return state.user?.role === 'owner';
  }

  /* Prévient le propriétaire qu'un employé a tenté de vendre au-delà du stock */
  async function ownerAlertFor(product, stock) {
    if (ownerAlertFor.sent?.has(product.id)) return;
    ownerAlertFor.sent = ownerAlertFor.sent || new Set();
    ownerAlertFor.sent.add(product.id);
    try {
      await api.post('/api/alerts/manual', {
        message: `⚠️ Stock insuffisant en caisse\n${product.name} : stock connu ${stock} ${product.unit || ''}. `
          + `Une quantité supérieure a été demandée par ${state.user?.name || 'un employé'}.\n`
          + `Vérifiez le stock réel puis corrigez-le si nécessaire.`,
        type: 'stock',
      });
    } catch { /* silencieux : la vente reste bloquée de toute façon */ }
  }

  function totals() {
    let subtotal = 0;
    for (const line of cart.values()) subtotal += line.qty * line.price;
    const disc = Math.min(discount, subtotal);
    const taxRate = Number(state.settings.taxRate || 0);
    const tax = Math.round((subtotal - disc) * (taxRate / 100));
    const loyaltyValue = Math.min(loyaltyCfg ? redeemPoints * loyaltyCfg.pointValue : 0, subtotal - disc + tax);
    return { subtotal, discount: disc, tax, loyaltyValue, total: subtotal - disc + tax - loyaltyValue };
  }

  function renderCart() {
    if (cart.size === 0) {
      cartItems.innerHTML = `<div class="empty"><span class="ico">🛒</span>Panier vide<br/><span class="small">${simple ? 'Touchez un produit' : 'Appuyez sur un produit'}</span></div>`;
    } else {
      cartItems.innerHTML = [...cart.values()].map((line) => `
        <div class="cart-line">
          <div class="name truncate">${esc(line.product.name)}${line.variant ? ` <span class="muted">— ${esc(line.variant.name)}</span>` : ''}</div>
          <div class="price">${money(line.price)} × ${line.qty}</div>
          <div class="qty-ctrl">
            <button data-dec="${esc(line.key || line.product.id)}" aria-label="Retirer un ${esc(line.product.name)}">−</button>
            <span class="q">${line.qty}</span>
            <button data-inc="${esc(line.key || line.product.id)}" aria-label="Ajouter un ${esc(line.product.name)}">+</button>
          </div>
          <div class="lt">${money(line.qty * line.price)}</div>
        </div>`).join('');
    }
    const count = [...cart.values()].reduce((s, l) => s + l.qty, 0);
    cartCount.textContent = `${count} article${count > 1 ? 's' : ''}`;
    const jumpCount = root.querySelector('#simple-cart-jump-count');
    if (jumpCount) jumpCount.textContent = String(count);

    const t = totals();
    const taxRate = Number(state.settings.taxRate || 0);
    cartTotals.innerHTML = `
      ${!simple ? `<div class="total-line"><span>Sous-total</span><span>${money(t.subtotal)}</span></div>` : ''}
      ${t.discount > 0 ? `<div class="total-line" style="color:var(--red-500)"><span>Remise</span><span>− ${money(t.discount)}</span></div>` : ''}
      ${taxRate > 0 ? `<div class="total-line"><span>TVA (${taxRate}%)</span><span>${money(t.tax)}</span></div>` : ''}
      ${t.loyaltyValue > 0 ? `<div class="total-line" style="color:var(--brand-600)"><span>⭐ Points fidélité</span><span>− ${money(t.loyaltyValue)}</span></div>` : ''}
      <div class="total-line big"><span>Total</span><span>${money(t.total)}</span></div>`;

    renderFoot(t);
  }

  function renderFoot(t) {
    const disabled = cart.size === 0;
    if (simple) return renderSimpleFoot(t, disabled);
    const methods = [
      ['espèces', '💵 Espèces'],
      ['mobile money', '📱 Mobile Money'],
      ['carte', '💳 Carte'],
      ['crédit', '📝 Crédit'],
    ];
    cartFoot.innerHTML = `
      <div class="row" style="gap:6px">
        <button class="btn btn-sm" style="flex:1" id="discount-btn">🏷️ Remise</button>
        <button class="btn btn-sm" style="flex:1" id="client-btn">👤 Client</button>
        ${loyaltyCfg?.enabled && selectedClientId ? '<button class="btn btn-sm" id="loyalty-btn" style="flex:1">⭐ Points</button>' : ''}
      </div>
      ${selectedClientId ? (() => {
    const c = clients.find((x) => x.id === selectedClientId);
    if (!c) return '';
    return `<div class="loyalty-chip">
        <span>👤 <strong>${esc(c.name)}</strong>${c.debt > 0 ? ` · dette ${money(c.debt)}` : ''}</span>
        ${loyaltyCfg?.enabled ? `<span class="pill ${redeemPoints ? 'pill-success' : ''}">
          ⭐ ${num(c.points || 0)} pt${(c.points || 0) > 1 ? 's' : ''}${redeemPoints ? ` · −${redeemPoints} utilisés` : ''}</span>` : ''}
      </div>`;
  })() : ''}
      <div class="segmented" style="display:grid;grid-template-columns:repeat(2,1fr);gap:4px;width:100%">
        ${methods.map(([val, label]) => `<button data-pay="${val}" class="${paymentMethod === val ? 'active' : ''}" style="font-size:.78rem;padding:7px 4px">${label}</button>`).join('')}
      </div>
      <div class="row" style="gap:6px">
        <div style="flex:1">
          <label class="small muted" style="font-size:.7rem">Montant reçu</label>
          <input class="input" id="paid-input" inputmode="numeric" placeholder="${t.total}" value="${esc(paidInput)}" style="padding:7px 10px;font-size:.88rem" />
        </div>
        <div style="flex:1">
          <label class="small muted" style="font-size:.7rem">Rendu</label>
          <div class="input" id="change-box" style="padding:7px 10px;background:var(--bg-soft);border-style:dashed;font-size:.88rem">
            ${money(Math.max(0, (paidInput === '' ? (paymentMethod === 'crédit' ? 0 : t.total) : Number(paidInput)) - t.total))}
          </div>
        </div>
      </div>
      ${paymentMethod === 'crédit' || (paidInput !== '' && Number(paidInput) < t.total) ? `
        <div>
          <label class="small muted" style="font-size:.7rem">Client (obligatoire pour un crédit)</label>
          <select class="select" id="client-select" style="padding:7px 10px;font-size:.85rem">
            <option value="">— Choisir un client —</option>
            ${clients.map((c) => `<option value="${esc(c.id)}" ${selectedClientId === c.id ? 'selected' : ''}>${esc(c.name)}${c.debt > 0 ? ` (dette ${money(c.debt)})` : ''}</option>`).join('')}
            <option value="__new">➕ Nouveau client…</option>
          </select>
        </div>` : ''}
      <button class="btn btn-primary btn-lg btn-block" id="checkout-btn" ${disabled ? 'disabled' : ''}>
        ${icon('check')} Encaisser ${money(t.total)}
      </button>`;

    cartFoot.querySelectorAll('[data-pay]').forEach((b) => {
      b.addEventListener('click', () => {
        paymentMethod = b.dataset.pay;
        if (paymentMethod !== 'crédit' && paidInput === '') paidInput = '';
        renderCart();
      });
    });
    cartFoot.querySelector('#discount-btn')?.addEventListener('click', openDiscount);
    cartFoot.querySelector('#loyalty-btn')?.addEventListener('click', useLoyaltyPoints);
    cartFoot.querySelector('#client-btn')?.addEventListener('click', openClientPick);
    cartFoot.querySelector('#checkout-btn')?.addEventListener('click', checkout);
    const paidEl = cartFoot.querySelector('#paid-input');
    paidEl?.addEventListener('input', (e) => {
      paidInput = e.target.value.replace(/[^0-9]/g, '');
      const t2 = totals();
      const rendu = Math.max(0, (Number(paidInput) || 0) - t2.total);
      const box = cartFoot.querySelector('#change-box');
      if (box) box.textContent = money(rendu);
    });
    cartFoot.querySelector('#client-select')?.addEventListener('change', async (e) => {
      if (e.target.value === '__new') {
        const created = await quickCreateClient();
        if (created) {
          clients = await loadClients();
          selectedClientId = created.id;
        }
        renderCart();
        return;
      }
      selectedClientId = e.target.value;
      redeemPoints = 0;
      renderCart();
    });
  }

  function renderSimpleFoot(t, disabled) {
    const methods = [['espèces', '💵 Espèces'], ['mobile money', '📱 Mobile Money']];
    if (showAdvanced) methods.push(['carte', '💳 Carte'], ['crédit', '📝 Crédit']);
    cartFoot.innerHTML = `<div class="simple-pay-label">Comment le client paie ?</div>
      <div class="simple-payment">${methods.map(([value, label]) => `<button data-pay="${value}" class="${paymentMethod === value ? 'active' : ''}" aria-pressed="${paymentMethod === value}">${label}</button>`).join('')}</div>
      <button class="btn btn-ghost simple-more" id="simple-more" aria-expanded="${showAdvanced}">${showAdvanced ? 'Moins d’options' : 'Autres paiements / remise'}</button>
      ${showAdvanced ? `<div class="simple-extra"><button class="btn" id="discount-btn">🏷️ Remise</button><button class="btn" id="client-btn">👤 Client</button>${loyaltyCfg?.enabled && selectedClientId ? '<button class="btn" id="loyalty-btn">⭐ Points</button>' : ''}</div>` : ''}
      ${paymentMethod === 'crédit' || (showAdvanced && (selectedClientId || paidInput !== '')) || (paidInput !== '' && Number(paidInput) < t.total) ? `<div class="field"><label for="client-select">Client (pour le crédit)</label><select class="select" id="client-select"><option value="">— Choisir un client —</option>${clients.map((client) => `<option value="${esc(client.id)}" ${selectedClientId === client.id ? 'selected' : ''}>${esc(client.name)}</option>`).join('')}<option value="__new">➕ Nouveau client…</option></select></div>` : ''}
      ${paymentMethod === 'espèces' || showAdvanced ? `<div class="simple-cash"><label for="paid-input">Argent reçu <small>(si le client donne plus)</small></label><input class="input" id="paid-input" inputmode="numeric" placeholder="${t.total}" value="${esc(paidInput)}" /><div>À rendre : <strong id="change-box">${money(Math.max(0, (paidInput === '' ? (paymentMethod === 'crédit' ? 0 : t.total) : Number(paidInput)) - t.total))}</strong></div></div>` : ''}
      <button class="btn btn-primary btn-lg btn-block" id="checkout-btn" ${disabled ? 'disabled' : ''}>${icon('check')} Vendre ${money(t.total)}</button>`;
    cartFoot.querySelectorAll('[data-pay]').forEach((button) => button.addEventListener('click', () => {
      paymentMethod = button.dataset.pay; if (paymentMethod === 'mobile money' || paymentMethod === 'carte') paidInput = ''; renderCart();
    }));
    cartFoot.querySelector('#simple-more')?.addEventListener('click', () => { showAdvanced = !showAdvanced; if (!showAdvanced && !['espèces', 'mobile money'].includes(paymentMethod)) paymentMethod = 'espèces'; renderCart(); });
    cartFoot.querySelector('#discount-btn')?.addEventListener('click', openDiscount);
    cartFoot.querySelector('#client-btn')?.addEventListener('click', openClientPick);
    cartFoot.querySelector('#loyalty-btn')?.addEventListener('click', useLoyaltyPoints);
    cartFoot.querySelector('#checkout-btn')?.addEventListener('click', checkout);
    const paidEl = cartFoot.querySelector('#paid-input');
    paidEl?.addEventListener('input', (event) => {
      paidInput = event.target.value.replace(/[^0-9]/g, '');
      const amount = Math.max(0, (Number(paidInput) || 0) - totals().total);
      const box = cartFoot.querySelector('#change-box'); if (box) box.textContent = money(amount);
      const client = cartFoot.querySelector('#client-select');
      if (!client && paidInput !== '' && Number(paidInput) < totals().total) { const caret = paidEl.selectionStart; renderCart(); const replacement = cartFoot.querySelector('#paid-input'); replacement?.focus(); if (caret != null && replacement) replacement.setSelectionRange(caret, caret); }
    });
    cartFoot.querySelector('#client-select')?.addEventListener('change', async (event) => {
      if (event.target.value === '__new') { const created = await quickCreateClient(); if (created) { clients = await loadClients(); selectedClientId = created.id; } }
      else selectedClientId = event.target.value;
      renderCart();
    });
  }

  /* ------------------- Points de fidélité en caisse -------------- */
  function useLoyaltyPoints() {
    const c = clients.find((x) => x.id === selectedClientId);
    if (!c) return;
    const t = totals();
    const pts = Number(c.points || 0);
    const min = loyaltyCfg?.minRedeem || 20;
    const value = loyaltyCfg?.pointValue || 5;
    if (pts < min) {
      toast(`${c.name} a ${num(pts)} point(s) : il en faut ${min} pour une remise.`, { type: 'info' });
      return;
    }
    const maxUsable = Math.min(pts, Math.floor(t.total / value));
    const m = openModal({
      title: 'Points de fidélité',
      narrow: true,
      body: `<div class="insight success"><span class="ii">⭐</span><div>
          <strong>${esc(c.name)}</strong> possède <strong>${num(pts)} point(s)</strong>
          (${money(pts * value)}). Total du panier : <strong>${money(t.total)}</strong>.</div></div>
        <div class="field" style="margin-top:12px"><label>Points à utiliser</label>
          <input class="input" id="ly-pts" type="number" min="0" max="${maxUsable}" step="1" value="${Math.min(maxUsable, pts)}" />
          <div class="hint">Remise correspondante : <strong id="ly-val">${money(Math.min(maxUsable, pts) * value)}</strong></div>
        </div>`,
      footer: `<button class="btn" data-cancel>Annuler</button>
        <button class="btn" data-zero>Aucun point</button>
        <button class="btn btn-primary" data-ok>Appliquer</button>`,
    });
    const input = m.overlay.querySelector('#ly-pts');
    const val = m.overlay.querySelector('#ly-val');
    input.addEventListener('input', () => {
      val.textContent = money(Number(input.value || 0) * value);
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-zero]').addEventListener('click', () => {
      redeemPoints = 0; m.close(); renderCart();
    });
    m.overlay.querySelector('[data-ok]').addEventListener('click', () => {
      const n = Math.max(0, Math.min(maxUsable, Number(input.value || 0)));
      redeemPoints = n;
      m.close();
      renderCart();
      if (n) toast(`${n} point(s) appliqués : ${money(n * value)} de remise`, { type: 'success' });
    });
  }

  function openDiscount() {
    const t = totals();
    const maxPct = Number(state.settings.maxDiscountPercent || 100);
    const m = openModal({
      title: 'Appliquer une remise',
      narrow: true,
      body: `
        <div class="field">
          <label>Montant de la remise (${cur()})</label>
          <input class="input" id="disc-amount" inputmode="numeric" placeholder="0" value="${discount || ''}" />
          <span class="help">Sous-total : ${money(t.subtotal)} · max ${maxPct}% = ${money(Math.round(t.subtotal * maxPct / 100))}</span>
        </div>
        <div class="row" style="gap:6px">
          ${[5, 10, 15, 20].map((p) => `<button class="btn btn-sm" data-pct="${p}">${p}%</button>`).join('')}
        </div>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" data-save>Appliquer</button>`,
    });
    m.overlay.querySelectorAll('[data-pct]').forEach((b) => b.addEventListener('click', () => {
      const sub = totals().subtotal;
      m.overlay.querySelector('#disc-amount').value = Math.round(sub * Number(b.dataset.pct) / 100);
    }));
    m.overlay.querySelector('[data-save]').addEventListener('click', () => {
      discount = Math.max(0, Number(m.overlay.querySelector('#disc-amount').value) || 0);
      m.close();
      renderCart();
    });
  }

  async function quickCreateClient() {
    return new Promise((resolve) => {
      const m = openModal({
        title: 'Nouveau client',
        narrow: true,
        body: `
          <div class="field"><label>Nom du client *</label><input class="input" id="qc-name" placeholder="Ex : Mariam Koné" /></div>
          <div class="field"><label>Téléphone</label><input class="input" id="qc-phone" placeholder="+225 …" /></div>`,
        footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" data-save>Créer</button>`,
        onClose: () => resolve(null),
      });
      m.overlay.querySelector('[data-save]').addEventListener('click', async () => {
        const name = m.overlay.querySelector('#qc-name').value.trim();
        if (!name) return m.setError('Le nom est requis');
        try {
          const c = await api.post('/api/clients', { name, phone: m.overlay.querySelector('#qc-phone').value });
          m.close();
          resolve(c);
        } catch (err) { m.setError(err.message); }
      });
    });
  }

  async function openClientPick() {
    const m = openModal({
      title: 'Associer un client',
      narrow: true,
      body: `
        <div class="field">
          <label>Client</label>
          <select class="select" id="pick-client">
            <option value="">Aucun client (vente comptant)</option>
            ${clients.map((c) => `<option value="${esc(c.id)}" ${selectedClientId === c.id ? 'selected' : ''}>${esc(c.name)}${c.debt > 0 ? ` — dette ${money(c.debt)}` : ''}</option>`).join('')}
          </select>
        </div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" data-save>Valider</button>`,
    });
    m.overlay.querySelector('[data-save]').addEventListener('click', () => {
      selectedClientId = m.overlay.querySelector('#pick-client').value;
      redeemPoints = 0;
      m.close();
      renderCart();
    });
  }

  /* ------------------------ Encaissement ---------------------- */
  async function checkout() {
    if (busy || cart.size === 0) return;
    const t = totals();
    const isCredit = paymentMethod === 'crédit';
    const paid = isCredit ? (Number(paidInput) || 0) : (paidInput === '' ? t.total : Number(paidInput));
    if ((isCredit || paid < t.total) && !selectedClientId) {
      toast('Choisissez un client pour une vente à crédit', { type: 'warning' });
      return;
    }
    busy = true;
    const btn = cartFoot.querySelector('#checkout-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Encaissement…'; }
    const payload = {
      items: [...cart.values()].map((l) => ({ productId: l.product.id, qty: l.qty, price: l.price, name: l.product.name, ...(l.variant ? { variantId: l.variant.id } : {}) })),
      discount: t.discount,
      paymentMethod: isCredit ? 'crédit' : paymentMethod,
      paid: Math.min(paid, t.total),
      cashReceived: paymentMethod === 'espèces' && paidInput !== '' ? paid : undefined,
      clientId: selectedClientId,
      clientName: clients.find((c) => c.id === selectedClientId)?.name || '',
      cashierName: state.user?.name || '',
      total: t.total,
      redeemPoints: redeemPoints || undefined,
      idempotencyKey: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    };
    try {
      let res;
      try {
        res = await api.post('/api/sales', payload);
      } catch (netErr) {
        if (!offline.isNetworkError(netErr)) throw netErr;
        /* Pas de réseau : la vente est mise en attente sur l'appareil. */
        const localSale = offline.enqueue(payload);
        cart.clear();
        discount = 0;
        paidInput = '';
        selectedClientId = '';
        redeemPoints = 0;
        paymentMethod = 'espèces';
        showAdvanced = false;
        renderProducts();
        renderCart();
        showReceipt({ sale: localSale, offlineSale: true });
        toast("Pas de réseau : vente enregistrée sur l'appareil, elle partira toute seule.", {
          type: 'warning', title: 'Vente hors connexion', duration: 6500,
        });
        return;
      }
      lastReceipt = res;
      cart.clear();
      discount = 0;
      paidInput = '';
      selectedClientId = '';
      redeemPoints = 0;
      paymentMethod = 'espèces';
      showAdvanced = false;
      products = await loadProducts();
      if (pressing) products = products.filter((product) => product.kind === 'service');
      clients = await loadClients();
      renderProducts();
      renderCart();
      showReceipt(res);
      if (!simple) refreshMine();
      toast(`Vente ${res.sale.number} enregistrée — ${money(res.sale.total)}`, { type: 'success' });
    } catch (err) {
      toast(err.message, { type: 'danger', title: 'Vente non enregistrée' });
      if (err.status === 409) {
        products = await loadProducts();
        if (pressing) products = products.filter((product) => product.kind === 'service');
        renderProducts();
      }
    } finally {
      busy = false;
      const b = cartFoot.querySelector('#checkout-btn');
      if (b) b.disabled = cart.size === 0;
    }
  }

  /* --------------------------- Reçu --------------------------- */
  function showReceipt(res) {
    const s = res.sale;
    const curSym = res.currency || cur();
    const fmt = (n) => `${num(n)} ${curSym}`;
    /* Détail complet sur le reçu remis au client : HT, TVA avec taux figé
       à la vente, réduction fidélité éventuelle (HT + TVA − fidélité = Total). */
    const htBase = Math.max(0, Number(s.subtotal || 0) - Number(s.discount || 0));
    const taxRateVal = Number(s.taxRate ?? state.settings.taxRate ?? 0);
    const loyaltyAdjAmt = Math.round((htBase + Number(s.tax || 0) - Number(s.total || 0)) * 100) / 100;
    /* Vente mise en attente hors connexion : le serveur n'a pas encore
       attribué de numéro définitif ni de boutique. */
    const business = res.business || {
      name: state.settings.businessName || 'Ma boutique',
      address: state.settings.address || '',
      phone: state.settings.phone || '',
    };
    const offlineReceipt = !!res.offlineSale;
    const m = openModal({
      title: simple ? `Vente enregistrée · ${s.number}` : `Reçu ${s.number}`,
      body: `
        <div id="print-area" class="receipt">
          <div class="r-head">
            <div class="r-title">${esc(business.name)}</div>
            ${business.address ? `<div>${esc(business.address)}</div>` : ''}
            ${business.phone ? `<div>${esc(business.phone)}</div>` : ''}
            ${state.settings.companyTaxId ? `<div>IFU/NIF : ${esc(state.settings.companyTaxId)}</div>` : ''}
            ${state.settings.companyRccm ? `<div>RCCM : ${esc(state.settings.companyRccm)}</div>` : ''}
            ${state.settings.vatNumber ? `<div>N° TVA : ${esc(state.settings.vatNumber)}</div>` : ''}
            ${offlineReceipt ? '<div class="r-sep"></div><div><strong>⏳ Vente hors connexion</strong> — sera numérotée dès le retour du réseau</div>' : ''}
            <div class="r-sep"></div>
            <div><strong>Reçu ${esc(s.number)}</strong></div>
            <div>${new Date(s.createdAt).toLocaleString('fr-FR')}</div>
            <div>Caissier : ${esc(s.cashierName)}</div>
          </div>
          <div class="r-sep"></div>
          ${s.items.map((it) => `
            <div class="r-item">
              <div class="r-line"><span><strong>${esc(it.name)}</strong>${it.promoLabel ? ' <span class="r-promo">promo</span>' : ''}</span></div>
              <div class="r-line"><span>${it.qty} × ${fmt(it.price)}</span><span>${fmt(it.lineTotal)}</span></div>
              ${Number(it.saved) > 0 ? `<div class="r-line r-muted"><span>Promotion${it.promoLabel ? ` (${esc(it.promoLabel)})` : ''}</span><span>− ${fmt(it.saved)}</span></div>` : ''}
            </div>`).join('')}
          <div class="r-sep"></div>
          <div class="r-line"><span>Sous-total</span><span>${fmt(s.subtotal)}</span></div>
          ${s.discount ? `<div class="r-line"><span>Remise</span><span>− ${fmt(s.discount)}</span></div>` : ''}
          <div class="r-line"><span>Total HT</span><span><strong>${fmt(htBase)}</strong></span></div>
          ${s.tax ? `<div class="r-line"><span>TVA${taxRateVal ? ` (${taxRateVal} %)` : ''}</span><span>${fmt(s.tax)}</span></div>` : ''}
          ${loyaltyAdjAmt > 0 ? `<div class="r-line"><span>Réduction fidélité</span><span>− ${fmt(loyaltyAdjAmt)}</span></div>` : ''}
          <div class="r-line r-total"><span>TOTAL</span><span>${fmt(s.total)}</span></div>
          <div class="r-line"><span>Payé (${esc(s.paymentMethod)})</span><span>${fmt(s.paid)}</span></div>
          ${s.change > 0 ? `<div class="r-line"><span>Rendu</span><span>${fmt(s.change)}</span></div>` : ''}
          ${s.total - s.paid > 0 ? `<div class="r-line"><span>Reste à payer</span><span>${fmt(s.total - s.paid)}</span></div>` : ''}
          ${Number(s.loyalty?.earned) > 0 ? `<div class="r-line"><span>Points fidélité gagnés</span><span>+${s.loyalty.earned}</span></div>` : ''}
          ${s.clientName ? `<div class="r-line"><span>Client</span><span>${esc(s.clientName)}${s.clientPhone ? ` · ${esc(s.clientPhone)}` : ''}</span></div>` : ''}
          <div class="r-sep"></div>
          <div class="r-foot">${esc(res.receiptFooter || 'Merci de votre visite !')}</div>
        </div>`,
      wide: false,
      footer: `
        <button class="btn" data-close>Fermer</button>
        ${!offlineReceipt && s.id ? `<button class="btn" id="fix-receipt">↩️ Article/quantité erronés ? Corriger / échanger</button>` : ''}
        ${!simple ? `<button class="btn" id="wa-receipt" title="Envoyer au propriétaire">💬</button>
        <button class="btn" id="dl-receipt">${icon('download')}</button>` : ''}
        ${state.settings.thermalEnabled ? `<button class="btn" id="thermal-receipt" title="Ticket thermique (petit format)">${icon('print')} Ticket ${state.settings.thermalWidth || '58'} mm</button>` : ''}
        <button class="btn" id="print-receipt">${icon('print')} Imprimer le reçu</button>
        ${!offlineReceipt && s.id ? `<button class="btn btn-primary" id="invoice-a4">🧾 Facture A4</button>` : ''}`,
    });

    /* Ticket thermique 58 / 80 mm (option secondaire, petit format) */
    m.overlay.querySelector('#thermal-receipt')?.addEventListener('click', () => {
      const width = state.settings.thermalWidth || '58';
      window.open(`/api/print/thermal/${s.id}?width=${width}&token=${state.token}`, '_blank');
    });

    /* Facture A4 grand format (imprimante classique) : le document remis
       au client par défaut. */
    m.overlay.querySelector('#invoice-a4')?.addEventListener('click', () => {
      window.open(`/api/print/invoice/${s.id}?token=${state.token}`, '_blank');
    });

    /* Envoi du reçu au propriétaire par WhatsApp */
    m.overlay.querySelector('#wa-receipt')?.addEventListener('click', async () => {
      try {
        const link = await api.get(`/api/notifications?limit=1`);
        const notif = link.items.find((n) => n.meta?.saleId === s.id) || link.items[0];
        if (notif) {
          const data = await api.get(`/api/notifications/${notif.id}/link`);
          if (data.whatsapp) window.open(data.whatsapp, '_blank');
          else toast('Renseignez le numéro du propriétaire dans les paramètres', { type: 'warning' });
        }
      } catch {
        toast('Impossible de préparer le message', { type: 'danger' });
      }
    });
    /* Erreur de saisie détectée juste après validation (mauvais article ou
       mauvaise quantité) : retour, échange ou correction sans effet. */
    m.overlay.querySelector('#fix-receipt')?.addEventListener('click', async () => {
      m.close();
      await openReturnModal(s, { onDone: () => ctx.navigate?.('pos') });
    });
    m.overlay.querySelector('#print-receipt')?.addEventListener('click', () => window.print());
    m.overlay.querySelector('#dl-receipt')?.addEventListener('click', () => {
      const text = [
        business.name,
        business.address,
        business.phone,
        '',
        `Reçu ${s.number} — ${new Date(s.createdAt).toLocaleString('fr-FR')}`,
        `Caissier : ${s.cashierName}`,
        '--------------------------------',
        ...s.items.map((it) => `${it.qty} x ${it.name} @ ${it.price} = ${it.lineTotal}${Number(it.saved) > 0 ? ` (promo -${it.saved})` : ''}`),
        '--------------------------------',
        `Sous-total : ${s.subtotal}`,
        s.discount ? `Remise : -${s.discount}` : '',
        `Total HT : ${htBase}`,
        s.tax ? `TVA${taxRateVal ? ` (${taxRateVal} %)` : ''} : ${s.tax}` : '',
        loyaltyAdjAmt > 0 ? `Réduction fidélité : -${loyaltyAdjAmt}` : '',
        `TOTAL : ${s.total}`,
        `Payé (${s.paymentMethod}) : ${s.paid}`,
        s.total - s.paid > 0 ? `Reste : ${s.total - s.paid}` : '',
        '',
        res.receiptFooter || state.settings.receiptFooter || '',
      ].filter(Boolean).join('\n');
      downloadText(`recu-${s.number}.txt`, text, 'text/plain;charset=utf-8');
    });
    /* Impression automatique : la facture A4 (grand format) a la priorité.
       Le ticket thermique ne s’ouvre tout seul que si la facture A4
       automatique est désactivée — rien ne s’impose au client. */
    if (!offlineReceipt && s.id && state.settings.autoPrintReceipt) {
      setTimeout(() => window.open(`/api/print/invoice/${s.id}?token=${state.token}`, '_blank'), 400);
    } else if (!offlineReceipt && s.id && state.settings.autoPrintThermal) {
      const width = state.settings.thermalWidth || '58';
      setTimeout(() => {
        window.open(`/api/print/thermal/${s.id}?width=${width}&token=${state.token}`, '_blank');
      }, 500);
    }
  }

  /* ------------------------- Événements ----------------------- */
  const onSearch = debounce((value) => {
    search = value;
    renderProducts();
  }, 180);

  searchInput.addEventListener('input', (e) => onSearch(e.target.value));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = searchInput.value.trim();
      const exact = products.find((p) => p.barcode === q || p.sku?.toLowerCase() === q.toLowerCase());
      if (exact) { addToCart(exact.id); searchInput.value = ''; search = ''; renderProducts(); }
      else {
        const first = filteredProducts()[0];
        if (first) { addToCart(first.id); searchInput.value = ''; search = ''; renderProducts(); }
      }
    }
  });

  root.querySelector('#scan-btn')?.addEventListener('click', () => {
    searchInput.focus();
    searchInput.select();
  });
  root.querySelector('#refresh-btn').addEventListener('click', async () => {
    products = await loadProducts();
    if (pressing) products = products.filter((product) => product.kind === 'service');
    renderProducts();
    renderCart();
    toast(pressing ? 'Services actualisés' : 'Stocks actualisés', { type: 'info' });
  });
  root.querySelector('#simple-cart-jump')?.addEventListener('click', () => root.querySelector('#cart')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  root.querySelector('#clear-cart').addEventListener('click', () => {
    if (cart.size === 0) return;
    cart.clear();
    discount = 0;
    paidInput = '';
    renderCart();
    renderProducts();
  });
  root.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
    activeCategory = b.dataset.cat;
    root.querySelectorAll('[data-cat]').forEach((x) => {
      x.className = 'pill';
      x.style.cursor = 'pointer';
      x.style.border = '0';
    });
    b.className = `pill ${b.dataset.cat === '__low' ? 'pill-danger' : 'pill-success'}`;
    renderProducts();
  }));

  cartItems.addEventListener('click', (e) => {
    const inc = e.target.closest('[data-inc]');
    const dec = e.target.closest('[data-dec]');
    if (inc) setQty(inc.dataset.inc, (cart.get(inc.dataset.inc)?.qty || 0) + 1);
    if (dec) setQty(dec.dataset.dec, (cart.get(dec.dataset.dec)?.qty || 0) - 1);
  });

  renderProducts();
  renderCart();

  // Rafraîchit les stocks quand une vente est faite ailleurs
  window.__gsOnNotification = (n) => {
    if (['sale', 'purchase', 'inventory', 'cancel'].includes(n.type)) {
      clearTimeout(window.__gsPosTimer);
      window.__gsPosTimer = setTimeout(async () => {
        if (!document.body.contains(root)) return;
        products = await loadProducts();
        if (pressing) products = products.filter((product) => product.kind === 'service');
        renderProducts();
      }, 1800);
    }
  };
  ctx.setCleanup(() => { window.__gsOnNotification = null; });

  if (ctx.params?.focus) setTimeout(() => searchInput.focus(), 100);
}
