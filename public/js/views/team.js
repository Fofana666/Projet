import { api, state } from '../api.js';
import {
  icon, money, num, esc, emptyState, timeAgo, fmtDate, toast,
} from '../ui.js';

/* ==================================================================
   Ventes par caissier
   ------------------------------------------------------------------
   « Qui a vendu quoi, aujourd'hui » : la question que se pose le
   propriétaire comme le gérant. Le gérant ne voit que sa boutique et
   seulement les montants de vente (jamais les marges ni les dépenses).
   ================================================================== */

export async function renderTeamSales(root, ctx) {
  let data = null;
  let days = 1;
  let mine = false;              // gérant : une seule boutique

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      data = await api.get(`/api/sales/by-cashier?days=${days}`);
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function paint() {
    const d = data;
    const rows = d.rows || [];
    const best = rows[0];
    const stores = [...new Set(rows.map((r) => r.storeName))];
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap;align-items:center">
            <span class="pill pill-success"><span class="dot-live"></span> à jour</span>
            <span class="small muted">${days === 1 ? 'Aujourd’hui' : `Sur ${days} jours`}
              · ${num(d.total.count)} vente(s) · ${money(d.total.revenue)}</span>
            <div class="spacer"></div>
            ${[1, 7, 30].map((n) => `<button class="btn btn-sm ${days === n ? 'btn-primary' : ''}" data-days="${n}">
              ${n === 1 ? 'Aujourd’hui' : `${n} jours`}</button>`).join('')}
            <button class="btn btn-sm" id="team-refresh">↻ Actualiser</button>
          </div>
        </div>

        ${!rows.length ? `<div class="card card-pad">${emptyState('users', 'Aucune vente sur la période',
    'Dès que le caissier encaisse, son nom apparaît ici avec le montant vendu.')}</div>` : `
        <div class="stats-grid">
          <div class="stat">
            <div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">🧾</div>
            <div class="stat-label">Ventes</div>
            <div class="stat-value">${num(d.total.count)}</div>
            <div class="stat-hint">${days === 1 ? 'aujourd’hui' : `sur ${days} jours`}</div>
          </div>
          <div class="stat">
            <div class="stat-icon">💰</div>
            <div class="stat-label">Montant vendu</div>
            <div class="stat-value sm">${money(d.total.revenue)}</div>
            <div class="stat-hint">toutes boutiques confondues</div>
          </div>
          <div class="stat">
            <div class="stat-icon">👤</div>
            <div class="stat-label">Caissiers actifs</div>
            <div class="stat-value">${num(new Set(rows.map((r) => r.cashier)).size)}</div>
            <div class="stat-hint">${num(stores.length)} boutique(s)</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🏆</div>
            <div class="stat-label">Meilleur vendeur</div>
            <div class="stat-value sm truncate">${esc(best?.cashier || '—')}</div>
            <div class="stat-hint">${best ? money(best.revenue) : ''}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('users')} Détail par caissier</h3>
            <div class="spacer"></div>
            <span class="small muted">Cliquez sur une ligne pour voir ses ventes</span></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr>
                <th>Caissier</th><th class="hide-mobile">Boutique</th>
                <th class="r">Ventes</th><th class="r">Montant</th>
                <th class="r hide-mobile">Encaissé</th><th class="r hide-mobile">Crédit</th>
                <th>Dernière vente</th><th></th>
              </tr></thead>
              <tbody>
                ${rows.map((r) => `<tr data-row="${esc(r.storeId)}|${esc(r.cashier)}" style="cursor:pointer">
                  <td><strong class="small">${esc(r.cashier)}</strong></td>
                  <td class="hide-mobile small muted">${esc(r.storeName)}</td>
                  <td class="r"><strong>${num(r.count)}</strong></td>
                  <td class="r strong">${money(r.revenue)}</td>
                  <td class="r hide-mobile">${money(r.collected)}</td>
                  <td class="r hide-mobile">${r.credit ? money(r.credit) : '<span class="muted">—</span>'}</td>
                  <td class="small">${r.lastAt ? timeAgo(r.lastAt) : '—'}</td>
                  <td class="r"><button class="btn btn-sm" data-detail="${esc(r.storeId)}|${esc(r.cashier)}">Voir</button></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`}
      </div>`;

    root.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => {
      days = Number(b.dataset.days);
      load();
    }));
    root.querySelector('#team-refresh')?.addEventListener('click', () => { load(); toast('Actualisé', { type: 'info' }); });
    root.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const [storeId, cashier] = b.dataset.detail.split('|');
      showDetail(storeId, cashier);
    }));
  }

  async function showDetail(storeId, cashier) {
    try {
      const from = new Date();
      from.setDate(from.getDate() - (days - 1));
      from.setHours(0, 0, 0, 0);
      const rows = await api.get(`/api/sales?from=${encodeURIComponent(from.toISOString())}&limit=200`);
      const mine = rows.filter((s) => s.cashierName === cashier
        && (!storeId || s.storeId === storeId));
      const { openModal, icon: ic } = await import('../ui.js');
      const m = openModal({
        title: `Ventes de ${cashier}`,
        wide: true,
        body: `
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <span class="pill">${num(mine.length)} vente(s)</span>
            <span class="pill">${money(mine.reduce((a, s) => a + Number(s.total || 0), 0))}</span>
            <span class="small muted">${days === 1 ? 'aujourd’hui' : `${days} derniers jours`}</span>
          </div>
          ${mine.length ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>Reçu</th><th>Heure</th><th>Articles</th><th>Paiement</th><th class="r">Total</th></tr></thead>
            <tbody>${mine.map((s) => `<tr>
              <td><strong class="small">${esc(s.number)}</strong></td>
              <td class="small">${new Date(s.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</td>
              <td class="small">${s.items.slice(0, 3).map((i) => `${num(i.qty)} × ${esc(i.name)}`).join(', ')}${s.items.length > 3 ? '…' : ''}</td>
              <td class="small">${esc(s.paymentMethod || '')}</td>
              <td class="r"><strong>${money(s.total)}</strong></td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<p class="small muted">Aucune vente.</p>'}`,
        footer: '<button class="btn" data-close>Fermer</button>',
      });
      m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
