const root = document.getElementById('support-admin-root');
const TOKEN_KEY = 'gestistock.support.admin.session';
const STATUS_LABELS = {
  open: 'Nouveau', in_progress: 'En cours', waiting_customer: 'En attente du client', resolved: 'Résolu', closed: 'Fermé',
};
const CATEGORY_LABELS = {
  bug: 'Erreur / bug', access: 'Connexion / accès', sales: 'Caisse / ventes', stock: 'Produits / stock', data: 'Données / sauvegarde', other: 'Autre',
};
const PRIORITIES = { low: 'Basse', normal: 'Normale', high: 'Haute', urgent: 'Urgente' };
let token = sessionStorage.getItem(TOKEN_KEY) || '';
let activeTab = 'tickets';
let selectedTicketId = '';
let latestTickets = [];
let latestTenants = [];

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function dateLabel(value) {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('fr-FR');
}

function authToken() { return token; }

async function request(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (authToken()) headers['X-GestiStock-Support-Token'] = authToken();
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new Error('Impossible de joindre le serveur. Vérifiez votre connexion.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token) {
      sessionStorage.removeItem(TOKEN_KEY);
      token = '';
    }
    throw new Error(data.error || `Erreur ${response.status}`);
  }
  return data;
}

function showLogin(error = '') {
  root.innerHTML = `<div class="login-wrap"><section class="card login-card">
    <div class="brand-icon">📨</div>
    <h1>Centre d’assistance</h1>
    <p>Portail privé de l’équipe GestiStock. Il donne accès uniquement aux tickets et aux installations clientes, jamais aux ventes, stocks ni mots de passe.</p>
    ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
    <form class="login-form" id="support-admin-login">
      <label><span class="label">Secret du portail</span>
        <input class="input" name="secret" type="password" required minlength="32" autocomplete="off" autocapitalize="off" spellcheck="false" />
      </label>
      <button class="btn primary" type="submit">Ouvrir le centre</button>
    </form>
    <p class="muted">Le secret n’est pas enregistré dans le navigateur. La session expire après 8 heures.</p>
  </section></div>`;
  root.querySelector('#support-admin-login').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const secret = new FormData(form).get('secret');
      const result = await request('/api/support/admin/session', { method: 'POST', body: { secret } });
      token = result.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      await showDashboard();
    } catch (err) {
      button.disabled = false;
      showLogin(err.message);
    } finally {
      const secretField = form.querySelector('[name="secret"]');
      if (secretField) secretField.value = '';
    }
  });
}

function pill(status, priority = '') {
  return `<span class="pill ${esc(status)}">${esc(STATUS_LABELS[status] || status || '—')}</span>${priority === 'urgent' ? ` <span class="pill urgent">Urgente</span>` : ''}`;
}

function ticketItem(ticket) {
  const selected = ticket.id === selectedTicketId ? 'selected' : '';
  return `<button class="ticket-item ${selected}" type="button" data-ticket-id="${esc(ticket.id)}">
    <span class="ticket-item-top">${pill(ticket.status, ticket.priority)}<span class="grow"></span><span class="muted">${esc(dateLabel(ticket.updatedAt))}</span></span>
    <span class="ticket-item-title">${esc(ticket.subject)}</span>
    <span class="ticket-meta">${esc(ticket.tenantName || 'Instance locale')} · ${esc(ticket.storeName || 'Boutique')}</span>
    <span class="ticket-meta">${esc(ticket.reporterName || 'Utilisateur')} · ${esc(CATEGORY_LABELS[ticket.category] || ticket.category)}</span>
  </button>`;
}

function adminHeader() {
  return `<header class="admin-header">
    <div class="admin-brand"><div class="brand-icon">📨</div><div>
      <h1>Centre d’assistance GestiStock</h1>
      <p>Tickets et installations clientes · accès limité aux données de support</p>
    </div></div>
    <div class="grow"></div>
    <button class="btn" id="support-admin-logout">Se déconnecter</button>
  </header>`;
}

async function loadTickets() {
  const status = root.querySelector('#ticket-status-filter')?.value || 'all';
  const tenantId = root.querySelector('#ticket-tenant-filter')?.value || '';
  const q = root.querySelector('#ticket-search')?.value || '';
  const params = new URLSearchParams({ status, q });
  if (tenantId) params.set('tenantId', tenantId);
  const result = await request(`/api/support/admin/tickets?${params}`);
  latestTickets = result.tickets || [];
  const counts = result.counts || {};
  root.querySelector('#support-counts').innerHTML = Object.entries(STATUS_LABELS).map(([key, label]) =>
    `<span class="pill ${key}">${esc(label)} : ${Number(counts[key] || 0)}</span>`).join('');
  const list = root.querySelector('#ticket-list');
  list.innerHTML = latestTickets.length ? latestTickets.map(ticketItem).join('') : '<div class="empty">Aucun ticket ne correspond à ce filtre.</div>';
  list.querySelectorAll('[data-ticket-id]').forEach((button) => button.addEventListener('click', () => selectTicket(button.dataset.ticketId)));
  if (selectedTicketId && latestTickets.some((ticket) => ticket.id === selectedTicketId)) {
    await selectTicket(selectedTicketId, false);
  } else if (!selectedTicketId || !latestTickets.some((ticket) => ticket.id === selectedTicketId)) {
    selectedTicketId = '';
    root.querySelector('#ticket-detail').innerHTML = '<div class="detail-placeholder">Sélectionnez un ticket pour afficher les détails et répondre.</div>';
  }
}

