/* Paiements en ligne : commandes hébergées (Stripe, Mollie, Paystack ou démonstration).
   Une commande est distincte d’une vente caisse : elle réserve le stock,
   puis devient une vente au moment où le paiement est confirmé. */
import { api, state } from '../api.js';
import {
  icon, num, esc, toast, emptyState, openModal, confirmDialog, fmtDate, money, downloadText, toCSV,
} from '../ui.js';

const STATUS = {
  pending: { label: 'En attente', className: 'pill-warning', ico: '⏳' },
  paid: { label: 'Payée', className: 'pill-success', ico: '✅' },
  failed: { label: 'Échouée', className: 'pill-danger', ico: '⛔' },
  expired: { label: 'Expirée', className: 'pill', ico: '⌛' },
  refunded: { label: 'Remboursée', className: 'pill-info', ico: '↩️' },
};

export async function renderPayments(root, ctx) {
  let data = { orders: [], counts: {} };
  let providers = { enabled: false, ready: false, provider: 'demo', label: 'Démonstration (simulé)', webhookUrls: {} };
  let filter = 'all';
  let search = '';
  let reco = null;
  let products = [];

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      const [ordersRes, prov] = await Promise.all([
        api.get('/api/payment-orders?limit=200'),
        api.get('/api/payments/providers'),
      ]);
      data = ordersRes;
      providers = prov;
      if (prov.enabled) {
        products = (await api.get('/api/products').catch(() => [])) || [];
      }
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  const isOwner = state.user.role === 'owner';

  function filtered() {
    const q = search.trim().toLocaleLowerCase('fr');
    return (data.orders || []).filter((o) => {
      if (filter !== 'all' && o.status !== filter) return false;
      if (!q) return true;
      return [o.number, o.customerName, o.customerPhone, o.customerEmail, o.saleNumber].join(' ').toLocaleLowerCase('fr').includes(q);
    });
  }

  function paint() {
    const c = data.counts || {};
    root.innerHTML = `
      <div class="stack">
        ${!providers.enabled ? `
        <div class="card card-pad">
          <div class="insight warning"><span class="ii">💳</span><div>
            <strong>Les paiements en ligne ne sont pas encore activés.</strong>
            Activez-les dans Paramètres → Paiements en ligne pour envoyer un lien de paiement à vos clients
            (Stripe ou Mollie pour la carte, Paystack pour Mobile Money, ou le mode démonstration pour tester).
            ${isOwner ? '<button class="btn btn-sm btn-primary" id="pay-go-settings" style="margin-left:8px">Ouvrir les réglages</button>' : ''}
          </div></div>
        </div>` : `
        <div class="insight info"><span class="ii">💳</span><div>
          <strong>Prestataire actif : ${esc(providers.label || providers.provider)}.</strong>
          ${providers.ready ? 'Chaque demande de paiement réserve le stock jusqu’à l’expiration du lien.' : `Clés manquantes : renseignez-les dans Paramètres → Paiements en ligne.`}
        </div></div>`}

        <div class="stats-grid">
          <div class="stat"><div class="stat-accent" style="background:var(--amber-500,#f59e0b)"></div>
            <div class="stat-icon">⏳</div><div class="stat-label">En attente</div>
            <div class="stat-value">${num(c.pending || 0)}</div><div class="stat-hint">Stock réservé jusqu’à expiration</div></div>
          <div class="stat"><div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">✅</div><div class="stat-label">Payées</div>
            <div class="stat-value">${num(c.paid || 0)}</div><div class="stat-hint">Vente créée automatiquement</div></div>
          <div class="stat"><div class="stat-icon">↩️</div><div class="stat-label">Remboursées</div>
            <div class="stat-value">${num(c.refunded || 0)}</div><div class="stat-hint">Stock réintégré</div></div>
          <div class="stat"><div class="stat-icon">⌛</div><div class="stat-label">Expirées / échouées</div>
            <div class="stat-value">${num((c.expired || 0) + (c.failed || 0))}</div><div class="stat-hint">Sans impact sur le stock</div></div>
        </div>

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:9px">
            <div class="search-wrap" style="min-width:190px;flex:1">
              ${icon('search')}<input class="input" id="pay-search" placeholder="N° commande, client, téléphone…" value="${esc(search)}" />
            </div>
            <select class="select" id="pay-filter" style="width:auto">
              <option value="all" ${filter === 'all' ? 'selected' : ''}>Tous les états</option>
              ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${filter === k ? 'selected' : ''}>${v.label}</option>`).join('')}
            </select>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="pay-reco">${icon('chart')} Rapprochement</button>
            <button class="btn btn-sm" id="pay-export">${icon('download')} CSV</button>
            <button class="btn btn-primary btn-sm" id="pay-create" ${!providers.enabled ? 'disabled' : ''}>${icon('plus')} Nouvelle demande</button>
          </div>
          <div class="table-wrap" id="pay-table"></div>
        </div>

        <div class="card" id="pay-reco-card" ${reco ? '' : 'hidden'}>
          <div class="card-head"><h3>${icon('check')} Rapprochement du jour</h3>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="pay-reco-run">${icon('check')} Lancer maintenant</button>
          </div>
          <div class="card-pad" id="pay-reco-body">${reco ? recoHtml(reco) : ''}</div>
        </div>
      </div>`;

    root.querySelector('#pay-go-settings')?.addEventListener('click', () => ctx.navigate('settings'));
    root.querySelector('#pay-search').addEventListener('input', (e) => { search = e.target.value; renderTable(); });
    root.querySelector('#pay-filter').addEventListener('change', (e) => { filter = e.target.value; renderTable(); });
    root.querySelector('#pay-create').addEventListener('click', openCreate);
    root.querySelector('#pay-export').addEventListener('click', exportCsv);
    root.querySelector('#pay-reco').addEventListener('click', loadReconcile);
    root.querySelector('#pay-reco-run')?.addEventListener('click', async () => {
      try {
        reco = await api.post('/api/payments/reconcile', {});
        root.querySelector('#pay-reco-body').innerHTML = recoHtml(reco);
        toast('Rapprochement effectué', { type: 'success' });
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
    renderTable();
  }

  function recoHtml(r) {
    const c = r.counts || {};
    const t = r.totals || {};
    return `
      <div class="stats-grid" style="margin-bottom:12px">
        <div class="stat"><div class="stat-label">Journée</div><div class="stat-value sm">${esc(r.day || '')}</div>
          <div class="stat-hint">${num(c.total || 0)} commande(s) · ${num(c.paid || 0)} payée(s)</div></div>
        <div class="stat"><div class="stat-label">Encaissé</div><div class="stat-value sm">${money(t.paid || 0)}</div>
          <div class="stat-hint">Remboursé ${money(t.refunded || 0)}</div></div>
        <div class="stat"><div class="stat-label">Net</div><div class="stat-value sm">${money(t.net || 0)}</div>
          <div class="stat-hint">${num(c.pending || 0)} en attente · ${num(c.failed || 0)} échouée(s) · ${num(c.expired || 0)} expirée(s)</div></div>
        <div class="stat"><div class="stat-label">Anomalies</div>
          <div class="stat-value sm" style="color:${(r.inconsistent || []).length ? 'var(--red-500)' : 'var(--brand-600)'}">${num((r.inconsistent || []).length)}</div>
          <div class="stat-hint">${(r.inconsistent || []).length ? 'À vérifier ci-dessous' : 'Paiements et ventes concordent'}</div></div>
      </div>
      ${(r.byProvider || []).length ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">
        ${r.byProvider.map((p) => `<span class="pill">${esc(p.label)} · ${num(p.count)} cmd · ${money(p.paid)}</span>`).join('')}
      </div>` : ''}
      ${(r.inconsistent || []).length ? `<div class="insight warning"><span class="ii">⚠️</span><div>
        ${r.inconsistent.map((x) => `<div><strong>${esc(x.number)}</strong> — ${esc(x.issue)}</div>`).join('')}
      </div></div>` : '<p class="small muted">Aucune anomalie détectée : chaque commande payée a sa vente enregistrée.</p>'}`;
  }

  async function loadReconcile() {
    try {
      reco = await api.get('/api/payments/reconciliation');
      const card = root.querySelector('#pay-reco-card');
      card.hidden = false;
      root.querySelector('#pay-reco-body').innerHTML = recoHtml(reco);
      card.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  function renderTable() {
    const table = root.querySelector('#pay-table');
    if (!table) return;
    const rows = filtered();
    if (!rows.length) {
      table.innerHTML = emptyState('💳', 'Aucune demande de paiement',
        (data.orders || []).length ? 'Changez le filtre ou la recherche.' : 'Créez une demande de paiement : votre client reçoit un lien sécurisé pour régler sa commande.');
      return;
    }
    table.innerHTML = `
      <table>
        <thead><tr>
          <th>Commande</th><th>Client</th><th class="hide-mobile">Créée</th>
          <th>Montant</th><th>État</th><th></th>
        </tr></thead>
        <tbody>
          ${rows.map((o) => {
            const st = STATUS[o.status] || { label: o.status, className: 'pill', ico: '•' };
            return `<tr data-id="${esc(o.id)}">
              <td>
                <div class="strong">${esc(o.number)}</div>
                <div class="small muted">${esc(o.storeName || '')}${o.saleNumber ? ` · vente ${esc(o.saleNumber)}` : ''}</div>
              </td>
              <td>
                <div>${esc(o.customerName || 'Client en ligne')}</div>
                <div class="small muted">${esc(o.customerPhone || o.customerEmail || '')}</div>
              </td>
              <td class="hide-mobile small muted">${fmtDate(o.createdAt)}</td>
              <td class="strong">${money(o.total)}</td>
              <td><span class="pill ${st.className}">${st.ico} ${esc(st.label)}</span></td>
              <td style="text-align:right;white-space:nowrap">
                <button class="btn btn-ghost btn-sm" data-act="details" title="Détails">${icon('eye')}</button>
                ${o.status === 'pending' ? `
                  <button class="btn btn-ghost btn-sm" data-act="link" title="Copier le lien de paiement">🔗</button>
                  <button class="btn btn-ghost btn-sm" data-act="verify" title="Vérifier le paiement">${icon('check')}</button>
                  <button class="btn btn-ghost btn-sm" data-act="cancel" title="Annuler">✕</button>` : ''}
                ${o.status === 'paid' ? `<button class="btn btn-ghost btn-sm" data-act="refund" title="Rembourser">↩️</button>` : ''}
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>`;
    table.querySelectorAll('tr[data-id]').forEach((tr) => {
      const order = rows.find((o) => o.id === tr.dataset.id);
      tr.querySelectorAll('[data-act]').forEach((btn) => btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        if (act === 'details') openDetails(order);
        else if (act === 'link') openLink(order);
        else if (act === 'verify') verifyOrder(order);
        else if (act === 'cancel') cancelOrder(order);
        else if (act === 'refund') refundOrder(order);
      }));
    });
  }

  function publicUrlFor(order) {
    return `${location.origin}/p/${order.token}`;
  }

  async function openLink(order) {
    const url = order.checkoutUrl || publicUrlFor(order);
    const m = openModal({
      title: `Lien de paiement — ${order.number}`,
      body: `
        <div class="insight info"><span class="ii">🔗</span><div>Envoyez ce lien à votre client (WhatsApp, SMS, e-mail).
          La commande réserve le stock jusqu’à <strong>${esc(fmtDate(order.expiresAt))}</strong>.</div></div>
        <div class="field" style="margin-top:12px"><label>Lien de paiement</label>
          <input class="input" id="pay-link" readonly value="${esc(url)}" /></div>
        <p class="small muted">Montant : <strong>${money(order.total)}</strong> · ${esc(order.providerLabel || '')}</p>`,
      footer: `<button class="btn" data-close>Fermer</button>
        <a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Ouvrir</a>
        <button class="btn btn-primary" id="pay-copy">Copier le lien</button>`,
    });
    m.overlay.querySelector('#pay-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); toast('Lien copié', { type: 'success' }); }
      catch { m.overlay.querySelector('#pay-link').select(); toast('Sélectionnez puis copiez le lien', { type: 'info' }); }
    });
  }

  function openDetails(order) {
    const st = STATUS[order.status] || { label: order.status };
    const m = openModal({
      title: `Commande ${order.number}`,
      wide: true,
      body: `
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <span class="pill">${esc(st.label)}</span>
          <span class="pill">${esc(order.providerLabel || order.provider)}</span>
          <span class="pill">${esc(order.storeName || '')}</span>
          ${order.saleNumber ? `<span class="pill pill-success">Vente ${esc(order.saleNumber)}</span>` : ''}
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Article</th><th>Qté</th><th>Prix unitaire</th><th>Total</th></tr></thead>
          <tbody>${(order.items || []).map((it) => `<tr>
            <td>${esc(it.productName)}${it.variantName ? ` — ${esc(it.variantName)}` : ''}</td>
            <td>${num(it.qty)}</td><td>${money(it.unitPrice)}</td><td>${money(it.qty * it.unitPrice - (it.discount || 0))}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <div style="margin-top:12px">
          <div class="row" style="justify-content:space-between"><span>Sous-total</span><span>${money(order.subtotal)}</span></div>
          ${order.discount ? `<div class="row" style="justify-content:space-between"><span>Remise</span><span>-${money(order.discount)}</span></div>` : ''}
          <div class="row" style="justify-content:space-between;font-weight:700;border-top:1px solid var(--border);margin-top:6px;padding-top:6px"><span>Total</span><span>${money(order.total)}</span></div>
        </div>
        <div class="small muted" style="margin-top:12px">
          Client : ${esc(order.customerName || '—')} ${order.customerPhone ? `· ${esc(order.customerPhone)}` : ''} ${order.customerEmail ? `· ${esc(order.customerEmail)}` : ''}<br/>
          Créée le ${fmtDate(order.createdAt)} par ${esc(order.createdBy || '')}${order.paidAt ? ` · payée le ${fmtDate(order.paidAt)}` : ''}
          ${order.expiresAt && order.status === 'pending' ? ` · expire le ${fmtDate(order.expiresAt)}` : ''}
          ${order.failureReason ? `<br/>Motif : ${esc(order.failureReason)}` : ''}
          ${order.refundReason ? `<br/>Remboursement : ${esc(order.refundReason)}` : ''}
          ${order.note ? `<br/>Note : ${esc(order.note)}` : ''}
        </div>`,
      footer: `<button class="btn" data-close>Fermer</button>`,
    });
    return m;
  }

  async function verifyOrder(order) {
    try {
      const res = await api.post(`/api/payment-orders/${order.id}/verify`, {});
      toast(res.status === 'paid' ? 'Paiement confirmé — vente créée' : `État : ${res.statusLabel || res.status}`, { type: res.status === 'paid' ? 'success' : 'info' });
      await load();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function cancelOrder(order) {
    const ok = await confirmDialog({
      title: `Annuler la commande ${order.number} ?`,
      message: 'Le stock réservé sera libéré immédiatement. Le lien de paiement ne sera plus utilisable.',
      confirmLabel: 'Annuler la commande', danger: true,
    });
    if (!ok) return;
    try {
      await api.post(`/api/payment-orders/${order.id}/cancel`, {});
      toast('Commande annulée, stock libéré', { type: 'info' });
      await load();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function refundOrder(order) {
    const m = openModal({
      title: `Rembourser ${order.number}`,
      narrow: true,
      body: `
        <div class="insight warning"><span class="ii">↩️</span><div>Le remboursement sera demandé au prestataire ${esc(order.providerLabel || '')} quand son API le permet.
          La vente liée est annulée et le stock réintégré.</div></div>
        <div class="field" style="margin-top:12px"><label>Motif du remboursement</label>
          <input class="input" id="rf-reason" placeholder="Ex : client absent, article indisponible…" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-danger" id="rf-go">Rembourser ${money(order.total)}</button>`,
    });
    m.overlay.querySelector('#rf-go').addEventListener('click', async () => {
      try {
        const res = await api.post(`/api/payment-orders/${order.id}/refund`, { reason: m.overlay.querySelector('#rf-reason').value.trim() });
        m.close();
        toast(`Commande remboursée${res.providerRefund ? ` · prestataire : ${res.providerRefund}` : ''}`, { type: 'success' });
        await load();
      } catch (err) { m.setError(err.message); }
    });
  }

  function openCreate() {
    if (!products.length) {
      toast('Ajoutez d’abord des produits au catalogue', { type: 'warning' });
      return;
    }
    const cart = new Map();
    const m = openModal({
      title: 'Nouvelle demande de paiement en ligne',
      wide: true,
      body: `
        <div class="form-grid">
          <div class="field"><label>Client (nom)</label><input class="input" id="po-name" placeholder="Ex : Mariam Koné" /></div>
          <div class="field"><label>Téléphone</label><input class="input" id="po-phone" placeholder="+225 …" /></div>
          <div class="field"><label>E-mail (recommandé pour Stripe)</label><input class="input" id="po-email" type="email" placeholder="client@exemple.com" /></div>
          <div class="field"><label>Note</label><input class="input" id="po-note" placeholder="Retrait demain…" /></div>
        </div>
        <div class="field" style="margin-top:10px"><label>Ajouter un article</label>
          <div class="row" style="gap:8px">
            <select class="select" id="po-product" style="flex:1">
              ${products.filter((p) => p.active !== false).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} — ${money(p.price)}${p.kind === 'service' ? ' (service)' : ` (stock ${num(p.stock)})`}</option>`).join('')}
            </select>
            <input class="input" id="po-qty" type="number" min="1" step="1" value="1" style="width:90px" />
            <button class="btn" id="po-add-line" type="button">Ajouter</button>
          </div>
        </div>
        <div class="field" id="po-variant-wrap" hidden><label>Variante</label><select class="select" id="po-variant"></select></div>
        <div class="table-wrap" style="margin-top:8px"><table>
          <thead><tr><th>Article</th><th>Qté</th><th>Prix</th><th>Total</th><th></th></tr></thead>
          <tbody id="po-lines"><tr><td colspan="5" class="muted small">Aucun article ajouté.</td></tr></tbody>
        </table></div>
        <div class="row" style="justify-content:flex-end;gap:16px;margin-top:10px">
          <span class="muted">Total à payer</span><strong id="po-total" style="font-size:1.15rem">${money(0)}</strong>
        </div>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="po-submit">Créer le lien de paiement</button>`,
    });
    const productSelect = m.overlay.querySelector('#po-product');
    const variantWrap = m.overlay.querySelector('#po-variant-wrap');
    const variantSelect = m.overlay.querySelector('#po-variant');
    function syncVariants() {
      const p = products.find((x) => x.id === productSelect.value);
      const variants = (p?.variants || []).filter((v) => v.active !== false);
      variantWrap.hidden = !variants.length;
      variantSelect.innerHTML = variants.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}${v.price !== null && v.price !== undefined ? ` — ${money(v.price)}` : ''}${v.stock !== null && v.stock !== undefined ? ` (stock ${num(v.stock)})` : ''}</option>`).join('');
    }
    productSelect.addEventListener('change', syncVariants);
    syncVariants();

    function paintLines() {
      const body = m.overlay.querySelector('#po-lines');
      const lines = [...cart.values()];
      body.innerHTML = lines.length ? lines.map((l) => `<tr>
        <td>${esc(l.name)}${l.variantName ? ` — ${esc(l.variantName)}` : ''}</td>
        <td>${num(l.qty)}</td><td>${money(l.unitPrice)}</td><td>${money(l.qty * l.unitPrice)}</td>
        <td style="text-align:right"><button class="btn btn-ghost btn-sm" data-remove="${esc(l.key)}">✕</button></td>
      </tr>`).join('') : '<tr><td colspan="5" class="muted small">Aucun article ajouté.</td></tr>';
      body.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => { cart.delete(b.dataset.remove); paintLines(); }));
      m.overlay.querySelector('#po-total').textContent = money(lines.reduce((s, l) => s + l.qty * l.unitPrice, 0));
    }
    m.overlay.querySelector('#po-add-line').addEventListener('click', () => {
      const p = products.find((x) => x.id === productSelect.value);
      if (!p) return;
      const qty = Math.max(1, Number(m.overlay.querySelector('#po-qty').value) || 1);
      const variantId = variantWrap.hidden ? '' : variantSelect.value;
      const variant = (p.variants || []).find((v) => v.id === variantId);
      const unitPrice = variant && variant.price !== null && variant.price !== undefined ? Number(variant.price) : Number(p.price || 0);
      const key = `${p.id}:${variantId}`;
      const cur = cart.get(key);
      cart.set(key, {
        key, productId: p.id, variantId: variantId || undefined,
        name: p.name, variantName: variant?.name || '', qty: (cur?.qty || 0) + qty, unitPrice,
      });
      paintLines();
    });
    paintLines();

    m.overlay.querySelector('#po-submit').addEventListener('click', async () => {
      if (!cart.size) return m.setError('Ajoutez au moins un article à la commande');
      const btn = m.overlay.querySelector('#po-submit');
      btn.disabled = true;
      try {
        const res = await api.post('/api/payment-orders', {
          items: [...cart.values()].map((l) => ({ productId: l.productId, variantId: l.variantId, qty: l.qty })),
          customerName: m.overlay.querySelector('#po-name').value.trim(),
          customerPhone: m.overlay.querySelector('#po-phone').value.trim(),
          customerEmail: m.overlay.querySelector('#po-email').value.trim(),
          note: m.overlay.querySelector('#po-note').value.trim(),
        });
        m.close();
        await load();
        openLink(res);
      } catch (err) { m.setError(err.message); btn.disabled = false; }
    });
  }

  function exportCsv() {
    const rows = filtered();
    const csv = toCSV([
      ['Numéro', 'Date', 'Client', 'Téléphone', 'Montant', 'État', 'Prestataire', 'Vente', 'Boutique'],
      ...rows.map((o) => [o.number, o.createdAt, o.customerName || '', o.customerPhone || '', o.total, o.statusLabel || o.status, o.providerLabel || o.provider, o.saleNumber || '', o.storeName || '']),
    ]);
    downloadText(`paiements-en-ligne-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
  }

  await load();
}
