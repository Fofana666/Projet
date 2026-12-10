import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, downloadText, toCSV,
} from '../ui.js';

/* ==================================================================
   Fidélité : points, niveaux (Bronze → Platine), valeur, réglages.
   Le client cumule automatiquement à chaque vente nominative.
   ================================================================== */

export async function renderLoyalty(root, ctx) {
  let data = null;
  let query = '';

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      data = await api.get('/api/loyalty');
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  const tierClass = (id) => ({ bronze: 'tier-bronze', argent: 'tier-argent', or: 'tier-or', platine: 'tier-platine' }[id] || 'tier-bronze');

  function paint() {
    const d = data;
    const rows = d.clients.filter((c) => !query
      || `${c.name} ${c.phone}`.toLowerCase().includes(query.toLowerCase()));
    const totalPoints = d.totalPoints;

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <span class="pill ${d.enabled ? 'pill-success' : 'pill-warning'}">
              ${d.enabled ? 'Programme actif' : 'Programme désactivé'}</span>
            <span class="small muted">1 point par ${money(d.pointPerAmount)} · 1 point = ${money(d.pointValue)}</span>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="ly-settings">${icon('settings')} Réglages</button>
            <button class="btn btn-sm btn-primary" id="ly-csv">${icon('download')} Exporter</button>
          </div>
        </div>

        ${!d.enabled ? `<div class="insight warning"><span class="ii">⭐</span>
          <div><strong>Activer la fidélité ?</strong> Vos clients cumulent des points à chaque achat
          (avec leur nom en caisse) et reviennent plus souvent. Tous les logiciels de caisse
          modernes le proposent : c'est le moyen le plus simple de garder vos habitués.</div></div>` : ''}

        <div class="stats-grid">
          <div class="stat">
            <div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">👥</div>
            <div class="stat-label">Membres</div>
            <div class="stat-value">${num(d.members)}</div>
            <div class="stat-hint">clients inscrits au programme</div>
          </div>
          <div class="stat">
            <div class="stat-icon">⭐</div>
            <div class="stat-label">Points en circulation</div>
            <div class="stat-value">${num(totalPoints)}</div>
            <div class="stat-hint">à convertir en remises</div>
          </div>
          <div class="stat">
            <div class="stat-icon">💰</div>
            <div class="stat-label">Valeur des points</div>
            <div class="stat-value">${money(d.value)}</div>
            <div class="stat-hint">remises à honorer</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🏅</div>
            <div class="stat-label">Palier le plus élevé</div>
            <div class="stat-value sm">${esc([...d.tiers].reverse().find((t) => d.clients.some((c) => c.points >= t.min))?.label || '—')}</div>
            <div class="stat-hint">${d.tiers.map((t) => `${t.label} ${num(t.min)}`).join(' · ')}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>${icon('users')} Mes clients fidèles</h3>
            <div class="spacer"></div>
            <input class="input" id="ly-search" placeholder="Rechercher un client…" style="max-width:220px" value="${esc(query)}" />
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Client</th><th>Téléphone</th><th>Palier</th><th class="r">Points</th><th class="r">Valeur</th><th></th></tr></thead>
              <tbody>
                ${rows.length ? rows.map((c) => `
                  <tr>
                    <td><strong>${esc(c.name)}</strong>${c.lastVisit ? `<div class="muted small">dernier achat ${fmtDate(c.lastVisit, false)}</div>` : ''}</td>
                    <td>${esc(c.phone || '—')}</td>
                    <td><span class="pill ${tierClass(c.tier.id)}">${esc(c.tier.label)}</span></td>
                    <td class="r"><strong>${num(c.points)}</strong></td>
                    <td class="r">${money(c.value)}</td>
                    <td class="r"><button class="btn btn-sm" data-redeem="${c.id}" data-pts="${c.points}">Utiliser</button></td>
                  </tr>`).join('') : `<tr><td colspan="6">${emptyState('users', 'Aucun client',
    'Ajoutez un client dans « Clients & crédits ». Les points se cumulent ensuite tout seuls.')}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card card-pad">
          <h3 style="margin:0 0 8px;font-size:.95rem">${icon('spark')} Comment ça marche</h3>
          <ul class="small muted" style="margin:0;padding-left:18px;line-height:1.7">
            <li>En caisse, choisissez le <strong>client</strong> avant d'encaisser : les points se calculent automatiquement.</li>
            <li>À partir de <strong>${num(d.minRedeem)} points</strong>, le vendeur peut offrir une remise (${money(d.minRedeem * d.pointValue)}).</li>
            <li>Les paliers font monter le client : ${d.tiers.map((t) => `${esc(t.label)} (${num(t.min)} pts)`).join(' → ')}.</li>
            <li>Vous pouvez ajuster les points à la main (geste commercial) : bouton <strong>Utiliser</strong> puis « ajuster ».</li>
          </ul>
        </div>
      </div>`;

    const search = root.querySelector('#ly-search');
    search.addEventListener('input', () => { query = search.value; paint(); root.querySelector('#ly-search').focus(); });
    root.querySelector('#ly-settings').addEventListener('click', settings);
    root.querySelector('#ly-csv').addEventListener('click', () => {
      const rows = [['Client', 'Téléphone', 'Points', 'Palier', 'Valeur FCFA']];
      for (const c of d.clients) rows.push([c.name, c.phone, c.points, c.tier.label, c.value]);
      downloadText(`fidelite-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(rows), 'text/csv');
      toast('Export prêt', { type: 'success' });
    });
    root.querySelectorAll('[data-redeem]').forEach((b) => b.addEventListener('click', () => redeem(b.dataset.redeem, Number(b.dataset.pts))));
  }

  function redeem(clientId, points) {
    const m = openModal({
      title: 'Utiliser les points',
      narrow: true,
      body: `<div class="insight info"><span class="ii">⭐</span><div>Le client a <strong>${num(points)} point(s)</strong>
          (${money(points * data.pointValue)}). Choisissez la remise à appliquer en caisse.</div></div>
        <div class="field" style="margin-top:12px"><label>Points à utiliser</label>
          <input class="input" id="rd-pts" type="number" min="${data.minRedeem}" max="${points}" step="1" value="${Math.min(points, Math.max(data.minRedeem, 20))}" />
          <div class="hint" id="rd-val"></div>
        </div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Générer la remise</button>',
    });
    const input = m.overlay.querySelector('#rd-pts');
    const val = m.overlay.querySelector('#rd-val');
    const refresh = () => { val.textContent = `Remise de ${money(Number(input.value || 0) * data.pointValue)}`; };
    input.addEventListener('input', refresh); refresh();
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        const res = await api.post(`/api/loyalty/${clientId}/redeem`, { points: Number(input.value || 0) });
        m.close();
        toast(`Remise de ${money(res.value)} accordée · solde ${num(res.points)} pts`, { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  function settings() {
    const m = openModal({
      title: 'Réglages de la fidélité',
      narrow: true,
      body: `<label class="row" style="gap:9px;align-items:center;cursor:pointer">
          <input type="checkbox" id="st-enabled" ${data.enabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand-600)" />
          <span>Activer le programme de fidélité</span></label>
        <div class="field" style="margin-top:14px"><label>1 point tous les… (FCFA dépensés)</label>
          <input class="input" id="st-per" type="number" min="100" step="100" value="${data.pointPerAmount}" /></div>
        <div class="field"><label>Valeur d'un point (FCFA)</label>
          <input class="input" id="st-val" type="number" min="1" step="1" value="${data.pointValue}" /></div>
        <div class="field"><label>Points minimum pour une remise</label>
          <input class="input" id="st-min" type="number" min="1" step="1" value="${data.minRedeem}" /></div>
        <div class="hint">Exemple : 1 point par 1 000 FCFA, 1 point = 5 FCFA → un client qui dépense 20 000 FCFA gagne 20 points (100 FCFA de remise).</div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        await api.put('/api/loyalty/settings', {
          loyaltyEnabled: m.overlay.querySelector('#st-enabled').checked,
          loyaltyPointPerAmount: Number(m.overlay.querySelector('#st-per').value || 1000),
          loyaltyPointValue: Number(m.overlay.querySelector('#st-val').value || 5),
          loyaltyMinRedeem: Number(m.overlay.querySelector('#st-min').value || 20),
        });
        m.close();
        toast('Réglages enregistrés', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