async function selectTicket(id, rerenderList = true) {
  selectedTicketId = id;
  if (rerenderList) root.querySelectorAll('[data-ticket-id]').forEach((button) => button.classList.toggle('selected', button.dataset.ticketId === id));
  const result = await request(`/api/support/admin/tickets/${encodeURIComponent(id)}`);
  renderTicketDetail(result.ticket);
}

function renderTicketDetail(ticket) {
  const messages = (ticket.messages || []).map((message) => `
    <article class="message ${message.authorType === 'support' ? 'support' : ''}">
      <div class="message-header"><strong>${esc(message.authorName || message.authorType)}</strong>
        <span class="grow"></span><span class="muted">${esc(dateLabel(message.createdAt))}</span>
      </div><p class="message-body">${esc(message.body || '')}</p>
    </article>`).join('');
  const notes = (ticket.internalNotes || []).map((note) => `
    <article class="message internal"><div class="message-header"><strong>Note interne</strong><span class="grow"></span><span class="muted">${esc(dateLabel(note.createdAt))}</span></div>
      <p class="message-body">${esc(note.body)}</p></article>`).join('');
  const diagnostics = Object.entries(ticket.diagnostics || {}).map(([key, value]) =>
    `<div class="diagnostic"><strong>${esc(key)}</strong><pre>${esc(typeof value === 'string' ? value : JSON.stringify(value))}</pre></div>`).join('');
  const history = (ticket.statusHistory || []).map((item) =>
    `<li>${esc(dateLabel(item.at))} · ${esc(STATUS_LABELS[item.from] || 'Créé')} → ${esc(STATUS_LABELS[item.to] || item.to)} (${esc(item.source || '')})</li>`).join('');

  root.querySelector('#ticket-detail').innerHTML = `<div class="card-head"><div>
      <h2 class="detail-title">${esc(ticket.subject)}</h2>
      <div class="muted">${esc(ticket.id)} · ${esc(dateLabel(ticket.createdAt))}</div>
    </div><span class="grow"></span>${pill(ticket.status, ticket.priority)}
  </div>
  <div class="card-body">
    <div class="detail-meta">
      <span class="pill">${esc(ticket.tenantName || 'Instance locale')}</span>
      <span class="pill">${esc(ticket.storeName || 'Boutique')}</span>
      <span class="pill">${esc(ticket.reporterName || 'Utilisateur')} · ${esc(ticket.reporterRole || '')}</span>
      <span class="pill">${esc(CATEGORY_LABELS[ticket.category] || ticket.category)}</span>
    </div>
    <div class="notice">Le portail montre uniquement les éléments du ticket et les diagnostics expurgés. Il ne permet pas d’ouvrir les données de caisse ou les comptes du client.</div>
    <h3>Conversation</h3><div class="message-list">${messages || '<div class="empty">Aucun message.</div>'}</div>
    ${notes ? `<h3>Notes internes</h3><div class="message-list">${notes}</div>` : ''}
    <h3>Diagnostics expurgés</h3><div class="detail-grid">${diagnostics || '<div class="muted">Aucun diagnostic joint.</div>'}</div>
    <details><summary>Historique des statuts</summary><ul>${history || '<li>Aucun événement</li>'}</ul></details>
    <form class="reply-form" id="ticket-update-form">
      <div class="detail-grid">
        <label><span class="label">Statut</span><select class="select" name="status">${Object.entries(STATUS_LABELS).map(([key, label]) => `<option value="${key}" ${ticket.status === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
        <label><span class="label">Priorité</span><select class="select" name="priority">${Object.entries(PRIORITIES).map(([key, label]) => `<option value="${key}" ${ticket.priority === key ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      </div>
      <label><span class="label">Réponse visible par le client</span><textarea class="textarea" name="reply" rows="3" maxlength="2000" placeholder="Votre réponse…"></textarea></label>
      <label><span class="label">Note interne (non visible par le client)</span><textarea class="textarea" name="internalNote" rows="2" maxlength="2000" placeholder="À l’usage de l’équipe support uniquement…"></textarea></label>
      <div class="reply-actions"><button class="btn primary" type="submit">Enregistrer le suivi</button><span class="muted">Une réponse publique met le ticket dans la conversation du client.</span></div>
    </form>
  </div>`;

  root.querySelector('#ticket-update-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const payload = {};
    if (values.get('status') !== ticket.status) payload.status = values.get('status');
    if (values.get('priority') !== ticket.priority) payload.priority = values.get('priority');
    const reply = String(values.get('reply') || '').trim();
    const note = String(values.get('internalNote') || '').trim();
    if (reply) payload.reply = reply;
    if (note) payload.internalNote = note;
    const button = form.querySelector('button[type="submit"]');
    if (!Object.keys(payload).length) { showError('ticket-detail', 'Aucun changement à enregistrer.'); return; }
    button.disabled = true;
    try {
      await request(`/api/support/admin/tickets/${encodeURIComponent(ticket.id)}`, { method: 'PATCH', body: payload });
      await loadTickets();
    } catch (error) {
      button.disabled = false;
      showError('ticket-detail', error.message);
    }
  });
}

function showError(containerId, message) {
  const target = root.querySelector(`#${containerId}`);
  if (!target) return;
  let error = target.querySelector('.error');
  if (!error) {
    error = document.createElement('div');
    error.className = 'error';
    target.prepend(error);
  }
  error.textContent = message;
}

async function loadTenants() {
  const result = await request('/api/support/admin/tenants');
  latestTenants = result.tenants || [];
  const options = ['<option value="">Toutes les entreprises</option>', ...latestTenants.map((tenant) =>
    `<option value="${esc(tenant.id)}">${esc(tenant.name)}${tenant.active ? '' : ' (désactivée)'}</option>`)].join('');
  root.querySelector('#ticket-tenant-filter').innerHTML = options;
  const list = root.querySelector('#tenant-list');
  list.innerHTML = latestTenants.length ? latestTenants.map((tenant) => `
    <article class="tenant-item">
      <div style="flex:1;min-width:180px"><strong>${esc(tenant.name)}</strong>
        <code class="tenant-id">${esc(tenant.id)}</code>
        <span class="muted">Créée le ${esc(dateLabel(tenant.createdAt))}${tenant.lastSeenAt ? ` · vue ${esc(dateLabel(tenant.lastSeenAt))}` : ''}</span>
      </div>
      <span class="pill ${tenant.active ? 'resolved' : 'closed'}">${tenant.active ? 'Active' : 'Désactivée'}</span>
      <button class="btn" data-rotate="${esc(tenant.id)}">Regénérer le jeton</button>
      <button class="btn ${tenant.active ? 'danger' : ''}" data-toggle="${esc(tenant.id)}" data-active="${tenant.active ? 'true' : 'false'}">${tenant.active ? 'Désactiver' : 'Réactiver'}</button>
    </article>`).join('') : '<div class="empty">Aucune installation cliente enregistrée.</div>';
  list.querySelectorAll('[data-rotate]').forEach((button) => button.addEventListener('click', () => rotateTenant(button.dataset.rotate)));
  list.querySelectorAll('[data-toggle]').forEach((button) => button.addEventListener('click', () => toggleTenant(button.dataset.toggle, button.dataset.active !== 'true')));
}

function showTenantToken(tenant, tokenValue) {
  const box = root.querySelector('#tenant-token-output');
  if (!box) return;
  const env = `GESTISTOCK_TENANT_ID=${tenant.id}\nGESTISTOCK_SUPPORT_HUB_URL=${location.origin}\nGESTISTOCK_SUPPORT_TENANT_TOKEN=${tokenValue}`;
  box.innerHTML = `<div class="token-box">
    <div class="token-warning">Copie ce jeton maintenant : il ne sera plus affiché.</div>
    <p>Dans les variables Render du service client, ajoute ces trois valeurs. Le jeton n’autorise que l’envoi et le suivi des tickets de cette installation.</p>
    <code id="tenant-env-copy">${esc(env)}</code>
    <button class="btn" id="copy-tenant-env">Copier la configuration</button>
  </div>`;
  box.querySelector('#copy-tenant-env').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(env);
      box.querySelector('#copy-tenant-env').textContent = 'Copié';
    } catch {
      box.querySelector('#copy-tenant-env').textContent = 'Sélectionne et copie le bloc ci-dessus';
    }
  });
}

