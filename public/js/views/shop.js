import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, timeAgo,
} from '../ui.js';
import { mountGrowthPanel } from './growth.js';

/* ==================================================================
   Boutique en ligne : une adresse publique à partager sur WhatsApp,
   les clients commandent, les commandes arrivent ici.
   ================================================================== */

export async function renderShop(root, ctx) {
  let data = null;
  let query = '';

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      data = await api.get('/api/shop/settings');
      paint();
      mountGrowth();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  const fullUrl = () => `${location.origin}${data.url}`;
  const statusPill = (s) => ({
    nouvelle: 'pill-warning', confirmée: 'pill-info', livrée: 'pill-success', annulée: 'pill-danger',
  }[s] || 'pill');

  function paint() {
    const d = data;
    const orders = d.orders.filter((o) => !query
      || `${o.number} ${o.customerName} ${o.phone}`.toLowerCase().includes(query.toLowerCase()));
    const fresh = d.orders.filter((o) => o.status === 'nouvelle');
    const ca = d.orders.filter((o) => o.status !== 'annulée').reduce((s, o) => s + Number(o.total || 0), 0);

    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <span class="pill ${d.active ? 'pill-success' : 'pill-warning'}">
              ${d.active ? 'Boutique ouverte' : 'Boutique fermée'}</span>
            <span class="small muted">${num(d.products)} produit(s) en vitrine · ${num(fresh.length)} nouvelle(s) commande(s)</span>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="sh-edit">${icon('settings')} Réglages</button>
            <button class="btn btn-sm btn-primary" id="sh-open">${icon('store')} Voir ma boutique</button>
          </div>
        </div>

        ${!d.active ? `<div class="insight warning"><span class="ii">🚪</span><div>
          <strong>Votre boutique en ligne est fermée.</strong> Ouvrez-la pour que vos clients puissent
          commander (le bouton « Réglages » suffit). Vous pourrez la refermer à tout moment.</div></div>` : ''}

        <div class="card card-pad">
          <h3 style="margin:0 0 8px;font-size:.95rem">${icon('store')} Votre adresse publique</h3>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <input class="input" id="sh-url" readonly value="${esc(fullUrl())}" style="flex:1;min-width:240px" />
            <button class="btn btn-sm" id="sh-copy">Copier</button>
            <a class="btn btn-sm" id="sh-wa" target="_blank" rel="noopener"
              href="https://wa.me/?text=${encodeURIComponent(`Bonjour ! Commandez chez ${state.settings.businessName || 'nous'} en ligne : ${fullUrl()}`)}">
              ${icon('whatsapp')} Partager sur WhatsApp</a>
            <button class="btn btn-sm" id="sh-open2">Ouvrir</button>
          </div>
          <div class="hint" style="margin-top:8px">Mettez ce lien dans votre statut WhatsApp, votre page Facebook,
            votre carte de visite ou un QR code collé en boutique.</div>
        </div>

        <div class="stats-grid">
          <div class="stat"><div class="stat-accent" style="background:var(--brand-500)"></div>
            <div class="stat-icon">🛒</div><div class="stat-label">Commandes</div>
            <div class="stat-value">${num(d.orders.length)}</div>
            <div class="stat-hint">${num(fresh.length)} à traiter</div></div>
          <div class="stat"><div class="stat-icon">💰</div><div class="stat-label">Montant commandé</div>
            <div class="stat-value sm">${money(ca)}</div><div class="stat-hint">hors commandes annulées</div></div>
          <div class="stat"><div class="stat-icon">📦</div><div class="stat-label">Produits en vitrine</div>
            <div class="stat-value sm">${num(d.products)}</div><div class="stat-hint">uniquement ceux en stock</div></div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>${icon('bell')} Commandes reçues</h3>
            <div class="spacer"></div>
            <input class="input" id="sh-search" placeholder="Rechercher…" style="max-width:200px" value="${esc(query)}" />
          </div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Commande</th><th>Client</th><th>Articles</th><th class="r">Total</th><th>Mode</th><th>Statut</th><th></th></tr></thead>
              <tbody>
                ${orders.length ? orders.map((o) => `
                  <tr>
                    <td><strong>${esc(o.number)}</strong><div class="muted small">${timeAgo(o.createdAt)}</div></td>
                    <td>${esc(o.customerName)}<div class="muted small">${esc(o.phone)}</div></td>
                    <td class="small">${o.items.map((i) => `${num(i.qty)} × ${esc(i.name)}`).join('<br/>')}</td>
                    <td class="r"><strong>${money(o.total)}</strong></td>
                    <td class="small">${o.mode === 'livraison' ? '🛵 Livraison' : '🏬 Retrait'}<div class="muted">${esc(o.payment)}</div></td>
                    <td><span class="pill ${statusPill(o.status)}">${esc(o.status)}</span></td>
                    <td class="r"><button class="btn btn-sm" data-order="${esc(o.id)}">Gérer</button></td>
                  </tr>`).join('') : `<tr><td colspan="7">${emptyState('store', 'Aucune commande',
    'Partagez votre lien sur WhatsApp : les commandes arriveront ici, avec le nom et le numéro du client.')}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card card-pad" id="sh-growth" style="padding:0;border:0;background:transparent">
          <div class="center"><div class="spinner"></div></div>
        </div>

        <div class="grid-2">
          <div class="card card-pad">
            <h3 style="margin:0 0 8px;font-size:.95rem">${icon('spark')} Comment en tirer profit</h3>
            <ul class="small muted" style="margin:0;padding-left:18px;line-height:1.75">
              <li>Mettez le lien dans votre <strong>statut WhatsApp</strong> chaque matin.</li>
              <li>Ajoutez une <strong>note de bienvenue</strong> (horaires, livraison, minimum).</li>
              <li>Les produits en rupture disparaissent tout seuls de la vitrine.</li>
              <li>Une commande crée une <strong>notification</strong> et un message WhatsApp prêt à envoyer.</li>
            </ul>
          </div>
          <div class="card card-pad">
            <h3 style="margin:0 0 8px;font-size:.95rem">${icon('shield')} Ce que le client ne voit jamais</h3>
            <ul class="small muted" style="margin:0;padding-left:18px;line-height:1.75">
              <li>Vos prix d'achat, vos marges, votre stock exact.</li>
              <li>Vos autres clients, vos dépenses, votre comptabilité.</li>
              <li>Aucune inscription, aucun mot de passe : seulement nom et numéro.</li>
            </ul>
          </div>
        </div>
      </div>`;

    const copy = async () => {
      try {
        await navigator.clipboard.writeText(fullUrl());
        toast('Lien copié', { type: 'success' });
      } catch {
        root.querySelector('#sh-url').select();
        toast('Sélectionnez puis copiez le lien', { type: 'info' });
      }
    };
    root.querySelector('#sh-copy')?.addEventListener('click', copy);
    root.querySelector('#sh-open')?.addEventListener('click', () => window.open(data.url, '_blank'));
    root.querySelector('#sh-open2')?.addEventListener('click', () => window.open(data.url, '_blank'));
    root.querySelector('#sh-edit')?.addEventListener('click', settingsModal);
    const search = root.querySelector('#sh-search');
    search?.addEventListener('input', () => { query = search.value; paint(); root.querySelector('#sh-search')?.focus(); });
    root.querySelectorAll('[data-order]').forEach((b) => b.addEventListener('click', () => manage(b.dataset.order)));

  }

  /* Bloc « Faire connaître ma boutique » : visibilité, campagnes, parrainage.
     Monté après le rendu pour ne pas bloquer l'écran si l'appel échoue. */
  async function mountGrowth() {
    const host = root.querySelector('#sh-growth');
    if (!host) return;
    try {
      await mountGrowthPanel(host, ctx, { onRefresh: load });
    } catch (err) {
      host.innerHTML = `<div class="insight warning">${esc(err.message)}</div>`;
    }
  }

  function settingsModal() {
    const d = data;
    const m = openModal({
      title: 'Réglages de la boutique en ligne',
      body: `
        <label class="row" style="gap:9px;align-items:center">
          <input type="checkbox" id="sh-on" ${d.active ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand-600)" />
          <span>Ouvrir la boutique aux commandes</span></label>
        <div class="field" style="margin-top:12px"><label>Adresse (fin du lien)</label>
          <input class="input" id="sh-slug" value="${esc(d.store.slug)}" maxlength="40" />
          <div class="hint">Lettres, chiffres et tirets. Exemple : <strong>/boutique/${esc(d.store.slug)}</strong></div></div>
        <div class="field"><label>Phrase d'accueil</label>
          <input class="input" id="sh-intro" maxlength="200" value="${esc(d.intro || '')}" /></div>
        <div class="field"><label>Note affichée en bas de page</label>
          <textarea class="input" id="sh-note" rows="3" maxlength="300" placeholder="Horaires, livraison, minimum de commande…">${esc(d.note || '')}</textarea></div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        await api.put('/api/shop/settings', {
          active: m.overlay.querySelector('#sh-on').checked,
          slug: m.overlay.querySelector('#sh-slug').value,
          intro: m.overlay.querySelector('#sh-intro').value,
          note: m.overlay.querySelector('#sh-note').value,
        });
        m.close();
        toast('Boutique mise à jour', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  function manage(id) {
    const o = data.orders.find((x) => x.id === id);
    if (!o) return;
    const msg = `Bonjour ${o.customerName}, votre commande ${o.number} `
      + `(${o.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}) `
      + `d'un total de ${money(o.total)} est ${o.status === 'livrée' ? 'livrée' : 'en préparation'}. Merci !`;
    const phone = String(o.phone || '').replace(/[^0-9]/g, '');
    const m = openModal({
      title: `Commande ${o.number}`,
      body: `
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
          <span class="pill ${statusPill(o.status)}">${esc(o.status)}</span>
          <span class="pill">${esc(o.payment)}</span>
          <span class="pill">${o.mode === 'livraison' ? 'Livraison' : 'Retrait'}</span>
          <span class="small muted">${fmtDate(o.createdAt)}</span>
        </div>
        <p class="small" style="margin:0 0 8px"><strong>${esc(o.customerName)}</strong> · ${esc(o.phone)}</p>
        ${o.note ? `<p class="small muted" style="margin:0 0 8px">Note du client : ${esc(o.note)}</p>` : ''}
        <table class="table"><thead><tr><th>Article</th><th class="r">Qté</th><th class="r">Total</th></tr></thead>
          <tbody>${o.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="r">${num(i.qty)}</td>
            <td class="r">${money(i.lineTotal)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><th colspan="2">Total</th><th class="r">${money(o.total)}</th></tr></tfoot></table>`,
      footer: `<button class="btn" data-close>Fermer</button>
        <a class="btn" target="_blank" rel="noopener" href="https://wa.me/${esc(phone)}?text=${encodeURIComponent(msg)}">${icon('whatsapp')} Répondre</a>
        <button class="btn" data-st="confirmée">Confirmer</button>
        <button class="btn btn-primary" data-st="livrée">Marquer livrée</button>
        <button class="btn btn-danger" data-st="annulée">Annuler</button>`,
    });
    m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
    m.overlay.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.post(`/api/shop/orders/${o.id}/status`, { status: b.dataset.st });
        m.close();
        toast(`Commande ${o.number} : ${b.dataset.st}`, { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    }));
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
