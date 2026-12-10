import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, downloadText, toCSV,
} from '../ui.js';

/* ==================================================================
   Finance & performance : l'écran que le propriétaire ouvre le soir.
   CA, marge, dépenses, résultat, courbe, moyens de paiement,
   meilleurs produits, produits qui dorment, crédit clients.
   ================================================================== */

export async function renderFinance(root, ctx) {
  let days = 14;
  let data = null;
  let products = null;

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      [data, products] = await Promise.all([
        api.get(`/api/stats/overview?days=${days}`),
        api.get(`/api/stats/products?days=${days}`),
      ]);
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function sparkline(series) {
    const max = Math.max(...series.map((s) => s.total), 1);
    const w = 100;
    const pts = series.map((s, i) => {
      const x = series.length === 1 ? w / 2 : (i / (series.length - 1)) * w;
      const y = 34 - (s.total / max) * 30;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    }).join(' ');
    return `<svg viewBox="0 0 100 36" preserveAspectRatio="none" class="sparkline" aria-hidden="true">
      <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
      <polyline points="0,36 ${pts} 100,36" fill="currentColor" opacity=".10" stroke="none"/>
    </svg>`;
  }

  function paint() {
    const d = data;
    const maxDay = Math.max(...d.series.map((s) => s.total), 1);
    const bestDay = d.series.reduce((a, b) => (b.total > a.total ? b : a), d.series[0]);
    const methods = Object.entries(d.byMethod || {}).sort((a, b) => b[1] - a[1]);
    const methodTotal = methods.reduce((s, [, v]) => s + v, 0) || 1;
    const totalPromo = 0;
    const peak = d.byHour.reduce((a, b) => (b.total > a.total ? b : a), d.byHour[0]);

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <div class="segmented">
              ${[[7, '7 jours'], [14, '14 jours'], [30, '30 jours'], [90, '90 jours']]
    .map(([v, l]) => `<button data-days="${v}" class="${days === v ? 'active' : ''}">${l}</button>`).join('')}
            </div>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="f-print">${icon('print')} Imprimer</button>
            <button class="btn btn-sm btn-primary" id="f-csv">${icon('download')} Exporter</button>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat">
            <div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">💰</div>
            <div class="stat-label">Chiffre d'affaires</div>
            <div class="stat-value">${money(d.revenue)}</div>
            <div class="stat-hint">${num(d.tickets)} ticket(s) · panier moyen ${money(d.averageTicket)}</div>
            <div class="spark-wrap" style="color:var(--brand-600)">${sparkline(d.series)}</div>
          </div>
          <div class="stat">
            <div class="stat-icon">📈</div>
            <div class="stat-label">Marge brute</div>
            <div class="stat-value" style="color:${d.margin >= 0 ? 'var(--brand-600)' : 'var(--red-500)'}">${money(d.margin)}</div>
            <div class="stat-hint">${d.marginPct}% du chiffre d'affaires</div>
          </div>
          <div class="stat">
            <div class="stat-icon">💸</div>
            <div class="stat-label">Dépenses</div>
            <div class="stat-value sm">${money(d.expenses)}</div>
            <div class="stat-hint">loyer, transport, salaires…</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🏦</div>
            <div class="stat-label">Résultat net</div>
            <div class="stat-value" style="color:${d.netAfterExpenses >= 0 ? 'var(--brand-600)' : 'var(--red-500)'}">${money(d.netAfterExpenses)}</div>
            <div class="stat-hint">marge − dépenses</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-head"><h3>${icon('chart')} Recettes jour par jour</h3>
              <div class="spacer"></div>
              <span class="small muted">Meilleur : ${bestDay ? new Date(`${bestDay.date}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : '—'} · ${money(bestDay?.total || 0)}</span>
            </div>
            <div class="card-pad">
              <div class="chart" style="height:200px">
                ${d.series.map((s) => `
                  <div class="chart-col">
                    <div class="chart-bar" data-v="${money(s.total)} · ${s.count} vente(s)"
                      style="height:${Math.max(3, Math.round((s.total / maxDay) * 100))}%"></div>
                    <div class="chart-label">${new Date(`${s.date}T12:00:00`).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</div>
                  </div>`).join('')}
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-head"><h3>${icon('wallet')} Encaissements par moyen</h3></div>
            <div class="card-pad">
              ${methods.length ? methods.map(([k, v]) => `
                <div style="margin-bottom:13px">
                  <div class="row" style="justify-content:space-between;font-size:.86rem;font-weight:600">
                    <span>${esc(k)}</span><span>${money(v)} <span class="muted small">${Math.round((v / methodTotal) * 100)}%</span></span>
                  </div>
                  <div class="bar-track" style="height:7px;margin-top:5px">
                    <div class="bar-fill" style="width:${Math.round((v / methodTotal) * 100)}%"></div>
                  </div>
                </div>`).join('') : emptyState('wallet', 'Aucun encaissement', 'Les ventes de la période apparaîtront ici.')}
              <div class="insight info" style="margin-top:6px">
                <span class="ii">🕒</span>
                <div><strong>Heure de pointe :</strong> ${peak?.hour ?? 0}h–${(peak?.hour ?? 0) + 1}h
                  (${money(peak?.total || 0)}). Programmez vos réassorts avant ce créneau.</div>
              </div>
            </div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-head"><h3>${icon('spark')} Meilleures ventes</h3>
              <div class="spacer"></div><span class="small muted">${days} jours</span>
            </div>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Produit</th><th class="r">Qté</th><th class="r">CA</th><th class="r">Marge</th></tr></thead>
                <tbody>
                  ${products.best.length ? products.best.map((p) => `
                    <tr><td><strong>${esc(p.name)}</strong></td>
                      <td class="r">${num(p.qty)}</td>
                      <td class="r">${money(p.total)}</td>
                      <td class="r" style="color:${p.margin >= 0 ? 'var(--brand-600)' : 'var(--red-500)'}">
                        ${money(p.margin)} <span class="muted small">${p.marginPct}%</span></td></tr>`).join('')
    : `<tr><td colspan="4">${emptyState('box', 'Aucune vente', 'Sur la période choisie.')}</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <div class="card-head"><h3>${icon('clock')} Produits qui dorment</h3>
              <div class="spacer"></div><span class="small muted">capital immobilisé</span>
            </div>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Produit</th><th class="r">Stock</th><th class="r">Valeur</th></tr></thead>
                <tbody>
                  ${products.idle.length ? products.idle.map((p) => `
                    <tr><td>${esc(p.name)}</td><td class="r">${num(p.stock)}</td><td class="r">${money(p.value)}</td></tr>`).join('')
    : `<tr><td colspan="3"><div class="insight success" style="margin:0">
        <span class="ii">✅</span><div>Tous vos produits se vendent : aucun stock dormant détecté.</div></div></td></tr>`}
                </tbody>
              </table>
            </div>
            <div class="card-pad" style="padding-top:0">
              <div class="row" style="gap:8px;flex-wrap:wrap">
                <span class="pill">Stock au prix d'achat : ${money(products.stockValue)}</span>
                <span class="pill pill-info">Valeur de vente : ${money(products.stockSaleValue)}</span>
              </div>
              <div class="hint" style="margin-top:8px">Marge potentielle sur le stock actuel :
                <strong>${money(products.stockSaleValue - products.stockValue)}</strong></div>
            </div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card card-pad">
            <h3 style="margin:0 0 10px;font-size:.95rem">${icon('users')} Crédit clients</h3>
            <div class="row" style="gap:14px;align-items:flex-end">
              <div>
                <div class="stat-label">Total dû</div>
                <div class="stat-value sm" style="color:var(--amber-600)">${money(d.credit.total)}</div>
              </div>
              <div>
                <div class="stat-label">Clients concernés</div>
                <div class="stat-value sm">${num(d.credit.clients)}</div>
              </div>
            </div>
            <p class="muted small" style="margin:10px 0 0">Relancez-les en un clic depuis
              <strong>Clients &amp; crédits</strong> : un message WhatsApp reprend le solde exact.</p>
          </div>
          <div class="card card-pad">
            <h3 style="margin:0 0 10px;font-size:.95rem">${icon('spark')} Fidélité</h3>
            <div class="row" style="gap:14px;align-items:flex-end">
              <div>
                <div class="stat-label">Membres</div>
                <div class="stat-value sm">${num(d.loyalty.members)}</div>
              </div>
              <div>
                <div class="stat-label">Points en circulation</div>
                <div class="stat-value sm">${num(d.loyalty.totalPoints)}</div>
              </div>
              <div>
                <div class="stat-label">Valeur à honorer</div>
                <div class="stat-value sm">${money(d.loyalty.value)}</div>
              </div>
            </div>
            <p class="muted small" style="margin:10px 0 0">
              ${d.loyalty.enabled
    ? `Programme actif : 1 point par ${money(d.loyalty.pointPerAmount)} dépensés.`
    : 'Programme désactivé. Activez-le dans <strong>Fidélité</strong> pour faire revenir vos clients.'}</p>
          </div>
        </div>
      </div>`;

    root.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => {
      days = Number(b.dataset.days);
      load();
    }));
    root.querySelector('#f-print').addEventListener('click', () => window.print());
    root.querySelector('#f-csv').addEventListener('click', () => {
      const rows = [['Date', 'Ventes', 'Chiffre d\'affaires', 'Coût des marchandises', 'Marge']];
      for (const s of d.series) rows.push([s.date, s.count, Math.round(s.total), Math.round(s.cost), Math.round(s.total - s.cost)]);
      rows.push([]);
      rows.push(['Total', d.tickets, Math.round(d.revenue), Math.round(d.cost), Math.round(d.margin)]);
      rows.push(['Dépenses', '', Math.round(d.expenses)]);
      rows.push(['Résultat net', '', Math.round(d.netAfterExpenses)]);
      downloadText(`finance-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(rows), 'text/csv');
      toast('Export prêt', { type: 'success' });
    });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
