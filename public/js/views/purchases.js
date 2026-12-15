import { api, state, loadProducts, loadSuppliers } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState, fmtDate,
  withOwnerPin,
} from '../ui.js';

export async function renderPurchases(root, ctx) {
  const canManage = state.user.role === 'owner' || state.user.role === 'magasinier';
  let purchases = [];
  let products = [];
  let suppliers = [];
  let tab = 'purchases';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  try {
    [purchases, products, suppliers] = await Promise.all([
      api.get('/api/purchases'),
      loadProducts(),
      state.suppliers.length ? Promise.resolve(state.suppliers) : loadSuppliers(),
    ]);
    if (!state.categories.length) {
      try { state.categories = await api.get('/api/categories'); } catch { /* facultatif */ }
    }
  } catch (err) {
    root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    return;
  }

  const unpaid = purchases.reduce((s, p) => s + Math.max(0, Number(p.total) - Number(p.paid || 0)), 0);
  const monthTotal = purchases
    .filter((p) => new Date(p.createdAt) >= new Date(new Date().getFullYear(), new Date().getMonth(), 1))
    .reduce((s, p) => s + Number(p.total || 0), 0);

  root.innerHTML = `
    <div class="stack">
      <div class="stats-grid">
        <div class="stat">
          <div class="stat-icon">🚚</div>
          <div class="stat-label">Achats ce mois</div>
          <div class="stat-value sm">${money(monthTotal)}</div>
          <div class="stat-hint">${purchases.filter((p) => new Date(p.createdAt) >= new Date(new Date().getFullYear(), new Date().getMonth(), 1)).length} réception(s)</div>
        </div>
        <div class="stat">
          <div class="stat-icon">🧾</div>
          <div class="stat-label">Reste à payer fournisseurs</div>
          <div class="stat-value sm" style="color:${unpaid ? 'var(--amber-600)' : 'inherit'}">${money(unpaid)}</div>
          <div class="stat-hint">Dettes auprès des grossistes</div>
        </div>
        <div class="stat">
          <div class="stat-icon">📦</div>
          <div class="stat-label">Produits au catalogue</div>
          <div class="stat-value">${num(products.filter((p) => p.active !== false).length)}</div>
          <div class="stat-hint">${suppliers.length} fournisseur(s)</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head" style="flex-wrap:wrap;gap:9px">
          <div class="segmented">
            <button data-tab="purchases" class="${tab === 'purchases' ? 'active' : ''}">Réceptions</button>
            <button data-tab="suppliers" class="${tab === 'suppliers' ? 'active' : ''}">Fournisseurs</button>
          </div>
          <div class="spacer"></div>
          ${canManage ? `<button class="btn btn-primary btn-sm" id="new-btn">${icon('plus')} Nouvelle réception</button>` : ''}
        </div>
        <div id="tab-body"></div>
      </div>
    </div>`;

  root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
    renderTab();
  }));
  root.querySelector('#new-btn')?.addEventListener('click', () => {
    if (tab === 'suppliers') openSupplierForm();
    else openPurchaseForm();
  });

  function renderTab() {
    const body = root.querySelector('#tab-body');
    if (tab === 'purchases') {
      if (!purchases.length) {
        body.innerHTML = emptyState('🚚', 'Aucune réception', 'Enregistrez une livraison de marchandises pour augmenter le stock.');
        return;
      }
      body.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead><tr><th>N°</th><th>Date</th><th class="hide-mobile">Fournisseur</th>
              <th class="hide-mobile">Articles</th><th class="num">Total</th><th>Paiement</th></tr></thead>
            <tbody>
              ${purchases.map((p) => `<tr data-pid="${esc(p.id)}" style="cursor:pointer">
                <td class="strong small">${esc(p.number)}</td>
                <td class="small muted">${fmtDate(p.createdAt, false)}</td>
                <td class="small hide-mobile">${esc(p.supplierName || '—')}</td>
                <td class="small soft hide-mobile truncate" style="max-width:200px">${esc(p.items.map((i) => `${i.qty}× ${i.name}`).join(', '))}</td>
                <td class="num strong">${money(p.total)}</td>
                <td>${Number(p.paid) >= Number(p.total)
    ? '<span class="pill pill-success">Payé</span>'
    : `<span class="pill pill-warning">Reste ${money(Number(p.total) - Number(p.paid))}</span>`}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
      return;
    }
    if (!suppliers.length) {
      body.innerHTML = emptyState('🏭', 'Aucun fournisseur', 'Ajoutez vos grossistes pour suivre les livraisons.');
      return;
    }
    body.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Fournisseur</th><th>Téléphone</th><th>Note</th><th></th></tr></thead>
      <tbody>${suppliers.map((s) => `<tr>
        <td class="strong small">${esc(s.name)}</td>
        <td class="small soft">${esc(s.phone || '—')}</td>
        <td class="small muted">${esc(s.note || '')}</td>
        <td style="text-align:right">${canManage ? `<button class="btn btn-ghost btn-sm" data-del-sup="${esc(s.id)}">${icon('trash')}</button>` : ''}</td>
      </tr>`).join('')}</tbody></table></div>`;
    body.querySelectorAll('[data-del-sup]').forEach((b) => b.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Supprimer ce fournisseur ?', message: 'Les achats déjà enregistrés sont conservés.',
        confirmLabel: 'Supprimer', danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/suppliers/${b.dataset.delSup}`);
        suppliers = await loadSuppliers();
        renderTab();
        toast('Fournisseur supprimé', { type: 'info' });
      } catch (err) { toast(err.message, { type: 'danger' }); }
    }));
  }

  function openSupplierForm() {
    const m = openModal({
      title: 'Nouveau fournisseur',
      narrow: true,
      body: `
        <div class="field"><label>Nom *</label><input class="input" id="sf-name" placeholder="Ex : Grossiste Adjamé" /></div>
        <div class="field"><label>Téléphone</label><input class="input" id="sf-phone" placeholder="+225 …" /></div>
        <div class="field"><label>Note</label><input class="input" id="sf-note" placeholder="Jour de livraison, conditions…" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="sf-save">Créer</button>`,
    });
    m.overlay.querySelector('#sf-save').addEventListener('click', async () => {
      const name = m.overlay.querySelector('#sf-name').value.trim();
      if (!name) return m.setError('Le nom est obligatoire');
      try {
        await api.post('/api/suppliers', {
          name,
          phone: m.overlay.querySelector('#sf-phone').value,
          note: m.overlay.querySelector('#sf-note').value,
        });
        m.close();
        suppliers = await loadSuppliers();
        tab = 'suppliers';
        renderTab();
        toast('Fournisseur créé', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  function openPurchaseForm() {
    const lines = [];
    const m = openModal({
      title: 'Nouvelle réception de marchandises',
      wide: true,
      body: `
        <div class="form-grid">
          <div class="field">
            <label>Fournisseur</label>
            <select class="select" id="pu-supplier">
              <option value="">— Aucun —</option>
              ${suppliers.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Montant payé</label>
            <input class="input" id="pu-paid" inputmode="numeric" placeholder="Laisser vide = payé en totalité" />
          </div>
        </div>
        <div class="field">
          <label>Ajouter un produit</label>
          <div class="row" id="pu-pick" style="gap:6px">
            <select class="select" id="pu-product" style="flex:1">
              <option value="">— Choisir un produit —</option>
              ${products.filter((p) => p.active !== false).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (stock ${p.stock})</option>`).join('')}
            </select>
            <input class="input" id="pu-qty" inputmode="numeric" placeholder="Qté" style="width:80px" />
            <input class="input" id="pu-cost" inputmode="numeric" placeholder="Prix achat" style="width:110px" />
            <button class="btn btn-primary" id="pu-add">${icon('plus')}</button>
          </div>
          <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">
            <input class="input" id="pu-lot" placeholder="N° de lot (facultatif)" style="flex:1;min-width:130px" />
            <input class="input" id="pu-exp" type="date" title="Date de péremption" style="width:160px" />
            <span class="small muted" style="align-self:center">Date limite de consommation du lot (facultative)</span>
          </div>
          <button class="btn btn-ghost btn-sm" id="pu-newprod" type="button" style="margin-top:8px;padding-left:0">
            ➕ Mon fournisseur m’a livré un produit qui n’est pas dans la liste
          </button>
        </div>
        <div id="pu-newprod-zone" hidden>
          <div class="insight info" style="margin-bottom:10px"><span class="ii">🆕</span>
            <div>Produit absent du catalogue ? Déclarez-le ici : il sera créé <strong>et</strong> ajouté à cette réception.</div></div>
          <div class="form-grid">
            <div class="field"><label>Nom du produit *</label>
              <input class="input" id="pu-new-name" placeholder="Ex. Lait en poudre 400 g" /></div>
            <div class="field"><label>Quantité reçue *</label>
              <input class="input" id="pu-new-qty" inputmode="numeric" placeholder="12" /></div>
            <div class="field"><label>Prix d’achat unitaire</label>
              <input class="input" id="pu-new-cost" inputmode="numeric" placeholder="900" /></div>
            <div class="field"><label>Prix de vente *</label>
              <input class="input" id="pu-new-price" inputmode="numeric" placeholder="1 200" /></div>
            <div class="field"><label>Catégorie</label>
              <select class="select" id="pu-new-cat">
                <option value="">— Aucune —</option>
                ${(state.categories || []).map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
              </select></div>
            <div class="field" style="align-self:end"><label>&nbsp;</label>
              <button class="btn btn-primary btn-block" id="pu-create" type="button">Ajouter à la réception</button></div>
          </div>
          <div id="pu-msg"></div>
        </div>
        <div id="pu-lines" style="margin-top:10px"></div>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="pu-save">Enregistrer la réception</button>`,
    });

    const renderLines = () => {
      const box = m.overlay.querySelector('#pu-lines');
      if (!lines.length) {
        box.innerHTML = '<div class="insight info"><span class="ii">📦</span><div>Aucune ligne. Choisissez un produit, une quantité et un prix d\'achat.</div></div>';
        return;
      }
      const total = lines.reduce((s, l) => s + l.qty * l.unitCost, 0);
      box.innerHTML = `
        <table>
          <thead><tr><th>Produit</th><th class="num">Qté</th><th class="num">Prix achat</th><th class="num">Total</th><th></th></tr></thead>
          <tbody>${lines.map((l, i) => `<tr>
            <td class="small">${esc(l.name)}${l.lotNumber || l.expiresAt ? `<div class="muted" style="font-size:.7rem">Lot ${esc(l.lotNumber || '—')}${l.expiresAt ? ` · DLUO ${esc(l.expiresAt)}` : ''}</div>` : ''}</td>
            <td class="num">${l.qty}</td>
            <td class="num muted">${money(l.unitCost)}</td>
            <td class="num strong">${money(l.qty * l.unitCost)}</td>
            <td style="text-align:right"><button class="btn btn-ghost btn-sm" data-rm="${i}">${icon('x')}</button></td>
          </tr>`).join('')}</tbody>
        </table>
        <div class="total-line big" style="margin-top:8px"><span>Total achat</span><span>${money(total)}</span></div>`;
      box.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
        lines.splice(Number(b.dataset.rm), 1);
        renderLines();
      }));
    };
    renderLines();

    /* Marchandise déjà livrée mais pas encore saisie : on peut la déclarer ici.
       (« Mon fournisseur m'a livré un produit qui n'est pas dans la liste ») */
    const newProdBox = m.overlay.querySelector('#pu-newprod');
    const productPicker = m.overlay.querySelector('#pu-pick');
    newProdBox?.addEventListener('click', () => {
      const opening = newProdBox.dataset.on !== '1';
      newProdBox.dataset.on = opening ? '1' : '0';
      productPicker.hidden = opening;
      m.overlay.querySelector('#pu-newprod-zone').hidden = !opening;
      if (opening) m.overlay.querySelector('#pu-new-name')?.focus();
      m.overlay.querySelector('#pu-newprod').textContent = opening ? '↩️ Revenir à un produit existant' : '➕ Mon fournisseur m’a livré un produit qui n’est pas dans la liste';
    });
    m.overlay.querySelector('#pu-create')?.addEventListener('click', async () => {
      const name = m.overlay.querySelector('#pu-new-name').value.trim();
      const qty = Number(m.overlay.querySelector('#pu-new-qty').value);
      const cost = Number(m.overlay.querySelector('#pu-new-cost').value);
      const price = Number(m.overlay.querySelector('#pu-new-price').value);
      if (!name) return m.setError('Indiquez le nom du produit livré');
      if (!(qty > 0)) return m.setError('Indiquez la quantité reçue');
      if (!(price > 0)) return m.setError('Indiquez le prix de vente (pour la caisse)');
      const twin = products.find((p) => p.active !== false
        && p.name.trim().toLowerCase() === name.toLowerCase());
      if (twin) {
        return m.setError(`« ${twin.name} » existe déjà (stock ${twin.stock}) : choisissez-le dans la liste des produits.`);
      }
      const btn = m.overlay.querySelector('#pu-create');
      btn.disabled = true;
      try {
        const created = await withOwnerPin((pin) => api.post('/api/products', {
          ownerPin: pin,
          name, stock: 0, cost: cost > 0 ? cost : 0, price,
          categoryId: m.overlay.querySelector('#pu-new-cat').value || '',
        }), { action: 'product_create' });
        products = await loadProducts();
        lines.push({ productId: created.id, name: created.name, qty, unitCost: cost > 0 ? cost : 0 });
        m.overlay.querySelector('#pu-new-name').value = '';
        m.overlay.querySelector('#pu-new-qty').value = '';
        m.overlay.querySelector('#pu-new-cost').value = '';
        m.overlay.querySelector('#pu-new-price').value = '';
        m.overlay.querySelector('#pu-msg').innerHTML = `<div class="insight success" style="margin-top:8px"><span class="ii">✅</span><div>« ${esc(name)} » ajouté et mis dans la réception. Il sera créé dans le stock à l'enregistrement.</div></div>`;
        renderLines();
      } catch (err) {
        m.setError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    const prodSel = m.overlay.querySelector('#pu-product');
    prodSel.addEventListener('change', () => {
      const p = products.find((x) => x.id === prodSel.value);
      if (p) m.overlay.querySelector('#pu-cost').value = p.cost || '';
    });
    m.overlay.querySelector('#pu-add').addEventListener('click', () => {
      const p = products.find((x) => x.id === prodSel.value);
      const qty = Number(m.overlay.querySelector('#pu-qty').value);
      const cost = Number(m.overlay.querySelector('#pu-cost').value);
      if (!p) return m.setError('Choisissez un produit');
      if (!(qty > 0)) return m.setError('Quantité invalide');
      const lotNumber = m.overlay.querySelector('#pu-lot').value.trim();
      const expiresAt = m.overlay.querySelector('#pu-exp').value;
      lines.push({ productId: p.id, name: p.name, qty, unitCost: cost >= 0 ? cost : 0, ...(lotNumber ? { lotNumber } : {}), ...(expiresAt ? { expiresAt } : {}) });
      m.overlay.querySelector('#pu-qty').value = '';
      m.overlay.querySelector('#pu-lot').value = '';
      m.overlay.querySelector('#pu-exp').value = '';
      renderLines();
    });

    m.overlay.querySelector('#pu-save').addEventListener('click', async () => {
      if (!lines.length) return m.setError('Ajoutez au moins un produit');
      const paidRaw = m.overlay.querySelector('#pu-paid').value;
      try {
        await withOwnerPin((pin) => api.post('/api/purchases', {
          ownerPin: pin,
          supplierId: m.overlay.querySelector('#pu-supplier').value,
          items: lines,
          paid: paidRaw === '' ? undefined : Number(paidRaw),
        }), { action: 'stock_adjust' });
        m.close();
        purchases = await api.get('/api/purchases');
        products = await loadProducts();
        renderTab();
        toast('Réception enregistrée, stock mis à jour', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  renderTab();
}