async function createTenant(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await request('/api/support/admin/tenants', {
      method: 'POST', body: { name: new FormData(form).get('name') },
    });
    form.reset();
    showTenantToken(result.tenant, result.token);
    await loadTenants();
  } catch (error) { showError('tenants-panel', error.message); }
  finally { button.disabled = false; }
}

async function rotateTenant(id) {
  if (!confirm('Le jeton actuel sera immédiatement invalidé. Continuer ?')) return;
  try {
    const result = await request(`/api/support/admin/tenants/${encodeURIComponent(id)}/rotate-token`, { method: 'POST', body: {} });
    const tenant = latestTenants.find((item) => item.id === id);
    showTenantToken(tenant, result.token);
  } catch (error) { showError('tenants-panel', error.message); }
}

async function toggleTenant(id, active) {
  const tenant = latestTenants.find((item) => item.id === id);
  const action = active ? 'réactiver' : 'désactiver';
  if (!confirm(`${action[0].toUpperCase()}${action.slice(1)} l’installation « ${tenant?.name || id} » ?`)) return;
  try {
    await request(`/api/support/admin/tenants/${encodeURIComponent(id)}`, { method: 'PATCH', body: { active } });
    await loadTenants();
  } catch (error) { showError('tenants-panel', error.message); }
}

