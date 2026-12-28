import { api, state, loadProducts, loadSuppliers } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState, fmtDate,
  withOwnerPin,
} from '../ui.js';
import { recognizeInvoiceImage, normalizeArticleName, findProductByName } from '../invoice-ocr.js';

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
    let puMode = 'manual';
    let captureFile = null;
    let captureUrl = '';
    let captureData = null;
    let captureItems = [];
    let captureBusy = false;
    let capturePhone = '';
    let captureSupplierId = '';
    const createdProductsByKey = new Map();
    const recognizeCapture = ctx?.recognizeInvoice || recognizeInvoiceImage;
    const m = openModal({
      title: 'Nouvelle réception de marchandises',
      wide: true,
      onClose: () => { if (captureUrl && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(captureUrl); },
      body: `
        <div class="segmented" style="margin-bottom:14px">
          <button type="button" data-pu-mode="manual" class="active">✍️ Saisie manuelle</button>
          <button type="button" data-pu-mode="capture">📷 Capture de la facture fournisseur</button>
        </div>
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
        <div id="pu-manual">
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
        </div><!-- /#pu-manual -->
        <div id="pu-capture" hidden></div>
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

        const captureBox = m.overlay.querySelector('#pu-capture');
    const manualBox = m.overlay.querySelector('#pu-manual');
    const saveBtn = m.overlay.querySelector('#pu-save');
    const modeBtns = [...m.overlay.querySelectorAll('[data-pu-mode]')];
    const linesBox = m.overlay.querySelector('#pu-lines');

    function captureStatus(kind, text) {
      const box = m.overlay.querySelector('#pu-capture-status');
      if (!box) return;
      box.innerHTML = `<div class="insight ${kind || 'info'}" style="margin-bottom:10px"><span class="ii">${kind === 'success' ? '✅' : kind === 'warn' ? '⚠️' : '🔎'}</span><div>${text}</div></div>`;
    }

    function renderCaptureItems() {
      const wrap = m.overlay.querySelector('#pu-capture-items');
      const totalBox = m.overlay.querySelector('#pu-capture-total');
      if (!wrap) return;
      if (!captureItems.length) {
        wrap.innerHTML = '<div class="insight info"><span class="ii">📷</span><div>Prenez la facture du fournisseur en photo (ou choisissez une image) : les articles, quantités et prix d’achat seront lus automatiquement.</div></div>';
        totalBox && (totalBox.innerHTML = '');
        return;
      }
      const total = captureItems.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unitCost || 0), 0);
      wrap.innerHTML = `
        <div class="table-wrap">
        <table>
          <thead><tr><th>Article lu</th><th>Produit du stock</th><th class="num">Qté</th><th class="num">Prix achat</th><th class="num">Total</th><th></th><th></th></tr></thead>
          <tbody>${captureItems.map((item, idx) => {
            const matched = item.matchedId ? products.find((p) => p.id === item.matchedId) : null;
            return `<tr>
            <td><input class="input" data-ci-name="${idx}" value="${esc(item.name)}" placeholder="Désignation" /></td>
            <td>
              <select class="select" data-ci-prod="${idx}">
                <option value="">— Nouveau produit —</option>
                ${products.filter((p) => p.active !== false).map((p) => `<option value="${esc(p.id)}" ${p.id === item.matchedId ? 'selected' : ''}>${esc(p.name)} (stock ${p.stock})</option>`).join('')}
              </select>
              ${matched ? `<div class="muted" style="font-size:.72rem;margin-top:3px">Stock avant réception : ${matched.stock}</div>` : `<div class="muted" style="font-size:.72rem;margin-top:3px">Il sera créé au catalogue avec ce prix de vente.</div>`}
            </td>
            <td class="num"><input class="input" data-ci-qty="${idx}" inputmode="numeric" value="${esc(String(item.qty ?? ''))}" style="width:70px;text-align:right" /></td>
            <td class="num"><input class="input" data-ci-cost="${idx}" inputmode="numeric" value="${esc(String(item.unitCost ?? ''))}" style="width:100px;text-align:right" /></td>
            <td class="num strong" data-ci-total="${idx}">${money((Number(item.qty) || 0) * (Number(item.unitCost) || 0))}</td>
            <td><button class="btn btn-ghost btn-sm" data-ci-match="${idx}" title="Rechercher dans le stock">🔎</button></td>
            <td style="text-align:right"><button class="btn btn-ghost btn-sm" data-ci-rm="${idx}">${icon('x')}</button></td>
          </tr>`;
          }).join('')}</tbody>
        </table>
        </div>
        ${captureItems.some((i) => !i.matchedId) ? `<div class="field" style="margin-top:10px">
          <label>Prix de vente des nouveaux produits</label>
          <input class="input" id="pu-capture-newprice" inputmode="numeric" placeholder="Ex. 1 200 — appliqué aux articles sans produit existant" />
        </div>` : ''}`;
      totalBox && (totalBox.innerHTML = `<div class="total-line big" style="margin-top:8px"><span>Total lu sur la facture</span><span>${money(total)}</span></div>`);
      wrap.querySelectorAll('[data-ci-name]').forEach((input) => input.addEventListener('change', () => {
        const idx = Number(input.dataset.ciName);
        captureItems[idx].name = input.value;
      }));
      wrap.querySelectorAll('[data-ci-prod]').forEach((sel) => sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.ciProd);
        captureItems[idx].matchedId = sel.value;
        renderCaptureItems();
      }));
      const refreshCaptureTotals = () => {
        captureItems.forEach((item, idx) => {
          const cell = wrap.querySelector(`[data-ci-total="${idx}"]`);
          if (cell) cell.textContent = money((Number(item.qty) || 0) * (Number(item.unitCost) || 0));
        });
        if (totalBox) totalBox.innerHTML = `<div class="total-line big" style="margin-top:8px"><span>Total lu sur la facture</span><span>${money(captureItems.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unitCost || 0), 0))}</span></div>`;
      };
      wrap.querySelectorAll('[data-ci-qty]').forEach((input) => input.addEventListener('input', () => {
        const idx = Number(input.dataset.ciQty);
        captureItems[idx].qty = Number(input.value);
        refreshCaptureTotals();
      }));
      wrap.querySelectorAll('[data-ci-cost]').forEach((input) => input.addEventListener('input', () => {
        const idx = Number(input.dataset.ciCost);
        captureItems[idx].unitCost = Number(input.value);
        refreshCaptureTotals();
      }));
      wrap.querySelectorAll('[data-ci-match]').forEach((btn) => btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.ciMatch);
        const item = captureItems[idx];
        const found = findProductByName(item.name, products);
        if (found) {
          item.matchedId = found.product.id;
          renderCaptureItems();
          toast(`« ${found.product.name} » trouvé dans le stock`, { type: 'success' });
        } else {
          toast('Aucun produit correspondant dans le catalogue', { type: 'error' });
        }
      }));
      wrap.querySelectorAll('[data-ci-rm]').forEach((btn) => btn.addEventListener('click', () => {
        captureItems.splice(Number(btn.dataset.ciRm), 1);
        renderCaptureItems();
      }));
      const newPrice = m.overlay.querySelector('#pu-capture-newprice');
      if (newPrice) {
        newPrice.value = captureItems._newPrice ?? '';
        newPrice.addEventListener('input', () => { captureItems._newPrice = newPrice.value; });
      }
    }

    function renderCapture() {
      if (puMode !== 'capture') { captureBox.hidden = true; return; }
      captureBox.hidden = false;
      const supplierOptions = suppliers.map((s) => `<option value="${esc(s.id)}" ${s.id === captureSupplierId ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
      const hasMeta = captureData && (captureData.supplierName || captureData.number || captureData.date);
      captureBox.innerHTML = `
        <div class="insight info" style="margin-bottom:12px"><span class="ii">📷</span>
          <div>Photographiez la facture du fournisseur qui accompagne la livraison : les articles entrent dans le stock sans ressaisie. Vérifiez simplement le rattachement de chaque article.</div></div>
        <input type="file" id="pu-capture-file" accept="image/*,.pdf" capture="environment" hidden />
        <label class="upload-card" id="pu-capture-drop" style="display:block;margin-bottom:12px">
          ${captureUrl ? `<img src="${captureUrl}" alt="Facture fournisseur" style="width:100%;max-height:240px;object-fit:cover;border-radius:10px" />` : `<div style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:22px 10px">
            <span style="font-size:2.2rem">🧾</span>
            <strong>Toucher pour photographier la facture fournisseur</strong>
            <span class="muted small">ou choisir une image / un PDF dans l'appareil</span></div>`}
        </label>
        <div id="pu-capture-status"></div>
        ${!captureData && !captureBusy ? `<button class="btn btn-primary btn-block" id="pu-capture-run" ${captureFile ? '' : 'disabled'}>🔎 Lire la facture</button>` : ''}
        ${captureBusy ? `<button class="btn btn-block" disabled>🔎 Lecture en cours…</button>` : ''}
        ${hasMeta ? `<div class="form-grid" style="margin-top:12px">
          <div class="field"><label>Fournisseur lu sur la facture</label>
            <input class="input" id="pu-capture-suppliername" value="${esc(captureData.supplierName || '')}" placeholder="Nom du fournisseur" /></div>
          <div class="field"><label>Fournisseur du stock</label>
            <select class="select" id="pu-capture-supplier">
              <option value="">— Aucun —</option>${supplierOptions}
            </select>
            <button class="btn btn-ghost btn-sm" id="pu-capture-createsupplier" type="button" style="margin-top:6px;padding-left:0">➕ Créer ce fournisseur dans le stock</button></div>
          <div class="field"><label>N° de facture fournisseur</label>
            <input class="input" id="pu-capture-number" value="${esc(captureData.number || '')}" placeholder="Ex. FAC-2026-0142" /></div>
          <div class="field"><label>Date de la facture</label>
            <input class="input" id="pu-capture-date" value="${esc(captureData.date || '')}" placeholder="jj/mm/aaaa" /></div>
        </div>` : ''}
        <div id="pu-capture-items" style="margin-top:12px"></div>
        <div id="pu-capture-total"></div>
        ${captureItems.length ? `<button class="btn btn-ghost btn-sm" id="pu-capture-add" style="margin-top:10px;padding-left:0">➕ Ajouter une ligne</button>` : ''}
        ${captureData ? `<div id="pu-capture-raw" style="margin-top:14px"><button class="btn btn-ghost btn-sm" id="pu-capture-rawtoggle">Voir le texte lu</button></div>` : ''}`;
      renderCaptureItems();
      const fileInput = m.overlay.querySelector('#pu-capture-file');
      const drop = m.overlay.querySelector('#pu-capture-drop');
      drop?.addEventListener('click', (e) => { e.preventDefault(); fileInput?.click(); });
      fileInput?.addEventListener('change', async () => {
        const f = fileInput.files?.[0];
        if (!f) return;
        if (captureUrl && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(captureUrl);
        captureFile = f;
        captureUrl = '';
        try {
          if (f.type.startsWith('image/') && typeof URL.createObjectURL === 'function') {
            captureUrl = URL.createObjectURL(f);
          }
        } catch { captureUrl = ''; }
        renderCapture();
        // La lecture démarre dès que la photo est choisie ou prise.
        m.overlay.querySelector('#pu-capture-run')?.click();
      });
      m.overlay.querySelector('#pu-capture-run')?.addEventListener('click', runCaptureRead);
      const supplierNameInput = m.overlay.querySelector('#pu-capture-suppliername');
      supplierNameInput?.addEventListener('input', () => { if (captureData) captureData.supplierName = supplierNameInput.value; });
      m.overlay.querySelector('#pu-capture-number')?.addEventListener('input', (e) => { if (captureData) captureData.number = e.target.value; });
      m.overlay.querySelector('#pu-capture-date')?.addEventListener('input', (e) => { if (captureData) captureData.date = e.target.value; });
      m.overlay.querySelector('#pu-capture-supplier')?.addEventListener('change', (e) => {
        captureSupplierId = e.target.value;
        if (captureSupplierId) {
          const s = suppliers.find((x) => x.id === captureSupplierId);
          if (s && captureData) captureData.supplierName = s.name;
        }
      });
      m.overlay.querySelector('#pu-capture-createsupplier')?.addEventListener('click', async () => {
        const name = (m.overlay.querySelector('#pu-capture-suppliername')?.value || captureData?.supplierName || '').trim();
        if (!name) return m.setError('Indiquez d’abord le nom du fournisseur lu');
        if (suppliers.some((s) => normalizeArticleName(s.name) === normalizeArticleName(name))) {
          return m.setError(`« ${name} » existe déjà dans les fournisseurs.`);
        }
        try {
          const created = await api.post('/api/suppliers', { name, phone: capturePhone || '' });
          suppliers = await loadSuppliers();
          captureSupplierId = created.id;
          if (captureData) captureData.supplierName = created.name;
          renderCapture();
          toast('Fournisseur créé dans le stock', { type: 'success' });
        } catch (err) { m.setError(err.message); }
      });
      m.overlay.querySelector('#pu-capture-add')?.addEventListener('click', () => {
        captureItems.push({ name: '', qty: 0, unitCost: 0, matchedId: '' });
        renderCaptureItems();
      });
      const rawToggle = () => {
        const box = m.overlay.querySelector('#pu-capture-raw');
        if (!box) return;
        const open = box.dataset.open === '1';
        box.dataset.open = open ? '0' : '1';
        box.innerHTML = open
          ? '<button class="btn btn-ghost btn-sm" id="pu-capture-rawtoggle">Voir le texte lu</button>'
          : `<button class="btn btn-ghost btn-sm" id="pu-capture-rawtoggle">Masquer le texte lu</button>
             <pre style="white-space:pre-wrap;font-size:.72rem;max-height:180px;overflow:auto;margin-top:8px">${esc(captureData?.rawText || '')}</pre>`;
        box.querySelector('#pu-capture-rawtoggle')?.addEventListener('click', rawToggle);
      };
      m.overlay.querySelector('#pu-capture-rawtoggle')?.addEventListener('click', rawToggle);
    }

    async function runCaptureRead() {
      if (captureBusy) return;
      if (!captureFile) return m.setError('Prenez d’abord la facture en photo');
      captureBusy = true;
      renderCapture();
      captureStatus('info', 'Lecture de la facture fournisseur…');
      try {
        const parsed = await recognizeCapture(captureFile, (p) => {
          captureStatus('info', `Lecture de la facture fournisseur… ${Math.round((p?.progress || 0) * 100)}%`);
        });
        captureData = parsed;
        capturePhone = parsed.supplierPhone || '';
        const supplierMatch = parsed.supplierName
          ? suppliers.find((s) => normalizeArticleName(s.name) === normalizeArticleName(parsed.supplierName))
          : null;
        captureSupplierId = supplierMatch?.id || '';
        captureItems = (parsed.items || []).map((item) => {
          const found = findProductByName(item.name, products);
          return { ...item, matchedId: found?.product.id || '' };
        });
        captureBusy = false;
        renderCapture();
        captureStatus('success', `${parsed.items.length} article(s) lu(s) depuis la facture. Vérifiez, puis enregistrez : le stock sera mis à jour automatiquement.`);
      } catch (err) {
        captureBusy = false;
        renderCapture();
        captureStatus('warn', 'Impossible de lire cette photo. Prenez-la bien à plat, de face, avec un bon éclairage — ou saisissez la réception manuellement.');
        m.setError(err?.message || 'Lecture OCR impossible');
      }
    }

    function setPuMode(next) {
      puMode = next;
      modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.puMode === next));
      manualBox.hidden = next !== 'manual';
      saveBtn.textContent = next === 'capture' ? '📥 Enregistrer la réception et entrer au stock' : 'Enregistrer la réception';
      if (next === 'capture') renderCapture();
      else captureBox.hidden = true;
      linesBox.hidden = next === 'capture';
    }
    modeBtns.forEach((b) => b.addEventListener('click', () => setPuMode(b.dataset.puMode)));
    setPuMode('manual');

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
      const paidRaw = m.overlay.querySelector('#pu-paid').value;
      const paid = paidRaw === '' ? undefined : Number(paidRaw);
      if (puMode === 'capture') {
        if (!captureItems.length) return m.setError('Lisez d’abord la facture fournisseur en photo');
        for (const item of captureItems) {
          if (!(Number(item.qty) > 0)) return m.setError(`Quantité invalide pour « ${item.name || 'article'} »`);
          if (!(Number(item.unitCost) >= 0)) return m.setError(`Prix d’achat invalide pour « ${item.name || 'article'} »`);
          if (!item.matchedId && !String(item.name || '').trim()) return m.setError('Nom d’article manquant sur une ligne');
        }
        const newItems = captureItems.filter((i) => !i.matchedId);
        const newPriceRaw = m.overlay.querySelector('#pu-capture-newprice')?.value;
        const captureNewPrice = Number(newPriceRaw || captureItems._newPrice || 0);
        if (newItems.length && !(captureNewPrice > 0)) {
          return m.setError('Indiquez le prix de vente des nouveaux produits à créer dans le stock');
        }
        saveBtn.disabled = true;
        try {
          const purchaseItems = [];
          for (const item of captureItems) {
            const qty = Number(item.qty);
            const unitCost = Number(item.unitCost || 0);
            if (item.matchedId) {
              const product = products.find((p) => p.id === item.matchedId);
              purchaseItems.push({ productId: item.matchedId, name: product?.name || item.name, qty, unitCost });
              continue;
            }
            const key = normalizeArticleName(item.name);
            let productId = createdProductsByKey.get(key);
            if (!productId) {
              const twin = products.find((p) => p.active !== false
                && normalizeArticleName(p.name) === key);
              if (twin) {
                productId = twin.id;
              } else {
                const created = await withOwnerPin((pin) => api.post('/api/products', {
                  ownerPin: pin,
                  name: String(item.name).trim(),
                  stock: 0,
                  cost: unitCost,
                  price: captureNewPrice,
                  categoryId: '',
                }), { action: 'product_create' });
                productId = created.id;
                createdProductsByKey.set(key, productId);
                products = await loadProducts();
              }
            }
            purchaseItems.push({ productId, name: item.name, qty, unitCost });
          }
          const supplierId = captureSupplierId || m.overlay.querySelector('#pu-supplier').value;
          await withOwnerPin((pin) => api.post('/api/purchases', {
            ownerPin: pin,
            supplierId,
            supplierName: captureData?.supplierName || '',
            items: purchaseItems,
            paid,
            source: 'capture',
            sourceRef: captureData?.number || '',
            sourceDate: captureData?.date || '',
            sourceFileName: captureFile?.name || '',
          }), { action: 'stock_adjust' });
          m.close();
          purchases = await api.get('/api/purchases');
          products = await loadProducts();
          renderTab();
          toast('Facture fournisseur capturée : articles enregistrés dans le stock', { type: 'success' });
        } catch (err) { m.setError(err.message); }
        finally { saveBtn.disabled = false; }
        return;
      }
      if (!lines.length) return m.setError('Ajoutez au moins un produit');
      try {
        await withOwnerPin((pin) => api.post('/api/purchases', {
          ownerPin: pin,
          supplierId: m.overlay.querySelector('#pu-supplier').value,
          items: lines,
          paid,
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
