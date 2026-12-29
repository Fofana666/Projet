/* =================================================================
   Retour / échange / correction d’une vente déjà validée
   -----------------------------------------------------------------
   Trois modes, selon ce qui s’est réellement passé à la caisse :
   - « retour »    : le client rend la marchandise → stock réintégré,
                     remboursement plafonné au montant vendu.
   - « echange »   : le client rend l’article mal saisi et prend le bon
                     article / la bonne quantité → le stock du retour
                     réintègre, celui de l’échange sort, et seul le
                     solde bouge (remboursement ou reste à payer).
   - « correction »: erreur de saisie du magasinier (mauvais article ou
                     mauvaise quantité validés) alors que le client a
                     pris et payé les bons articles → ni le stock ni
                     l’argent ne bougent, seule une trace est laissée.
   ================================================================= */
import { api, state, loadProducts } from './api.js';
import { esc, icon, money, num, toast, openModal } from './ui.js';

const MODE_INFO = {
  retour: '↩️ <strong>Retour classique.</strong> Le client rend la marchandise : les articles retournés réintègrent le stock (sauf case décochée) et le remboursement est plafonné au montant vendu.',
  echange: '🔁 <strong>Échange.</strong> Le client rend l’article mal saisi et prend le bon article (ou la bonne quantité) : le retour réintègre le stock, l’échange en sort, et seul le solde bouge — remboursement si le nouvel article coûte moins cher, reste à payer au client s’il coûte plus cher.',
  correction: '✏️ <strong>Correction d’erreur de saisie.</strong> À utiliser quand le magasinier a validé le mauvais article ou la mauvaise quantité, alors que le client a pris et payé les bons articles : cette correction ne touche <strong>ni le stock ni l’argent</strong> — elle laisse seulement une trace dans l’historique.',
};

