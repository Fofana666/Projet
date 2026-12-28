import { api, state } from '../api.js';
import { esc, icon, money, num, toast, openModal } from '../ui.js';
import { openReturnModal } from '../return-modal.js';

const emoji = (product) => {
  const name = String(product.name || '').toLowerCase();
  if (/riz|sucre|huile|lait|pâtes|spaghetti|pain|thon|farine/.test(name)) return '🍚';
  if (/coca|eau|jus|bière|boisson|soda/.test(name)) return '🥤';
  if (/savon|dentifrice|papier|détergent|hygiène|omo/.test(name)) return '🧼';
  if (/pile|bougie|gaz/.test(name)) return '🔋';
  return '📦';
};

function photo(product) {
  return product.image ? `<img src="${esc(product.image)}" alt="" loading="lazy" />` : `<span aria-hidden="true">${emoji(product)}</span>`;
}

function todayKey(date) {
  const value = new Date(date);
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
}

function isToday(date) { return todayKey(date) === todayKey(new Date()); }

function actions(ctx, active = '') {
  return `<div class="shop-actions">
    <button class="shop-action primary" data-action="pos"><span aria-hidden="true">🛒</span><strong>Vendre</strong><small>Toucher les produits</small></button>
    <button class="shop-action ${active === 'products' ? 'selected' : ''}" data-action="products"><span aria-hidden="true">📦</span><strong>Mes produits</strong><small>Voir les prix et le stock</small></button>
    <button class="shop-action ${active === 'sales' ? 'selected' : ''}" data-action="sales"><span aria-hidden="true">🧾</span><strong>Ventes</strong><small>Voir ce qui a été vendu</small></button>
  </div>`;
}

function bindActions(root, ctx) {
  root.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => ctx.navigate(button.dataset.action)));
}

export async function renderShopHome(root, ctx) {
  root.innerHTML = `<div class="shop-simple"><header class="shop-welcome"><div><p>Bonjour ${esc(state.user?.name || '')} 👋</p><h2>Que voulez-vous faire ?</h2></div><span aria-hidden="true">🏪</span></header>
    ${actions(ctx)}
    <div class="shop-summary" aria-live="polite"><div class="shop-summary-card"><span aria-hidden="true">💰</span><div><strong id="shop-today-total">…</strong><small>Ventes d’aujourd’hui</small></div></div>
    <div class="shop-summary-card"><span aria-hidden="true">📦</span><div><strong id="shop-low-count">…</strong><small>Produits bientôt finis</small></div></div></div>
    <div class="shop-help">${icon('home')} <span>Vous êtes dans <strong>${esc(state.stores.find((s) => s.id === state.store)?.name || state.settings.businessName || 'ma boutique')}</strong>. Si vous avez un doute, demandez au propriétaire.</span></div>
    <p class="shop-error" id="shop-home-error" hidden></p></div>`;
  bindActions(root, ctx);
  try {
    const [sales, low] = await Promise.all([
      api.get('/api/sales?today=1&limit=1000'), api.get('/api/products?state=low'),
    ]);
    const list = (Array.isArray(sales) ? sales : []).filter((sale) => !sale.cancelled && isToday(sale.createdAt));
    const total = list.reduce((sum, sale) => sum + Number(sale.total || 0), 0);
    const t = root.querySelector('#shop-today-total');
    const l = root.querySelector('#shop-low-count');
    if (t) t.textContent = `${money(total)} · ${num(list.length)} vente${list.length > 1 ? 's' : ''}`;
    if (l) l.textContent = `${num(Array.isArray(low) ? low.length : 0)} produit${Array.isArray(low) && low.length > 1 ? 's' : ''}`;
  } catch {
    const box = root.querySelector('#shop-home-error');
    if (box) { box.hidden = false; box.textContent = 'Les chiffres ne sont pas disponibles maintenant. Vous pouvez toujours ouvrir les produits ou les ventes.'; }
    const t = root.querySelector('#shop-today-total'); const l = root.querySelector('#shop-low-count');
    if (t) t.textContent = '—'; if (l) l.textContent = '—';
  }
}

