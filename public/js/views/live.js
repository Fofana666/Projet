import { api, state, connectEvents } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, timeAgo, fmtDate,
} from '../ui.js';

/* ==================================================================
   Caisse en direct — pour le propriétaire en déplacement
   ------------------------------------------------------------------
   Un seul écran, lisible sur un téléphone depuis n'importe où :
   combien de ventes aujourd'hui, combien d'argent, caisse ouverte ou
   non, et chaque vente qui s'affiche toute seule à l'instant où le
   caissier l'encaisse. Aucun appel nécessaire : le serveur pousse.
   ================================================================== */

const PAYMENT_LABEL = {
  'espèces': 'Espèces',
  'mobile money': 'Mobile Money',
  carte: 'Carte',
  'crédit': 'Crédit',
  mixte: 'Mixte',
};

export async function renderLive(root, ctx) {
  let snap = null;
  let health = null;
  let filter = '';           // '' = toutes les boutiques
  let feed = [];             // ventes reçues en direct
  let lastSaleId = '';
  let stop = null;
  let timer = null;
  let today = new Date().toISOString().slice(0, 10);

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  async function load({ quiet = false } = {}) {
    try {
      const q = filter ? `?store=${encodeURIComponent(filter)}` : '';
      const [s, h] = await Promise.all([
        api.get(`/api/live/sales${q}`),
        api.get('/api/live/health'),
      ]);
      snap = s;
      health = h;
      feed = s.feed || [];
      lastSaleId = feed[0]?.id || '';
      if (!quiet) paint();
      else paintNumbersOnly();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  const storeName = (id) => snap?.stores.find((s) => s.id === id)?.name || '';
  const dayLabel = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  /* --------------------------- Rendu --------------------------- */
  function paint() {
    const s = snap;
    if (!s) return;
    const openNow = s.stores.filter((x) => x.open);
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="border:1px solid var(--brand-300,#5eead4);background:linear-gradient(135deg,#f0fdfa,#fff)">
          <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">
            <span class="pill pill-success"><span class="dot-live"></span> En direct</span>
            <span class="small muted" id="lv-beat">Dernière mise à jour : à l’instant</span>
            <div class="spacer"></div>
            ${s.stores.length > 1 ? `
              <select class="select" id="lv-store" style="width:auto">
                <option value="">Toutes les boutiques</option>
                ${s.stores.map((x) => `<option value="${esc(x.id)}" ${filter === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
              </select>` : ''}
            <button class="btn btn-sm" id="lv-refresh">↻ Actualiser</button>
          </div>
          <div class="small muted" style="margin-top:6px">${esc(dayLabel)} · vous voyez la caisse comme si vous y étiez.</div>
        </div>

        <div class="stats-grid">
          <div class="stat">
            <div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">🧾</div>
            <div class="stat-label">Ventes du jour</div>
            <div class="stat-value" id="lv-count">${num(s.total.count)}</div>
            <div class="stat-hint">${num(s.total.items)} article(s) vendu(s)</div>
          </div>
          <div class="stat">
            <div class="stat-icon">💰</div>
            <div class="stat-label">Encaissé</div>
            <div class="stat-value sm" id="lv-rev">${money(s.total.revenue)}</div>
            <div class="stat-hint">panier moyen ${money(s.total.averageTicket)}</div>
          </div>
          <div class="stat">
            <div class="stat-icon">💵</div>
            <div class="stat-label">Réellement reçu</div>
            <div class="stat-value sm" id="lv-collected">${money(s.total.collected)}</div>
            <div class="stat-hint">${s.total.credit ? `crédit accordé ${money(s.total.credit)}` : 'aucun crédit accordé'}</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🔓</div>
            <div class="stat-label">Caisses ouvertes</div>
            <div class="stat-value">${num(openNow.length)}<span class="small muted">/${num(s.stores.length)}</span></div>
            <div class="stat-hint">${openNow.length ? openNow.map((x) => esc(x.cashier || '')).join(' · ') : 'aucune caisse ouverte'}</div>
          </div>
        </div>

        ${s.total.cancelled ? `<div class="insight warning"><span class="ii">↩️</span>
          <div>${num(s.total.cancelled)} vente(s) annulée(s) aujourd’hui — visible dans le flux ci-dessous.</div></div>` : ''}

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:8px">
            <h3>${icon('store')} Vos boutiques en direct</h3>
            <div class="spacer"></div>
            <span class="small muted">Cliquez sur une boutique pour ne voir qu’elle</span>
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr>
                <th>Boutique</th><th>Caisse</th><th class="r">Ventes</th><th class="r">Encaissé</th>
                <th class="r hide-mobile">Panier moyen</th><th class="hide-mobile">Paiements</th><th>Dernière vente</th>
              </tr></thead>
              <tbody>
                ${s.stores.map((st) => `<tr ${st.id === filter ? 'style="background:var(--bg-soft)"' : ''}>
                  <td>
                    <strong class="small">${esc(st.name)}</strong>
                    <div class="muted" style="font-size:.71rem">${esc(st.address || '')}</div>
                  </td>
                  <td>
                    ${st.open
    ? `<span class="pill pill-success">Ouverte</span><div class="muted small">${esc(st.cashier || '')}</div>`
    : '<span class="pill">Fermée</span>'}
                  </td>
                  <td class="r"><strong>${num(st.count)}</strong></td>
                  <td class="r strong">${money(st.revenue)}</td>
                  <td class="r hide-mobile">${money(st.averageTicket)}</td>
                  <td class="hide-mobile small">
                    ${Object.entries(st.byMethod).map(([k, v]) => `<div>${esc(PAYMENT_LABEL[k] || k)} : <strong>${money(v)}</strong></div>`).join('') || '<span class="muted">—</span>'}
                  </td>
                  <td class="small">${st.lastSaleAt ? timeAgo(st.lastSaleAt) : '<span class="muted">aucune</span>'}</td>
                </tr>`).join('')}
              </tbody>
              <tfoot><tr>
                <th colspan="2">Total</th>
                <th class="r">${num(s.total.count)}</th>
                <th class="r">${money(s.total.revenue)}</th>
                <th class="hide-mobile"></th><th class="hide-mobile"></th><th></th>
              </tr></tfoot>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:8px">
            <h3>${icon('bell')} Ventes en direct</h3>
            <div class="spacer"></div>
            <span class="pill pill-success" id="lv-live-pill"><span class="dot-live"></span> temps réel</span>
          </div>
          <div id="lv-feed" style="padding:8px 12px 14px"></div>
        </div>

        <div class="grid-2">
          <div class="card card-pad">
            <h3 style="margin:0 0 8px;font-size:.95rem">${icon('spark')} Ce qui se vend maintenant</h3>
            ${(health?.best || []).length ? `<div class="stack" style="gap:7px">
              ${health.best.map((p) => `<div class="row" style="gap:8px;align-items:center">
                <div style="flex:1"><strong class="small">${esc(p.name)}</strong></div>
                <span class="pill">${num(p.qty)} vendu(s)</span>
                <span class="small muted">${money(p.revenue)}</span>
              </div>`).join('')}
            </div>` : '<p class="small muted" style="margin:0">Pas encore de vente aujourd’hui.</p>'}
            <div class="hint" style="margin-top:10px">
              ${num(health?.lastHourSales || 0)} vente(s) dans la dernière heure.
            </div>
          </div>
          <div class="card card-pad">
            <h3 style="margin:0 0 8px;font-size:.95rem">${icon('box')} À surveiller</h3>
            ${(health?.alerts || []).length ? `<div class="stack" style="gap:6px">
              ${health.alerts.slice(0, 6).map((a) => `<div class="row" style="gap:8px;align-items:center">
                <div style="flex:1" class="small"><strong>${esc(a.name)}</strong>
                  <div class="muted" style="font-size:.71rem">${esc(storeName(a.storeId))}</div></div>
                <span class="pill ${a.state === 'out' ? 'pill-danger' : 'pill-warning'}">
                  ${a.state === 'out' ? 'Rupture' : `${num(a.stock)} / ${num(a.minimum)}`}</span>
              </div>`).join('')}
            </div><div class="center" style="margin-top:10px">
              <button class="btn btn-sm" data-goto="products">Voir le stock</button></div>`
    : '<p class="small muted" style="margin:0">Tous les articles sont au-dessus de leur minimum 👍</p>'}
          </div>
        </div>

        <div class="card card-pad">
          <h3 style="margin:0 0 8px;font-size:.95rem">${icon('clock')} Une autre journée</h3>
          <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
            <input class="input" type="date" id="lv-day" value="${today}" style="max-width:190px" />
            <button class="btn btn-sm" id="lv-day-go">Voir cette journée</button>
            <span class="small muted" id="lv-day-out"></span>
          </div>
        </div>
      </div>`;

    root.querySelector('#lv-store')?.addEventListener('change', (e) => {
      filter = e.target.value;
      load();
    });
    root.querySelector('#lv-refresh')?.addEventListener('click', () => { load(); toast('Actualisé', { type: 'info' }); });
    root.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => ctx?.go?.(b.dataset.goto)));
    root.querySelector('#lv-day-go')?.addEventListener('click', () => showDay(root.querySelector('#lv-day')?.value));
    paintFeed();
  }

  /* Le flux de ventes : la plus récente en haut, avec une animation. */
  function paintFeed() {
    const box = root.querySelector('#lv-feed');
    if (!box) return;
    if (!feed.length) {
      box.innerHTML = emptyState('bell', 'Aucune vente pour le moment',
        'Dès que le caissier encaisse, la vente s’affiche ici, sans recharger la page.');
      return;
    }
    box.innerHTML = feed.slice(0, 40).map((s) => `
      <div class="row" style="gap:10px;align-items:flex-start;padding:10px 4px;border-bottom:1px dashed var(--border)"
        data-sale="${esc(s.id)}">
        <div style="flex:0 0 44px;text-align:center">
          <div style="font-size:1.05rem">${s.cancelled ? '↩️' : '🧾'}</div>
          <div class="muted" style="font-size:.65rem">${new Date(s.createdAt || s.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div>
        </div>
        <div style="flex:1;min-width:0">
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <strong class="small">${esc(s.number)}</strong>
            <span class="pill" style="font-size:.68rem">${esc(PAYMENT_LABEL[s.payment] || s.payment)}</span>
            ${s.due > 0 ? `<span class="pill pill-warning" style="font-size:.68rem">crédit ${money(s.due)}</span>` : ''}
            ${s.cancelled ? '<span class="pill pill-danger" style="font-size:.68rem">annulée</span>' : ''}
            ${snap?.stores.length > 1 ? `<span class="small muted">${esc(s.storeName)}</span>` : ''}
          </div>
          <div class="small muted" style="margin-top:2px">
            ${esc(s.cashier || '')}${s.client ? ` · ${esc(s.client)}` : ''} · ${num(s.itemCount)} article(s)
          </div>
          <div class="small" style="margin-top:2px">
            ${s.items.slice(0, 4).map((i) => `${num(i.qty)} × ${esc(i.name)}`).join(' · ')}${s.items.length > 4 ? ' …' : ''}
          </div>
        </div>
        <div style="text-align:right">
          <div class="strong">${money(s.total)}</div>
          <button class="btn btn-ghost btn-sm" data-sale-detail="${esc(s.id)}">Reçu</button>
        </div>
      </div>`).join('');

    box.querySelectorAll('[data-sale-detail]').forEach((b) => b.addEventListener('click', () => {
      const s = feed.find((x) => x.id === b.dataset.saleDetail);
      if (!s) return;
      const m = openModal({
        title: `Vente ${s.number}`,
        body: `
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <span class="pill">${esc(PAYMENT_LABEL[s.payment] || s.payment)}</span>
            <span class="pill">${esc(s.cashier || '')}</span>
            <span class="small muted">${fmtDate(s.at)}</span>
          </div>
          <table class="table"><thead><tr><th>Article</th><th class="r">Qté</th><th class="r">Prix</th></tr></thead>
            <tbody>${s.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="r">${num(i.qty)}</td>
              <td class="r">${money(i.price * i.qty)}</td></tr>`).join('')}</tbody>
            <tfoot>
              <tr><th colspan="2">Total</th><th class="r">${money(s.total)}</th></tr>
              ${s.due > 0 ? `<tr><th colspan="2">Reste à payer</th><th class="r">${money(s.due)}</th></tr>` : ''}
            </tfoot></table>`,
        footer: `<button class="btn" data-close>Fermer</button>
          <a class="btn" target="_blank" rel="noopener" href="/r/${esc(s.id)}" id="lv-receipt">${icon('file')} Reçu</a>`,
      });
      m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
      m.overlay.querySelector('#lv-receipt')?.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
          const shared = await api.post(`/api/sales/${s.id}/share`, {});
          m.close();
          window.open(shared.url, '_blank');
        } catch (err) { toast(err.message, { type: 'danger' }); }
      });
    }));
  }

  /* Rafraîchissement léger : on ne reconstruit que les chiffres. */
  function paintNumbersOnly() {
    if (!snap) return;
    const set = (id, value) => { const el = root.querySelector(`#${id}`); if (el) el.textContent = value; };
    set('lv-count', num(snap.total.count));
    set('lv-rev', money(snap.total.revenue));
    set('lv-collected', money(snap.total.collected));
    const beat = root.querySelector('#lv-beat');
    if (beat) beat.textContent = `Dernière mise à jour : ${new Date().toLocaleTimeString('fr-FR')}`;
    paintFeed();
  }

  async function showDay(date) {
    if (!date) return;
    try {
      const d = await api.get(`/api/live/day?date=${encodeURIComponent(date)}`);
      const out = root.querySelector('#lv-day-out');
      if (out) {
        out.innerHTML = `<strong>${num(d.count)} vente(s)</strong> · ${money(d.revenue)} encaissés`
          + `${d.credit ? ` · crédit ${money(d.credit)}` : ''}${d.cancelled ? ` · ${num(d.cancelled)} annulée(s)` : ''}`;
      }
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  /* ---------------------- Temps réel (SSE) --------------------- */
  function startStream() {
    if (stop) stop();
    stop = connectEvents({
      onNotification: (n) => {
        /* Une vente arrive : on l'ajoute en tête du flux, sans recharger. */
        if (['sale', 'large_sale', 'credit', 'cancel'].includes(n.type) && n.meta?.saleId) {
          refreshAfterSale(n.meta.saleId);
        } else if (['cash_open', 'cash_close', 'stock', 'low_stock', 'expense'].includes(n.type)
          || n.meta?.saleId === undefined) {
          /* Tout autre mouvement (caisse, dépense…) : on rafraîchit les chiffres. */
          load({ quiet: true });
        }
      },
      onStatus: (online) => {
        const pill = root.querySelector('#lv-live-pill');
        if (pill) {
          pill.className = `pill ${online ? 'pill-success' : 'pill-warning'}`;
          pill.innerHTML = online ? '<span class="dot-live"></span> temps réel' : 'reconnexion…';
        }
      },
    });
    /* Filet de sécurité : si le flux est coupé (avion, wifi faible),
       on rafraîchit toutes les 20 secondes par un simple appel. */
    timer = setInterval(() => load({ quiet: true }), 20000);
  }

  async function refreshAfterSale(saleId) {
    if (feed.some((f) => f.id === saleId)) return;
    try {
      const fresh = await api.get('/api/live/sales' + (filter ? `?store=${encodeURIComponent(filter)}` : ''));
      const added = (fresh.feed || []).filter((f) => !feed.some((x) => x.id === f.id));
      snap = fresh;
      feed = fresh.feed;
      const real = added.filter((f) => !f.cancelled);
      if (real.length) {
        const s = real[0];
        toast(`${s.number} · ${money(s.total)} — ${s.cashier || ''}`, {
          type: 'success',
          title: `Nouvelle vente ${snap.stores.length > 1 ? `(${s.storeName})` : ''}`,
          duration: 7000,
        });
      }
      paintNumbersOnly();
      updateStoreRows();
      const beat = root.querySelector('#lv-beat');
      if (beat) beat.textContent = `Dernière mise à jour : ${new Date().toLocaleTimeString('fr-FR')}`;
      /* Si le flux est interrompu (avion, wifi faible), le rafraîchissement
         périodique de 20 s rattrape : on le déclenche tout de suite. */
      if (!real.length) load({ quiet: true });
    } catch { /* le flux reprendra au prochain événement */ }
  }

  /* Met à jour les lignes « Vos boutiques » sans reconstruire l'écran. */
  function updateStoreRows() {
    if (!snap) return;
    const rows = root.querySelectorAll('tbody tr');
    snap.stores.forEach((st, i) => {
      const tr = rows[i];
      if (!tr) return;
      const cells = tr.querySelectorAll('td');
      if (cells.length < 7) return;
      cells[2].innerHTML = `<strong>${num(st.count)}</strong>`;
      cells[3].innerHTML = `<span class="strong">${money(st.revenue)}</span>`;
      cells[6].innerHTML = st.lastSaleAt ? timeAgo(st.lastSaleAt) : '<span class="muted">aucune</span>';
    });
  }

  await load();
  startStream();

  if (ctx?.setCleanup) {
    ctx.setCleanup(() => {
      if (stop) stop();
      if (timer) clearInterval(timer);
    });
  }
}
