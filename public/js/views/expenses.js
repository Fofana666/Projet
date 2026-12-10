import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, downloadText, toCSV,
} from '../ui.js';

/* ==================================================================
   Dépenses : loyer, transport, salaires, électricité… Chaque sortie
   d'argent est classée et déduite du résultat. Un employé reste limité
   par le plafond réglé par le propriétaire.
   ================================================================== */

const CATEGORIES = ['Loyer', 'Transport', 'Salaires', 'Électricité / eau', 'Internet / crédit',
  'Emballage', 'Entretien', 'Fournitures', 'Taxes', 'Divers'];

export async function renderExpenses(root, ctx) {
  let rows = [];
  let summary = null;
  let range = 'today';

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  const fromISO = () => {
    const d = new Date();
    if (range === 'today') return new Date(d.setHours(0, 0, 0, 0)).toISOString();
    if (range === 'week') return new Date(Date.now() - 7 * 864e5).toISOString();
    if (range === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
    return new Date(d.getFullYear(), 0, 1).toISOString();
  };

  async function load() {
    try {
      const [list, sum] = await Promise.all([
        api.get('/api/expenses'),
        api.get(`/api/expenses/summary?from=${encodeURIComponent(fromISO())}`),
      ]);
      rows = list;
      summary = sum;
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function paint() {
    const cats = Object.entries(summary.byCategory || {}).sort((a, b) => b[1] - a[1]);
    const maxCat = Math.max(...cats.map(([, v]) => v), 1);
    const monthTotal = summary.total;

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <div class="segmented">
              ${[['today', "Aujourd'hui"], ['week', '7 jours'], ['month', 'Ce mois'], ['year', 'Cette année']]
    .map(([v, l]) => `<button data-range="${v}" class="${range === v ? 'active' : ''}">${l}</button>`).join('')}
            </div>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="ex-csv">${icon('download')} Exporter</button>
            <button class="btn btn-sm btn-primary" id="ex-new">${icon('plus')} Nouvelle dépense</button>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat">
            <div class="stat-accent" style="background:var(--red-500)"></div>
            <div class="stat-icon">💸</div>
            <div class="stat-label">Total des dépenses</div>
            <div class="stat-value">${money(monthTotal)}</div>
            <div class="stat-hint">${num(summary.count)} dépense(s) sur la période</div>
          </div>
          <div class="stat">
            <div class="stat-icon">📊</div>
            <div class="stat-label">Poste principal</div>
            <div class="stat-value sm">${esc(cats[0]?.[0] || '—')}</div>
            <div class="stat-hint">${cats[0] ? money(cats[0][1]) : 'aucune dépense'}</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🧾</div>
            <div class="stat-label">Dépense moyenne</div>
            <div class="stat-value sm">${money(summary.count ? monthTotal / summary.count : 0)}</div>
            <div class="stat-hint">par opération</div>
          </div>
        </div>

        ${cats.length ? `<div class="card">
          <div class="card-head"><h3>${icon('chart')} Répartition par poste</h3></div>
          <div class="card-pad">
            ${cats.map(([k, v]) => `
              <div style="margin-bottom:12px">
                <div class="row" style="justify-content:space-between;font-size:.86rem;font-weight:600">
                  <span>${esc(k)}</span><span>${money(v)}</span></div>
                <div class="bar-track" style="height:7px;margin-top:5px">
                  <div class="bar-fill" style="width:${Math.round((v / maxCat) * 100)}%;background:var(--red-400)"></div>
                </div>
              </div>`).join('')}
          </div>
        </div>` : ''}

        <div class="card">
          <div class="card-head"><h3>${icon('bill')} Dernières dépenses</h3></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Date</th><th>Libellé</th><th>Poste</th><th>Payé par</th><th class="r">Montant</th></tr></thead>
              <tbody>
                ${rows.length ? rows.slice(0, 60).map((e) => `
                  <tr>
                    <td class="small">${fmtDate(e.createdAt, false)}</td>
                    <td><strong>${esc(e.label)}</strong>${e.note ? `<div class="muted small">${esc(e.note)}</div>` : ''}</td>
                    <td><span class="pill">${esc(e.category || 'Divers')}</span></td>
                    <td class="small">${esc(e.createdBy || '')}${e.paymentMethod ? ` · ${esc(e.paymentMethod)}` : ''}</td>
                    <td class="r"><strong style="color:var(--red-500)">−${money(e.amount)}</strong></td>
                  </tr>`).join('') : `<tr><td colspan="5">${emptyState('bill', 'Aucune dépense',
    'Enregistrez le loyer, le transport, les salaires… pour connaître votre vrai bénéfice.')}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="insight info"><span class="ii">💡</span>
          <div><strong>Pourquoi noter les dépenses ?</strong> Un chiffre d'affaires élevé ne veut pas dire
          un bénéfice élevé. En notant chaque sortie d'argent, l'écran <strong>Finance</strong> vous donne
          le vrai résultat du mois. Les dépenses payées en espèces sont aussi déduites de la caisse attendue.</div></div>
      </div>`;

    root.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
      range = b.dataset.range;
      load();
    }));
    root.querySelector('#ex-new').addEventListener('click', create);
    root.querySelector('#ex-csv').addEventListener('click', () => {
      const out = [['Date', 'Libellé', 'Poste', 'Montant', 'Mode', 'Par', 'Note']];
      for (const e of rows) out.push([fmtDate(e.createdAt), e.label, e.category, e.amount, e.paymentMethod || '', e.createdBy || '', e.note || '']);
      downloadText(`depenses-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(out), 'text/csv');
      toast('Export prêt', { type: 'success' });
    });
  }

  function create() {
    const m = openModal({
      title: 'Nouvelle dépense',
      body: `
        <div class="field"><label>Libellé</label>
          <input class="input" id="ex-label" placeholder="Ex : loyer décembre" /></div>
        <div class="grid-2">
          <div class="field"><label>Montant</label>
            <input class="input" id="ex-amount" type="number" inputmode="numeric" min="1" step="100" /></div>
          <div class="field"><label>Poste</label>
            <select class="input" id="ex-cat">${CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>Payé par</label>
            <select class="input" id="ex-method">
              <option value="espèces">Espèces (caisse)</option>
              <option value="mobile money">Mobile Money</option>
              <option value="carte">Carte</option>
              <option value="banque">Virement / banque</option>
            </select></div>
          <div class="field"><label>Note (facultatif)</label>
            <input class="input" id="ex-note" placeholder="Bénéficiaire, référence…" /></div>
        </div>
        <div class="hint">Une dépense en espèces est déduite de la caisse attendue à la clôture.</div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        await api.post('/api/expenses', {
          label: m.overlay.querySelector('#ex-label').value,
          amount: Number(m.overlay.querySelector('#ex-amount').value || 0),
          category: m.overlay.querySelector('#ex-cat').value,
          paymentMethod: m.overlay.querySelector('#ex-method').value,
          note: m.overlay.querySelector('#ex-note').value,
        });
        m.close();
        toast('Dépense enregistrée', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