export async function renderShopProducts(root, ctx) {
  let products = [];
  let filter = 'all';
  let search = '';
  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';
  try { products = await api.get('/api/products'); }
  catch (err) { root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div><button class="btn" id="shop-retry">Réessayer</button></div>`; root.querySelector('#shop-retry')?.addEventListener('click', () => renderShopProducts(root, ctx)); return; }

  root.innerHTML = `<div class="shop-simple"><header class="shop-section-head"><div><h2>Mes produits</h2><p>Regardez le prix et ce qu’il reste.</p></div><button class="btn btn-primary" id="shop-sell">🛒 Vendre</button></header>
    <label class="shop-search">${icon('search')}<span class="sr-only">Chercher un produit</span><input id="shop-product-search" class="input" placeholder="Chercher un produit" autocomplete="off" /></label>
    <div class="shop-filters" aria-label="Filtrer les produits"><button data-filter="all" class="active" aria-pressed="true">Tous</button><button data-filter="low" aria-pressed="false">Bientôt fini</button><button data-filter="out" aria-pressed="false">Plus rien</button></div>
    <div id="shop-product-list" class="shop-product-list" aria-live="polite"></div>
    <div class="shop-help">${icon('shield')} <span>Pour changer un prix ou une quantité, demandez au propriétaire.</span></div>
    <button class="btn btn-ghost" id="shop-product-advanced">Modifier un produit (code du propriétaire)</button></div>`;

  function paint() {
    const query = search.trim().toLowerCase();
    const list = products.filter((p) => p.active !== false && (!query || [p.name, p.barcode, p.sku].some((v) => String(v || '').toLowerCase().includes(query)))
      && (filter === 'all' || (filter === 'low' && p.state !== 'ok') || (filter === 'out' && p.state === 'out')));
    const box = root.querySelector('#shop-product-list');
    if (!list.length) { box.innerHTML = '<div class="shop-empty"><span aria-hidden="true">📦</span><strong>Aucun produit ici.</strong><p>Essayez un autre mot ou choisissez « Tous ».</p></div>'; return; }
    box.innerHTML = list.map((p) => `<article class="shop-product"><div class="shop-photo">${photo(p)}</div><div><strong>${esc(p.name)}</strong><span class="shop-price">${money(p.price)}</span></div><span class="shop-stock ${p.state === 'out' ? 'danger' : p.state === 'low' ? 'warning' : ''}">${p.state === 'out' ? 'Plus rien' : p.state === 'low' ? `Bientôt fini : ${num(p.stock)}` : `Il reste ${num(p.stock)}`}</span></article>`).join('');
  }

  root.querySelector('#shop-sell').addEventListener('click', () => ctx.navigate('pos'));
  root.querySelector('#shop-product-search').addEventListener('input', (e) => { search = e.target.value; paint(); });
  root.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
    filter = button.dataset.filter;
    root.querySelectorAll('[data-filter]').forEach((item) => { item.classList.toggle('active', item === button); item.setAttribute('aria-pressed', String(item === button)); });
    paint();
  }));
  root.querySelector('#shop-product-advanced').addEventListener('click', () => ctx.navigate('products', { advanced: true }));
  paint();
}

export async function renderShopSales(root, ctx) {
  let sales = [];
  let filter = 'today';
  let search = '';
  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';
  try {
    const from = new Date(); from.setDate(from.getDate() - 6); from.setHours(0, 0, 0, 0);
    sales = await api.get(`/api/sales?from=${encodeURIComponent(from.toISOString())}&limit=1000`);
  } catch (err) { root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div><button class="btn" id="shop-retry">Réessayer</button></div>`; root.querySelector('#shop-retry')?.addEventListener('click', () => renderShopSales(root, ctx)); return; }

  root.innerHTML = `<div class="shop-simple"><header class="shop-section-head"><div><h2>Ventes</h2><p>Vous pouvez voir les ventes de votre boutique.</p></div><button class="btn btn-primary" id="shop-sell">🛒 Vendre</button></header>
    <div class="shop-filters" aria-label="Filtrer les ventes"><button data-filter="today" class="active" aria-pressed="true">Aujourd’hui</button><button data-filter="mine" aria-pressed="false">Mes ventes</button><button data-filter="all" aria-pressed="false">7 jours</button></div>
    <label class="shop-search">${icon('search')}<span class="sr-only">Chercher une vente</span><input id="shop-sale-search" class="input" placeholder="Chercher un reçu ou un produit" autocomplete="off" /></label>
    <div id="shop-sale-list" class="shop-sale-list" aria-live="polite"></div></div>`;

  function paint() {
    const q = search.trim().toLowerCase();
    const list = sales.filter((sale) => (filter !== 'today' || isToday(sale.createdAt))
      && (filter !== 'mine' || sale.cashierId === state.user?.id)
      && (!q || [sale.number, sale.cashierName, sale.clientName, ...(sale.items || []).map((item) => item.name)].some((value) => String(value || '').toLowerCase().includes(q))));
    const box = root.querySelector('#shop-sale-list');
    if (!list.length) { box.innerHTML = '<div class="shop-empty"><span aria-hidden="true">🧾</span><strong>Aucune vente ici.</strong><p>Essayez « 7 jours » ou faites une vente.</p></div>'; return; }
    box.innerHTML = list.map((sale) => `<button class="shop-sale" data-sale="${esc(sale.id)}"><span class="shop-sale-icon" aria-hidden="true">🧾</span><span><strong>${esc(sale.number)}</strong><small>${esc(new Date(sale.createdAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}${sale.cashierName ? ` · ${esc(sale.cashierName)}` : ''}</small></span><span class="shop-sale-total"><strong>${money(sale.total)}</strong><small>${sale.cancelled ? 'Annulée' : Number(sale.due) > 0 ? 'Reste à payer' : 'Payée'}</small></span></button>`).join('');
    box.querySelectorAll('[data-sale]').forEach((button) => button.addEventListener('click', () => showSale(sales.find((sale) => sale.id === button.dataset.sale))));
  }

  function showSale(sale) {
    if (!sale) return;
    const canReturn = !sale.cancelled && (state.user?.role === 'owner' || sale.cashierId === state.user?.id);
    const m = openModal({ title: `Vente ${sale.number}`, body: `<div class="shop-receipt"><p>${esc(sale.cashierName || '')} · ${esc(new Date(sale.createdAt).toLocaleString('fr-FR'))}</p>${(sale.items || []).map((item) => `<div><span>${num(item.qty)} × ${esc(item.name)}</span><strong>${money(item.lineTotal ?? item.price * item.qty)}</strong></div>`).join('')}<div class="shop-receipt-total"><span>Total</span><strong>${money(sale.total)}</strong></div><p>${sale.cancelled ? 'Vente annulée' : Number(sale.due) > 0 ? `Reste à payer : ${money(sale.due)}` : 'Payée'}</p>${Number(sale.correctedQty || 0) > 0 ? `<p>✏️ Correction(s) de saisie sans effet stock/argent : ${num(sale.correctedQty)} article(s).</p>` : ''}</div>`, footer: `${canReturn ? '<button class="btn" id="shop-return">↩️ Retour / échange / correction</button>' : ''}<button class="btn btn-primary" data-close>Fermer</button>` });
    m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
    m.overlay.querySelector('#shop-return')?.addEventListener('click', async () => {
      m.close();
      await openReturnModal(sale, {
        onDone: async () => {
          try {
            const from = new Date(); from.setDate(from.getDate() - 6); from.setHours(0, 0, 0, 0);
            sales = await api.get(`/api/sales?from=${encodeURIComponent(from.toISOString())}&limit=1000`);
          } catch { /* liste inchangée */ }
          paint();
        },
      });
    });
  }

  root.querySelector('#shop-sell').addEventListener('click', () => ctx.navigate('pos'));
  root.querySelector('#shop-sale-search').addEventListener('input', (e) => { search = e.target.value; paint(); });
  root.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
    filter = button.dataset.filter;
    root.querySelectorAll('[data-filter]').forEach((item) => { item.classList.toggle('active', item === button); item.setAttribute('aria-pressed', String(item === button)); });
    paint();
  }));
  paint();
}
