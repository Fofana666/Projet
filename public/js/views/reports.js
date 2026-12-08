import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, fmtDate, downloadText, toCSV,
} from '../ui.js';

export async function renderReports(root, ctx) {
  let days = 7;
  let report = null;

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  async function load() {
    try {
      report = await api.get(`/api/stats/report?days=${days}`);
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
      return;
    }
    paint();
  }

  function paint() {
    const r = report;
    const maxDay = Math.max(...r.byDay.map((d) => d.total), 1);
    const todayKey = new Date().toISOString().slice(0, 10);

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px">
            <div class="segmented">
              ${[[1, "Aujourd'hui"], [7, '7 jours'], [30, '30 jours'], [90, '90 jours']]
    .map(([v, l]) => `<button data-days="${v}" class="${days === v ? 'active' : ''}">${l}</button>`).join('')}
            </div>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="r-csv">${icon('download')} Export CSV</button>
            <button class="btn btn-sm" id="r-print">${icon('print')} Imprimer</button>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat">
            <div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">💰</div>
            <div class="stat-label">Chiffre d'affaires</div>
            <div class="stat-value">${money(r.revenue)}</div>
            <div class="stat-hint">${num(r.salesCount)} vente(s) · panier moyen ${money(r.averageTicket)}</div>
          </div>
          <div class="stat">
            <div class="stat-icon">📈</div>
            <div class="stat-label">Marge brute</div>
            <div class="stat-value" style="color:${r.grossMargin >= 0 ? 'var(--brand-600)' : 'var(--red-500)'}">${money(r.grossMargin)}</div>
            <div class="stat-hint">CA − coût d'achat − remises</div>
          </div>
          <div class="stat">
            <div class="stat-icon">💸</div>
            <div class="stat-label">Dépenses</div>
            <div class="stat-value sm">${money(r.expenses)}</div>
            <div class="stat-hint">+ achats ${money(r.purchases)}</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🏦</div>
            <div class="stat-label">Résultat estimé</div>
            <div class="stat-value" style="color:${r.netEstimate >= 0 ? 'var(--brand-600)' : 'var(--red-500)'}">${money(r.netEstimate)}</div>
            <div class="stat-hint">Marge − dépenses</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-head"><h3>${icon('chart')} Recettes jour par jour</h3></div>
            <div class="card-pad">
              ${r.byDay.length ? `
              <div class="chart" style="height:190px">
                ${r.byDay.map((d) => `
                  <div class="chart-col">
                    <div class="chart-bar ${d.date === todayKey ? 'today' : ''}"
                      data-v="${money(d.total)} · ${d.count} vente(s)"
                      style="height:${Math.max(3, Math.round((d.total / maxDay) * 100))}%"></div>
                    <div class="chart-label">${new Date(`${d.date}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</div>
                  </div>`).join('')}
              </div>` : emptyState('📉', 'Aucune donnée sur la période')}
            </div>
          </div>

          <div class="card">
            <div class="card-head"><h3>${icon('users')} Performance par caissier</h3></div>
            <div class="card-pad">
              ${r.byCashier.length ? r.byCashier.map((c) => {
    const max = r.byCashier[0].revenue || 1;
    return `<div class="bar-line">
                  <div class="blabel" style="width:110px">${esc(c.name)}</div>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.round((c.revenue / max) * 100)}%"></div></div>
                  <div class="bval">${money(c.revenue)}</div>
                </div>
                <div class="small muted" style="margin:-6px 0 10px 110px">${c.count} vente(s)</div>`;
  }).join('') : emptyState('👤', 'Aucun caissier actif')}
            </div>
          </div>
        </div>

        <div class="grid-3">
          <div class="card card-pad">
            <h3 style="font-size:.92rem;margin-bottom:12px">${icon('wallet')} Modes de paiement</h3>
            ${Object.keys(r.byPayment).length ? Object.entries(r.byPayment).map(([k, v]) => {
    const total = Object.values(r.byPayment).reduce((a, b) => a + b, 0) || 1;
    return `<div class="bar-line">
                <div class="blabel" style="width:88px">${esc(k)}</div>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.round((v / total) * 100)}%"></div></div>
                <div class="bval">${Math.round((v / total) * 100)}%</div>
              </div>`;
  }).join('') : emptyState('💵', 'Aucune vente')}
          </div>

          <div class="card card-pad">
            <h3 style="font-size:.92rem;margin-bottom:12px">${icon('alert')} Points de vigilance</h3>
            <div class="stack" style="gap:8px">
              <div class="insight ${r.cancelled > 0 ? 'warning' : 'success'}">
                <span class="ii">${r.cancelled > 0 ? '↩️' : '✅'}</span>
                <div>${r.cancelled} annulation(s) sur la période${r.cancelled > 3 ? ' — vérifiez les motifs.' : '.'}</div>
              </div>
              <div class="insight info"><span class="ii">🏷️</span>
                <div>${money(r.discounts)} de remises accordées.</div></div>
              <div class="insight info"><span class="ii">🧮</span>
                <div>Coût des marchandises vendues : ${money(r.cost)}.</div></div>
            </div>
          </div>

          <div class="card card-pad">
            <h3 style="font-size:.92rem;margin-bottom:12px">${icon('file')} À retenir</h3>
            <div class="stack" style="gap:9px" id="r-insights">
              <div class="skeleton" style="height:34px"></div>
              <div class="skeleton" style="height:34px"></div>
            </div>
          </div>
        </div>
      </div>`;

    root.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => {
      days = Number(b.dataset.days);
      load();
    }));
    /* le sélecteur de période est rendu au-dessus ; load() repeint tout */
    root.querySelector('#r-print').addEventListener('click', () => window.print());
    root.querySelector('#r-csv').addEventListener('click', () => {
      const rows = [['Date', 'Recettes', 'Nombre de ventes']];
      for (const d of report.byDay) rows.push([d.date, d.total, d.count]);
      rows.push([]);
      rows.push(['Total', report.revenue, report.salesCount]);
      downloadText(`rapport-${days}j-${new Date().toISOString().slice(0, 10)}.csv`,
        `\uFEFF${toCSV(rows)}`, 'text/csv;charset=utf-8');
      toast('Rapport exporté', { type: 'success' });
    });

    api.get('/api/insights').then(({ insights }) => {
      const box = root.querySelector('#r-insights');
      if (!box) return;
      box.innerHTML = insights.slice(0, 4).map((i) =>
        `<div class="insight ${i.severity}"><span class="ii">${i.icon}</span><div>${esc(i.text)}</div></div>`).join('');
    }).catch(() => {});
  }

  await load();
}
