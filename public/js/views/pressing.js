import { api, state } from '../api.js';
import { esc, icon, money, num, toast, openModal } from '../ui.js';
import { PRESSING_SERVICES, PRESSING_STATUSES, PRESSING_STATUS_IDS, nextPressingStatus } from '../activities.js';

const nextLabels = { washing: 'Commencer le lavage', ready: 'Marquer prêt', delivered: 'Remis au client' };
const nextIcons = { washing: '🫧', ready: '✅', delivered: '🤝' };

function dateLabel(value) {
  if (!value) return 'Date non précisée';
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

function statusPill(status) {
  const item = PRESSING_STATUSES[status] || PRESSING_STATUSES.received;
  return `<span class="pill pressing-status ${item.tone}">${item.icon} ${esc(item.label)}</span>`;
}

export async function renderPressing(root, ctx) {
  let orders = [];
  let services = [];
  let filter = 'active';
  let search = '';
  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';
  async function load() {
    try {
      [orders, services] = await Promise.all([api.get('/api/pressing-orders'), api.get('/api/products?kind=service')]);
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div><button class="btn" id="press-retry">Réessayer</button></div>`;
      root.querySelector('#press-retry')?.addEventListener('click', load);
    }
  }

  function paint() {
    root.innerHTML = `<div class="pressing-view"><header class="pressing-head"><div><p>🧺 Espace pressing</p><h2>Le linge, du dépôt au retrait.</h2><span>Recevez les vêtements, puis suivez leur état.</span></div><button class="btn btn-primary btn-lg" id="press-new">${icon('plus')} Nouvelle commande</button></header>
      <div class="pressing-counts">${['received', 'washing', 'ready'].map((status) => `<button data-count="${status}" class="pressing-count ${PRESSING_STATUSES[status].tone}"><span aria-hidden="true">${PRESSING_STATUSES[status].icon}</span><div><strong>${num(orders.filter((order) => order.status === status).length)}</strong><small>${esc(PRESSING_STATUSES[status].label)}</small></div></button>`).join('')}</div>
      <div class="pressing-tools"><div class="shop-filters" aria-label="Filtrer les commandes"><button data-filter="active" class="${filter === 'active' ? 'active' : ''}" aria-pressed="${filter === 'active'}">Toutes en cours</button>${PRESSING_STATUS_IDS.map((status) => `<button data-filter="${status}" class="${filter === status ? 'active' : ''}" aria-pressed="${filter === status}">${esc(PRESSING_STATUSES[status].label)}</button>`).join('')}<button data-filter="all" class="${filter === 'all' ? 'active' : ''}" aria-pressed="${filter === 'all'}">Tout</button></div><label class="shop-search">${icon('search')}<span class="sr-only">Chercher une commande</span><input id="press-search" class="input" placeholder="Nom, téléphone ou numéro" value="${esc(search)}" /></label></div>
      <div id="press-orders" class="pressing-orders" aria-live="polite"></div>
      <div class="shop-help">${icon('wallet')} <span>Le prix indiqué est le montant prévu. Pour enregistrer un paiement dans la caisse, ouvrez <button class="inline-link" id="press-cash">Paiement / caisse</button>.</span></div></div>`;
    root.querySelector('#press-new').addEventListener('click', openNew);
    root.querySelector('#press-cash').addEventListener('click', () => ctx.navigate('pos'));
    root.querySelector('#press-search').addEventListener('input', (e) => { search = e.target.value; renderOrders(); });
    root.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
      filter = button.dataset.filter;
      root.querySelectorAll('[data-filter]').forEach((item) => { item.classList.toggle('active', item === button); item.setAttribute('aria-pressed', String(item === button)); });
      renderOrders();
    }));
    root.querySelectorAll('[data-count]').forEach((button) => button.addEventListener('click', () => {
      filter = button.dataset.count;
      root.querySelectorAll('[data-filter]').forEach((item) => { item.classList.toggle('active', item.dataset.filter === filter); item.setAttribute('aria-pressed', String(item.dataset.filter === filter)); });
      renderOrders();
    }));
    renderOrders();
  }

  function renderOrders() {
    const query = search.trim().toLowerCase();
    const rows = orders.filter((order) => (filter === 'all' || (filter === 'active' ? order.status !== 'delivered' : order.status === filter))
      && (!query || [order.number, order.clientName, order.clientPhone, order.service].some((value) => String(value || '').toLowerCase().includes(query))));
    const box = root.querySelector('#press-orders');
    if (!rows.length) { box.innerHTML = '<div class="shop-empty"><span aria-hidden="true">🧺</span><strong>Aucune commande ici.</strong><p>Ajoutez une commande ou choisissez un autre filtre.</p></div>'; return; }
    box.innerHTML = rows.map((order) => {
      const next = nextPressingStatus(order.status);
      return `<article class="pressing-order"><div class="pressing-order-top"><div><strong>${esc(order.clientName)}</strong><small>${esc(order.number)}${order.clientPhone ? ` · ${esc(order.clientPhone)}` : ''}</small></div>${statusPill(order.status)}</div><p><strong>${num(order.qty)} × ${esc(order.service)}</strong>${order.notes ? `<br/><span>${esc(order.notes)}</span>` : ''}</p><div class="pressing-order-bottom"><div><small>Retrait : ${esc(dateLabel(order.dueDate))}</small><strong>${money(order.price)}</strong></div>${next ? `<button class="btn ${next === 'delivered' ? 'btn-primary' : ''}" data-next="${esc(order.id)}" data-status="${next}">${nextIcons[next]} ${nextLabels[next]}</button>` : '<span class="pressing-done">🤝 Remis au client</span>'}</div></article>`;
    }).join('');
    box.querySelectorAll('[data-next]').forEach((button) => button.addEventListener('click', async () => {
      button.disabled = true;
      try { await api.patch(`/api/pressing-orders/${button.dataset.next}`, { status: button.dataset.status }); await load(); toast('Commande mise à jour', { type: 'success' }); }
      catch (err) { toast(err.message, { type: 'danger' }); button.disabled = false; }
    }));
  }

  function openNew() {
    const options = [...new Set([...services.map((service) => service.name), ...PRESSING_SERVICES])];
    const m = openModal({ title: 'Nouvelle commande', body: `<form id="press-form" class="form-grid"><div class="field"><label for="press-client">Nom du client *</label><input class="input" id="press-client" name="clientName" required maxlength="100" placeholder="Ex. Awa" /></div><div class="field"><label for="press-phone">Téléphone</label><input class="input" id="press-phone" name="clientPhone" inputmode="tel" maxlength="40" placeholder="07 00 00 00 00" /></div><div class="field"><label for="press-service">Service *</label><input class="input" id="press-service" name="service" list="press-service-list" required maxlength="120" placeholder="Ex. Lavage et repassage" /><datalist id="press-service-list">${options.map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist></div><div class="field"><label for="press-qty">Nombre de pièces *</label><input class="input" id="press-qty" name="qty" type="number" min="1" max="10000" value="1" required /></div><div class="field"><label for="press-price">Prix prévu (total)</label><input class="input" id="press-price" name="price" inputmode="decimal" min="0" type="number" placeholder="0" /></div><div class="field"><label for="press-date">Date de retrait</label><input class="input" id="press-date" name="dueDate" type="date" /></div><div class="field" style="grid-column:1/-1"><label for="press-notes">Remarque</label><input class="input" id="press-notes" name="notes" maxlength="400" placeholder="Ex. Tache sur la manche" /></div></form>`, footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="press-save">Enregistrer la commande</button>' });
    const form = m.overlay.querySelector('#press-form');
    const serviceInput = form.querySelector('#press-service');
    const quantityInput = form.querySelector('#press-qty');
    const priceInput = form.querySelector('#press-price');
    function suggest() {
      const match = services.find((item) => item.name.toLowerCase() === serviceInput.value.trim().toLowerCase());
      if (match) priceInput.value = Number(match.price || 0) * (Number(quantityInput.value) || 1);
    }
    serviceInput.addEventListener('input', suggest); serviceInput.addEventListener('change', suggest); quantityInput.addEventListener('input', suggest);
    async function submit(e) {
      e?.preventDefault();
      if (!form.reportValidity()) return;
      const button = m.overlay.querySelector('#press-save'); button.disabled = true;
      try { const body = Object.fromEntries(new FormData(form)); await api.post('/api/pressing-orders', body); m.close(); filter = 'active'; await load(); toast('Commande enregistrée', { type: 'success' }); }
      catch (err) { m.setError(err.message); button.disabled = false; }
    }
    form.addEventListener('submit', submit);
    m.overlay.querySelector('#press-save').addEventListener('click', submit);
  }

  await load();
}

export async function renderPressingServices(root, ctx) {
  let services = [];
  const owner = state.user?.role === 'owner';
  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';
  async function load() {
    try { services = await api.get('/api/products?kind=service'); paint(); }
    catch (err) { root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div><button class="btn" id="press-retry">Réessayer</button></div>`; root.querySelector('#press-retry')?.addEventListener('click', load); }
  }
  function paint() {
    root.innerHTML = `<div class="pressing-view"><header class="pressing-head"><div><p>🧺 Pressing</p><h2>Services & tarifs</h2><span>Les prix proposés à vos clients. Aucun stock à gérer.</span></div>${owner ? `<button class="btn btn-primary btn-lg" id="service-new">${icon('plus')} Ajouter un service</button>` : ''}</header><div class="pressing-services">${services.length ? services.map((service) => `<article class="pressing-service"><span aria-hidden="true">🧺</span><div><strong>${esc(service.name)}</strong><small>${money(service.price)}</small></div>${owner ? `<button class="btn" data-edit="${esc(service.id)}">${icon('edit')} Modifier</button>` : ''}</article>`).join('') : '<div class="shop-empty"><span aria-hidden="true">🧺</span><strong>Aucun tarif pour le moment.</strong><p>Ajoutez vos services : lavage, repassage, couverture…</p></div>'}</div></div>`;
    root.querySelector('#service-new')?.addEventListener('click', () => edit());
    root.querySelectorAll('[data-edit]').forEach((button) => button.addEventListener('click', () => edit(services.find((service) => service.id === button.dataset.edit))));
  }
  function edit(service = null) {
    const m = openModal({ title: service ? 'Modifier le service' : 'Ajouter un service', narrow: true, body: `<form id="service-form"><div class="field"><label for="service-name">Nom du service *</label><input class="input" id="service-name" required maxlength="120" value="${esc(service?.name || '')}" placeholder="Ex. Lavage et repassage" /></div><div class="field"><label for="service-price">Prix par pièce *</label><input class="input" id="service-price" type="number" inputmode="decimal" min="0" required value="${esc(service?.price ?? '')}" placeholder="0" /></div></form>`, footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="service-save">Enregistrer</button>' });
    const form = m.overlay.querySelector('#service-form');
    async function save(e) {
      e?.preventDefault(); if (!form.reportValidity()) return;
      const button = m.overlay.querySelector('#service-save'); button.disabled = true;
      try {
        const body = { name: form.querySelector('#service-name').value.trim(), price: Number(form.querySelector('#service-price').value), kind: 'service', unit: 'service', stock: 0 };
        if (service) await api.put(`/api/products/${service.id}`, body); else await api.post('/api/products', body);
        m.close(); await load(); toast('Service enregistré', { type: 'success' });
      } catch (err) { m.setError(err.message); button.disabled = false; }
    }
    form.addEventListener('submit', save); m.overlay.querySelector('#service-save').addEventListener('click', save);
  }
  await load();
}
