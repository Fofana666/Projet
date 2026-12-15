/* Indicateurs de stock : couverture (jours), rotation, taux de rupture.
   Aide à décider quoi recommander et quand, à partir des ventes réelles. */
import { api, state } from '../api.js';
import {
  icon, num, esc, toast, emptyState, fmtDate, money, downloadText, toCSV,
} from '../ui.js';

export async function renderInventory(root, ctx) {
  let kpi = null;
  let days = 30;
  let search = '';
  let onlyRisk = false;

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      kpi = await api.get(`/api/stats/inventory?days=${days}`);
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function paint() {
    const k = kpi.kpi || {};
    const t = kpi.totals || {};
    const cur = state.settings.currency || 'FCFA';
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <div class="segmented">
              ${[[7, '7 jours'], [30, '30 jours'], [90, '90 jours']].map(([v, l]) => `<button data-days="${v}" class="${days === v ? 'active' : ''}">${l}</button>`).join('')}
            </div>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="inv-export">${icon('download')} CSV</button>
            ${state.user.role === 'owner' ? `<button class="btn btn-sm" id="inv-go-replenish">🔄 Réassort</button>` : ''}
            ${['owner', 'magasinier'].includes(state.user.role) ? `<button class="btn btn-sm btn-primary" id="inv-go-purchase">${icon('truck')} Réceptionner</button>` : ''}
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat"><div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">📆</div><div class="stat-label">Couverture</div>
            <div class="stat-value sm">${k.coverageDays !== null && k.coverageDays !== undefined ? `${num(k.coverageDays)} j` : '—'}</div>
            <div class="stat-hint">Stock actuel / coût moyen vendu par jour</div></div>
          <div class="stat"><div class="stat-icon">🔁</div><div class="stat-label">Rotation (${days} j)</div>
            <div class="stat-value sm">${k.rotation !== null && k.rotation !== undefined ? `${num(k.rotation)}×` : '—'}</div>
            <div class="stat-hint">${k.rotationAnnualized !== null && k.rotationAnnualized !== undefined ? `≈ ${num(k.rotationAnnualized)}× par an` : 'Ventes / stock moyen'}</div></div>
          <div class="stat"><div class="stat-icon">🚫</div><div class="stat-label">Taux de rupture</div>
            <div class="stat-value sm" style="color:${(k.ruptureRate || 0) > 0 ? 'var(--red-500)' : 'var(--brand-600)'}">${k.ruptureRate !== null && k.ruptureRate !== undefined ? `${num(k.ruptureRate)} %` : '—'}</div>
            <div class="stat-hint">${num(k.outOfStock || 0)} produit(s) en rupture · ${num(k.lowStock || 0)} sous le seuil</div></div>
          <div class="stat"><div class="stat-icon">🛒</div><div class="stat-label">À commander</div>
            <div class="stat-value">${num(k.toOrder || 0)}</div>
            <div class="stat-hint">Rupture ou couverture ≤ ${num(k.leadDays || 7)} jours</div></div>
        </div>

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:9px">
            <h3>${icon('box')} Couverture par produit</h3>
            <div class="spacer"></div>
            <div class="search-wrap" style="min-width:170px">
              ${icon('search')}<input class="input" id="inv-search" placeholder="Produit, code article…" value="${esc(search)}" />
            </div>
            <label class="checkbox" style="margin:0"><input type="checkbox" id="inv-risk" ${onlyRisk ? 'checked' : ''} /> À risque uniquement</label>
          </div>
          <div id="inv-table"></div>
        </div>

        <p class="small muted">Valeur du stock : <strong>${money(t.stockValue || 0)}</strong> (coût) · ${money(t.stockSaleValue || 0)} (prix de vente) · vendu sur ${days} j : ${money(t.revenue || 0)} · Dernier calcul : ${fmtDate(kpi.generatedAt || '')} · Devise : ${esc(cur)}</p>
      </div>`;

    root.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => { days = Number(b.dataset.days); load(); }));
    root.querySelector('#inv-search').addEventListener('input', (e) => { search = e.target.value; renderTable(); });
    root.querySelector('#inv-risk').addEventListener('change', (e) => { onlyRisk = e.target.checked; renderTable(); });
    root.querySelector('#inv-export').addEventListener('click', exportCsv);
    root.querySelector('#inv-go-replenish')?.addEventListener('click', () => ctx.navigate('replenish'));
    root.querySelector('#inv-go-purchase')?.addEventListener('click', () => ctx.navigate('purchases'));
    renderTable();
  }

  function filtered() {
    let rows = kpi.products || [];
    const q = search.trim().toLocaleLowerCase('fr');
    if (q) rows = rows.filter((r) => `${r.name} ${r.sku}`.toLocaleLowerCase('fr').includes(q));
    if (onlyRisk) rows = rows.filter((r) => r.orderNow || r.state !== 'ok');
    return rows;
  }

  function coverageLabel(r) {
    if (r.coverageDays === null || r.coverageDays === undefined) return '<span class="muted">—</span>';
    const color = r.coverageDays <= 3 ? 'var(--red-500)' : r.coverageDays <= 7 ? 'var(--amber-600)' : 'var(--brand-600)';
    return `<strong style="color:${color}">${num(r.coverageDays)} j</strong>`;
  }

  function renderTable() {
    const box = root.querySelector('#inv-table');
    if (!box) return;
    const rows = filtered();
    if (!rows.length) {
      box.innerHTML = emptyState('📊', 'Aucune donnée sur cette période', 'Réduisez la période ou vérifiez que des ventes ont été enregistrées.');
      return;
    }
    box.innerHTML = `<div class="table-wrap"><table>
      <thead><tr>
        <th>Produit</th><th class="num">Stock</th><th class="num">Vendu (${num(days)} j)</th>
        <th class="num">Moy./jour</th><th class="num">Couverture</th><th class="num hide-mobile">Rotation</th>
        <th class="num hide-mobile">Valeur</th><th>Action</th>
      </tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td><div class="strong small">${esc(r.name)}</div>
          <div class="small muted">${esc(r.sku || '')} ${r.state === 'out' ? '· <span class="pill pill-danger">rupture</span>' : r.state === 'low' ? '· <span class="pill pill-warning">bas</span>' : ''}</div></td>
        <td class="num">${num(r.stock)}</td>
        <td class="num">${num(r.soldQty)}</td>
        <td class="num">${num(r.avgDaily)}</td>
        <td class="num">${coverageLabel(r)}${r.stockoutDate ? `<div class="small muted">rupture ${esc(r.stockoutDate)}</div>` : ''}</td>
        <td class="num hide-mobile">${r.rotation !== null && r.rotation !== undefined ? `${num(r.rotation)}×` : '<span class="muted">—</span>'}</td>
        <td class="num hide-mobile">${money(r.stockValue)}</td>
        <td>${r.orderNow ? '<span class="pill pill-warning">À commander</span>' : r.coverageDays !== null && r.coverageDays > 30 ? '<span class="pill">Stock dormant</span>' : '<span class="pill pill-success">OK</span>'}</td>
      </tr>`).join('')}</tbody>
    </table></div>`;
  }

  function exportCsv() {
    const rows = filtered();
    const csv = toCSV([
      ['Produit', 'Code', 'Stock', 'Seuil', 'Vendu', 'Moyenne/jour', 'Couverture (jours)', 'Rotation', 'Valeur stock', 'Date rupture prévue', 'Action'],
      ...rows.map((r) => [r.name, r.sku || '', r.stock, r.threshold, r.soldQty, r.avgDaily, r.coverageDays ?? '', r.rotation ?? '', r.stockValue, r.stockoutDate || '', r.orderNow ? 'À commander' : '']),
    ]);
    downloadText(`indicateurs-stock-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${csv}`, 'text/csv;charset=utf-8');
    toast('Indicateurs exportés', { type: 'success' });
  }

  await load();
}
