import { api, state } from '../api.js';
import {
  icon, money, moneyShort, num, fmtTime, timeAgo, esc, toast,
  emptyState, statePill, openModal, initials,
} from '../ui.js';
import { activityOf } from '../activities.js';

export async function renderDashboard(root, ctx) {
  let data;
  let feed = [];
  let storeStats = [];
  let orders = [];
  const pressing = activityOf(state.settings, state.stores, state.store) === 'pressing';
  try {
    [data] = await Promise.all([api.get('/api/stats/dashboard')]);
    try {
      const n = await api.get('/api/notifications?limit=25');
      feed = n.items;
    } catch { feed = []; }
    if (pressing) { try { orders = await api.get('/api/pressing-orders'); } catch { orders = []; } }
    if (state.user.role === 'owner') {
      try {
        const st = await api.get('/api/stores');
        storeStats = st.stats || [];
      } catch { storeStats = []; }
    }
  } catch (err) {
    root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    return;
  }
  if (!root.isConnected) return;
  const isOwner = state.user.role === 'owner';
  const boutique = activityOf(state.settings, state.stores, state.store) === 'boutique';
  const cur = state.settings.currency || 'FCFA';
  window.__gsCurrency = cur;

  const diff = data.today.revenue - data.yesterday.revenue;
  const diffPct = data.yesterday.revenue > 0
    ? Math.round((diff / data.yesterday.revenue) * 100) : null;
  const maxSeries = Math.max(...data.series.map((s) => s.total), 1);
  const todayKey = new Date().toISOString().slice(0, 10);

  root.innerHTML = `
    <div class="stack">
      ${isOwner ? ownerHero(data, diffPct) : cashierHero(data)}
      ${isOwner && boutique ? `<div class="shop-actions dashboard-actions"><button class="shop-action primary" data-goto="pos"><span aria-hidden="true">🛒</span><strong>Vendre</strong><small>Ouvrir la caisse</small></button><button class="shop-action" data-goto="products"><span aria-hidden="true">📦</span><strong>Mes produits</strong><small>Prix et stock</small></button><button class="shop-action" data-goto="sales"><span aria-hidden="true">🧾</span><strong>Ventes</strong><small>Voir les reçus</small></button></div>` : ''}

      <div class="stats-grid">
        <div class="stat">
          <div class="stat-accent" style="background:var(--brand-500)"></div>
          <div class="stat-icon">💰</div>
          <div class="stat-label">Recettes du jour</div>
          <div class="stat-value">${money(data.today.revenue)}</div>
          <div class="stat-hint">
            ${diffPct === null ? 'Pas de vente hier' : diffPct >= 0
    ? `<span class="trend-up">▲ ${diffPct}%</span> vs hier (${money(data.yesterday.revenue)})`
    : `<span class="trend-down">▼ ${Math.abs(diffPct)}%</span> vs hier (${money(data.yesterday.revenue)})`}
          </div>
        </div>
        <div class="stat">
          <div class="stat-icon">🧾</div>
          <div class="stat-label">Ventes du jour</div>
          <div class="stat-value">${num(data.today.count)}</div>
          <div class="stat-hint">${num(data.today.items)} article(s) · panier moyen ${money(data.today.averageTicket)}</div>
          ${data.today.collected !== undefined ? `<div class="stat-hint" style="color:var(--brand-600)">${money(data.today.collected)} réellement encaissés</div>` : ''}
        </div>
        <div class="stat">
          <div class="stat-icon">${pressing ? '🧺' : '📦'}</div>
          <div class="stat-label">${pressing ? 'Commandes en cours' : 'Valeur du stock'}</div>
          <div class="stat-value sm">${pressing ? num(orders.filter((order) => order.status !== 'delivered').length) : money(data.stock.value)}</div>
          <div class="stat-hint">${pressing ? `${num(orders.filter((order) => order.status === 'ready').length)} prête(s) à retirer` : `${num(data.stock.products)} produits · ${num(data.stock.units)} unités`}</div>
        </div>
        <div class="stat">
          <div class="stat-icon">📝</div>
          <div class="stat-label">Crédits clients</div>
          <div class="stat-value sm" style="color:${data.creditDue > 0 ? 'var(--amber-600)' : 'inherit'}">${money(data.creditDue)}</div>
          <div class="stat-hint">Argent à recouvrer</div>
        </div>
      </div>

      ${!pressing && data.stock.alerts > 0 ? alertsBanner(data.alerts) : ''}

      <div class="grid-2">
        <div class="card">
          <div class="card-head">
            <h3>${icon('chart')} Chiffre d'affaires — 7 derniers jours</h3>
            <div class="spacer"></div>
            <span class="pill pill-info">${money(data.month.revenue)} sur 30 j</span>
          </div>
          <div class="card-pad">
            <div class="chart">
              ${data.series.map((s) => `
                <div class="chart-col" title="${esc(s.date)}">
                  <div class="chart-bar ${s.date === todayKey ? 'today' : ''}"
                       data-v="${money(s.total)}" style="height:${Math.max(3, Math.round((s.total / maxSeries) * 100))}%"></div>
                  <div class="chart-label">${esc(s.label.replace('.', ''))}</div>
                </div>`).join('')}
            </div>
            <div class="row small muted" style="margin-top:12px;justify-content:space-between;border-top:1px solid var(--border);padding-top:10px">
              <span>Marge brute 30 j : <strong class="strong" style="color:var(--brand-600)">${money(data.month.margin)}</strong></span>
              <span>${num(data.month.sales)} ventes</span>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>${icon('cart')} Dernières ventes</h3>
            <div class="spacer"></div>
            <button class="btn btn-sm" data-goto="sales">Tout voir</button>
          </div>
          <div class="table-wrap">
            ${data.recentSales.length === 0 ? emptyState('🧾', 'Aucune vente encore', 'Encaissez votre première vente depuis la Caisse.') : `
            <table>
              <tbody>
                ${data.recentSales.map((s) => `
                  <tr>
                    <td>
                      <div class="strong small">${esc(s.number)}</div>
                      <div class="muted" style="font-size:.72rem">${esc(s.cashierName)} · ${fmtTime(s.createdAt)}</div>
                    </td>
                    <td class="small soft truncate" style="max-width:170px">${esc(s.items.map((i) => `${i.qty}× ${i.name}`).join(', '))}</td>
                    <td class="num strong">${money(s.total)}</td>
                    <td style="text-align:right;width:1%">
                      ${s.cancelled ? '<span class="pill pill-danger">Annulée</span>'
    : s.due > 0 ? '<span class="pill pill-warning">Crédit</span>'
      : '<span class="pill pill-success">Payée</span>'}
                    </td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          ${pressing ? `<div class="card-head"><h3>${icon('box')} Commandes du pressing</h3><div class="spacer"></div><button class="btn btn-sm" data-goto="pressing">Ouvrir</button></div><div class="card-pad stack" style="gap:8px"><div class="insight info"><span class="ii">🧺</span><div>${num(orders.filter((order) => order.status !== 'delivered').length)} commande(s) en cours, dont ${num(orders.filter((order) => order.status === 'ready').length)} prête(s) à retirer.</div></div><button class="btn btn-primary" data-goto="pressing">Voir les commandes</button></div>` : `
          <div class="card-head"><h3>${icon('box')} État du stock</h3><div class="spacer"></div>
            <button class="btn btn-sm" data-goto="products">Gérer</button></div>
          <div class="card-pad stack" style="gap:10px">
            ${data.alerts.length === 0
    ? `<div class="insight success"><span class="ii">✅</span><div>Tous vos produits sont au-dessus du seuil d'alerte. Beau travail&nbsp;!</div></div>`
    : data.alerts.map((p) => `
              <div class="row" style="gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
                <div style="flex:1;min-width:0">
                  <div class="strong small truncate">${esc(p.name)}</div>
                  <div class="muted" style="font-size:.72rem">Seuil ${p.alertThreshold} · ${esc(p.unit || '')}</div>
                </div>
                <span class="pill ${p.state === 'out' ? 'pill-danger' : 'pill-warning'}">${p.state === 'out' ? 'Rupture' : `${p.stock} restant(s)`}</span>
              </div>`).join('')}
            ${data.topProducts.length ? `
              <div style="margin-top:6px">
                <div class="nav-group" style="padding-left:0">Meilleures ventes (30 j)</div>
                ${data.topProducts.map((p) => {
    const max = data.topProducts[0].sold || 1;
    return `<div class="bar-line">
                    <div class="blabel" title="${esc(p.name)}">${esc(p.name)}</div>
                    <div class="bar-track"><div class="bar-fill" style="width:${Math.round((p.sold / max) * 100)}%"></div></div>
                    <div class="bval">${num(p.sold)}</div>
                  </div>`;
  }).join('')}
              </div>` : ''}
          </div>`}
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('bell')} Activité en direct</h3><div class="spacer"></div>
            <span class="pill pill-success"><span class="dot-live"></span> temps réel</span></div>
          <div id="live-feed" style="max-height:390px;overflow-y:auto">
            ${feed.length ? feed.map(notifRow).join('')
    : emptyState('🔔', 'Aucune activité encore', 'Les ventes de vos caissiers apparaîtront ici en direct.')}
          </div>
        </div>
      </div>

      ${isOwner && storeStats.length > 1 ? `
      <div class="card">
        <div class="card-head"><h3>${icon('home')} Mes boutiques aujourd'hui</h3>
          <div class="spacer"></div>
          <button class="btn btn-sm" data-goto="settings">Gérer</button></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Boutique</th><th class="num">Recettes du jour</th>
              <th class="num hide-mobile">Ventes</th><th class="num hide-mobile">Valeur stock</th>
              <th class="num">Alertes</th></tr></thead>
            <tbody>
              ${storeStats.map((st) => `<tr>
                <td><div class="strong small">${esc(st.name)}</div></td>
                <td class="num strong">${money(st.today)}</td>
                <td class="num hide-mobile">${num(st.count)}</td>
                <td class="num hide-mobile muted">${money(st.stockValue)}</td>
                <td class="num">${st.alerts ? `<span class="pill pill-warning">${st.alerts}</span>` : '<span class="pill pill-success">0</span>'}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : ''}

      ${isOwner ? `
      <div class="card">
        <div class="card-head"><h3>${icon('chart')} Conseils pour votre commerce</h3>
          <div class="spacer"></div>
          <button class="btn btn-sm btn-ghost" id="reload-insights">${icon('refresh')} Actualiser</button></div>
        <div class="card-pad stack" id="insights-box" style="gap:9px">
          <div class="skeleton" style="height:38px"></div>
          <div class="skeleton" style="height:38px"></div>
        </div>
      </div>` : ''}
    </div>`;

  /* --- Actions --- */
  root.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => ctx.navigate(b.dataset.goto)));

  root.querySelector('#reload-insights')?.addEventListener('click', loadInsights);
  if (isOwner) loadInsights();

  /* Flux temps réel : mise à jour de la page sans recharger */
  window.__gsOnNotification = (notif) => {
    const feed = root.querySelector('#live-feed');
    if (feed) {
      feed.insertAdjacentHTML('afterbegin', notifRow(notif));
      feed.firstElementChild?.animate?.(
        [{ background: 'rgba(16,185,129,.18)' }, { background: 'transparent' }],
        { duration: 1600 },
      );
    }
    clearTimeout(window.__gsDashTimer);
    window.__gsDashTimer = setTimeout(() => {
      if (document.body.contains(root)) renderDashboard(root, ctx);
    }, 2500);
  };

  ctx.setCleanup(() => { window.__gsOnNotification = null; });

  async function loadInsights() {
    const box = root.querySelector('#insights-box');
    if (!box) return;
    try {
      const { insights } = await api.get('/api/insights');
      box.innerHTML = insights.length
        ? insights.map((i) => `<div class="insight ${i.severity}"><span class="ii">${i.icon}</span><div>${esc(i.text)}</div></div>`).join('')
        : `<div class="insight info"><span class="ii">💡</span><div>Pas encore assez de données. Encaissez quelques ventes.</div></div>`;
    } catch (err) {
      box.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  }
}

/* ------------------------------------------------------------------ */
function ownerHero(data, diffPct) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
  const firstName = (data.business.ownerName || state.user.name || '').split(' ')[0];
  return `
    <div class="card card-pad" style="background:linear-gradient(120deg, var(--brand-700), var(--brand-900));border:0;color:#fff;position:relative;overflow:hidden">
      <div style="position:absolute;right:-60px;top:-70px;width:230px;height:230px;border-radius:50%;background:rgba(255,255,255,.09)"></div>
      <div style="position:relative;display:flex;gap:16px;flex-wrap:wrap;align-items:center">
        <div style="flex:1;min-width:220px">
          <div style="font-size:.8rem;opacity:.8;font-weight:600">
            ${greeting} ${esc(firstName)} 👋
            ${state.stores.length > 1 ? ` · <span style="background:rgba(255,255,255,.16);padding:1px 7px;border-radius:6px">${esc(data.store?.name || '')}</span>` : ''}
          </div>
          <div style="font-size:1.5rem;font-weight:800;letter-spacing:-.03em;margin-top:2px">
            Aujourd'hui : ${money(data.today.revenue)}
          </div>
          <div style="font-size:.85rem;opacity:.85;margin-top:3px">
            ${data.today.count === 0
    ? 'Aucune vente pour le moment — la caisse est prête.'
    : `${data.today.count} vente(s) encaissée(s)${diffPct !== null && diffPct >= 0 ? `, ${diffPct}% de mieux qu'hier` : ''}.`}
          </div>
        </div>
        <div style="display:grid;gap:8px">
          <div style="background:rgba(255,255,255,.13);border-radius:12px;padding:9px 14px;font-size:.82rem">
            ${data.online > 0 ? '🟢 Une caisse est connectée' : '⚪ Aucune caisse connectée'}
          </div>
          <div style="background:rgba(255,255,255,.13);border-radius:12px;padding:9px 14px;font-size:.82rem">
            🔔 ${data.unreadNotifications} notification(s) non lue(s)
          </div>
        </div>
      </div>
    </div>`;
}

function cashierHero(data) {
  return `
    <div class="card card-pad" style="background:linear-gradient(120deg, var(--brand-600), var(--brand-800, #064e3b));border:0;color:#fff">
      <div style="font-size:.82rem;opacity:.85">Bonjour ${esc(state.user.name)}</div>
      <div style="font-size:1.45rem;font-weight:800;margin-top:2px">${money(data.today.revenue)} encaissés aujourd'hui</div>
      <div style="font-size:.85rem;opacity:.85;margin-top:3px">${data.today.count} vente(s) · panier moyen ${money(data.today.averageTicket)}</div>
    </div>`;
}

function alertsBanner(alerts) {
  const out = alerts.filter((a) => a.state === 'out');
  return `
    <div class="insight warning" style="align-items:center">
      <span class="ii">${out.length ? '🚫' : '⚠️'}</span>
      <div style="flex:1">
        <strong>${alerts.length} produit(s) à réapprovisionner</strong>
        ${out.length ? ` — dont ${out.length} en rupture totale.` : '.'}
        <span class="small" style="display:block;opacity:.85">${esc(alerts.slice(0, 4).map((a) => a.name).join(', '))}${alerts.length > 4 ? '…' : ''}</span>
      </div>
      <button class="btn btn-sm" data-goto="products">Voir</button>
    </div>`;
}

function notifRow(n) {
  return `
    <div class="notif-item ${n.read ? '' : 'unread'}">
      <div class="notif-ico ${n.severity}">${notifIcon(n.type)}</div>
      <div class="notif-body">
        <div class="notif-title">${esc(n.title)}</div>
        <div class="notif-msg">${esc(n.message)}</div>
        <div class="notif-meta"><span>${timeAgo(n.createdAt)}</span>${n.actor ? `<span>· ${esc(n.actor)}</span>` : ''}</div>
      </div>
    </div>`;
}

function notifIcon(type) {
  return {
    sale: '🧾', large_sale: '💰', credit: '📝', payment: '✅', low_stock: '⚠️',
    out_of_stock: '🚫', purchase: '📦', expense: '💸', login: '🔐', cancel: '↩️',
    inventory: '📋', info: 'ℹ️',
  }[type] || 'ℹ️';
}

