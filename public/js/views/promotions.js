import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, confirmDialog,
} from '../ui.js';

/* ==================================================================
   Promotions : remises automatiques à la caisse (prix barré pour le
   client), par produit, catégorie ou sur tout le magasin.
   ================================================================== */

export async function renderPromotions(root, ctx) {
  let data = { active: [], all: [] };
  let products = [];
  let categories = [];

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      [data, products, categories] = await Promise.all([
        api.get('/api/promotions'),
        api.get('/api/products'),
        api.get('/api/categories'),
      ]);
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  const target = (p) => {
    if (p.productId) return products.find((x) => x.id === p.productId)?.name || 'Produit supprimé';
    if (p.categoryId) return `Catégorie ${categories.find((c) => c.id === p.categoryId)?.name || ''}`;
    return 'Tout le magasin';
  };
  const isLive = (p) => {
    const now = Date.now();
    if (!p.active) return false;
    if (p.startsAt && new Date(p.startsAt).getTime() > now) return false;
    if (p.endsAt && new Date(p.endsAt).getTime() < now) return false;
    return true;
  };

  function paint() {
    const live = data.all.filter(isLive);
    const upcoming = data.all.filter((p) => p.active && p.startsAt && new Date(p.startsAt).getTime() > Date.now());
    const past = data.all.filter((p) => p.endsAt && new Date(p.endsAt).getTime() < Date.now());

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <span class="pill ${live.length ? 'pill-success' : ''}">${live.length} promotion(s) active(s)</span>
            <div class="spacer"></div>
            <button class="btn btn-primary btn-sm" id="pr-new">${icon('plus')} Nouvelle promotion</button>
          </div>
        </div>

        <div class="insight info"><span class="ii">🏷️</span>
          <div>Une promotion active s'applique <strong>automatiquement en caisse</strong> : le vendeur
          n'a rien à faire, le ticket indique l'économie. Idéal pour les invendus, les fins de série,
          ou une animation du week-end.</div></div>

        <div class="card">
          <div class="card-head"><h3>${icon('tag')} En ce moment</h3></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Promotion</th><th>Sur</th><th class="r">Remise</th><th>Période</th><th></th></tr></thead>
              <tbody>
                ${live.length ? live.map((p) => `
                  <tr>
                    <td><strong>${esc(p.label)}</strong></td>
                    <td>${esc(target(p))}</td>
                    <td class="r"><span class="pill pill-success">${p.percent ? `−${p.percent}%` : money(p.fixedPrice)}</span></td>
                    <td class="small">${p.endsAt ? `jusqu'au ${fmtDate(p.endsAt, false)}` : 'sans date de fin'}</td>
                    <td class="r"><button class="btn btn-sm btn-ghost" data-del="${p.id}">${icon('trash')}</button></td>
                  </tr>`).join('') : `<tr><td colspan="5">${emptyState('tag', 'Aucune promotion active',
    `Créez une remise de 10 à 30 % sur une fin de série : c'est le meilleur moyen de récupérer du cash.`)}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        ${(upcoming.length || past.length) ? `<div class="card">
          <div class="card-head"><h3>${icon('clock')} Programmation & historique</h3></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>Promotion</th><th>Sur</th><th class="r">Remise</th><th>Statut</th></tr></thead>
            <tbody>
              ${[...upcoming, ...past.slice(0, 10)].map((p) => `
                <tr><td>${esc(p.label)}</td><td>${esc(target(p))}</td>
                  <td class="r">${p.percent ? `−${p.percent}%` : money(p.fixedPrice)}</td>
                  <td><span class="pill ${isLive(p) ? 'pill-success' : 'pill-info'}">${isLive(p) ? 'active' : (new Date(p.startsAt) > new Date() ? 'à venir' : 'terminée')}</span></td></tr>`).join('')}
            </tbody></table></div>
        </div>` : ''}

        <div class="card card-pad">
          <h3 style="margin:0 0 8px;font-size:.95rem">${icon('spark')} Idées de promotions qui marchent</h3>
          <div class="grid-2">
            <div>
              <p class="small" style="margin:0 0 6px"><strong>🧹 Déstockage</strong> −20 à −30 % sur les produits qui dorment (onglet Finance → « Produits qui dorment »).</p>
              <p class="small" style="margin:0 0 6px"><strong>📅 Week-end</strong> −10 % le samedi : faites venir du monde le jour où la boutique est calme.</p>
            </div>
            <div>
              <p class="small" style="margin:0 0 6px"><strong>🎒 Rentrée / fêtes</strong> un prix rond sur un pack de produits complémentaires.</p>
              <p class="small" style="margin:0"><strong>⭐ Fidèles</strong> combinez la promo avec les points du client : double effet.</p>
            </div>
          </div>
        </div>
      </div>`;

    root.querySelector('#pr-new').addEventListener('click', create);
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Supprimer cette promotion ?',
        message: 'Le prix normal reviendra immédiatement en caisse.',
        confirmLabel: 'Supprimer',
        danger: true,
      });
      if (!ok) return;
      try {
        await api.del(`/api/promotions/${b.dataset.del}`);
        toast('Promotion supprimée', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    }));
  }

  function create() {
    const m = openModal({
      title: 'Nouvelle promotion',
      body: `
        <div class="field"><label>Nom (visible sur le ticket)</label>
          <input class="input" id="pr-label" placeholder="Ex : Déstockage boissons" maxlength="60" /></div>
        <div class="grid-2">
          <div class="field"><label>Type de remise</label>
            <select class="input" id="pr-kind">
              <option value="percent">Pourcentage (%)</option>
              <option value="fixed">Prix fixe</option>
            </select></div>
          <div class="field" id="pr-val-wrap"><label>Valeur</label>
            <input class="input" id="pr-val" type="number" min="1" step="1" value="10" /></div>
        </div>
        <div class="field"><label>Sur quoi ?</label>
          <select class="input" id="pr-target">
            <option value="">Tout le magasin</option>
            ${products.map((p) => `<option value="p:${p.id}">Produit : ${esc(p.name)}</option>`).join('')}
            ${categories.map((c) => `<option value="c:${c.id}">Catégorie : ${esc(c.name)}</option>`).join('')}
          </select></div>
        <div class="grid-2">
          <div class="field"><label>Début (facultatif)</label><input class="input" id="pr-start" type="date" /></div>
          <div class="field"><label>Fin (facultatif)</label><input class="input" id="pr-end" type="date" /></div>
        </div>
        <div class="hint">Sans date, la promotion reste active jusqu'à suppression.</div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Créer</button>',
    });
    const kind = m.overlay.querySelector('#pr-kind');
    const val = m.overlay.querySelector('#pr-val');
    kind.addEventListener('change', () => {
      m.overlay.querySelector('#pr-val-wrap label').textContent = kind.value === 'percent' ? 'Pourcentage de remise' : 'Nouveau prix';
      val.value = kind.value === 'percent' ? 10 : 500;
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      const raw = m.overlay.querySelector('#pr-target').value;
      const body = {
        label: m.overlay.querySelector('#pr-label').value || 'Promotion',
        startsAt: m.overlay.querySelector('#pr-start').value ? new Date(m.overlay.querySelector('#pr-start').value).toISOString() : undefined,
        endsAt: m.overlay.querySelector('#pr-end').value ? new Date(`${m.overlay.querySelector('#pr-end').value}T23:59:59`).toISOString() : undefined,
      };
      if (kind.value === 'percent') body.percent = Number(val.value);
      else body.fixedPrice = Number(val.value);
      if (raw.startsWith('p:')) body.productId = raw.slice(2);
      if (raw.startsWith('c:')) body.categoryId = raw.slice(2);
      try {
        await api.post('/api/promotions', body);
        m.close();
        toast('Promotion créée : elle s\'applique dès la prochaine vente', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
