import { api, state } from '../api.js';
import {
  icon, num, esc, toast, emptyState, openModal, confirmDialog,
  fmtDate, downloadText, toCSV,
} from '../ui.js';

const STATUS = {
  draft: { label: 'Brouillon', className: 'pill-info' },
  in_transit: { label: 'En transit', className: 'pill-warning' },
  completed: { label: 'Terminé', className: 'pill-success' },
  cancelled: { label: 'Annulé', className: 'pill' },
};

export async function renderTransfers(root, ctx) {
  let transfers = [];
  let statusFilter = 'all';
  let search = '';

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      const data = await api.get('/api/transfers?limit=500');
      transfers = data.transfers || [];
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function filtered() {
    const q = search.trim().toLocaleLowerCase('fr');
    return transfers.filter((transfer) => {
      if (statusFilter !== 'all' && transfer.status !== statusFilter) return false;
      if (!q) return true;
      const text = [transfer.number, transfer.sourceStoreName, transfer.destinationStoreName,
        transfer.note, ...(transfer.items || []).map((item) => `${item.name} ${item.sku || ''}`)]
        .join(' ').toLocaleLowerCase('fr');
      return text.includes(q);
    });
  }

  function paint() {
    const open = transfers.filter((t) => t.status === 'in_transit');
    const drafts = transfers.filter((t) => t.status === 'draft');
    const pendingUnits = open.reduce((sum, t) => sum + Number(t.totals?.remaining || 0), 0);
    const done = transfers.filter((t) => t.status === 'completed');
    const rows = filtered();
    const stores = state.stores || [];

    root.innerHTML = `
      <div class="stack">
        <div class="insight info"><span class="ii">🚚</span><div>
          <strong>Un transfert est suivi de bout en bout.</strong> Le stock quitte la boutique source à l’expédition,
          puis seule la quantité réellement reçue entre dans le stock de destination. Les quantités endommagées
          ou manquantes restent visibles dans l’historique.
        </div></div>

        ${stores.length < 2 ? `<div class="card card-pad">${emptyState('🏪', 'Ajoutez une deuxième boutique pour transférer du stock',
          'Les boutiques et dépôts se gèrent dans Paramètres → Mes boutiques. Une fois le deuxième point de vente créé, vous pourrez suivre chaque envoi ici.')}</div>` : ''}

        <div class="stats-grid">
          <div class="stat"><div class="stat-accent" style="background:var(--amber-500,#f59e0b)"></div>
            <div class="stat-icon">🚚</div><div class="stat-label">En transit</div>
            <div class="stat-value">${num(open.length)}</div><div class="stat-hint">${num(pendingUnits)} unité(s) à réceptionner</div>
          </div>
          <div class="stat"><div class="stat-icon">📝</div><div class="stat-label">Brouillons</div>
            <div class="stat-value">${num(drafts.length)}</div><div class="stat-hint">Aucun stock retiré avant l’expédition</div>
          </div>
          <div class="stat"><div class="stat-icon">✅</div><div class="stat-label">Terminés</div>
            <div class="stat-value">${num(done.length)}</div><div class="stat-hint">${num(done.reduce((sum, t) => sum + Number(t.totals?.missing || 0) + Number(t.totals?.damaged || 0), 0))} unité(s) d’écart historique</div>
          </div>
          <div class="stat"><div class="stat-icon">🏪</div><div class="stat-label">Boutiques</div>
            <div class="stat-value">${num(stores.length)}</div><div class="stat-hint">Gérées par votre compte propriétaire</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:9px">
            <div class="search-wrap" style="min-width:190px;flex:1">
              ${icon('search')}<input class="input" id="tr-search" placeholder="N° transfert, boutique, produit…" value="${esc(search)}" />
            </div>
            <select class="select" id="tr-status" style="width:auto">
              <option value="all" ${statusFilter === 'all' ? 'selected' : ''}>Tous les états</option>
              <option value="draft" ${statusFilter === 'draft' ? 'selected' : ''}>Brouillons</option>
              <option value="in_transit" ${statusFilter === 'in_transit' ? 'selected' : ''}>En transit</option>
              <option value="completed" ${statusFilter === 'completed' ? 'selected' : ''}>Terminés</option>
              <option value="cancelled" ${statusFilter === 'cancelled' ? 'selected' : ''}>Annulés</option>
            </select>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="tr-export">${icon('download')} Exporter CSV</button>
            <button class="btn btn-primary btn-sm" id="tr-create" ${stores.length < 2 ? 'disabled' : ''}>${icon('plus')} Nouveau transfert</button>
          </div>
          <div class="table-wrap" id="tr-table"></div>
        </div>
      </div>`;

    root.querySelector('#tr-search').addEventListener('input', (event) => {
      search = event.target.value;
      renderTable();
    });
    root.querySelector('#tr-status').addEventListener('change', (event) => {
      statusFilter = event.target.value;
      renderTable();
    });
    root.querySelector('#tr-create').addEventListener('click', openCreate);
    root.querySelector('#tr-export').addEventListener('click', exportCsv);
    renderTable();
  }

  function renderTable() {
    const table = root.querySelector('#tr-table');
    if (!table) return;
    const rows = filtered();
    if (!rows.length) {
      table.innerHTML = emptyState('🚚', 'Aucun transfert trouvé',
        transfers.length ? 'Changez le filtre ou la recherche.' : 'Créez un transfert pour équilibrer les stocks entre vos boutiques.');
      return;
    }
    table.innerHTML = `
      <table class="table">
        <thead><tr><th>Référence</th><th>Trajet</th><th class="hide-mobile">Produits</th><th>État</th><th class="hide-mobile">Mise à jour</th><th></th></tr></thead>
        <tbody>${rows.map((t) => {
    const badge = STATUS[t.status] || STATUS.draft;
    const lastAt = t.completedAt || t.dispatchedAt || t.createdAt;
    return `<tr data-transfer="${esc(t.id)}">
      <td><strong>${esc(t.number)}</strong><div class="small muted">${fmtDate(t.createdAt, false)}</div></td>
      <td class="small"><div>${esc(t.sourceStoreName)}</div><div class="muted">↓ ${esc(t.destinationStoreName)}</div></td>
      <td class="small hide-mobile">${num(t.items.length)} article(s)
        ${t.status === 'in_transit' ? `<div class="muted">${num(t.totals?.remaining || 0)} unité(s) attendue(s)</div>` : ''}
        ${Number(t.totals?.damaged || 0) + Number(t.totals?.missing || 0) > 0 ? `<div style="color:var(--red-500)">${num(Number(t.totals.damaged || 0) + Number(t.totals.missing || 0))} écart(s)</div>` : ''}
      </td>
      <td><span class="pill ${badge.className}">${badge.label}</span>
        ${t.status === 'in_transit' ? `<div class="small muted" style="margin-top:4px">${num(t.totals?.received || 0)} / ${num(t.totals?.sent || 0)} reçu(s)</div>` : ''}
      </td>
      <td class="small muted hide-mobile">${fmtDate(lastAt)}</td>
      <td style="text-align:right;white-space:nowrap">
        <button class="btn btn-ghost btn-sm" data-action="details" title="Détails">Détails</button>
        ${t.status === 'draft' ? `<button class="btn btn-primary btn-sm" data-action="dispatch">Expédier</button>` : ''}
        ${t.status === 'in_transit' ? `<button class="btn btn-primary btn-sm" data-action="receive">Réceptionner</button>` : ''}
      </td>
    </tr>`;
  }).join('')}</tbody>
      </table>`;

    table.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', async () => {
      const transfer = transfers.find((t) => t.id === button.closest('tr')?.dataset.transfer);
      if (!transfer) return;
      if (button.dataset.action === 'details') return showDetails(transfer);
      if (button.dataset.action === 'dispatch') return dispatch(transfer);
      if (button.dataset.action === 'receive') return openReceive(transfer);
    }));
  }

  async function openCreate() {
    const stores = state.stores || [];
    if (stores.length < 2) return toast('Créez d’abord une deuxième boutique', { type: 'warning' });
    let sourceId = stores.some((s) => s.id === state.store) ? state.store : stores[0].id;
    let destinationId = stores.find((s) => s.id !== sourceId)?.id || '';
    let products = [];
    const lines = [];
    const m = openModal({
      title: 'Préparer un transfert',
      wide: true,
      body: `
        <div class="insight info"><span class="ii">ℹ️</span><div>Le brouillon ne modifie pas le stock. Le départ est déduit uniquement quand vous cliquez sur <strong>Expédier</strong>.</div></div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>Boutique de départ *</label><select class="select" id="tr-source">
            ${stores.map((store) => `<option value="${esc(store.id)}" ${store.id === sourceId ? 'selected' : ''}>${esc(store.name)}</option>`).join('')}
          </select></div>
          <div class="field"><label>Boutique de destination *</label><select class="select" id="tr-destination">
            ${stores.map((store) => `<option value="${esc(store.id)}" ${store.id === destinationId ? 'selected' : ''}>${esc(store.name)}</option>`).join('')}
          </select></div>
        </div>
        <div class="field" style="margin-top:10px"><label>Ajouter un article de la boutique source</label>
          <div class="row" style="gap:7px;flex-wrap:nowrap;align-items:stretch">
            <select class="select" id="tr-product" style="flex:1;min-width:140px"><option value="">Chargement des articles…</option></select>
            <input class="input" type="number" id="tr-quantity" min="0.0001" step="any" inputmode="decimal" placeholder="Qté" style="max-width:110px" />
            <button type="button" class="btn btn-primary" id="tr-add-line">${icon('plus')} Ajouter</button>
          </div>
          <span class="help" id="tr-stock-help">Le stock disponible sera revalidé au moment de l’expédition.</span>
        </div>
        <div id="tr-lines" style="margin-top:10px"></div>
        <div class="field" style="margin-top:12px"><label>Note / consigne (facultatif)</label>
          <textarea class="textarea" id="tr-note" rows="2" maxlength="500" placeholder="Ex. camion du matin, cartons fragiles…"></textarea>
        </div>
        <div id="tr-error" aria-live="polite"></div>`,
      footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="tr-save">Créer le brouillon</button>',
    });

    const sourceSelect = m.overlay.querySelector('#tr-source');
    const destinationSelect = m.overlay.querySelector('#tr-destination');
    const productSelect = m.overlay.querySelector('#tr-product');
    const quantityInput = m.overlay.querySelector('#tr-quantity');
    const lineBox = m.overlay.querySelector('#tr-lines');
    const errorBox = m.overlay.querySelector('#tr-error');

    function setError(message = '') {
      errorBox.innerHTML = message ? `<div class="insight danger" style="margin-top:8px"><span class="ii">⚠️</span><div>${esc(message)}</div></div>` : '';
    }

    function renderLines() {
      if (!lines.length) {
        lineBox.innerHTML = emptyState('📦', 'Aucun article ajouté', 'Choisissez un produit et indiquez la quantité à déplacer.');
        return;
      }
      lineBox.innerHTML = `<div class="table-wrap"><table class="table">
        <thead><tr><th>Article</th><th class="r">Disponible</th><th class="r">À envoyer</th><th></th></tr></thead>
        <tbody>${lines.map((line, index) => `<tr>
          <td><strong class="small">${esc(line.name)}</strong><div class="small muted">${esc(line.sku || '')} · ${esc(line.unit || '')}</div></td>
          <td class="r">${num(line.available)}</td>
          <td class="r"><input type="number" min="0.0001" max="${line.available}" step="any" data-line-qty="${index}" value="${line.quantity}" class="input" style="width:100px;text-align:right" /></td>
          <td class="r"><button type="button" class="btn btn-ghost btn-sm" data-remove="${index}" title="Retirer">${icon('trash')}</button></td>
        </tr>`).join('')}</tbody></table></div>`;
      lineBox.querySelectorAll('[data-line-qty]').forEach((input) => input.addEventListener('change', () => {
        const line = lines[Number(input.dataset.lineQty)];
        const value = Number(input.value);
        if (!(value > 0) || value > line.available) {
          input.value = line.quantity;
          setError(`La quantité de « ${line.name} » doit être supérieure à 0 et ne pas dépasser ${num(line.available)}.`);
          return;
        }
        line.quantity = value;
        setError();
        renderLines();
      }));
      lineBox.querySelectorAll('[data-remove]').forEach((button) => button.addEventListener('click', () => {
        lines.splice(Number(button.dataset.remove), 1);
        renderLines();
      }));
    }

    async function loadProducts() {
      if (!sourceId || !destinationId || sourceId === destinationId) {
        products = [];
        productSelect.innerHTML = '<option value="">Choisissez deux boutiques différentes</option>';
        setError('Choisissez deux boutiques différentes.');
        renderLines();
        return;
      }
      productSelect.innerHTML = '<option value="">Chargement…</option>';
      setError();
      try {
        products = await api.get(`/api/products?store=${encodeURIComponent(sourceId)}`);
        products = products.filter((product) => product.active !== false);
        productSelect.innerHTML = products.length
          ? `<option value="">— Sélectionner un article —</option>${products.map((product) => `<option value="${esc(product.id)}" ${Number(product.stock) <= 0 ? 'disabled' : ''}>${esc(product.name)} · ${num(product.stock)} ${esc(product.unit || '')}${product.sku ? ` · ${esc(product.sku)}` : ''}</option>`).join('')}`
          : '<option value="">Aucun produit actif</option>';
        renderLines();
      } catch (err) {
        productSelect.innerHTML = '<option value="">Impossible de charger le stock</option>';
        setError(err.message);
      }
    }

    sourceSelect.addEventListener('change', async () => {
      sourceId = sourceSelect.value;
      if (sourceId === destinationId) {
        destinationId = stores.find((store) => store.id !== sourceId)?.id || '';
        destinationSelect.value = destinationId;
      }
      lines.length = 0;
      await loadProducts();
    });
    destinationSelect.addEventListener('change', async () => {
      const selected = destinationSelect.value;
      if (!selected || sourceId === selected) {
        setError('Choisissez une boutique de destination différente.');
        destinationSelect.value = destinationId;
        return;
      }
      destinationId = selected;
      lines.length = 0;
      await loadProducts();
    });
    productSelect.addEventListener('change', () => {
      const product = products.find((item) => item.id === productSelect.value);
      m.overlay.querySelector('#tr-stock-help').textContent = product
        ? `Disponible maintenant : ${num(product.stock)} ${product.unit || ''}. Revalidé à l’expédition.`
        : 'Le stock disponible sera revalidé au moment de l’expédition.';
    });

    m.overlay.querySelector('#tr-add-line').addEventListener('click', () => {
      const product = products.find((item) => item.id === productSelect.value);
      const quantity = Number(quantityInput.value);
      if (!product) return setError('Choisissez un article.');
      if (!(quantity > 0)) return setError('Indiquez une quantité supérieure à zéro.');
      const existing = lines.find((line) => line.productId === product.id);
      const nextQty = quantity + Number(existing?.quantity || 0);
      if (nextQty > Number(product.stock || 0)) {
        return setError(`Stock insuffisant pour « ${product.name} » : ${num(product.stock)} disponible(s).`);
      }
      if (existing) existing.quantity = nextQty;
      else lines.push({
        productId: product.id,
        name: product.name,
        sku: product.sku || '',
        unit: product.unit || 'pièce',
        quantity,
        available: Number(product.stock || 0),
      });
      quantityInput.value = '';
      setError();
      renderLines();
    });

    m.overlay.querySelector('#tr-save').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      if (!sourceId || !destinationId || sourceId === destinationId) return setError('Choisissez deux boutiques différentes.');
      if (!lines.length) return setError('Ajoutez au moins un article au transfert.');
      button.disabled = true;
      try {
        await api.post('/api/transfers', {
          sourceStoreId: sourceId,
          destinationStoreId: destinationId,
          items: lines.map((line) => ({ productId: line.productId, quantity: line.quantity })),
          note: m.overlay.querySelector('#tr-note').value,
        });
        m.close();
        await load();
        toast('Brouillon créé. Le stock n’a pas encore changé.', { type: 'success' });
      } catch (err) {
        setError(err.message);
      } finally {
        button.disabled = false;
      }
    });

    renderLines();
    await loadProducts();
  }

  async function dispatch(transfer) {
    const ok = await confirmDialog({
      title: `Expédier ${transfer.number} ?`,
      message: `Le stock sera retiré immédiatement de « ${transfer.sourceStoreName} » et apparaîtra comme en transit vers « ${transfer.destinationStoreName} ». L’expédition ne peut pas être annulée une fois confirmée.`,
      confirmLabel: 'Expédier le stock',
    });
    if (!ok) return;
    try {
      await api.post(`/api/transfers/${encodeURIComponent(transfer.id)}/dispatch`, {});
      await load();
      toast(`${transfer.number} expédié · stock source mis à jour`, { type: 'success' });
    } catch (err) {
      toast(err.message, { type: 'danger', title: 'Expédition impossible' });
    }
  }

  async function cancelDraft(transfer) {
    const ok = await confirmDialog({
      title: `Annuler le brouillon ${transfer.number} ?`,
      message: 'Aucun stock n’a été déplacé. Le brouillon restera dans l’historique avec son état « Annulé ».',
      confirmLabel: 'Annuler le brouillon',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.post(`/api/transfers/${encodeURIComponent(transfer.id)}/cancel`, {});
      await load();
      toast('Brouillon annulé', { type: 'info' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  function openReceive(transfer) {
    const pendingLines = transfer.items.filter((line) => Number(line.remainingQty || 0) > 0);
    const m = openModal({
      title: `Réception — ${transfer.number}`,
      wide: true,
      body: `
        <div class="insight info"><span class="ii">📦</span><div>
          Depuis <strong>${esc(transfer.sourceStoreName)}</strong> vers <strong>${esc(transfer.destinationStoreName)}</strong>.
          Indiquez les quantités réellement contrôlées. « Endommagé » et « Manquant » clôturent la quantité concernée sans l’ajouter au stock.
        </div></div>
        <div class="table-wrap" style="margin-top:12px"><table class="table">
          <thead><tr><th>Article</th><th class="r">Reste</th><th class="r">Reçu conforme</th><th class="r">Endommagé</th><th class="r">Manquant</th></tr></thead>
          <tbody>${pendingLines.map((line) => `<tr data-receive-line="${esc(line.id)}">
            <td><strong class="small">${esc(line.name)}</strong><div class="small muted">${esc(line.sku || '')} · ${esc(line.unit || '')}</div>
              <div class="small muted">Déjà reçu : ${num(line.receivedQty || 0)} · Écart : ${num(Number(line.damagedQty || 0) + Number(line.missingQty || 0))}</div>
            </td>
            <td class="r strong">${num(line.remainingQty)}</td>
            <td class="r"><input class="input" data-accepted="${esc(line.id)}" type="number" min="0" max="${line.remainingQty}" step="any" value="${line.remainingQty}" style="width:90px;text-align:right" /></td>
            <td class="r"><input class="input" data-damaged="${esc(line.id)}" type="number" min="0" max="${line.remainingQty}" step="any" value="0" style="width:82px;text-align:right" /></td>
            <td class="r"><input class="input" data-missing="${esc(line.id)}" type="number" min="0" max="${line.remainingQty}" step="any" value="0" style="width:82px;text-align:right" /></td>
          </tr>`).join('')}</tbody>
        </table></div>
        <div class="field" style="margin-top:12px"><label>Note de réception (facultatif)</label>
          <textarea class="textarea" id="tr-receive-note" rows="2" maxlength="400" placeholder="Ex. 2 cartons déchirés, scellé intact…"></textarea>
        </div>
        <div id="tr-receive-error" aria-live="polite"></div>`,
      footer: '<button class="btn" data-close>Fermer</button><button class="btn btn-primary" id="tr-receive-save">Valider la réception</button>',
    });
    const errorBox = m.overlay.querySelector('#tr-receive-error');
    const setError = (message = '') => {
      errorBox.innerHTML = message ? `<div class="insight danger" style="margin-top:8px"><span class="ii">⚠️</span><div>${esc(message)}</div></div>` : '';
    };
    m.overlay.querySelector('#tr-receive-save').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const items = pendingLines.map((line) => ({
        lineId: line.id,
        acceptedQty: Number(m.overlay.querySelector(`[data-accepted="${line.id}"]`)?.value || 0),
        damagedQty: Number(m.overlay.querySelector(`[data-damaged="${line.id}"]`)?.value || 0),
        missingQty: Number(m.overlay.querySelector(`[data-missing="${line.id}"]`)?.value || 0),
      }));
      if (!items.some((item) => item.acceptedQty + item.damagedQty + item.missingQty > 0)) {
        return setError('Saisissez au moins une quantité reçue ou un écart.');
      }
      for (const item of items) {
        const line = pendingLines.find((x) => x.id === item.lineId);
        if ([item.acceptedQty, item.damagedQty, item.missingQty].some((qty) => !Number.isFinite(qty) || qty < 0)) {
          return setError(`Quantité invalide pour « ${line.name} ».`);
        }
        if (item.acceptedQty + item.damagedQty + item.missingQty > Number(line.remainingQty)) {
          return setError(`La somme des quantités dépasse le reste de « ${line.name} » (${num(line.remainingQty)}).`);
        }
      }
      const loss = items.reduce((sum, item) => sum + item.damagedQty + item.missingQty, 0);
      if (loss > 0) {
        const confirmLoss = await confirmDialog({
          title: 'Confirmer les écarts de réception ?',
          message: `${num(loss)} unité(s) seront enregistrées comme endommagées ou manquantes et ne seront pas ajoutées au stock. Vérifiez votre comptage avant de continuer.`,
          confirmLabel: 'Confirmer les écarts',
          danger: true,
        });
        if (!confirmLoss) return;
      }
      button.disabled = true;
      try {
        const updated = await api.post(`/api/transfers/${encodeURIComponent(transfer.id)}/receive`, {
          items,
          note: m.overlay.querySelector('#tr-receive-note').value,
        });
        m.close();
        await load();
        toast(updated.status === 'completed' ? 'Transfert entièrement réceptionné' : 'Réception enregistrée · le solde reste en transit', {
          type: updated.totals.damaged + updated.totals.missing > 0 ? 'warning' : 'success',
        });
      } catch (err) {
        setError(err.message);
      } finally {
        button.disabled = false;
      }
    });
  }

  function showDetails(transfer) {
    const badge = STATUS[transfer.status] || STATUS.draft;
    const m = openModal({
      title: `Transfert ${transfer.number}`,
      wide: true,
      body: `
        <div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap">
          <span class="pill ${badge.className}">${badge.label}</span>
          <span class="pill">${esc(transfer.sourceStoreName)} → ${esc(transfer.destinationStoreName)}</span>
          <span class="pill">Créé le ${fmtDate(transfer.createdAt)}</span>
          <span class="pill">Par ${esc(transfer.createdBy || '—')}</span>
        </div>
        ${transfer.note ? `<div class="insight info" style="margin-bottom:12px"><span class="ii">📝</span><div>${esc(transfer.note)}</div></div>` : ''}
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Article</th><th class="r">Prévu</th><th class="r">Expédié</th><th class="r">Reçu conforme</th><th class="r">Endommagé</th><th class="r">Manquant</th><th class="r">En transit</th></tr></thead>
          <tbody>${transfer.items.map((line) => `<tr>
            <td><strong class="small">${esc(line.name)}</strong><div class="small muted">${esc(line.sku || '')} · ${esc(line.unit || '')}</div></td>
            <td class="r">${num(line.quantity)}</td><td class="r">${num(line.sentQty || 0)}</td>
            <td class="r">${num(line.receivedQty || 0)}</td><td class="r">${num(line.damagedQty || 0)}</td>
            <td class="r">${num(line.missingQty || 0)}</td><td class="r strong">${num(line.remainingQty || 0)}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        ${transfer.dispatchedAt ? `<p class="small muted" style="margin-top:10px">Expédié le ${fmtDate(transfer.dispatchedAt)} par ${esc(transfer.dispatchedBy || '—')}</p>` : ''}
        ${transfer.completedAt ? `<p class="small muted">Terminé le ${fmtDate(transfer.completedAt)} par ${esc(transfer.completedBy || '—')}</p>` : ''}
        ${transfer.receipts?.length ? `<div class="card" style="margin-top:14px"><div class="card-head"><h3>${icon('clock')} Historique des réceptions</h3></div>
          <div class="card-pad stack" style="gap:8px">${transfer.receipts.map((receipt) => `<div class="insight ${receipt.items.some((item) => item.damagedQty || item.missingQty) ? 'warning' : 'success'}">
            <span class="ii">📦</span><div><strong>${fmtDate(receipt.at)} · ${esc(receipt.by)}</strong>
              <div>${receipt.items.map((item) => `${num(item.acceptedQty)} ${esc(item.productName)} reçu(s)${item.damagedQty ? `, ${num(item.damagedQty)} endommagé(s)` : ''}${item.missingQty ? `, ${num(item.missingQty)} manquant(s)` : ''}`).join(' · ')}</div>
              ${receipt.note ? `<div class="small">${esc(receipt.note)}</div>` : ''}</div>
          </div>`).join('')}</div></div>` : ''}`,
      footer: `${transfer.status === 'draft' ? '<button class="btn btn-danger btn-sm" id="tr-details-cancel">Annuler brouillon</button>' : ''}
        <span class="spacer"></span><button class="btn" data-close>Fermer</button>
        ${transfer.status === 'draft' ? '<button class="btn btn-primary" id="tr-details-dispatch">Expédier</button>' : ''}
        ${transfer.status === 'in_transit' ? '<button class="btn btn-primary" id="tr-details-receive">Réceptionner</button>' : ''}`,
    });
    m.overlay.querySelector('#tr-details-cancel')?.addEventListener('click', async () => {
      m.close(); await cancelDraft(transfer);
    });
    m.overlay.querySelector('#tr-details-dispatch')?.addEventListener('click', async () => {
      m.close(); await dispatch(transfer);
    });
    m.overlay.querySelector('#tr-details-receive')?.addEventListener('click', () => {
      m.close(); openReceive(transfer);
    });
  }

  function exportCsv() {
    const rows = [['Référence', 'État', 'Boutique source', 'Boutique destination', 'Créé le', 'Expédié le',
      'Produit', 'SKU', 'Unité', 'Prévu', 'Expédié', 'Reçu conforme', 'Endommagé', 'Manquant', 'En transit', 'Note']];
    for (const transfer of filtered()) {
      for (const line of transfer.items) {
        rows.push([
          transfer.number, STATUS[transfer.status]?.label || transfer.status,
          transfer.sourceStoreName, transfer.destinationStoreName, transfer.createdAt,
          transfer.dispatchedAt || '', line.name, line.sku || '', line.unit || '', line.quantity,
          line.sentQty || 0, line.receivedQty || 0, line.damagedQty || 0, line.missingQty || 0,
          line.remainingQty || 0, transfer.note || '',
        ]);
      }
    }
    downloadText(`transferts-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${toCSV(rows)}`, 'text/csv;charset=utf-8');
    toast('Export CSV des transferts téléchargé', { type: 'success' });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
