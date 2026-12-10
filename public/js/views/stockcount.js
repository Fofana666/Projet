import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, downloadText, toCSV,
} from '../ui.js';

/* ==================================================================
   Inventaire physique : on compte, l'application calcule les écarts,
   on clôture → le stock est corrigé et chaque mouvement est tracé.
   ================================================================== */

export async function renderStockCount(root, ctx) {
  let counts = [];
  let current = null;
  let filter = '';

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      counts = await api.get('/api/stock-counts');
      current = counts.find((c) => c.status === 'draft') || null;
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  async function startCount() {
    try {
      const c = await api.post('/api/stock-counts', {});
      current = c;
      await load();
      toast('Inventaire démarré : saisissez les quantités comptées', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  function paint() {
    const draft = current;
    const done = counts.filter((c) => c.status === 'closed');
    const items = draft ? draft.items.filter((it) => !filter
      || `${it.name} ${it.sku}`.toLowerCase().includes(filter.toLowerCase())) : [];
    const counted = draft ? draft.items.filter((it) => it.counted !== null) : [];
    const gaps = draft ? draft.items.filter((it) => it.difference !== 0) : [];
    const gapValue = gaps.reduce((s, it) => s + it.difference * Number(it.cost || 0), 0);

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            ${draft ? `<span class="pill pill-warning">Inventaire en cours · ${esc(draft.label)}</span>`
    : '<span class="pill pill-success">Aucun inventaire en cours</span>'}
            <div class="spacer"></div>
            ${draft ? `<button class="btn btn-sm btn-primary" id="sc-close">${icon('check')} Clôturer et corriger le stock</button>`
    : `<button class="btn btn-primary" id="sc-start">${icon('box')} Démarrer un inventaire</button>`}
          </div>
        </div>

        ${draft ? `
          <div class="stats-grid">
            <div class="stat"><div class="stat-accent" style="background:var(--brand-500)"></div>
              <div class="stat-label">Produits comptés</div>
              <div class="stat-value">${num(counted.length)}<span class="muted" style="font-size:1rem"> / ${num(draft.items.length)}</span></div>
              <div class="stat-hint">${Math.round((counted.length / Math.max(1, draft.items.length)) * 100)}% de l'inventaire</div></div>
            <div class="stat"><div class="stat-label">Écarts détectés</div>
              <div class="stat-value" style="color:${gaps.length ? 'var(--amber-600)' : 'var(--brand-600)'}">${num(gaps.length)}</div>
              <div class="stat-hint">produits dont la quantité diffère</div></div>
            <div class="stat"><div class="stat-label">Valeur des écarts</div>
              <div class="stat-value sm" style="color:${gapValue < 0 ? 'var(--red-500)' : 'var(--brand-600)'}">${money(gapValue)}</div>
              <div class="stat-hint">au prix d'achat</div></div>
          </div>

          <div class="card">
            <div class="card-head">
              <h3>${icon('box')} Saisie du comptage</h3>
              <div class="spacer"></div>
              <input class="input" id="sc-filter" placeholder="Filtrer un produit…" style="max-width:220px" value="${esc(filter)}" />
            </div>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Produit</th><th class="r">Stock théorique</th><th class="r">Compté</th><th class="r">Écart</th></tr></thead>
                <tbody>
                  ${items.map((it) => `
                    <tr data-row="${it.productId}">
                      <td><strong>${esc(it.name)}</strong><div class="muted small">${esc(it.sku || '')}</div></td>
                      <td class="r">${num(it.expected)}</td>
                      <td class="r"><input class="input" style="width:88px;text-align:right" type="number" inputmode="numeric"
                        min="0" step="1" data-count="${it.productId}" value="${it.counted ?? ''}" placeholder="—" /></td>
                      <td class="r" style="color:${it.difference === 0 ? 'var(--text-mute)' : it.difference > 0 ? 'var(--brand-600)' : 'var(--red-500)'}">
                        ${it.counted === null ? '—' : `${it.difference > 0 ? '+' : ''}${num(it.difference)}`}</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>`
    : `<div class="card card-pad">${emptyState('box', 'Pas d\'inventaire en cours',
    'Un inventaire compare le stock théorique au stock réellement compté. Les écarts (vol, casse, erreur de saisie) sont alors corrigés et tracés. À faire au moins une fois par mois.')}</div>`}

        <div class="card">
          <div class="card-head"><h3>${icon('clock')} Inventaires précédents</h3></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Date</th><th>Intitulé</th><th>Par</th><th class="r">Écarts</th><th class="r">Valeur</th></tr></thead>
              <tbody>
                ${done.length ? done.map((c) => `
                  <tr><td>${fmtDate(c.closedAt || c.createdAt, false)}</td>
                    <td>${esc(c.label)}</td><td>${esc(c.closedBy || c.createdBy || '')}</td>
                    <td class="r">${num(c.changed || 0)}</td>
                    <td class="r" style="color:${(c.deltaValue || 0) < 0 ? 'var(--red-500)' : 'var(--brand-600)'}">${money(c.deltaValue || 0)}</td>
                  </tr>`).join('') : `<tr><td colspan="5">${emptyState('clock', 'Aucun inventaire clôturé', 'L\'historique apparaîtra après le premier comptage.')}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      </div>`;

    root.querySelector('#sc-start')?.addEventListener('click', startCount);
    root.querySelector('#sc-close')?.addEventListener('click', closeCount);
    const f = root.querySelector('#sc-filter');
    f?.addEventListener('input', () => { filter = f.value; paint(); root.querySelector('#sc-filter').focus(); });
    root.querySelectorAll('[data-count]').forEach((inp) => {
      inp.addEventListener('change', async () => {
        const productId = inp.dataset.count;
        const raw = inp.value.trim();
        try {
          const updated = await api.put(`/api/stock-counts/${current.id}`, {
            items: [{ productId, counted: raw === '' ? null : Number(raw) }],
          });
          current = updated;
          paint();
        } catch (err) { toast(err.message, { type: 'danger' }); }
      });
    });
  }

  function closeCount() {
    const gaps = current.items.filter((it) => it.difference !== 0);
    const m = openModal({
      title: 'Clôturer l\'inventaire',
      narrow: true,
      body: `<div class="insight ${gaps.length ? 'warning' : 'success'}"><span class="ii">${gaps.length ? '⚠️' : '✅'}</span>
          <div>${gaps.length
    ? `<strong>${gaps.length} produit(s)</strong> présentent un écart.
         En clôturant, le stock du logiciel sera <strong>remplacé par les quantités comptées</strong>
         et chaque correction sera enregistrée dans le journal.`
    : 'Aucun écart : votre stock correspond exactement au comptage.'}</div></div>
        ${gaps.length ? `<div class="table-wrap" style="margin-top:10px;max-height:220px;overflow:auto">
          <table class="table"><thead><tr><th>Produit</th><th class="r">Théorique</th><th class="r">Compté</th><th class="r">Écart</th></tr></thead>
          <tbody>${gaps.slice(0, 12).map((g) => `<tr><td>${esc(g.name)}</td><td class="r">${num(g.expected)}</td>
            <td class="r">${num(g.counted)}</td><td class="r">${g.difference > 0 ? '+' : ''}${num(g.difference)}</td></tr>`).join('')}</tbody></table>
        </div>` : ''}`,
      footer: '<button class="btn" data-cancel>Continuer le comptage</button><button class="btn btn-primary" data-ok>Clôturer et corriger</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        const res = await api.post(`/api/stock-counts/${current.id}/close`, { apply: true });
        m.close();
        toast(`Inventaire clôturé · ${res.changed} stock(s) corrigé(s)`, { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