function bindDashboard() {
  root.querySelector('#support-admin-logout').addEventListener('click', () => {
    sessionStorage.removeItem(TOKEN_KEY);
    token = '';
    showLogin();
  });
  root.querySelectorAll('[data-admin-tab]').forEach((button) => button.addEventListener('click', () => {
    activeTab = button.dataset.adminTab;
    root.querySelectorAll('[data-admin-tab]').forEach((tab) => tab.classList.toggle('active', tab === button));
    root.querySelectorAll('[data-admin-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.adminPanel === activeTab));
  }));
  root.querySelector('#ticket-status-filter').addEventListener('change', () => loadTickets().catch((error) => showError('ticket-list', error.message)));
  root.querySelector('#ticket-tenant-filter').addEventListener('change', () => loadTickets().catch((error) => showError('ticket-list', error.message)));
  let searchTimer;
  root.querySelector('#ticket-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadTickets().catch((error) => showError('ticket-list', error.message)), 250);
  });
  root.querySelector('#ticket-reload').addEventListener('click', () => loadTickets().catch((error) => showError('ticket-list', error.message)));
  root.querySelector('#tenant-create-form').addEventListener('submit', createTenant);
}

async function showDashboard() {
  root.innerHTML = `${adminHeader()}
    <div class="notice">Le portail support ne donne accès qu’aux tickets et aux installations. Il n’expose jamais le catalogue, les ventes, les PIN, les mots de passe ni les sauvegardes métier.</div>
    <nav class="tabs"><button class="tab active" data-admin-tab="tickets">Tickets</button><button class="tab" data-admin-tab="tenants">Installations clientes</button></nav>
    <section class="panel active" data-admin-panel="tickets">
      <div id="support-counts" class="ticket-meta" style="margin:0 0 12px"></div>
      <div class="queue-layout">
        <div class="card"><div class="card-head"><h2>Boîte de réception</h2><span class="grow"></span><button class="btn" id="ticket-reload">Actualiser</button></div>
          <div class="card-body"><div class="filters">
            <label><span class="label">Statut</span><select class="select" id="ticket-status-filter"><option value="all">Tous les statuts</option>${Object.entries(STATUS_LABELS).map(([key, label]) => `<option value="${key}">${esc(label)}</option>`).join('')}</select></label>
            <label><span class="label">Installation</span><select class="select" id="ticket-tenant-filter"><option value="">Chargement…</option></select></label>
            <label><span class="label">Recherche</span><input class="input" id="ticket-search" placeholder="Sujet, boutique, demandeur…" /></label>
          </div><div id="ticket-list" class="ticket-list"><div class="empty">Chargement…</div></div></div>
        </div>
        <section class="card" id="ticket-detail"><div class="detail-placeholder">Sélectionnez un ticket pour afficher les détails et répondre.</div></section>
      </div>
    </section>
    <section class="panel" data-admin-panel="tenants">
      <div class="card"><div class="card-head"><h2>Enregistrer une installation cliente</h2></div><div class="card-body">
        <p class="muted">Chaque entreprise doit avoir son propre service Render et son propre disque. Crée ici son identité de support; le jeton affiché une seule fois sera ajouté aux variables Render de son service.</p>
        <form class="tenant-form" id="tenant-create-form">
          <label><span class="label">Nom de l’entreprise</span><input class="input" name="name" minlength="2" maxlength="100" required placeholder="Ex. Boutique Naya" /></label>
          <button type="submit" class="btn primary">Créer l’installation</button>
        </form>
        <div id="tenant-token-output"></div>
        <div id="tenant-list" class="tenant-list"><div class="empty">Chargement…</div></div>
      </div></div>
    </section>`;
  bindDashboard();
  try {
    await loadTenants();
    await loadTickets();
  } catch (error) {
    if (!token) return showLogin(error.message);
    showError('ticket-list', error.message);
  }
}

if (token) showDashboard().catch((error) => showLogin(error.message));
else showLogin();
