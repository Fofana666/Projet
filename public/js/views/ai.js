import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, emptyState, fmtDate, timeAgo, debounce,
} from '../ui.js';

/* =================================================================
   Écran Intelligence — le cerveau du logiciel
   Prévisions, réapprovisionnement, anomalies, rythme, assistant.
   ================================================================= */
export async function renderAI(root, ctx) {
  const isOwner = state.user.role === 'owner';
  let data = null;
  let tab = 'synthesis';
  let asked = [];

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  async function load() {
    try {
      data = await api.get('/api/ai/overview');
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
      return;
    }
    paint();
  }

  function paint() {
    const { briefing, plan, anomalies, rhythm, metrics, clients } = data;
    const cur = data.plan.currency;

    root.innerHTML = `
      <div class="stack">
        ${briefingCard(briefing, metrics, cur)}
        <div class="row" style="gap:7px;flex-wrap:wrap;margin-top:-6px">
          <span class="pill pill-info">${icon('chart')} ${esc(briefing.currency || cur)}</span>
          <span class="pill">Couverture ${plan.coverageDays} j</span>
          <span class="pill">Sécurité ${plan.safetyDays} j</span>
          <span class="pill">${data.provider === 'openai' ? 'Assistant IA en ligne' : 'Moteur local (hors ligne)'}</span>
        </div>

        <div class="stats-grid">
          ${statCard('🔮', 'Prévision de ventes', money(metrics.weekForecastRevenue),
    `≈ ${num(metrics.dailyForecastUnits)} unités / jour (7 j)`, 'var(--violet-500)')}
          ${statCard('⚠️', 'Produits à commander', num(metrics.soonToRupture),
    `${metrics.routesToRupture} déjà en rupture`, metrics.soonToRupture ? 'var(--amber-500)' : 'var(--brand-500)')}
          ${statCard('💤', 'Capital immobilisé', money(metrics.deadCapital),
    'Produits invendus depuis 30 j', 'var(--blue-500)')}
          ${statCard('🔍', 'Points à vérifier', num(metrics.anomalies),
    'Anomalies détectées (14 j)', metrics.anomalies ? 'var(--red-500)' : 'var(--brand-500)')}
        </div>

        <div class="card card-pad" style="padding:10px 14px">
          <div class="segmented" style="width:100%;display:grid;grid-template-columns:repeat(4,1fr);gap:4px" role="tablist" aria-label="Modules d’intelligence">
            ${[['synthesis', '✨ Synthèse'], ['reorder', '🛒 Réappro'], ['analysis', '📊 Analyse'], ['ask', '💬 Assistant']]
    .map(([v, l]) => `<button type="button" role="tab" aria-selected="${tab === v}" data-tab="${v}" class="${tab === v ? 'active' : ''}" style="font-size:.8rem">${l}</button>`).join('')}
          </div>
        </div>

        <div id="ai-body"></div>
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      tab = b.dataset.tab;
      root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
      renderTab();
    }));
    root.querySelector('#send-briefing')?.addEventListener('click', sendBriefing);
    root.querySelector('#refresh-ai')?.addEventListener('click', () => {
      toast('Recalcul des prévisions…', { type: 'info' });
      load();
    });

    renderTab();
  }

  function briefingCard(b, metrics, cur) {
    const ratio = b.yesterdayRevenue > 0
      ? Math.round(((b.todayRevenue - b.yesterdayRevenue) / b.yesterdayRevenue) * 100) : null;
    return `
      <div class="card card-pad" style="background:linear-gradient(125deg,#1e1b4b,#312e81 55%,#0f766e);border:0;color:#fff;position:relative;overflow:hidden">
        <div style="position:absolute;right:-70px;top:-80px;width:250px;height:250px;border-radius:50%;background:rgba(255,255,255,.08)"></div>
        <div class="row" style="gap:14px;align-items:flex-start;position:relative">
          <div style="font-size:2rem">🤖</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:.78rem;opacity:.75;font-weight:600;letter-spacing:.06em;text-transform:uppercase">
              Briefing intelligent · ${esc(fmtDate(b.at, false))}
            </div>
            <div style="font-size:1.35rem;font-weight:800;margin-top:2px">
              Aujourd'hui : ${money(b.todayRevenue, cur)}
              ${ratio !== null ? `<span style="font-size:.8rem;font-weight:600;background:rgba(255,255,255,.16);padding:2px 8px;border-radius:999px;margin-left:6px">
                ${ratio >= 0 ? '▲' : '▼'} ${Math.abs(ratio)} %</span>` : ''}
            </div>
            <div style="font-size:.83rem;opacity:.85;margin-top:4px">
              ${b.alerts} produit(s) à réapprovisionner · ${b.anomalies} point(s) à vérifier · stock ${money(b.stockValue, cur)}
            </div>
          </div>
          <div style="display:grid;gap:7px">
            <button class="btn btn-sm" id="send-briefing" style="background:rgba(255,255,255,.16);border:0;color:#fff">
              💬 Recevoir sur WhatsApp
            </button>
            <button class="btn btn-sm" id="refresh-ai" style="background:rgba(255,255,255,.1);border:0;color:#fff">
              ${icon('refresh')} Recalculer
            </button>
          </div>
        </div>
      </div>`;
  }

  function statCard(emo, label, value, hint, color) {
    return `<div class="stat">
      <div class="stat-accent" style="background:${color}"></div>
      <div class="stat-icon">${emo}</div>
      <div class="stat-label">${esc(label)}</div>
      <div class="stat-value sm">${value}</div>
      <div class="stat-hint">${esc(hint)}</div>
    </div>`;
  }

  /* ----------------------- Onglets -------------------------- */
  function renderTab() {
    const box = root.querySelector('#ai-body');
    if (!box) return;
    if (tab === 'synthesis') box.innerHTML = tabSynthesis();
    else if (tab === 'reorder') box.innerHTML = tabReorder();
    else if (tab === 'analysis') box.innerHTML = tabAnalysis();
    else box.innerHTML = tabAsk();

    if (tab === 'synthesis' || tab === 'analysis') {
      // le graphique est injecté après le rendu (élément #hour-chart)
      setTimeout(() => {
        const host = box.querySelector('#hour-chart');
        if (host) host.innerHTML = hourBars(data.rhythm.byHour);
      }, 20);
    }
    if (tab === 'ask') bindAsk(box);
    box.querySelectorAll('[data-ai-tab]').forEach((button) => button.addEventListener('click', () => {
      tab = button.dataset.aiTab;
      root.querySelectorAll('[data-tab]').forEach((item) => {
        item.classList.toggle('active', item.dataset.tab === tab);
        item.setAttribute('aria-selected', String(item.dataset.tab === tab));
      });
      renderTab();
    }));
    const askFromSynthesis = () => {
      const shortcut = box.querySelector('#ai-question-shortcut');
      const question = shortcut?.value.trim();
      if (!question) { shortcut?.focus(); return; }
      tab = 'ask';
      root.querySelectorAll('[data-tab]').forEach((item) => {
        item.classList.toggle('active', item.dataset.tab === tab);
        item.setAttribute('aria-selected', String(item.dataset.tab === tab));
      });
      renderTab();
      const input = root.querySelector('#ai-question');
      if (input) {
        input.value = question;
        root.querySelector('#ai-send')?.click();
      }
    };
    box.querySelector('#ai-ask-shortcut')?.addEventListener('click', askFromSynthesis);
    box.querySelector('#ai-question-shortcut')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') askFromSynthesis();
    });
    box.querySelector('#copy-briefing')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(data.briefing.text);
        toast('Briefing copié', { type: 'success' });
      } catch { toast('Copie impossible sur ce navigateur', { type: 'warning' }); }
    });
    box.querySelector('#export-reorder')?.addEventListener('click', exportReorder);
  }

  function priorityActions() {
    const actions = [];
    for (const product of data.plan.alerts) {
      const urgency = product.urgency === 'rupture' || product.urgency === 'critique' ? 'danger' : 'warning';
      actions.push({
        rank: product.urgency === 'rupture' ? 0 : product.urgency === 'critique' ? 1 : 2,
        tone: urgency,
        icon: product.urgency === 'rupture' ? '🚨' : '📦',
        title: product.urgency === 'rupture' ? `Rupture : ${product.name}` : `Surveiller ${product.name}`,
        detail: `${product.daysLeft === null ? 'Stock à vérifier' : `Rupture estimée dans ${Math.max(0, Math.round(product.daysLeft))} j`} · commander ${num(product.suggestedQty)} ${product.unit || 'unité(s)'}`,
        target: 'reorder',
        label: 'Voir le réappro',
      });
    }
    for (const anomaly of data.anomalies) {
      actions.push({
        rank: anomaly.severity === 'danger' ? 0 : 2,
        tone: anomaly.severity === 'danger' ? 'danger' : 'warning',
        icon: anomaly.severity === 'danger' ? '🚨' : '🔎',
        title: anomaly.title,
        detail: anomaly.detail,
        target: 'analysis',
        label: 'Examiner',
      });
    }
    if (isOwner) {
      for (const client of data.clients.filter((item) => item.due > 0).slice(0, 3)) {
        actions.push({
          rank: 2,
          tone: 'warning',
          icon: '🧾',
          title: `Crédit à suivre : ${client.name}`,
          detail: `${money(client.due)} à recouvrer · ${client.purchases} achat(s)`,
          target: 'analysis',
          label: 'Voir les clients',
        });
      }
      for (const product of data.plan.deadStock.slice(0, 2)) {
        actions.push({
          rank: 3,
          tone: 'info',
          icon: '💤',
          title: `Capital immobilisé : ${product.name}`,
          detail: `${num(product.stock)} en stock sans vente récente · ${money(product.capital)}`,
          target: 'reorder',
          label: 'Voir le stock',
        });
      }
    }
    return actions.sort((a, b) => a.rank - b.rank).slice(0, 6);
  }

  function tabSynthesis() {
    const b = data.briefing;
    const actions = priorityActions();
    const rhythm = data.rhythm;
    const todayVsYesterday = b.yesterdayRevenue > 0
      ? Math.round(((b.todayRevenue - b.yesterdayRevenue) / b.yesterdayRevenue) * 100)
      : null;
    return `
      <div class="stack">
        <div class="grid-2">
          <div class="card">
            <div class="card-head"><h3>🧭 Priorités réunies</h3><div class="spacer"></div>
              <span class="pill ${actions.some((a) => a.tone === 'danger') ? 'pill-danger' : 'pill-info'}">${actions.length} action(s)</span></div>
            <div class="card-pad stack" style="gap:9px">
              ${actions.length ? actions.map((action) => `
                <div class="insight ${action.tone}"><span class="ii">${action.icon}</span>
                  <div style="flex:1;min-width:0"><strong>${esc(action.title)}</strong><br/>${esc(action.detail)}
                    <div style="margin-top:6px"><button type="button" class="btn btn-sm" data-ai-tab="${action.target}">${esc(action.label)} →</button></div>
                  </div>
                </div>`).join('')
    : '<div class="insight success"><span class="ii">✅</span><div>Aucune priorité urgente détectée. Continuez à suivre vos ventes et vos stocks.</div></div>'}
            </div>
          </div>

          <div class="card">
            <div class="card-head"><h3>📈 Activité & prévisions</h3></div>
            <div class="card-pad stack" style="gap:12px">
              <div class="row"><span class="stat-label">Ventes aujourd’hui</span><span class="spacer"></span><strong>${money(b.todayRevenue)}${todayVsYesterday !== null ? ` · ${todayVsYesterday >= 0 ? '+' : ''}${todayVsYesterday} % vs hier` : ''}</strong></div>
              <div class="row"><span class="stat-label">Prévision · 7 jours</span><span class="spacer"></span><strong>${money(data.metrics.weekForecastRevenue)}</strong></div>
              <div class="row"><span class="stat-label">Rythme de vente</span><span class="spacer"></span><strong>${money(rhythm.averageDailyRevenue)} / jour actif</strong></div>
              <div class="row"><span class="stat-label">Meilleur jour</span><span class="spacer"></span><strong>${rhythm.bestDay?.name ? esc(rhythm.bestDay.name) : 'Données insuffisantes'}</strong></div>
              <div class="row"><span class="stat-label">Heure de pointe</span><span class="spacer"></span><strong>${rhythm.peakHour?.hour !== undefined ? `${num(rhythm.peakHour.hour)} h` : '—'}</strong></div>
              ${isOwner ? `<div class="insight info"><span class="ii">💳</span><div>Crédits clients à recouvrer : <strong>${money(b.due)}</strong></div></div>` : ''}
              <div class="small muted">Estimations indicatives calculées à partir de l’historique de cette boutique.</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>📝 Briefing du commerce</h3><div class="spacer"></div>
            <button type="button" class="btn btn-sm" id="copy-briefing">Copier</button></div>
          <div class="card-pad">
            <div class="receipt" style="white-space:pre-wrap;font-size:.84rem;line-height:1.65">${esc(b.text)}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>💬 Demandez à votre assistant IA</h3><div class="spacer"></div>
            <button type="button" class="btn btn-sm btn-soft" data-ai-tab="ask">Ouvrir l’assistant →</button></div>
          <div class="card-pad">
            <div class="row" style="gap:8px;flex-wrap:nowrap">
              <input class="input" id="ai-question-shortcut" aria-label="Question à l’assistant IA" placeholder="Ex. quels produits dois-je commander ?" style="flex:1;min-width:0" />
              <button type="button" class="btn btn-primary" id="ai-ask-shortcut">${icon('search')} Demander</button>
            </div>
            <div class="small muted" style="margin-top:8px">Le moteur local relie stock, ventes et réapprovisionnement. Les réponses restent limitées à vos droits.</div>
          </div>
        </div>
      </div>`;
  }

  function tabReorder() {
    const plan = data.plan;
    return `
      <div class="stack">
        <div class="stats-grid">
          ${statCard('🛒', 'Produits à commander', num(plan.toOrder.length), 'Selon les ventes des 30 derniers jours', 'var(--brand-500)')}
          ${statCard('💰', 'Budget nécessaire', money(plan.investment), `Couverture ${plan.coverageDays} j + sécurité ${plan.safetyDays} j`, 'var(--amber-500)')}
          ${statCard('📈', 'Revenus attendus', money(plan.potentialRevenue), 'Si tout est vendu au prix actuel', 'var(--brand-600)')}
          ${statCard('💤', 'Argent dormant', money(plan.deadCapital), `${plan.deadStock.length} produit(s) sans vente`, 'var(--red-500)')}
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('box')} Plan de réapprovisionnement</h3>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="export-reorder">${icon('download')} Exporter</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr>
                <th>Produit</th><th>Urgence</th><th class="num">Stock</th>
                <th class="num">Ventes 30 j</th><th class="num">Prévision / jour</th>
                <th class="num">Rupture dans</th><th class="num">Commander</th><th class="num hide-mobile">Coût</th>
              </tr></thead>
              <tbody>
                ${plan.rows.filter((r) => r.suggestedQty > 0 || ['rupture', 'critique'].includes(r.urgency)).map((r) => `
                  <tr>
                    <td>
                      <div class="row" style="gap:8px;flex-wrap:nowrap">
                        ${r.image ? `<img src="${esc(r.image)}" style="width:32px;height:32px;border-radius:7px;object-fit:cover" />` : ''}
                        <div style="min-width:0">
                          <div class="strong small truncate">${esc(r.name)}</div>
                          <div class="muted" style="font-size:.69rem">${money(r.price)} · marge ${r.marginPct} %</div>
                        </div>
                      </div>
                    </td>
                    <td>${urgencyPill(r)}</td>
                    <td class="num">${num(r.stock)} <span class="muted small">${esc(r.unit)}</span></td>
                    <td class="num">${num(r.sold30)}</td>
                    <td class="num">${r.dailyForecast > 0 ? num(Number(r.dailyForecast).toFixed(1)) : '<span class="muted">—</span>'}</td>
                    <td class="num ${r.daysLeft !== null && r.daysLeft <= 3 ? 'strong' : ''}"
                        style="${r.daysLeft !== null && r.daysLeft <= 3 ? 'color:var(--red-500)' : ''}">
                      ${r.daysLeft === null ? '<span class="muted">—</span>' : `${Math.max(0, Math.round(r.daysLeft))} j`}
                    </td>
                    <td class="num strong" style="color:var(--brand-600)">${r.suggestedQty > 0 ? `+${r.suggestedQty}` : '0'}</td>
                    <td class="num muted hide-mobile">${money(r.suggestedCost)}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>

        ${plan.deadStock.length ? `
        <div class="card">
          <div class="card-head"><h3>💤 Produits qui dorment (capital immobilisé)</h3></div>
          <div class="card-pad stack" style="gap:8px">
            <div class="insight warning"><span class="ii">💡</span>
              <div>Ces produits n'ont pas été vendus depuis 30 jours : ${money(plan.deadCapital)} immobilisés.
              Faites une promotion, un lot avec un produit qui marche, ou renvoyez-les au fournisseur.</div></div>
            ${plan.deadStock.slice(0, 10).map((r) => `
              <div class="row" style="gap:10px;border-bottom:1px solid var(--border);padding:7px 0">
                <div style="flex:1;min-width:0"><div class="strong small truncate">${esc(r.name)}</div>
                <div class="muted" style="font-size:.71rem">${num(r.stock)} en stock · valeur ${money(r.capital)}</div></div>
                <span class="pill pill-warning">${money(r.capital)}</span>
              </div>`).join('')}
          </div>
        </div>` : ''}
      </div>`;
  }

  function urgencyPill(r) {
    const map = {
      rupture: ['pill-danger', 'rupture'],
      critique: ['pill-danger', 'critique'],
      bientot: ['pill-warning', 'bientôt'],
      bas: ['pill-info', 'stock bas'],
      ok: ['pill-success', 'correct'],
    };
    const [cls, label] = map[r.urgency] || map.ok;
    return `<span class="pill ${cls}">${label}</span>`;
  }

  function tabAnalysis() {
    const { anomalies, clients, rhythm } = data;
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('alert')} Anomalies détectées</h3>
            <div class="spacer"></div><span class="pill">${data.metrics.anomalies}</span></div>
          <div class="card-pad stack" style="gap:9px">
            ${anomalies.length ? anomalies.map((a) => `
              <div class="insight ${a.severity}">
                <span class="ii">${a.severity === 'danger' ? '🚨' : a.severity === 'warning' ? '⚠️' : '🔍'}</span>
                <div><strong>${esc(a.title)}</strong><br/>${esc(a.detail)}
                ${a.advice ? `<br/><span class="small" style="opacity:.85">👉 ${esc(a.advice)}</span>` : ''}</div>
              </div>`).join('')
    : '<div class="insight success"><span class="ii">✅</span><div>Aucune anomalie détectée. Les ventes, annulations et stocks sont cohérents.</div></div>'}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('users')} Vos clients</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Client</th><th>Segment</th><th class="num">Total</th><th class="num">Dette</th></tr></thead>
              <tbody>
                ${clients.length ? clients.map((c) => `<tr>
                  <td><div class="strong small truncate">${esc(c.name)}</div>
                    <div class="muted" style="font-size:.69rem">
                      ${c.daysSince !== null ? `dernier achat il y a ${c.daysSince} j` : 'aucun achat'} · ${c.purchases} achat(s)</div></td>
                  <td><span class="pill ${c.segment === 'fidèle' ? 'pill-success' : c.segment === 'à recouvrer' ? 'pill-warning' : ''}">${esc(c.segment)}</span></td>
                  <td class="num strong">${money(c.total)}</td>
                  <td class="num" style="${c.due ? 'color:var(--amber-600);font-weight:700' : ''}">${c.due ? money(c.due) : '—'}</td>
                </tr>`).join('') : '<tr><td colspan="4" class="empty">Aucun client enregistré</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="card-pad small muted" style="border-top:1px solid var(--border)">
            💡 Un client « fidèle » dépasse 50 000 d'achats cumulés. Proposez-lui un avantage :
            c'est le moins cher des clients à conquérir.
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('chart')} Stabilité de l'activité</h3></div>
        <div class="card-pad grid-3">
          <div>
            <div class="stat-label">Chiffre d'affaires moyen / jour actif</div>
            <div class="stat-value sm">${money(rhythm.averageDailyRevenue)}</div>
          </div>
          <div>
            <div class="stat-label">Jours d'activité enregistrés</div>
            <div class="stat-value sm">${num(rhythm.activeDays)}</div>
          </div>
          <div>
            <div class="stat-label">Variabilité (plus bas = plus stable)</div>
            <div class="stat-value sm">${rhythm.volatility} %</div>
            <div class="stat-hint">${rhythm.volatility > 60
    ? 'Activité irrégulière : diversifiez ou fidélisez.'
    : 'Activité régulière : facile à prévoir.'}</div>
          </div>
        </div>
      </div>`;
  }

  function tabAsk() {
    return `
      <div class="card">
        <div class="card-head"><h3>💬 Assistant — posez votre question</h3>
          <div class="spacer"></div>
          <span class="pill pill-info">${data.provider === 'openai' ? 'IA générative' : 'moteur local'}</span></div>
        <div class="card-pad">
          <div class="row" style="gap:8px">
            <input class="input" id="ai-question" placeholder="Ex : combien de stock reste-t-il pour le riz ?" style="flex:1" />
            <button class="btn btn-primary" id="ai-send">${icon('search')} Demander</button>
          </div>
          <div class="row" style="gap:6px;margin-top:9px;flex-wrap:wrap">
            ${['Combien de stock reste-t-il pour le riz ?',
    'Quels produits dois-je commander ?',
    'Quel est mon meilleur produit ?',
    'Combien de crédits clients ?',
    'Quel est mon chiffre d’affaires aujourd’hui ?',
    'Que vais-je vendre la semaine prochaine ?']
    .map((q) => `<button class="pill" data-q="${esc(q)}" style="cursor:pointer;border:0;padding:6px 11px">${esc(q.replace('Combien de ', '').replace('Quel est mon ', '').replace('?', ''))}</button>`).join('')}
          </div>
          <div id="ai-answers" class="stack" style="gap:10px;margin-top:14px">
            ${asked.length === 0 ? `<div class="empty"><span class="ico">🤖</span>
              Posez une question sur votre stock, vos ventes ou vos clients.
              <div class="small" style="margin-top:6px">Le moteur calcule localement, sans Internet : vos chiffres ne sortent pas de chez vous.</div>
            </div>` : asked.map(answerBlock).join('')}
          </div>
        </div>
      </div>`;
  }

  function answerBlock(item) {
    return `<div class="card card-pad" style="background:var(--bg-soft);border:1px solid var(--border)">
      <div class="row" style="gap:8px;margin-bottom:6px">
        <span class="avatar" style="width:26px;height:26px;flex-basis:26px;font-size:.7rem">👤</span>
        <strong class="small">${esc(item.question)}</strong>
        <div class="spacer"></div>
        <span class="pill" style="font-size:.64rem">${item.provider === 'openai' ? 'IA' : 'local'}</span>
      </div>
      <div style="display:flex;gap:9px;align-items:flex-start">
        <span class="avatar" style="width:26px;height:26px;flex-basis:26px;font-size:.7rem;background:linear-gradient(135deg,#6366f1,#0f766e)">🤖</span>
        <div style="white-space:pre-wrap;font-size:.86rem;line-height:1.55">${esc(item.answer)}</div>
      </div>
    </div>`;
  }

  function bindAsk(box) {
    const input = box.querySelector('#ai-question');
    const send = async () => {
      const q = input.value.trim();
      if (!q) return;
      input.value = '';
      const btn = box.querySelector('#ai-send');
      btn.disabled = true;
      btn.textContent = 'Analyse…';
      try {
        const res = await api.post('/api/ai/ask', { question: q });
        asked.unshift({ ...res, question: q });
        if (asked.length > 8) asked.pop();
        renderTab();
      } catch (err) {
        toast(err.message, { type: 'danger' });
      } finally {
        const b = box.querySelector('#ai-send');
        if (b) { b.disabled = false; b.innerHTML = `${icon('search')} Demander`; }
      }
    };
    box.querySelector('#ai-send').addEventListener('click', send);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    box.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
      input.value = b.dataset.q;
      send();
    }));
    input.focus();
  }

  function exportReorder() {
    {
      const rows = [['Produit', 'Stock', 'Ventes 30j', 'Prévision/jour', 'Rupture dans (j)', 'À commander', 'Coût estimé']];
      for (const r of data.plan.toOrder) {
        rows.push([r.name, r.stock, r.sold30, r.dailyForecast,
          r.daysLeft === null ? '' : Math.round(r.daysLeft), r.suggestedQty, r.suggestedCost]);
      }
      const csv = rows.map((r) => r.join(';')).join('\r\n');
      const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `reappro-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      toast('Liste de réapprovisionnement exportée', { type: 'success' });
    }
  }

  async function sendBriefing() {
    try {
      const res = await api.post('/api/ai/briefing/send');
      if (res.whatsapp) window.open(res.whatsapp, '_blank');
      else toast('Résumé préparé dans le journal d’envoi', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  await load();
}