export async function openReturnModal(sale, { onDone } = {}) {
  const s = sale;
  if (!s) return;
  let existing = [];
  try {
    const data = await api.get(`/api/returns?saleId=${encodeURIComponent(s.id)}`);
    existing = data.returns || [];
  } catch { existing = []; }
  let catalogue = state.products || [];
  try { catalogue = await loadProducts(); } catch { /* catalogue déjà connu en mémoire */ }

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

  let mode = 'retour';
  const exchangeItems = [];

  const m = openModal({
    title: `Retour / échange / correction — vente ${s.number}`,
    wide: true,
    body: `
      <div class="insight info" id="ret-info"><span class="ii">↩️</span><div>${MODE_INFO.retour}</div></div>
      ${!lines.length ? '<div class="insight warning" style="margin-top:12px"><span class="ii">ℹ️</span><div>Tous les articles de cette vente ont déjà été retournés ou corrigés.</div></div>' : `
      <div class="segmented" style="margin:14px 0 4px">
        <button type="button" data-ret-mode="retour" class="active">↩️ Retour classique</button>
        <button type="button" data-ret-mode="echange">🔁 Échange (bon article)</button>
        <button type="button" data-ret-mode="correction">✏️ Erreur de saisie — sans effet</button>
      </div>
      <div class="table-wrap" style="margin-top:12px"><table>
        <thead><tr><th>Article validé</th><th class="num">Vendu</th><th class="num">Déjà traité</th><th class="num">P.U.</th><th>Quantité concernée</th><th>Remettre en stock</th></tr></thead>
        <tbody>${lines.map((l) => `<tr data-key="${esc(l.key)}">
          <td class="small">${esc(l.item.name)}</td>
          <td class="num">${num(l.item.qty)}</td>
          <td class="num muted">${num(l.prev)}</td>
          <td class="num muted">${money(l.item.price)}</td>
          <td><input class="input ret-qty" type="number" min="0" max="${l.max}" step="1" value="0" style="width:86px" /></td>
          <td><input type="checkbox" class="ret-restock" checked /></td>
        </tr>`).join('')}</tbody>
      </table></div>
      <div id="ret-exchange-zone" hidden style="margin-top:16px">
        <div class="field"><label>Article réellement pris par le client (échange)</label>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <select class="select" id="ret-ex-product" style="flex:1;min-width:170px">
              <option value="">— Choisir le bon article —</option>
              ${catalogue.filter((p) => p.active !== false).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${money(p.price)}${p.kind === 'service' ? '' : ` (stock ${p.stock ?? 0})`}</option>`).join('')}
            </select>
            <select class="select" id="ret-ex-variant" style="width:130px" hidden></select>
            <input class="input" id="ret-ex-qty" inputmode="numeric" placeholder="Qté" style="width:70px" />
            <span class="small muted" id="ret-ex-price" style="align-self:center"></span>
            <button class="btn btn-primary" id="ret-ex-add" type="button">${icon('plus')}</button>
          </div>
        </div>
        <div id="ret-ex-lines" style="margin-top:8px"></div>
        <div class="total-line" style="margin-top:8px"><span>Valeur de l’échange</span><span id="ret-ex-total">${money(0)}</span></div>
      </div>
      <div class="form-grid" style="margin-top:12px">
        <div class="field"><label id="ret-reason-label">Motif</label>
          <input class="input" id="ret-reason" placeholder="Ex : article défectueux, erreur de taille…" /></div>
        <div class="field"><label>Remboursement (${esc(state.settings.currency || 'FCFA')})</label>
          <input class="input" id="ret-refund" inputmode="numeric" value="0" />
          <span class="help" id="ret-max">${money(0)}</span></div>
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

  const refundInput = m.overlay.querySelector('#ret-refund');
  const maxBox = m.overlay.querySelector('#ret-max');
  const submitBtn = m.overlay.querySelector('#ret-submit');
  const infoBox = m.overlay.querySelector('#ret-info');
  const exchangeZone = m.overlay.querySelector('#ret-exchange-zone');
  let refundTouched = false;
  refundInput.addEventListener('input', () => { refundTouched = true; });

  function returnedValue() {
    let sum = 0;
    m.overlay.querySelectorAll('tr[data-key]').forEach((tr) => {
      const line = lines.find((l) => l.key === tr.dataset.key);
      const q = Math.max(0, Math.min(line.max, Number(tr.querySelector('.ret-qty').value) || 0));
      sum += q * Number(line.item.price || 0);
    });
    return sum;
  }
  function exchangeValue() {
    return exchangeItems.reduce((sum, i) => sum + Number(i.qty || 0) * Number(i.price || 0), 0);
  }
  function refreshMoney() {
    const rv = returnedValue();
    const ev = exchangeValue();
    const exTotal = m.overlay.querySelector('#ret-ex-total');
    if (exTotal) exTotal.textContent = money(ev);
    if (mode === 'correction') {
      refundInput.value = '0';
      maxBox.innerHTML = '<strong>0</strong> — ni le stock ni l’argent ne bougent';
    } else if (mode === 'echange') {
      const diff = rv - ev;
      refundInput.value = String(Math.max(0, Math.round(diff)));
      maxBox.innerHTML = diff >= 0
        ? `Solde à rembourser au client : <strong>${money(diff)}</strong>`
        : `Solde : le client doit payer <strong>${money(-diff)}</strong> en plus (à encaisser à la caisse)`;
    } else {
      maxBox.innerHTML = `Maximum calculé automatiquement : <strong>${money(rv)}</strong>`;
      if (!refundTouched) refundInput.value = String(Math.round(rv));
    }
  }

  function renderExchangeLines() {
    const box = m.overlay.querySelector('#ret-ex-lines');
    if (!box) return;
    if (!exchangeItems.length) {
      box.innerHTML = '<div class="insight info"><span class="ii">🔁</span><div>Choisissez le bon article pris par le client, sa quantité, puis touchez ➕.</div></div>';
      return;
    }
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Article pris (échange)</th><th class="num">Qté</th><th class="num">P.U.</th><th class="num">Total</th><th></th></tr></thead>
      <tbody>${exchangeItems.map((i, idx) => `<tr>
        <td class="small">${esc(i.name)}</td>
        <td class="num">${num(i.qty)}</td>
        <td class="num muted">${money(i.price)}</td>
        <td class="num strong">${money(i.qty * i.price)}</td>
        <td style="text-align:right"><button class="btn btn-ghost btn-sm" data-ex-rm="${idx}">${icon('x')}</button></td>
      </tr>`).join('')}</tbody></table></div>`;
    box.querySelectorAll('[data-ex-rm]').forEach((b) => b.addEventListener('click', () => {
      exchangeItems.splice(Number(b.dataset.exRm), 1);
      renderExchangeLines();
      refreshMoney();
    }));
  }

  const exProduct = m.overlay.querySelector('#ret-ex-product');
  const exVariant = m.overlay.querySelector('#ret-ex-variant');
  const exQty = m.overlay.querySelector('#ret-ex-qty');
  const exPrice = m.overlay.querySelector('#ret-ex-price');
  function exchangePriceOf() {
    const product = catalogue.find((p) => p.id === exProduct?.value);
    if (!product) return { product: null, price: 0, variant: null };
    const variant = exVariant && !exVariant.hidden
      ? (product.variants || []).find((v) => v.id === exVariant.value) || null
      : null;
    const price = variant && variant.price !== null && variant.price !== undefined
      ? Number(variant.price) : Number(product.price || 0);
    return { product, price, variant };
  }
  function fillVariants() {
    if (!exProduct || !exVariant) return;
    const product = catalogue.find((p) => p.id === exProduct.value);
    const variants = product?.variants || [];
    exVariant.innerHTML = variants.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');
    exVariant.hidden = !variants.length;
    const { price } = exchangePriceOf();
    if (exPrice) exPrice.textContent = product ? money(price) : '';
  }
  exProduct?.addEventListener('change', fillVariants);
  exVariant?.addEventListener('change', () => {
    const { price } = exchangePriceOf();
    if (exPrice) exPrice.textContent = money(price);
  });
  m.overlay.querySelector('#ret-ex-add')?.addEventListener('click', () => {
    const { product, price, variant } = exchangePriceOf();
    const qty = Number(exQty?.value);
    if (!product) return m.setError('Choisissez le bon article pris par le client');
    if (!(qty > 0)) return m.setError('Indiquez la quantité réellement prise');
    const existingItem = exchangeItems.find((i) => i.productId === product.id && (i.variantId || '') === (variant?.id || ''));
    if (existingItem) existingItem.qty += qty;
    else exchangeItems.push({
      productId: product.id, variantId: variant?.id || undefined,
      name: variant ? `${product.name} — ${variant.name}` : product.name,
      qty, price,
    });
    if (exQty) exQty.value = '';
    renderExchangeLines();
    refreshMoney();
  });
  renderExchangeLines();

  function setMode(next) {
    mode = next;
    m.overlay.querySelectorAll('[data-ret-mode]').forEach((b) => b.classList.toggle('active', b.dataset.retMode === next));
    infoBox.innerHTML = `<span class="ii">${next === 'correction' ? '✏️' : next === 'echange' ? '🔁' : '↩️'}</span><div>${MODE_INFO[next]}</div>`;
    if (exchangeZone) exchangeZone.hidden = next !== 'echange';
    submitBtn.textContent = next === 'correction' ? 'Valider la correction (sans effet)' : next === 'echange' ? 'Valider l’échange' : 'Valider le retour';
    submitBtn.className = next === 'correction' ? 'btn btn-primary' : 'btn btn-danger';
    m.overlay.querySelectorAll('.ret-restock').forEach((cb) => {
      if (next === 'correction') { cb.checked = false; cb.disabled = true; }
      else { cb.checked = true; cb.disabled = false; }
    });
    refundInput.disabled = next !== 'retour';
    const methodSel = m.overlay.querySelector('#ret-method');
    if (methodSel) methodSel.disabled = next === 'correction';
    const reasonLabel = m.overlay.querySelector('#ret-reason-label');
    if (reasonLabel) reasonLabel.textContent = next === 'correction' ? 'Motif de la correction *' : 'Motif';
    const reasonInput = m.overlay.querySelector('#ret-reason');
    if (reasonInput) {
      reasonInput.placeholder = next === 'correction'
        ? 'Ex : le magasinier a validé 2× savon au lieu de 1×…'
        : 'Ex : article défectueux, erreur de taille…';
    }
    refreshMoney();
  }
  m.overlay.querySelectorAll('[data-ret-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.retMode)));

  m.overlay.querySelectorAll('.ret-qty').forEach((inp) => inp.addEventListener('input', refreshMoney));
  refreshMoney();

  submitBtn.addEventListener('click', async () => {
    const items = [];
    m.overlay.querySelectorAll('tr[data-key]').forEach((tr) => {
      const line = lines.find((l) => l.key === tr.dataset.key);
      const q = Math.max(0, Math.min(line.max, Number(tr.querySelector('.ret-qty').value) || 0));
      if (q > 0) items.push({
        productId: line.item.productId, variantId: line.item.variantId || undefined, qty: q,
        restock: mode === 'correction' ? false : tr.querySelector('.ret-restock').checked,
      });
    });
    if (!items.length) return m.setError('Indiquez au moins une quantité concernée');
    const reason = m.overlay.querySelector('#ret-reason').value.trim();
    if (mode === 'correction' && !reason) return m.setError('Indiquez le motif de la correction (l’article ou la quantité validés par erreur)');
    if (mode === 'echange' && !exchangeItems.length) return m.setError('Ajoutez le bon article réellement pris par le client');
    submitBtn.disabled = true;
    try {
      const payload = {
        saleId: s.id, items, type: mode, reason,
        refundMethod: m.overlay.querySelector('#ret-method').value,
      };
      if (mode === 'correction') {
        payload.refundAmount = 0;
      } else if (mode === 'echange') {
        payload.exchangeItems = exchangeItems.map((i) => ({
          productId: i.productId, variantId: i.variantId, qty: i.qty, price: i.price,
        }));
        payload.refundAmount = Number(refundInput.value.replace(/[^0-9.-]/g, '')) || 0;
      } else {
        payload.refundAmount = Number(String(refundInput.value).replace(/[^0-9.-]/g, '')) || 0;
      }
      const pin = m.overlay.querySelector('#ret-pin').value.trim();
      if (pin) payload.ownerPin = pin;
      const res = await api.post('/api/returns', payload);
      m.close();
      if (mode === 'correction') {
        toast(`Correction ${res.number} enregistrée — stock et argent inchangés`, { type: 'success' });
      } else if (mode === 'echange') {
        toast(res.refundAmount
          ? `Échange ${res.number} enregistré · remboursé ${money(res.refundAmount)}`
          : Number(res.balanceDue) > 0
            ? `Échange ${res.number} enregistré · reste ${money(res.balanceDue)} à encaisser auprès du client`
            : `Échange ${res.number} enregistré`, { type: 'success' });
      } else {
        toast(`Retour ${res.number} enregistré${res.refundAmount ? ` · remboursé ${money(res.refundAmount)}` : ''}`, { type: 'success' });
      }
      await onDone?.();
    } catch (err) { m.setError(err.message); submitBtn.disabled = false; }
  });
}
