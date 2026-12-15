/* Lots de marchandises & péremption : traçabilité des réceptions, alertes
   avant expiration et retrait tracé des lots périmés. */
import { api, state } from '../api.js';
import {
  icon, num, esc, toast, emptyState, openModal, confirmDialog, fmtDate, money,
} from '../ui.js';

const FILTERS = {
  all: { label: 'Tous les lots', ico: '📦' },
  active: { label: 'En stock', ico: '✅' },
  expiring: { label: 'Bientôt périmés', ico: '⏳' },
  expired: { label: 'Périmés', ico: '🚫' },
  disposed: { label: 'Retirés', ico: '🗑️' },
};

export async function renderLots(root, ctx) {
  let data = { lots: [], counts: {} };
  let filter = 'all';
  let search = '';
  let products = [];

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      const [lotsRes, prod] = await Promise.all([
        api.get(`/api/lots?limit=500&filter=${filter}`),
        api.get('/api/products').catch(() => []),
      ]);
      data = lotsRes;
      products = (prod || []).filter((p) => p.kind !== 'service' && p.active !== false);
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function filtered() {
    const q = search.trim().toLocaleLowerCase('fr');
    if (!q) return data.lots || [];
    return (data.lots || []).filter((l) => [l.productName, l.number, l.supplierName].join(' ').toLocaleLowerCase('fr').includes(q));
  }

  function paint() {
    const c = data.counts || {};
    const threshold = Number(state.settings.expiryAlertDays ?? 7);
    root.innerHTML = `
      <div class="stack">
        <div class="insight info"><span class="ii">⏳</span><div>
          <strong>Suivez les dates de péremption article par article.</strong>
          Un lot saisi à la réception d’un achat (ou créé ici) déclenche une alerte ${num(threshold)} jour(s) avant sa date limite.
          Un lot périmé peut être retiré du stock avec un motif : la sortie reste tracée dans l’historique.
        </div></div>

        <div class="stats-grid">
          <div class="stat"><div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">📦</div><div class="stat-label">Lots en stock</div>
            <div class="stat-value">${num(c.active || 0)}</div><div class="stat-hint">Sans date limite ou en cours</div></div>
          <div class="stat"><div class="stat-accent" style="background:var(--amber-500,#f59e0b)"></div>
            <div class="stat-icon">⏳</div><div class="stat-label">Bientôt périmés</div>
            <div class="stat-value" style="color:var(--amber-600)">${num(c.expiring || 0)}</div>
            <div class="stat-hint">Dans les ${num(threshold)} prochains jours</div></div>
          <div class="stat"><div class="stat-icon">🚫</div><div class="stat-label">Périmés</div>
            <div class="stat-value" style="color:${(c.expired || 0) ? 'var(--red-500)' : 'inherit'}">${num(c.expired || 0)}</div>
            <div class="stat-hint">À retirer du stock</div></div>
          <div class="stat"><div class="stat-icon">🗑️</div><div class="stat-label">Retirés</div>
            <div class="stat-value">${num(c.disposed || 0)}</div><div class="stat-hint">Historique conservé</div></div>
        </div>

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:9px">
            <div class="search-wrap" style="min-width:180px;flex:1">
              ${icon('search')}<input class="input" id="lot-search" placeholder="Produit, n° de lot, fournisseur…" value="${esc(search)}" />
            </div>
            <div class="spacer"></div>
            <button class="btn btn-primary btn-sm" id="lot-create">${icon('plus')} Nouveau lot</button>
          </div>
          <div class="row" style="gap:6px;padding:8px 14px;flex-wrap:wrap;overflow-x:auto">
            ${Object.entries(FILTERS).map(([k, f]) => `<button class="pill ${filter === k ? 'pill-success' : ''}" data-filter="${k}" style="cursor:pointer;border:0;padding:6px 11px">${f.ico} ${f.label}</button>`).join('')}
          </div>
          <div id="lot-list"></div>
        </div>
      </div>`;

    root.querySelector('#lot-search').addEventListener('input', (e) => { search = e.target.value; renderList(); });
    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; load(); }));
    root.querySelector('#lot-create').addEventListener('click', openCreate);
    renderList();
  }

  function renderList() {
    const box = root.querySelector('#lot-list');
    if (!box) return;
    const rows = filtered();
    if (!rows.length) {
      box.innerHTML = emptyState('⏳', 'Aucun lot trouvé', 'Créez un lot à la réception d’un achat ou depuis ce bouton pour suivre les dates de péremption.');
      return;
    }
    const cur = state.settings.currency || 'FCFA';
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr>
        <th>Lot</th><th>Produit</th><th class="num">Restant</th><th>Péremption</th><th class="hide-mobile">Fournisseur</th><th>Statut</th><th></th>
      </tr></thead>
      <tbody>${rows.map((l) => {
        const badge = l.status === 'disposed' ? '<span class="pill">🗑️ Retiré</span>'
          : l.status === 'expired' ? '<span class="pill pill-danger">🚫 Périmé</span>'
            : l.expiringSoon ? `<span class="pill pill-warning">⏳ J-${num(l.daysLeft)}</span>`
              : '<span class="pill pill-success">✅ Actif</span>';
        return `<tr data-id="${esc(l.id)}">
          <td><div class="strong small">${esc(l.number || '—')}</div>
            <div class="small muted">${fmtDate(l.receivedAt, false)}</div></td>
          <td class="small">${esc(l.productName || '')}</td>
          <td class="num">${num(l.remainingQty)} <span class="muted small">/ ${num(l.qty)}</span></td>
          <td class="small">${l.expiresAt ? `${esc(l.expiresAt)}<div class="muted">${l.daysLeft >= 0 ? `dans ${num(l.daysLeft)} j` : `depuis ${num(-l.daysLeft)} j`}</div>` : '<span class="muted">—</span>'}</td>
          <td class="small hide-mobile">${esc(l.supplierName || '—')}</td>
          <td>${badge}</td>
          <td style="text-align:right;white-space:nowrap">
            ${l.status !== 'disposed' && l.remainingQty > 0 && ['owner', 'magasinier'].includes(state.user.role)
    ? `<button class="btn btn-sm" data-dispose="${esc(l.id)}">Retirer</button>` : ''}
          </td>
        </tr>`;
      }).join('')}</tbody></table></div>
      <p class="small muted" style="padding:8px 14px">Les quantités des lots ne bloquent jamais la vente : elles servent au suivi et aux alertes. Coût moyen : ${esc(cur)}.</p>`;
    box.querySelectorAll('[data-dispose]').forEach((b) => b.addEventListener('click', () => {
      const lot = rows.find((l) => l.id === b.dataset.dispose);
      if (lot) openDispose(lot);
    }));
  }

  function openDispose(lot) {
    const m = openModal({
      title: `Retirer le lot ${lot.number || ''}`,
      narrow: true,
      body: `
        <div class="insight warning"><span class="ii">🗑️</span><div>
          Produit : <strong>${esc(lot.productName)}</strong><br/>
          Restant dans le lot : <strong>${num(lot.remainingQty)}</strong>${lot.expiresAt ? ` · péremption ${esc(lot.expiresAt)}` : ''}
        </div></div>
        <div class="field" style="margin-top:12px"><label>Quantité à retirer du stock</label>
          <input class="input" id="ld-qty" type="number" min="1" max="${lot.remainingQty}" step="any" value="${lot.remainingQty}" /></div>
        <div class="field"><label>Motif</label>
          <input class="input" id="ld-reason" value="${lot.status === 'expired' ? 'Lot périmé' : 'Retrait de lot'}" /></div>
        <div class="field"><label>Code du propriétaire (si vous n’êtes pas propriétaire)</label>
          <input class="input" id="ld-pin" inputmode="numeric" autocomplete="off" placeholder="Code PIN propriétaire" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-danger" id="ld-go">Retirer du stock</button>`,
    });
    m.overlay.querySelector('#ld-go').addEventListener('click', async () => {
      try {
        const payload = {
          qty: Number(m.overlay.querySelector('#ld-qty').value) || lot.remainingQty,
          reason: m.overlay.querySelector('#ld-reason').value.trim(),
        };
        const pin = m.overlay.querySelector('#ld-pin').value.trim();
        if (pin) payload.ownerPin = pin;
        await api.post(`/api/lots/${lot.id}/dispose`, payload);
        m.close();
        toast('Lot retiré du stock', { type: 'success' });
        await load();
      } catch (err) { m.setError(err.message); }
    });
  }

  function openCreate() {
    if (!products.length) return toast('Ajoutez d’abord un produit au catalogue', { type: 'warning' });
    const m = openModal({
      title: 'Nouveau lot',
      body: `
        <div class="insight info"><span class="ii">📦</span><div>Un lot ajoute la quantité indiquée au stock du produit (sauf si vous décochez) et suit sa date de péremption.</div></div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>Produit</label>
            <select class="select" id="lc-product">
              ${products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} — stock ${num(p.stock)}</option>`).join('')}
            </select></div>
          <div class="field"><label>Quantité</label><input class="input" id="lc-qty" type="number" min="0.0001" step="any" value="1" /></div>
          <div class="field"><label>Numéro de lot (facultatif)</label><input class="input" id="lc-number" placeholder="Ex : LOT-2026-01" /></div>
          <div class="field"><label>Date de péremption</label><input class="input" id="lc-exp" type="date" /></div>
          <div class="field"><label>Coût unitaire</label><input class="input" id="lc-cost" inputmode="decimal" placeholder="Coût actuel du produit" /></div>
          <div class="field"><label>Fournisseur</label><input class="input" id="lc-supplier" placeholder="Facultatif" /></div>
        </div>
        <label class="checkbox" style="margin-top:10px"><input type="checkbox" id="lc-addstock" checked /> Ajouter la quantité au stock</label>
        <div class="field" style="margin-top:10px"><label>Code du propriétaire (si vous n’êtes pas propriétaire)</label>
          <input class="input" id="lc-pin" inputmode="numeric" autocomplete="off" placeholder="Code PIN propriétaire" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="lc-go">Enregistrer le lot</button>`,
    });
    m.overlay.querySelector('#lc-go').addEventListener('click', async () => {
      const payload = {
        productId: m.overlay.querySelector('#lc-product').value,
        qty: Number(m.overlay.querySelector('#lc-qty').value) || 0,
        number: m.overlay.querySelector('#lc-number').value.trim(),
        expiresAt: m.overlay.querySelector('#lc-exp').value,
        supplierName: m.overlay.querySelector('#lc-supplier').value.trim(),
        addStock: m.overlay.querySelector('#lc-addstock').checked,
      };
      const cost = m.overlay.querySelector('#lc-cost').value.trim();
      if (cost !== '') payload.cost = Number(cost) || 0;
      const pin = m.overlay.querySelector('#lc-pin').value.trim();
      if (pin) payload.ownerPin = pin;
      try {
        await api.post('/api/lots', payload);
        m.close();
        toast('Lot enregistré', { type: 'success' });
        await load();
      } catch (err) { m.setError(err.message); }
    });
  }

  await load();
}
