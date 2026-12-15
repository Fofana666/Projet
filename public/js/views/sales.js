import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState,
  fmtDate, fmtTime, debounce, toCSV, downloadText,
} from '../ui.js';

export async function renderSales(root, ctx) {
  const isOwner = state.user.role === 'owner';
  let sales = [];
  let period = 'today';
  let search = '';
  let methodFilter = '';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  function rangeFor(p) {
    const now = new Date();
    const from = new Date(now);
    if (p === 'today') from.setHours(0, 0, 0, 0);
    else if (p === '7') { from.setDate(from.getDate() - 6); from.setHours(0, 0, 0, 0); }
    else if (p === '30') { from.setDate(from.getDate() - 29); from.setHours(0, 0, 0, 0); }
    else return {};
    return { from: from.toISOString() };
  }

  async function load() {
    const q = new URLSearchParams({ limit: '400', ...rangeFor(period) });
    try {
      sales = await api.get(`/api/sales?${q.toString()}`);
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
      return;
    }
    paint();
  }

  function paint() {
    const list = sales;
    const active = list.filter((s) => !s.cancelled);
    const revenue = active.reduce((s, x) => s + Number(x.total || 0), 0);
    const credit = active.reduce((s, x) => s + Number(x.due || 0), 0);
    const items = active.reduce((s, x) => s + x.items.reduce((a, i) => a + i.qty, 0), 0);
    const cancelled = list.filter((s) => s.cancelled);

    root.innerHTML = `
      <div class="stack">
        <div class="stats-grid">
          <div class="stat">
            <div class="stat-icon">💰</div>
            <div class="stat-label">Recettes</div>
            <div class="stat-value">${money(revenue)}</div>
            <div class="stat-hint">${num(active.length)} vente(s) validée(s)</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🛒</div>
            <div class="stat-label">Articles vendus</div>
            <div class="stat-value">${num(items)}</div>
            <div class="stat-hint">Toutes ventes confondues</div>
          </div>
          <div class="stat">
            <div class="stat-icon">📝</div>
            <div class="stat-label">Crédits accordés</div>
            <div class="stat-value sm" style="color:${credit ? 'var(--amber-600)' : 'inherit'}">${money(credit)}</div>
            <div class="stat-hint">Reste à encaisser</div>
          </div>
          <div class="stat">
            <div class="stat-icon">↩️</div>
            <div class="stat-label">Annulations</div>
            <div class="stat-value">${num(cancelled.length)}</div>
            <div class="stat-hint">Stock réintégré automatiquement</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:9px">
            <div class="segmented">
              ${[['today', "Aujourd'hui"], ['7', '7 jours'], ['30', '30 jours'], ['all', 'Tout']]
    .map(([v, l]) => `<button data-period="${v}" class="${period === v ? 'active' : ''}">${l}</button>`).join('')}
            </div>
            <div class="search-wrap" style="min-width:180px">
              ${icon('search')}
              <input class="input" id="s-search" placeholder="N° reçu, caissier, client…" value="${esc(search)}" />
            </div>
            <select class="select" id="s-method" style="width:auto">
              <option value="">Tous paiements</option>
              <option value="espèces">Espèces</option>
              <option value="mobile money">Mobile Money</option>
              <option value="carte">Carte</option>
              <option value="en ligne">En ligne</option>
              <option value="crédit">Crédit</option>
            </select>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="s-export">${icon('download')} CSV</button>
          </div>
          <div id="s-list"></div>
        </div>
      </div>`;

    root.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => {
      period = b.dataset.period;
      load();
    }));
    root.querySelector('#s-search').addEventListener('input', debounce((e) => {
      search = e.target.value;
      renderList();
    }, 180));
    root.querySelector('#s-method').addEventListener('change', (e) => {
      methodFilter = e.target.value;
      renderList();
    });
    root.querySelector('#s-export').addEventListener('click', () => {
      const rows = [['N°', 'Date', 'Heure', 'Caissier', 'Client', 'Paiement', 'Articles', 'Sous-total', 'Remise', 'Total', 'Payé', 'Reste', 'Statut']];
      for (const s of sales) {
        rows.push([s.number, fmtDate(s.createdAt, false), fmtTime(s.createdAt), s.cashierName,
          s.clientName || '', s.paymentMethod,
          s.items.map((i) => `${i.qty}x ${i.name}`).join(' + '),
          s.subtotal, s.discount, s.total, s.paid, s.due || 0,
          s.cancelled ? 'Annulée' : s.due > 0 ? 'Crédit' : 'Payée']);
      }
      downloadText(`ventes-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${toCSV(rows)}`, 'text/csv;charset=utf-8');
      toast('Journal des ventes exporté', { type: 'success' });
    });
    renderList();
  }

  function renderList() {
    const box = root.querySelector('#s-list');
    let list = sales.slice();
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((s) => s.number.toLowerCase().includes(q)
        || (s.cashierName || '').toLowerCase().includes(q)
        || (s.clientName || '').toLowerCase().includes(q)
        || s.items.some((i) => i.name.toLowerCase().includes(q)));
    }
    if (methodFilter) list = list.filter((s) => s.paymentMethod === methodFilter);

    if (!list.length) {
      box.innerHTML = emptyState('🧾', 'Aucune vente sur cette période', 'Changez la période ou encaissez une vente.');
      return;
    }

    box.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Reçu</th><th>Date</th><th class="hide-mobile">Caissier</th>
            <th class="hide-mobile">Client</th><th>Paiement</th>
            <th class="num">Total</th><th>Statut</th><th></th>
          </tr></thead>
          <tbody>
            ${list.map((s) => `
              <tr data-sid="${esc(s.id)}" style="cursor:pointer">
                <td><div class="strong small">${esc(s.number)}</div>
                    <div class="muted" style="font-size:.71rem">${s.items.length} ligne(s)</div></td>
                <td class="small soft">${fmtDate(s.createdAt, false)}<br/><span class="muted">${fmtTime(s.createdAt)}</span></td>
                <td class="small hide-mobile">${esc(s.cashierName)}</td>
                <td class="small hide-mobile">${s.clientName ? esc(s.clientName) : '<span class="muted">—</span>'}</td>
                <td><span class="pill">${payIcon(s.paymentMethod)} ${esc(s.paymentMethod)}</span></td>
                <td class="num strong">${money(s.total)}</td>
                <td>${s.cancelled ? '<span class="pill pill-danger">Annulée</span>'
    : Number(s.due) > 0 ? `<span class="pill pill-warning">Reste ${money(s.due)}</span>`
      : '<span class="pill pill-success">Payée</span>'}</td>
                <td style="text-align:right">${icon('menu')}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;

    box.querySelectorAll('[data-sid]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const s = sales.find((x) => x.id === tr.dataset.sid);
        if (s) openSale(s);
      });
    });
  }

  function payIcon(m) {
    return { 'espèces': '💵', 'mobile money': '📱', carte: '💳', 'en ligne': '🌐', 'crédit': '📝' }[m] || '💵';
  }

  /* Retour marchandise : modale de sélection des articles réellement vendus,
     avec quantités déjà retournées déduites, remboursement plafonné. */
  async function openReturn(s) {
    let existing = [];
    try {
      const data = await api.get(`/api/returns?saleId=${encodeURIComponent(s.id)}`);
      existing = data.returns || [];
    } catch { existing = []; }
    const returned = new Map();
    for (const r of existing) for (const it of r.items || []) {
      const key = `${it.productId}:${it.variantId || ''}`;
      returned.set(key, (returned.get(key) || 0) + Number(it.qty || 0));
    }
    const lines = (s.items || []).filter((it) => it.kind !== 'service').map((it) => {
      const key = `${it.productId}:${it.variantId || ''}`;
      const prev = returned.get(key) || 0;
      return { key, item: it, max: Math.max(0, Number(it.qty || 0) - prev), qty: 0, prev };
    }).filter((l) => l.max > 0);
    const m = openModal({
      title: `Retour / échange — vente ${s.number}`,
      wide: true,
      body: `
        <div class="insight info"><span class="ii">↩️</span><div>
          Choisissez les articles rendus par le client. Le stock est réintégré automatiquement et le remboursement
          est plafonné au montant vendu. ${Number(s.returnedTotal || 0) > 0 ? `Déjà remboursé : <strong>${money(s.returnedTotal)}</strong>.` : ''}
        </div></div>
        ${!lines.length ? '<div class="insight warning" style="margin-top:12px"><span class="ii">ℹ️</span><div>Tous les articles de cette vente ont déjà été retournés.</div></div>' : `
        <div class="table-wrap" style="margin-top:12px"><table>
          <thead><tr><th>Article</th><th class="num">Vendu</th><th class="num">Déjà retourné</th><th class="num">P.U.</th><th>Quantité à retourner</th><th>Remettre en stock</th></tr></thead>
          <tbody>${lines.map((l) => `<tr data-key="${esc(l.key)}">
            <td class="small">${esc(l.item.name)}</td>
            <td class="num">${num(l.item.qty)}</td>
            <td class="num muted">${num(l.prev)}</td>
            <td class="num muted">${money(l.item.price)}</td>
            <td><input class="input ret-qty" type="number" min="0" max="${l.max}" step="1" value="0" style="width:86px" /></td>
            <td><input type="checkbox" class="ret-restock" ${l.item.kind === 'service' ? '' : 'checked'} /></td>
          </tr>`).join('')}</tbody>
        </table></div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>Motif</label>
            <input class="input" id="ret-reason" placeholder="Ex : article défectueux, erreur de taille…" /></div>
          <div class="field"><label>Remboursement (${esc(state.settings.currency || 'FCFA')})</label>
            <input class="input" id="ret-refund" inputmode="numeric" value="0" />
            <span class="help">Maximum calculé automatiquement : <strong id="ret-max">${money(0)}</strong></span></div>
          <div class="field"><label>Moyen de remboursement</label>
            <select class="select" id="ret-method">
              ${['espèces', 'mobile money', 'carte', 'en ligne', 'avoir'].map((x) => `<option value="${x}" ${x === (s.paymentMethod === 'crédit' ? 'avoir' : s.paymentMethod) ? 'selected' : ''}>${esc(x)}</option>`).join('')}
            </select></div>
          <div class="field"><label>Code du propriétaire (si vous n’êtes pas propriétaire)</label>
            <input class="input" id="ret-pin" inputmode="numeric" autocomplete="off" placeholder="Code PIN propriétaire (si requis)" /></div>
        </div>`}`,
      footer: lines.length ? `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-danger" id="ret-submit">Valider le retour</button>` : `<button class="btn" data-close>Fermer</button>`,
    });
    if (!lines.length) return;
    const maxBox = m.overlay.querySelector('#ret-max');
    const refundInput = m.overlay.querySelector('#ret-refund');
    let refundTouched = false;
    refundInput.addEventListener('input', () => { refundTouched = true; });
    function maxRefund() {
      let sum = 0;
      m.overlay.querySelectorAll('tr[data-key]').forEach((tr) => {
        const line = lines.find((l) => l.key === tr.dataset.key);
        const q = Math.max(0, Math.min(line.max, Number(tr.querySelector('.ret-qty').value) || 0));
        sum += q * Number(line.item.price || 0);
      });
      return sum;
    }
    m.overlay.querySelectorAll('.ret-qty').forEach((inp) => inp.addEventListener('input', () => {
      const mx = maxRefund();
      maxBox.textContent = money(mx);
      if (!refundTouched) refundInput.value = String(mx);
    }));
    m.overlay.querySelector('#ret-submit').addEventListener('click', async () => {
      const items = [];
      m.overlay.querySelectorAll('tr[data-key]').forEach((tr) => {
        const line = lines.find((l) => l.key === tr.dataset.key);
        const q = Math.max(0, Math.min(line.max, Number(tr.querySelector('.ret-qty').value) || 0));
        if (q > 0) items.push({
          productId: line.item.productId, variantId: line.item.variantId || undefined, qty: q,
          restock: tr.querySelector('.ret-restock').checked,
        });
      });
      if (!items.length) return m.setError('Indiquez au moins une quantité à retourner');
      const btn = m.overlay.querySelector('#ret-submit');
      btn.disabled = true;
      try {
        const payload = {
          saleId: s.id, items,
          refundAmount: Number(String(refundInput.value).replace(/[^0-9.-]/g, '')) || 0,
          refundMethod: m.overlay.querySelector('#ret-method').value,
          reason: m.overlay.querySelector('#ret-reason').value.trim(),
        };
        const pin = m.overlay.querySelector('#ret-pin').value.trim();
        if (pin) payload.ownerPin = pin;
        const res = await api.post('/api/returns', payload);
        m.close();
        toast(`Retour ${res.number} enregistré${res.refundAmount ? ` · remboursé ${money(res.refundAmount)}` : ''}`, { type: 'success' });
        await load();
      } catch (err) { m.setError(err.message); btn.disabled = false; }
    });
  }

  function openSale(s) {
    const canCancel = !s.cancelled && (isOwner || s.cashierId === state.user.id);
    const m = openModal({
      title: `Vente ${s.number}`,
      wide: true,
      body: `
        <div class="row" style="gap:10px;margin-bottom:14px;flex-wrap:wrap">
          <span class="pill ${s.cancelled ? 'pill-danger' : Number(s.due) > 0 ? 'pill-warning' : 'pill-success'}">
            ${s.cancelled ? 'Annulée' : Number(s.due) > 0 ? 'Non soldée' : 'Payée'}
          </span>
          <span class="pill">${payIcon(s.paymentMethod)} ${esc(s.paymentMethod)}</span>
          <span class="small muted">${fmtDate(s.createdAt)}</span>
          <span class="small muted">· Caissier : <strong>${esc(s.cashierName)}</strong></span>
          ${s.clientName ? `<span class="small muted">· Client : <strong>${esc(s.clientName)}</strong></span>` : ''}
        </div>
        <table>
          <thead><tr><th>Article</th><th class="num">Qté</th><th class="num">P.U.</th><th class="num">Total</th></tr></thead>
          <tbody>
            ${s.items.map((i) => `<tr>
              <td class="small">${esc(i.name)}</td>
              <td class="num">${i.qty}</td>
              <td class="num muted">${money(i.price)}</td>
              <td class="num strong">${money(i.lineTotal)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
        <div style="margin-top:14px;display:grid;gap:5px;margin-left:auto;max-width:280px">
          <div class="total-line"><span>Sous-total</span><span>${money(s.subtotal)}</span></div>
          ${s.discount ? `<div class="total-line" style="color:var(--red-500)"><span>Remise</span><span>− ${money(s.discount)}</span></div>` : ''}
          ${s.tax ? `<div class="total-line"><span>TVA</span><span>${money(s.tax)}</span></div>` : ''}
          <div class="total-line big"><span>Total</span><span>${money(s.total)}</span></div>
          <div class="total-line"><span>Payé</span><span>${money(s.paid)}</span></div>
          ${Number(s.due) > 0 ? `<div class="total-line" style="color:var(--amber-600);font-weight:700"><span>Reste dû</span><span>${money(s.due)}</span></div>` : ''}
        </div>
        ${s.onlineOrderNumber ? `<div class="insight info" style="margin-top:12px"><span class="ii">💳</span><div>
          Vente payée en ligne — commande <strong>${esc(s.onlineOrderNumber)}</strong>${s.onlineProvider ? ` via ${esc(s.onlineProvider)}` : ''}. Le remboursement se fait depuis l’écran Paiements en ligne.</div></div>` : ''}
        ${Number(s.returnedTotal || 0) > 0 ? `<div class="insight warning" style="margin-top:12px"><span class="ii">↩️</span><div>
          Retours enregistrés sur cette vente : <strong>${money(s.returnedTotal)}</strong> remboursés${s.returnedQty ? ` (${num(s.returnedQty)} article(s) rendu(s))` : ''}.</div></div>` : ''}
        ${s.cancelled ? `<div class="insight danger" style="margin-top:14px">
          <span class="ii">↩️</span><div>Annulée le ${fmtDate(s.cancelledAt)} par <strong>${esc(s.cancelledBy)}</strong>${s.cancelReason ? ` — motif : ${esc(s.cancelReason)}` : ''}. Le stock a été réintégré.</div></div>` : ''}
        ${s.payments?.length ? `<div class="insight info" style="margin-top:12px"><span class="ii">💰</span><div>
          Règlements partiels : ${s.payments.map((p) => `${money(p.amount)} (${fmtDate(p.at, false)})`).join(' · ')}</div></div>` : ''}`,
      footer: `
        <button class="btn" data-close>Fermer</button>
        <button class="btn" id="share-receipt">${icon('whatsapp')} Envoyer le reçu</button>
        ${canCancel ? `<button class="btn" id="return-sale">↩️ Retour / échange</button>` : ''}
        ${canCancel ? `<button class="btn btn-danger" id="cancel-sale">${icon('x')} Annuler la vente</button>` : ''}`,
    });

    m.overlay.querySelector('#return-sale')?.addEventListener('click', () => { m.close(); openReturn(s); });

    /* Reçu client : lien public /r/<jeton> — à envoyer par WhatsApp.
       Aucune donnée sensible : uniquement les lignes du ticket. */
    m.overlay.querySelector('#share-receipt')?.addEventListener('click', async () => {
      try {
        const { url } = await api.post(`/api/sales/${s.id}/share`, {});
        const full = `${location.origin}${url}`;
        const msg = `Bonjour${s.clientName ? ` ${s.clientName}` : ''}, voici votre reçu ${s.number} `
          + `de ${state.settings.businessName || 'la boutique'} : total ${money(s.total)}. ${full}`;
        const sm = openModal({
          title: 'Envoyer le reçu au client',
          narrow: true,
          body: `
            <div class="insight success"><span class="ii">🧾</span>
              <div>Le lien ci-dessous affiche le ticket (aucune donnée de la boutique).</div></div>
            <div class="field" style="margin-top:12px">
              <label>Lien du reçu</label>
              <input class="input" id="rc-link" readonly value="${esc(full)}" />
            </div>
            ${s.clientPhone ? `<div class="hint">Téléphone du client : ${esc(s.clientPhone)}</div>`
    : '<div class="hint">Aucun numéro enregistré pour ce client : copiez le lien et envoyez-le comme vous voulez.</div>'}`,
          footer: `<button class="btn" data-copy>Copier le lien</button>
            ${s.clientPhone ? `<a class="btn btn-primary" target="_blank" rel="noopener"
              href="https://wa.me/${esc(String(s.clientPhone).replace(/[^0-9]/g, ''))}?text=${encodeURIComponent(msg)}">${icon('whatsapp')} WhatsApp</a>` : ''}
            <a class="btn" target="_blank" rel="noopener" href="${esc(full)}">Ouvrir</a>`,
        });
        sm.overlay.querySelector('[data-copy]')?.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(full);
            toast('Lien copié', { type: 'success' });
          } catch {
            sm.overlay.querySelector('#rc-link').select();
            toast('Sélectionnez puis copiez le lien', { type: 'info' });
          }
        });
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });

    m.overlay.querySelector('#cancel-sale')?.addEventListener('click', async () => {
      m.close();
      const needsPin = !isOwner && state.settings.requirePinForCancel;
      const res = await confirmDialog({
        title: `Annuler ${s.number} ?`,
        message: `Le stock de ${s.items.length} article(s) sera réintégré et la vente marquée annulée. Cette action est définitive.`,
        confirmLabel: 'Annuler la vente',
        danger: true,
        requirePin: needsPin,
        pinLabel: 'Code du propriétaire requis',
      });
      if (!res) return;
      try {
        await api.post(`/api/sales/${s.id}/cancel`, {
          ownerPin: typeof res === 'string' ? res : undefined,
          reason: 'Annulée depuis le journal',
        });
        toast(`Vente ${s.number} annulée, stock réintégré`, { type: 'info' });
        await load();
      } catch (err) {
        toast(err.message, { type: 'danger' });
      }
    });
  }

  await load();
}
