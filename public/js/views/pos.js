import { api, state, loadProducts, loadClients } from '../api.js';
import { offline } from '../offline.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState,
  statePill, initials, downloadText, debounce,
} from '../ui.js';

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

  const cur = () => state.settings.currency || 'FCFA';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  try {
    [products, clients] = await Promise.all([loadProducts(), loadClients()]);
    try {
      const ly = await api.get('/api/loyalty');
      loyaltyCfg = { enabled: !!ly.enabled, pointValue: Number(ly.pointValue || 5), minRedeem: Number(ly.minRedeem || 20), pointPerAmount: Number(ly.pointPerAmount || 1000) };
    } catch { loyaltyCfg = null; }
  } catch (err) {
    root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    return;
  }

  const categories = state.categories.length
    ? state.categories
    : [...new Set(products.map((p) => p.categoryId))].filter(Boolean).map((id) => ({ id, name: 'Autres' }));
  if (!state.categories.length) {
    try { state.categories = await api.get('/api/categories'); } catch { /* ignore */ }
  }

  root.innerHTML = `
    <div class="pos">
      <div class="stack">
        <div class="card card-pad" style="padding:12px 14px">
          <div class="row" style="gap:9px">
            <div class="search-wrap" style="flex:1">
              ${icon('search')}
              <input class="input" id="pos-search" placeholder="Rechercher un produit, code-barres…" autocomplete="off" />
            </div>
            <button class="btn btn-icon" id="scan-btn" title="Saisir un code-barres">${icon('barcode')}</button>
            <button class="btn btn-icon" id="refresh-btn" title="Actualiser les stocks">${icon('refresh')}</button>
          </div>
          <div class="row" style="gap:6px;margin-top:10px;overflow-x:auto;flex-wrap:nowrap;padding-bottom:2px">
            <button class="pill ${!activeCategory ? 'pill-success' : ''}" data-cat="" style="cursor:pointer;border:0">Tous</button>
            ${state.categories.map((c) => `<button class="pill ${activeCategory === c.id ? 'pill-success' : ''}" data-cat="${esc(c.id)}" style="cursor:pointer;border:0">${esc(c.name)}</button>`).join('')}
            <button class="pill ${activeCategory === '__low' ? 'pill-danger' : ''}" data-cat="__low" style="cursor:pointer;border:0">Stock bas</button>
          </div>
        </div>

        <div id="mine-strip" class="card card-pad" style="padding:10px 14px">
          <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">
            <span class="small muted">${icon('bill')} Mes ventes aujourd’hui</span>
            <strong id="mine-count">—</strong>
            <span class="small" id="mine-revenue"></span>
            <div class="spacer"></div>
            <button class="btn btn-sm btn-ghost" id="mine-detail">Voir le détail</button>
          </div>
        </div>

        <div id="product-area"></div>
      </div>

      <div class="cart" id="cart">
        <div class="cart-head">
          <strong style="font-size:.95rem">Panier</strong>
          <span class="pill" id="cart-count">0 article</span>
          <div class="spacer"></div>
          <button class="btn btn-ghost btn-sm" id="clear-cart" title="Vider le panier">${icon('trash')}</button>
        </div>
        <div class="cart-items" id="cart-items"></div>
        <div class="cart-totals" id="cart-totals"></div>
        <div class="cart-foot" id="cart-foot"></div>
      </div>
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

  refreshMine();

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
        const rank = (p) => (p.state === 'out' ? 2 : p.stock <= 3 ? 1 : 0);
        return rank(a) - rank(b) || a.name.localeCompare(b.name, 'fr');
      });
  }

  function emojiFor(p) {
    const n = p.name.toLowerCase();
    if (/riz|sucre|huile|lait|pâtes|spaghetti|pain|thon|farine/.test(n)) return '🍚';
    if (/coca|eau|jus|bière|boisson|soda/.test(n)) return '🥤';
    if (/savon|dentifrice|papier|détergent|hygiène|omo/.test(n)) return '🧼';
    if (/pile|bougie|gaz/.test(n)) return '🔋';
    return '📦';
  }

  function renderProducts() {
    const list = filteredProducts();
    if (!list.length) {
      productArea.innerHTML = `<div class="card">${emptyState('🔍', 'Aucun produit trouvé',
    search ? 'Essayez un autre mot-clé.' : 'Ajoutez des produits dans Produits & stock.')}</div>`;
      return;
    }
    productArea.innerHTML = `<div class="product-grid">
      ${list.map((p) => `
        <button class="product-tile ${p.state === 'out' ? 'out' : ''}" data-pid="${esc(p.id)}">
          <div class="row" style="gap:6px">
            ${p.image
    ? `<img src="${esc(p.image)}" alt="" style="width:34px;height:34px;border-radius:8px;object-fit:cover;border:1px solid var(--border)" />`
    : `<span class="pemoji">${emojiFor(p)}</span>`}
            ${p.state !== 'ok' ? `<span class="pill ${p.state === 'out' ? 'pill-danger' : 'pill-warning'}" style="font-size:.62rem;padding:1px 6px">${p.state === 'out' ? 'rupture' : `reste ${p.stock}`}</span>` : ''}
          </div>
          <div class="pname">${esc(p.name)}</div>
          <div class="pprice">${money(p.price)}</div>
          <div class="pstock">${p.state === 'ok' ? `Stock : ${num(p.stock)} ${esc(p.unit || '')}` : `${num(p.stock)} en stock`}</div>
        </button>`).join('')}
    </div>`;
    productArea.querySelectorAll('[data-pid]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(btn.dataset.pid));
    });
  }

  /* ------------------------- Panier -------------------------- */
  function addToCart(productId, qty = 1) {
    const product = products.find((p) => p.id === productId);
    if (!product) return;
    const line = cart.get(productId);
    const allowNegative = state.settings.allowNegativeStock;
    const nextQty = (line?.qty || 0) + qty;
    if (!allowNegative && nextQty > Number(product.stock || 0)) {
      toast(`Stock insuffisant : ${product.stock} ${product.unit || ''} disponible(s)`, { type: 'warning' });
      return;
    }
    if (line) line.qty = nextQty;
    else cart.set(productId, { product, qty, price: product.price });
    renderCart();
    renderProducts();
  }

  function setQty(productId, qty) {
    const line = cart.get(productId);
    if (!line) return;
    if (qty <= 0) { cart.delete(productId); renderCart(); renderProducts(); return; }
    const product = line.product;
    const max = Number(product.stock || 0);
    const allowNegative = state.settings.allowNegativeStock;
    if (!allowNegative && qty > max) {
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
      cartItems.innerHTML = `<div class="empty"><span class="ico">🛒</span>Panier vide<br/><span class="small">Appuyez sur un produit</span></div>`;
    } else {
      cartItems.innerHTML = [...cart.values()].map((line) => `
        <div class="cart-line">
          <div class="name truncate">${esc(line.product.name)}</div>
          <div class="price">${money(line.price)} × ${line.qty}</div>
          <div class="qty-ctrl">
            <button data-dec="${esc(line.product.id)}">−</button>
            <span class="q">${line.qty}</span>
            <button data-inc="${esc(line.product.id)}">+</button>
          </div>
          <div class="lt">${money(line.qty * line.price)}</div>
        </div>`).join('');
    }
    const count = [...cart.values()].reduce((s, l) => s + l.qty, 0);
    cartCount.textContent = `${count} article${count > 1 ? 's' : ''}`;

    const t = totals();
    const taxRate = Number(state.settings.taxRate || 0);
    cartTotals.innerHTML = `
      <div class="total-line"><span>Sous-total</span><span>${money(t.subtotal)}</span></div>
      ${t.discount > 0 ? `<div class="total-line" style="color:var(--red-500)"><span>Remise</span><span>− ${money(t.discount)}</span></div>` : ''}
      ${taxRate > 0 ? `<div class="total-line"><span>TVA (${taxRate}%)</span><span>${money(t.tax)}</span></div>` : ''}
      ${t.loyaltyValue > 0 ? `<div class="total-line" style="color:var(--brand-600)"><span>⭐ Points fidélité</span><span>− ${money(t.loyaltyValue)}</span></div>` : ''}
      <div class="total-line big"><span>Total</span><span>${money(t.total)}</span></div>`;

    renderFoot(t);
  }

  function renderFoot(t) {
    const disabled = cart.size === 0;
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
      items: [...cart.values()].map((l) => ({ productId: l.product.id, qty: l.qty, price: l.price, name: l.product.name })),
      discount: t.discount,
      paymentMethod: isCredit ? 'crédit' : paymentMethod,
      paid: Math.min(paid, t.total),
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
      products = await loadProducts();
      clients = await loadClients();
      renderProducts();
      renderCart();
      showReceipt(res);
      refreshMine();
      toast(`Vente ${res.sale.number} enregistrée — ${money(res.sale.total)}`, { type: 'success' });
    } catch (err) {
      toast(err.message, { type: 'danger', title: 'Vente non enregistrée' });
      if (err.status === 409) {
        products = await loadProducts();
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
    /* Vente mise en attente hors connexion : le serveur n'a pas encore
       attribué de numéro définitif ni de boutique. */
    const business = res.business || {
      name: state.settings.businessName || 'Ma boutique',
      address: state.settings.address || '',
      phone: state.settings.phone || '',
    };
    const offlineReceipt = !!res.offlineSale;
    const m = openModal({
      title: `Reçu ${s.number}`,
      body: `
        <div id="print-area" class="receipt">
          <div class="r-head">
            <div class="r-title">${esc(business.name)}</div>
            ${business.address ? `<div>${esc(business.address)}</div>` : ''}
            ${business.phone ? `<div>${esc(business.phone)}</div>` : ''}
            ${offlineReceipt ? '<div class="r-sep"></div><div><strong>⏳ Vente hors connexion</strong> — sera numérotée dès le retour du réseau</div>' : ''}
            <div class="r-sep"></div>
            <div><strong>Reçu ${esc(s.number)}</strong></div>
            <div>${new Date(s.createdAt).toLocaleString('fr-FR')}</div>
            <div>Caissier : ${esc(s.cashierName)}</div>
          </div>
          <div class="r-sep"></div>
          ${s.items.map((it) => `
            <div class="r-line"><span>${it.qty} × ${esc(it.name)}</span><span>${fmt(it.lineTotal)}</span></div>`).join('')}
          <div class="r-sep"></div>
          <div class="r-line"><span>Sous-total</span><span>${fmt(s.subtotal)}</span></div>
          ${s.discount ? `<div class="r-line"><span>Remise</span><span>− ${fmt(s.discount)}</span></div>` : ''}
          ${s.tax ? `<div class="r-line"><span>TVA</span><span>${fmt(s.tax)}</span></div>` : ''}
          <div class="r-line r-total"><span>TOTAL</span><span>${fmt(s.total)}</span></div>
          <div class="r-line"><span>Payé (${esc(s.paymentMethod)})</span><span>${fmt(s.paid)}</span></div>
          ${s.change > 0 ? `<div class="r-line"><span>Rendu</span><span>${fmt(s.change)}</span></div>` : ''}
          ${s.total - s.paid > 0 ? `<div class="r-line"><span>Reste à payer</span><span>${fmt(s.total - s.paid)}</span></div>` : ''}
          ${s.clientName ? `<div class="r-line"><span>Client</span><span>${esc(s.clientName)}</span></div>` : ''}
          <div class="r-sep"></div>
          <div class="r-foot">${esc(res.receiptFooter || 'Merci de votre visite !')}</div>
        </div>`,
      wide: false,
      footer: `
        <button class="btn" data-close>Fermer</button>
        <button class="btn" id="wa-receipt" title="Envoyer au propriétaire">💬</button>
        <button class="btn" id="dl-receipt">${icon('download')}</button>
        ${state.settings.thermalEnabled ? `<button class="btn" id="thermal-receipt">${icon('print')} Ticket ${state.settings.thermalWidth || '58'} mm</button>` : ''}
        <button class="btn btn-primary" id="print-receipt">${icon('print')} Imprimer</button>`,
    });

    /* Ticket thermique 58 / 80 mm */
    m.overlay.querySelector('#thermal-receipt')?.addEventListener('click', () => {
      const width = state.settings.thermalWidth || '58';
      window.open(`/api/print/thermal/${s.id}?width=${width}&token=${state.token}`, '_blank');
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
        ...s.items.map((it) => `${it.qty} x ${it.name} = ${it.lineTotal}`),
        '--------------------------------',
        `Sous-total : ${s.subtotal}`,
        s.discount ? `Remise : -${s.discount}` : '',
        `TOTAL : ${s.total}`,
        `Payé (${s.paymentMethod}) : ${s.paid}`,
        s.total - s.paid > 0 ? `Reste : ${s.total - s.paid}` : '',
        '',
        res.receiptFooter || state.settings.receiptFooter || '',
      ].filter(Boolean).join('\n');
      downloadText(`recu-${s.number}.txt`, text, 'text/plain;charset=utf-8');
    });
    if (state.settings.autoPrintReceipt) setTimeout(() => window.print(), 400);
    if (state.settings.autoPrintThermal) {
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

  root.querySelector('#scan-btn').addEventListener('click', () => {
    searchInput.focus();
    searchInput.select();
  });
  root.querySelector('#refresh-btn').addEventListener('click', async () => {
    products = await loadProducts();
    renderProducts();
    renderCart();
    toast('Stocks actualisés', { type: 'info' });
  });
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
        renderProducts();
      }, 1800);
    }
  };
  ctx.setCleanup(() => { window.__gsOnNotification = null; });

  if (ctx.params?.focus) setTimeout(() => searchInput.focus(), 100);
}
