/* Réassort inter-boutiques : une boutique demande à une autre de lui fournir
   des articles en rupture ou bas de stock. L’approbation crée un transfert
   brouillon qui suit ensuite le circuit expédition → réception habituel. */
import { api, state } from '../api.js';
import {
  icon, num, esc, toast, emptyState, openModal, confirmDialog, fmtDate, money,
} from '../ui.js';

const STATUS = {
  pending: { label: 'En attente', className: 'pill-warning', ico: '⏳' },
  approved: { label: 'Approuvée', className: 'pill-success', ico: '✅' },
  rejected: { label: 'Refusée', className: 'pill-danger', ico: '⛔' },
  cancelled: { label: 'Annulée', className: 'pill', ico: '↩️' },
};

export async function renderReplenish(root, ctx) {
  let data = { requests: [], counts: {} };
  let suggestions = { products: [], others: [] };
  let tab = 'requests';
  let filter = 'all';
  let scope = 'all';
  const isOwner = state.user.role === 'owner';
  const stores = state.stores || [];

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      const [req, sug] = await Promise.all([
        api.get('/api/replenishments?limit=200'),
        api.get('/api/replenishments/suggestions').catch(() => ({ products: [], others: [] })),
      ]);
      data = req;
      suggestions = sug;
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function filtered() {
    return (data.requests || []).filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (scope === 'in' && !isOwner && !(state.user.storeIds || []).includes(r.fromStoreId)) return false;
      if (scope === 'out' && !isOwner && !(state.user.storeIds || []).includes(r.toStoreId)) return false;
      return true;
    });
  }

  function paint() {
    const c = data.counts || {};
    const rows = filtered();
    root.innerHTML = `
      <div class="stack">
        <div class="insight info"><span class="ii">🔄</span><div>
          <strong>Une demande de réassort relie deux boutiques.</strong>
          La boutique qui manque de stock demande à une autre de lui fournir des articles ; quand la demande est approuvée,
          un transfert brouillon est créé pour l’expédition puis la réception.
        </div></div>

        <div class="card card-pad" style="padding:10px 14px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <div class="segmented">
              <button data-tab="requests" class="${tab === 'requests' ? 'active' : ''}">Demandes</button>
              <button data-tab="suggestions" class="${tab === 'suggestions' ? 'active' : ''}">Suggestions (${num((suggestions.products || []).length)})</button>
            </div>
            <div class="spacer"></div>
            ${tab === 'requests' ? `
              <select class="select" id="rp-filter" style="width:auto">
                <option value="all" ${filter === 'all' ? 'selected' : ''}>Tous les états</option>
                ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${filter === k ? 'selected' : ''}>${v.label}</option>`).join('')}
              </select>` : ''}
            ${isOwner && stores.length > 1 ? `<button class="btn btn-primary btn-sm" id="rp-create">${icon('plus')} Nouvelle demande</button>` : ''}
          </div>
        </div>

        ${tab === 'requests' ? `
        <div class="stats-grid">
          <div class="stat"><div class="stat-accent" style="background:var(--amber-500,#f59e0b)"></div>
            <div class="stat-icon">⏳</div><div class="stat-label">En attente</div><div class="stat-value">${num(c.pending || 0)}</div>
            <div class="stat-hint">À valider par la boutique fournisseuse</div></div>
          <div class="stat"><div class="stat-icon">✅</div><div class="stat-label">Approuvées</div><div class="stat-value">${num(c.approved || 0)}</div>
            <div class="stat-hint">Transfert brouillon créé</div></div>
          <div class="stat"><div class="stat-icon">⛔</div><div class="stat-label">Refusées</div><div class="stat-value">${num(c.rejected || 0)}</div>
            <div class="stat-hint">Motif conservé</div></div>
          <div class="stat"><div class="stat-icon">↩️</div><div class="stat-label">Annulées</div><div class="stat-value">${num(c.cancelled || 0)}</div>
            <div class="stat-hint">Retirées par le demandeur</div></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>${icon('truck')} Demandes de réassort</h3></div>
          <div id="rp-list"></div>
        </div>` : `
        <div class="card">
          <div class="card-head"><h3>${icon('spark')} Articles à réapprovisionner ailleurs</h3>
            <div class="spacer"></div>
            <span class="small muted">Produits bas ou en rupture dans votre boutique, disponibles dans une autre</span>
          </div>
          <div id="rp-suggestions"></div>
        </div>`}
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; paint(); }));
    root.querySelector('#rp-filter')?.addEventListener('change', (e) => { filter = e.target.value; renderList(); });
    root.querySelector('#rp-create')?.addEventListener('click', openCreate);
    if (tab === 'requests') renderList();
    else renderSuggestions();
    void rows;
  }

  function renderList() {
    const box = root.querySelector('#rp-list');
    if (!box) return;
    const rows = filtered();
    if (!rows.length) {
      box.innerHTML = emptyState('🔄', 'Aucune demande de réassort',
        (data.requests || []).length ? 'Changez le filtre.' : 'Quand une boutique manque de stock, créez une demande pour qu’une autre lui fournisse des articles.');
      return;
    }
    const cur = state.settings.currency || 'FCFA';
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr>
        <th>Demande</th><th>Demandeur → Fournisseur</th><th class="hide-mobile">Créée</th>
        <th>Articles</th><th>État</th><th></th>
      </tr></thead>
      <tbody>${rows.map((r) => {
        const st = STATUS[r.status] || { label: r.status, className: 'pill', ico: '•' };
        const qty = (r.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
        return `<tr data-id="${esc(r.id)}">
          <td><div class="strong">${esc(r.number)}</div>
            <div class="small muted">${esc(r.priority === 'urgente' ? '🔴 Urgente' : 'Normale')}</div></td>
          <td>
            <div>${esc(r.toStoreName || '')} <span class="muted">demande à</span> ${esc(r.fromStoreName || '')}</div>
            ${r.transferNumber ? `<div class="small muted">Transfert ${esc(r.transferNumber)}${r.transferStatus ? ` · ${esc(r.transferStatus)}` : ''}</div>` : ''}
          </td>
          <td class="hide-mobile small muted">${fmtDate(r.createdAt)}</td>
          <td><div class="small">${(r.items || []).slice(0, 3).map((it) => `${num(it.quantity)}× ${esc(it.name)}`).join(', ')}${(r.items || []).length > 3 ? ` +${(r.items || []).length - 3}` : ''}</div>
            <div class="small muted">${num(qty)} unité(s)</div></td>
          <td><span class="pill ${st.className}">${st.ico} ${esc(st.label)}</span></td>
          <td style="text-align:right;white-space:nowrap">
            <button class="btn btn-ghost btn-sm" data-act="details" title="Détails">${icon('eye')}</button>
            ${r.canDecide ? `<button class="btn btn-sm btn-primary" data-act="approve">Approuver</button>
              <button class="btn btn-ghost btn-sm" data-act="reject" title="Refuser">✕</button>` : ''}
            ${r.canCancel ? `<button class="btn btn-ghost btn-sm" data-act="cancel" title="Annuler la demande">↩️</button>` : ''}
          </td>
        </tr>`;
      }).join('')}</tbody></table></div>
      <p class="small muted" style="padding:10px 14px">Montant indicatif : les articles sont valorisés au coût de la boutique fournisseuse (${esc(cur)}).</p>`;
    box.querySelectorAll('tr[data-id]').forEach((tr) => {
      const req = rows.find((r) => r.id === tr.dataset.id);
      tr.querySelectorAll('[data-act]').forEach((btn) => btn.addEventListener('click', async () => {
        if (btn.dataset.act === 'details') openDetails(req);
        else if (btn.dataset.act === 'approve') openApprove(req);
        else if (btn.dataset.act === 'reject') openReject(req);
        else if (btn.dataset.act === 'cancel') cancelRequest(req);
      }));
    });
  }

  function renderSuggestions() {
    const box = root.querySelector('#rp-suggestions');
    if (!box) return;
    const rows = suggestions.products || [];
    if (!rows.length) {
      box.innerHTML = emptyState('✅', 'Aucun réassort nécessaire',
        suggestions.others?.length ? 'Les produits bas de votre boutique ne sont pas disponibles ailleurs, ou vos stocks sont suffisants.' : 'Ajoutez une deuxième boutique pour partager le stock.');
      return;
    }
    box.innerHTML = `
      <div class="table-wrap"><table>
        <thead><tr><th>Produit</th><th>Mon stock</th><th>Couverture</th><th>Boutique(s) pouvant fournir</th><th></th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td><div class="strong">${esc(r.name)}</div>
            <div class="small muted">${esc(r.sku || r.barcode || '')} ${r.state === 'out' ? '· <span class="pill pill-danger">rupture</span>' : r.state === 'low' ? '· <span class="pill pill-warning">bas</span>' : ''}</div></td>
          <td>${num(r.stock)} ${esc(r.unit || '')} <span class="small muted">/ seuil ${num(r.threshold)}</span></td>
          <td>${r.coverageDays !== null && r.coverageDays !== undefined ? `${num(r.coverageDays)} j` : '<span class="small muted">—</span>'}</td>
          <td>${r.sources.map((s) => `<div class="small">${esc(s.storeName)} : <strong>${num(s.surplus)}</strong> dispo. (${num(s.available)} en stock)</div>`).join('')}</td>
          <td style="text-align:right">${isOwner ? `<button class="btn btn-sm btn-primary" data-ask="${esc(r.productId)}">Demander</button>` : '<span class="small muted">Propriétaire uniquement</span>'}</td>
        </tr>`).join('')}</tbody>
      </table></div>`;
    box.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => {
      const row = rows.find((r) => r.productId === b.dataset.ask);
      openCreate(row);
    }));
  }

  function openDetails(r) {
    const st = STATUS[r.status] || { label: r.status };
    openModal({
      title: `Demande ${r.number}`,
      wide: true,
      body: `
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <span class="pill ${st.className}">${esc(st.label)}</span>
          <span class="pill">${esc(r.toStoreName)} demande à ${esc(r.fromStoreName)}</span>
          ${r.priority === 'urgente' ? '<span class="pill pill-danger">Urgente</span>' : ''}
          ${r.transferNumber ? `<span class="pill pill-success">Transfert ${esc(r.transferNumber)}</span>` : ''}
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Article</th><th>Demandé</th><th>Dispo. fournisseur</th><th>Approuvé</th></tr></thead>
          <tbody>${(r.items || []).map((it) => `<tr>
            <td>${esc(it.name)}</td><td>${num(it.quantity)}</td><td>${num(it.sourceAvailable)}</td>
            <td>${r.approvedItems ? num((r.approvedItems.find((a) => a.sourceProductId === it.sourceProductId || a.productId === it.productId || a.name === it.name) || {}).quantity || 0) : '—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <div class="small muted" style="margin-top:12px">
          ${r.note ? `Note : ${esc(r.note)}<br/>` : ''}
          Créée le ${fmtDate(r.createdAt)} par ${esc(r.createdBy || '')}
          ${r.decidedAt ? `<br/>Traitée le ${fmtDate(r.decidedAt)} par ${esc(r.decidedBy || '')}${r.decisionNote ? ` — ${esc(r.decisionNote)}` : ''}` : ''}
        </div>`,
      footer: `<button class="btn" data-close>Fermer</button>`,
    });
  }

  function openApprove(r) {
    const quantities = {};
    (r.items || []).forEach((it) => { quantities[it.productId] = Math.min(Number(it.quantity || 0), Math.max(0, Number(it.sourceAvailable || 0))); });
    const m = openModal({
      title: `Approuver la demande ${r.number}`,
      body: `
        <div class="insight info"><span class="ii">🚚</span><div>Ajustez les quantités réellement disponibles à expédier.
          Un transfert brouillon sera créé ; il restera à expédier puis à réceptionner comme tout transfert.</div></div>
        <div class="table-wrap" style="margin-top:12px"><table>
          <thead><tr><th>Article</th><th>Demandé</th><th>Disponible</th><th>À fournir</th></tr></thead>
          <tbody>${(r.items || []).map((it) => `<tr data-pid="${esc(it.productId)}">
            <td>${esc(it.name)}</td><td>${num(it.quantity)}</td><td>${num(it.sourceAvailable)}</td>
            <td><input class="input rp-qty" type="number" min="0" step="1" value="${quantities[it.productId]}" style="width:90px" /></td>
          </tr>`).join('')}</tbody>
        </table></div>
        <div class="field" style="margin-top:10px"><label>Message au demandeur (facultatif)</label>
          <input class="input" id="rp-approve-note" placeholder="Ex : disponible au dépôt dès demain" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="rp-approve-go">Approuver et créer le transfert</button>`,
    });
    m.overlay.querySelector('#rp-approve-go').addEventListener('click', async () => {
      const chosen = {};
      m.overlay.querySelectorAll('tr[data-pid]').forEach((tr) => {
        const q = Number(tr.querySelector('.rp-qty').value || 0);
        if (q > 0) chosen[tr.dataset.pid] = q;
      });
      if (!Object.keys(chosen).length) return m.setError('Indiquez au moins une quantité à fournir');
      try {
        const res = await api.post(`/api/replenishments/${r.id}/approve`, { quantities: chosen, note: m.overlay.querySelector('#rp-approve-note').value.trim() });
        m.close();
        toast(`Transfert ${res.transfer?.number || ''} créé en brouillon`, { type: 'success' });
        await load();
      } catch (err) { m.setError(err.message); }
    });
  }

  function openReject(r) {
    const m = openModal({
      title: `Refuser la demande ${r.number}`,
      narrow: true,
      body: `<div class="field"><label>Motif du refus (facultatif)</label>
        <input class="input" id="rp-reject-reason" placeholder="Ex : stock réservé, article non disponible…" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-danger" id="rp-reject-go">Refuser</button>`,
    });
    m.overlay.querySelector('#rp-reject-go').addEventListener('click', async () => {
      try {
        await api.post(`/api/replenishments/${r.id}/reject`, { reason: m.overlay.querySelector('#rp-reject-reason').value.trim() });
        m.close();
        toast('Demande refusée', { type: 'info' });
        await load();
      } catch (err) { m.setError(err.message); }
    });
  }

  async function cancelRequest(r) {
    const ok = await confirmDialog({
      title: `Annuler la demande ${r.number} ?`,
      message: 'La boutique fournisseuse ne sera plus sollicitée.', confirmLabel: 'Annuler la demande', danger: true,
    });
    if (!ok) return;
    try {
      await api.post(`/api/replenishments/${r.id}/cancel`, {});
      toast('Demande annulée', { type: 'info' });
      await load();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function openCreate(prefill = null) {
    if (stores.length < 2) return toast('Ajoutez une deuxième boutique pour demander un réassort', { type: 'warning' });
    let scopeProducts = [];
    try { scopeProducts = await api.get('/api/products'); } catch { scopeProducts = []; }
    scopeProducts = scopeProducts.filter((p) => p.kind !== 'service' && p.active !== false);
    if (!scopeProducts.length) return toast('Aucun produit dans votre boutique', { type: 'warning' });
    const currentStoreId = state.store || stores[0].id;
    const m = openModal({
      title: 'Nouvelle demande de réassort',
      wide: true,
      body: `
        <div class="form-grid">
          <div class="field"><label>Boutique qui fournit</label>
            <select class="select" id="rp-from">
              ${stores.filter((s) => s.id !== currentStoreId).map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}
            </select></div>
          <div class="field"><label>Priorité</label>
            <select class="select" id="rp-priority"><option value="normale">Normale</option><option value="urgente">Urgente</option></select></div>
        </div>
        <div class="field" style="margin-top:10px"><label>Note</label>
          <input class="input" id="rp-note" placeholder="Ex : rupture prévue pour le week-end" /></div>
        <div class="field" style="margin-top:10px"><label>Ajouter un article</label>
          <div class="row" style="gap:8px">
            <select class="select" id="rp-product" style="flex:1">
              ${scopeProducts.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} — stock ${num(p.stock)}${p.state === 'out' ? ' (rupture)' : p.state === 'low' ? ' (bas)' : ''}</option>`).join('')}
            </select>
            <input class="input" id="rp-qty" type="number" min="1" step="1" value="${prefill?.suggestedQty || 1}" style="width:90px" />
            <button class="btn" id="rp-add-line" type="button">Ajouter</button>
          </div>
        </div>
        <div class="table-wrap" style="margin-top:8px"><table>
          <thead><tr><th>Article</th><th>Qté demandée</th><th></th></tr></thead>
          <tbody id="rp-lines"><tr><td colspan="3" class="muted small">Aucun article ajouté.</td></tr></tbody>
        </table></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="rp-submit">Envoyer la demande</button>`,
    });
    const lines = new Map();
    if (prefill) lines.set(prefill.productId, { productId: prefill.productId, name: prefill.name, qty: prefill.suggestedQty || 1 });
    function paintLines() {
      const body = m.overlay.querySelector('#rp-lines');
      const arr = [...lines.values()];
      body.innerHTML = arr.length ? arr.map((l) => `<tr>
        <td>${esc(l.name)}</td><td>${num(l.qty)}</td>
        <td style="text-align:right"><button class="btn btn-ghost btn-sm" data-remove="${esc(l.productId)}">✕</button></td>
      </tr>`).join('') : '<tr><td colspan="3" class="muted small">Aucun article ajouté.</td></tr>';
      body.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => { lines.delete(b.dataset.remove); paintLines(); }));
    }
    paintLines();
    m.overlay.querySelector('#rp-add-line').addEventListener('click', () => {
      const p = scopeProducts.find((x) => x.id === m.overlay.querySelector('#rp-product').value);
      if (!p) return;
      const qty = Math.max(1, Number(m.overlay.querySelector('#rp-qty').value) || 1);
      const cur = lines.get(p.id);
      lines.set(p.id, { productId: p.id, name: p.name, qty: (cur?.qty || 0) + qty });
      paintLines();
    });
    m.overlay.querySelector('#rp-submit').addEventListener('click', async () => {
      if (!lines.size) return m.setError('Ajoutez au moins un article à demander');
      const btn = m.overlay.querySelector('#rp-submit');
      btn.disabled = true;
      try {
        await api.post('/api/replenishments', {
          fromStoreId: m.overlay.querySelector('#rp-from').value,
          toStoreId: currentStoreId,
          priority: m.overlay.querySelector('#rp-priority').value,
          note: m.overlay.querySelector('#rp-note').value.trim(),
          items: [...lines.values()].map((l) => ({ productId: l.productId, qty: l.qty })),
        });
        m.close();
        tab = 'requests';
        toast('Demande de réassort envoyée', { type: 'success' });
        await load();
      } catch (err) { m.setError(err.message); btn.disabled = false; }
    });
  }

  await load();
}
