import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, timeAgo, confirmDialog,
} from '../ui.js';

/* ==================================================================
   Sessions de caisse : ouverture avec fond de caisse, ventes en direct,
   entrées/retraits d'espèces, clôture avec comptage et écart justifié.
   ================================================================== */

export async function renderCashSessions(root, ctx) {
  let data = null;
  let tab = 'current';

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      data = await api.get('/api/cash-sessions?limit=25');
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function methodRows(totals) {
    const entries = Object.entries(totals.byMethod || {}).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return '<p class="muted small">Aucune vente encaissée pour le moment.</p>';
    return entries.map(([k, v]) => `
      <div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px dashed var(--line)">
        <span>${esc(k)}</span><strong>${money(v)}</strong>
      </div>`).join('');
  }

  function paint() {
    const cur = data.current;
    const closed = data.history.filter((s) => s.status === 'closed');

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <div class="segmented">
              <button data-tab="current" class="${tab === 'current' ? 'active' : ''}">Caisse du jour</button>
              <button data-tab="history" class="${tab === 'history' ? 'active' : ''}">Historique</button>
            </div>
            <div class="spacer"></div>
            ${cur ? `
              <button class="btn btn-sm" id="cs-move">${icon('plus')} Entrée / retrait</button>
              <button class="btn btn-sm btn-danger" id="cs-close">${icon('lock')} Clôturer la caisse</button>`
    : `<button class="btn btn-primary" id="cs-open">${icon('wallet')} Ouvrir la caisse</button>`}
          </div>
        </div>

        ${tab === 'current' ? (cur ? `
          <div class="stats-grid">
            <div class="stat">
              <div class="stat-accent" style="background:var(--brand-500)"></div>
              <div class="stat-icon">🏦</div>
              <div class="stat-label">Fond de caisse</div>
              <div class="stat-value sm">${money(cur.openingFloat)}</div>
              <div class="stat-hint">ouvert par ${esc(cur.openedByName)} · ${timeAgo(cur.openedAt)}</div>
            </div>
            <div class="stat">
              <div class="stat-icon">🛒</div>
              <div class="stat-label">Ventes encaissées</div>
              <div class="stat-value sm">${money(cur.totals.salesTotal)}</div>
              <div class="stat-hint">${num(cur.totals.salesCount)} vente(s) · dont espèces ${money(cur.totals.cashSales)}</div>
            </div>
            <div class="stat">
              <div class="stat-icon">💸</div>
              <div class="stat-label">Sorties d'espèces</div>
              <div class="stat-value sm">${money(cur.totals.expenseTotal + cur.totals.dropTotal)}</div>
              <div class="stat-hint">dépenses ${money(cur.totals.expenseTotal)} · retraits ${money(cur.totals.dropTotal)}</div>
            </div>
            <div class="stat">
              <div class="stat-icon">✅</div>
              <div class="stat-label">Espèces attendues</div>
              <div class="stat-value" style="color:var(--brand-600)">${money(cur.totals.expectedCash)}</div>
              <div class="stat-hint">à compter avant la clôture</div>
            </div>
          </div>

          <div class="grid-2">
            <div class="card">
              <div class="card-head"><h3>${icon('wallet')} Détail par moyen de paiement</h3></div>
              <div class="card-pad">${methodRows(cur.totals)}</div>
            </div>
            <div class="card">
              <div class="card-head"><h3>${icon('bill')} Mouvements d'espèces</h3></div>
              <div class="card-pad">
                ${(cur.movements || []).length ? (cur.movements).slice().reverse().map((m) => `
                  <div class="row" style="justify-content:space-between;padding:7px 0;border-bottom:1px dashed var(--line)">
                    <span>${m.type === 'drop' ? '🔻 Retrait' : '🔺 Entrée'} · <span class="muted small">${esc(m.reason || '')}</span></span>
                    <strong>${m.type === 'drop' ? '−' : '+'}${money(m.amount)}</strong>
                  </div>`).join('')
    : '<p class="muted small">Aucun mouvement pour l\'instant. Utilisez « Entrée / retrait » pour sortir de l\'argent (banque, fournisseur…).</p>'}
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-head"><h3>${icon('spark')} Meilleurs produits de la session</h3></div>
            <div class="card-pad">
              ${(cur.totals.topProducts || []).length ? cur.totals.topProducts.map((p) => `
                <div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px dashed var(--line)">
                  <span><strong>${esc(p.name)}</strong></span>
                  <span>${num(p.qty)} × <span class="muted">${money(p.total)}</span></span>
                </div>`).join('') : '<p class="muted small">Les meilleures ventes de la journée apparaîtront ici.</p>'}
            </div>
          </div>`
    : `<div class="card card-pad">${emptyState('lock', 'Caisse fermée',
    'Ouvrez la caisse en indiquant le fond de caisse (la monnaie présente au départ). Chaque vente, retrait et dépense sera suivi jusqu\'à la clôture.')}
       <div class="center" style="margin-top:14px"><button class="btn btn-primary" id="cs-open2">${icon('wallet')} Ouvrir la caisse</button></div></div>`)
    : `
        <div class="card">
          <div class="card-head"><h3>${icon('clock')} Sessions clôturées</h3></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Date</th><th>Par</th><th class="r">Ventes</th><th class="r">Attendu</th><th class="r">Compté</th><th class="r">Écart</th></tr></thead>
              <tbody>
                ${closed.length ? closed.map((s) => `
                  <tr>
                    <td>${fmtDate(s.closedAt || s.openedAt, false)}<div class="muted small">${new Date(s.openedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div></td>
                    <td>${esc(s.closedByName || s.openedByName)}</td>
                    <td class="r">${money(s.closing?.salesTotal || 0)}</td>
                    <td class="r">${money(s.closing?.expectedCash || 0)}</td>
                    <td class="r">${money(s.closing?.countedCash || 0)}</td>
                    <td class="r" style="color:${(s.closing?.difference || 0) === 0 ? 'var(--brand-600)' : 'var(--red-500)'}">
                      ${(s.closing?.difference || 0) > 0 ? '+' : ''}${money(s.closing?.difference || 0)}</td>
                  </tr>`).join('') : `<tr><td colspan="6">${emptyState('clock', 'Aucune clôture', 'Les sessions terminées sont archivées ici.')}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`}
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      tab = b.dataset.tab;
      paint();
    }));
    root.querySelector('#cs-open')?.addEventListener('click', openSession);
    root.querySelector('#cs-open2')?.addEventListener('click', openSession);
    root.querySelector('#cs-move')?.addEventListener('click', movement);
    root.querySelector('#cs-close')?.addEventListener('click', closeSession);
  }

  function openSession() {
    const m = openModal({
      title: 'Ouverture de caisse',
      narrow: true,
      body: `<div class="field">
          <label>Fond de caisse (espèces présentes au départ)</label>
          <input class="input" id="cs-float" type="number" inputmode="numeric" min="0" step="100" value="0" />
          <div class="hint">Comptez billets et pièces. Ce montant servira à calculer l'écart le soir.</div>
        </div>
        <div class="field"><label>Note (facultatif)</label>
          <input class="input" id="cs-note" placeholder="Ex : relève de la veille, remise de monnaie…" /></div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Ouvrir la caisse</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      const btn = m.overlay.querySelector('[data-ok]');
      btn.disabled = true;
      try {
        await api.post('/api/cash-sessions/open', {
          openingFloat: Number(m.overlay.querySelector('#cs-float').value || 0),
          note: m.overlay.querySelector('#cs-note').value,
        });
        m.close();
        toast('Caisse ouverte : bonne journée !', { type: 'success' });
        load();
      } catch (err) {
        toast(err.message, { type: 'danger' });
        btn.disabled = false;
      }
    });
  }

  function movement() {
    const m = openModal({
      title: "Entrée / retrait d'espèces",
      narrow: true,
      body: `<div class="field"><label>Type</label>
          <select class="input" id="mv-type">
            <option value="drop">Retrait (dépôt en banque, paiement fournisseur…)</option>
            <option value="in">Entrée (apport de monnaie…)</option>
          </select></div>
        <div class="field"><label>Montant</label>
          <input class="input" id="mv-amount" type="number" inputmode="numeric" min="1" step="100" />
        </div>
        <div class="field"><label>Motif</label>
          <input class="input" id="mv-reason" placeholder="Ex : dépôt Wave, paiement du loyer…" /></div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        await api.post('/api/cash-sessions/movement', {
          type: m.overlay.querySelector('#mv-type').value,
          amount: Number(m.overlay.querySelector('#mv-amount').value || 0),
          reason: m.overlay.querySelector('#mv-reason').value,
        });
        m.close();
        toast('Mouvement enregistré', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  async function closeSession() {
    const cur = data.current;
    if (!cur) return;
    const m = openModal({
      title: 'Clôture de caisse',
      narrow: true,
      body: `
        <div class="insight info"><span class="ii">🧮</span>
          <div>Comptez l'argent présent dans la caisse (billets + pièces), puis saisissez le total.
            <strong>Attendu : ${money(cur.totals.expectedCash)}</strong></div></div>
        <div class="field" style="margin-top:12px"><label>Montant réellement compté</label>
          <input class="input" id="cl-counted" type="number" inputmode="numeric" min="0" step="100"
            value="${cur.totals.expectedCash}" />
          <div id="cl-diff" class="hint"></div>
        </div>
        <div class="field" id="cl-just-wrap" hidden><label>Justification de l'écart</label>
          <input class="input" id="cl-just" placeholder="Ex : rendu de monnaie erroné, pourboire…" /></div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Clôturer</button>',
    });
    const counted = m.overlay.querySelector('#cl-counted');
    const diffEl = m.overlay.querySelector('#cl-diff');
    const justWrap = m.overlay.querySelector('#cl-just-wrap');
    const refresh = () => {
      const diff = Math.round(Number(counted.value || 0) - cur.totals.expectedCash);
      diffEl.textContent = diff === 0 ? 'Aucun écart : la caisse tombe juste ✅'
        : `Écart de ${diff > 0 ? '+' : ''}${money(diff)} ${diff > 0 ? '(excédent)' : '(manquant)'}`;
      diffEl.style.color = diff === 0 ? 'var(--brand-600)' : 'var(--red-500)';
      justWrap.hidden = diff === 0;
    };
    counted.addEventListener('input', refresh);
    refresh();
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      const btn = m.overlay.querySelector('[data-ok]');
      btn.disabled = true;
      try {
        const res = await api.post('/api/cash-sessions/close', {
          countedCash: Number(counted.value || 0),
          justification: m.overlay.querySelector('#cl-just').value,
        });
        m.close();
        toast(`Caisse clôturée · écart ${res.session.closing.difference > 0 ? '+' : ''}${money(res.session.closing.difference)}`,
          { type: Math.abs(res.session.closing.difference) > 0 ? 'warning' : 'success' });
        load();
      } catch (err) {
        toast(err.message, { type: 'danger' });
        btn.disabled = false;
      }
    });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
