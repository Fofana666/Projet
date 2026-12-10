import { api } from '../api.js';
import { icon, money, num, esc, toast, emptyState, openModal, fmtDate } from '../ui.js';

/* ==================================================================
   Faire connaître ma boutique
   ------------------------------------------------------------------
   Un seul objectif : que chaque produit publié soit VU et rapporte
   des clients. Trois onglets, chacun avec des boutons qui font
   quelque chose tout de suite :
   1. Prêt à publier  : textes à copier, affiche QR, lien produit
   2. Campagnes       : message groupé aux clients (WhatsApp)
   3. Parrainage      : un client en amène un autre
   ================================================================== */

const wa = (phone, text) => {
  const p = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
};

async function copyText(text, okMessage = 'Copié — collez-le où vous voulez') {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMessage, { type: 'success' });
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast(okMessage, { type: 'success' }); } catch { toast('Copie impossible : sélectionnez le texte', { type: 'danger' }); }
    ta.remove();
  }
}

export async function mountGrowthPanel(container, ctx, { onRefresh } = {}) {
  let tab = 'publish';
  let overview = null;
  let poster = null;
  let campaign = { label: '', segment: 'all', message: '' };
  let referral = null;
  let products = null;

  container.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      overview = await api.get('/api/growth/overview');
      poster = await api.get('/api/growth/poster');
      paint();
    } catch (err) {
      container.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  }

  const fullUrl = () => overview?.url || poster?.url || '';
  const shopPath = () => fullUrl().replace(/^https?:\/\/[^/]+/, '') || '/';
  const scoreColor = (s) => (s >= 80 ? 'var(--success-500, #10b981)' : s >= 55 ? 'var(--info-500, #3b82f6)' : s >= 30 ? 'var(--warning-500, #f59e0b)' : 'var(--danger-500, #ef4444)');
  const levelLabel = { excellent: 'Excellent', bon: 'Bon', moyen: 'Moyen', faible: 'À démarrer' };

  /* ---------------------------- Rendu ---------------------------- */
  function paint() {
    const o = overview;
    container.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="border:1px solid var(--brand-200, #a7f3d0);background:linear-gradient(135deg,#f0fdfa,#ffffff)">
          <div class="row" style="gap:16px;align-items:center;flex-wrap:wrap">
            <div style="position:relative;width:104px;height:104px;flex:0 0 auto">
              <svg viewBox="0 0 36 36" style="width:104px;height:104px;transform:rotate(-90deg)">
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="#e2e8f0" stroke-width="4"></circle>
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="${scoreColor(o.score)}" stroke-width="4"
                  stroke-dasharray="${(o.score / 100) * 97.4} 97.4" stroke-linecap="round"></circle>
              </svg>
              <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center">
                <strong style="font-size:1.5rem;line-height:1">${num(o.score)}</strong>
                <span class="small muted">/100</span>
              </div>
            </div>
            <div style="flex:1;min-width:220px">
              <h3 style="margin:0;font-size:1.05rem">Visibilité de votre boutique : ${levelLabel[o.level] || ''}</h3>
              <p class="small muted" style="margin:4px 0 8px">Voici ce qu'il reste à faire pour être trouvé plus souvent sur Google,
                WhatsApp et Facebook — et recevoir plus de commandes.</p>
              <div class="row" style="gap:8px;flex-wrap:wrap">
                <button class="btn btn-sm btn-primary" id="gw-share">${icon('whatsapp')} Publier sur WhatsApp</button>
                <button class="btn btn-sm" id="gw-poster">🖨️ Affiche QR</button>
                <button class="btn btn-sm" id="gw-link">Copier le lien</button>
                <button class="btn btn-sm" id="gw-refresh">↻ Actualiser</button>
              </div>
            </div>
          </div>
          <div class="row" style="gap:10px;flex-wrap:wrap;margin-top:14px">
            <span class="pill ${o.shop.active ? 'pill-success' : 'pill-warning'}">${o.shop.active ? 'Boutique ouverte' : 'Boutique fermée'}</span>
            <span class="pill">${num(o.shop.products)} produit(s) visible(s)</span>
            <span class="pill">${num(o.clients.reachable)} client(s) joignable(s)</span>
            <span class="pill">${num(o.orders.month)} commande(s) sur 30 jours</span>
          </div>
        </div>

        ${o.score < 100 ? `<div class="card card-pad">
          <h3 style="margin:0 0 10px;font-size:.95rem">${icon('spark')} Ce qui bloque encore les clients</h3>
          <div class="stack" style="gap:8px">
            ${o.checks.filter((c) => !c.ok).map((c) => `
              <div class="row" style="gap:10px;align-items:center;padding:9px 12px;border:1px solid var(--border,#e2e8f0);border-radius:10px">
                <span style="font-size:1.1rem">⚪</span>
                <div style="flex:1"><strong class="small">${esc(c.label)}</strong>
                  <div class="small muted">+${c.points} points de visibilité</div></div>
                <button class="btn btn-sm" data-fix="${esc(c.id)}">${esc(c.action)}</button>
              </div>`).join('') || '<p class="small muted" style="margin:0">Tout est en place. Bravo !</p>'}
          </div>
        </div>` : ''}

        <div class="row" style="gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--border,#e2e8f0);padding-bottom:6px">
          ${[['publish', '📣 Prêt à publier'], ['campaign', '📨 Campagnes clients'], ['referral', '🎁 Parrainage']]
            .map(([id, label]) => `<button class="btn btn-sm ${tab === id ? 'btn-primary' : ''}" data-tab="${id}">${label}</button>`).join('')}
        </div>

        <div id="gw-body"></div>
      </div>`;

    container.querySelector('#gw-share')?.addEventListener('click', shareNow);
    container.querySelector('#gw-link')?.addEventListener('click', () => copyText(fullUrl(), 'Lien de la boutique copié'));
    container.querySelector('#gw-refresh')?.addEventListener('click', () => { load(); onRefresh?.(); });
    container.querySelector('#gw-poster')?.addEventListener('click', showPoster);
    container.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      campaign.message = container.querySelector('#cp-msg')?.value ?? campaign.message;
      tab = b.dataset.tab;
      paint();
    }));
    container.querySelectorAll('[data-fix]').forEach((b) => b.addEventListener('click', () => fix(b.dataset.fix)));
    paintTab();
  }

  function paintTab() {
    const body = container.querySelector('#gw-body');
    if (!body) return;
    if (tab === 'publish') body.innerHTML = publishHtml();
    if (tab === 'campaign') body.innerHTML = campaignHtml();
    if (tab === 'referral') body.innerHTML = referralHtml();
    wireTab();
    if (tab === 'campaign' && !campaign.loaded) loadCampaignData();
    if (tab === 'referral' && !referral) loadReferral();
  }

  /* ------------------------ Onglet 1 : publier ------------------- */
  function publishHtml() {
    const o = overview;
    const statusText = `🛒 Commandez chez nous en ligne !
✅ Tous les prix affichés
🛵 Livraison à domicile
📲 ${fullUrl()}`;
    const fbText = `Notre boutique en ligne est ouverte 🎉\nCommandez vos articles en quelques secondes, payez à la livraison.\n👉 ${fullUrl()}`;
    const states = [
      { k: 'status', t: 'Statut WhatsApp', sub: 'À coller dans votre statut (le plus efficace)', v: statusText },
      { k: 'fb', t: 'Publication Facebook', sub: 'Sur votre page ou vos groupes de quartier', v: fbText },
      { k: 'sms', t: 'SMS groupé', sub: 'Pour les clients qui n’ont pas WhatsApp', v: `Bonjour, commandez chez nous en ligne : ${fullUrl()} — livraison possible.` },
      { k: 'product', t: 'Message produit', sub: 'À envoyer avec la photo d’un article', v: `Disponible maintenant : Riz parfumé 5 kg — 4 500 FCFA\nCommandez ici : ${fullUrl()}` },
    ];
    return `
      <div class="grid-2">
        <div class="card card-pad">
          <h3 style="margin:0 0 4px;font-size:.95rem">${icon('whatsapp')} Textes prêts à envoyer</h3>
          <p class="small muted" style="margin:0 0 10px">Un clic copie le texte : collez-le dans WhatsApp, Facebook ou un SMS.</p>
          <div class="stack" style="gap:9px">
            ${states.map((s) => `
              <div style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:10px">
                <div class="row" style="gap:8px;align-items:center">
                  <div style="flex:1"><strong class="small">${esc(s.t)}</strong>
                    <div class="small muted">${esc(s.sub)}</div></div>
                  <button class="btn btn-sm" data-copy="k-${s.k}">Copier</button>
                  <a class="btn btn-sm" target="_blank" rel="noopener"
                    href="https://wa.me/?text=${encodeURIComponent(s.v)}">${icon('whatsapp')}</a>
                </div>
                <div class="small muted" id="k-${s.k}" style="margin-top:6px;white-space:pre-wrap;line-height:1.5">${esc(s.v)}</div>
              </div>`).join('')}
          </div>
          <button class="btn btn-sm" id="gw-share2" style="margin-top:10px">📤 Partage natif du téléphone</button>
        </div>

        <div class="stack" style="gap:14px">
          <div class="card card-pad">
            <h3 style="margin:0 0 8px;font-size:.95rem">🖨️ Affiche QR à imprimer</h3>
            <div class="row" style="gap:12px;align-items:center;flex-wrap:wrap">
              <img id="gw-qr" alt="QR code de la boutique" style="width:120px;height:120px;border:1px solid var(--border,#e2e8f0);border-radius:10px;background:#fff" />
              <div style="flex:1;min-width:150px" class="small muted">
                Collez-la sur votre vitrine, votre comptoir, un sac ou un carton.
                Le client scanne, il voit tous vos produits et commande.
              </div>
            </div>
            <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
              <a class="btn btn-sm btn-primary" target="_blank" rel="noopener" href="${esc(poster?.poster || '#')}">Ouvrir l’affiche</a>
              <button class="btn btn-sm" id="gw-qr-dl">Télécharger le QR</button>
              <button class="btn btn-sm" id="gw-catalg">Catalogue WhatsApp</button>
            </div>
          </div>

          <div class="card card-pad">
            <h3 style="margin:0 0 8px;font-size:.95rem">📄 Un lien par produit</h3>
            <p class="small muted" style="margin:0 0 8px">Chaque produit a sa page, trouvable sur Google, avec son prix et sa photo.
              Envoyez le lien du produit dans une conversation : l’aperçu montre le prix.</p>
            <input class="input" id="gw-prod" placeholder="Produit…" />
            <div id="gw-prod-list" style="margin-top:8px;max-height:230px;overflow:auto"></div>
          </div>
        </div>
      </div>`;
  }

  function wireTab() {
    container.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
      const el = container.querySelector(`#${b.dataset.copy}`);
      copyText(el?.textContent || '');
    }));
    container.querySelector('#gw-share2')?.addEventListener('click', shareNow);
    const qr = container.querySelector('#gw-qr');
    if (qr && poster?.qr) qr.src = `${poster.qr}`;
    container.querySelector('#gw-qr-dl')?.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = `${poster.qr}&download=1`;
      a.download = 'qr-boutique.svg';
      a.click();
      toast('QR téléchargé (SVG) — imprimez-le en grand', { type: 'success' });
    });
    container.querySelector('#gw-catalg')?.addEventListener('click', () => {
      const m = openModal({
        title: 'Catalogue WhatsApp en 4 étapes',
        body: `
          <ol class="small" style="line-height:1.9;padding-left:18px;margin:0">
            <li>Installez <strong>WhatsApp Business</strong> (gratuit) et gardez le même numéro.</li>
            <li>Onglet <strong>Outils professionnels → Catalogue</strong> : ajoutez vos articles avec photo et prix.</li>
            <li>Dans chaque fiche, collez le lien du produit (onglet « Prêt à publier » → « Un lien par produit »).
              L’aperçu montre la photo, le nom et le prix.</li>
            <li>Mettez votre lien de boutique dans le <strong>profil</strong> et dans le message d’absence.</li>
          </ol>
          <p class="small muted" style="margin:12px 0 0">Ainsi, un client qui visite votre fiche WhatsApp voit
            tout votre magasin, même à 22 h.</p>`,
        footer: '<button class="btn btn-primary" data-close>Compris</button>',
      });
      m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
    });
    const inp = container.querySelector('#gw-prod');
    if (inp) {
      inp.addEventListener('input', () => renderProductLinks(inp.value));
      renderProductLinks('');
    }
    /* Onglet campagne */
    container.querySelectorAll('[data-seg]').forEach((b) => b.addEventListener('click', () => {
      campaign.message = container.querySelector('#cp-msg')?.value ?? campaign.message;
      campaign.segment = b.dataset.seg;
      paintTab();
    }));
    container.querySelector('#cp-preview')?.addEventListener('click', previewCampaign);
    container.querySelector('#cp-send')?.addEventListener('click', sendCampaign);
    container.querySelectorAll('[data-model]').forEach((b) => b.addEventListener('click', () => {
      campaign.message = b.dataset.model;
      paintTab();
    }));
    container.querySelectorAll('[data-cp-open]').forEach((b) => b.addEventListener('click', () => openCampaign(b.dataset.cpOpen)));
    /* Onglet parrainage */
    container.querySelector('#rf-on')?.addEventListener('change', saveReferral);
    container.querySelector('#rf-reward')?.addEventListener('change', saveReferral);
    container.querySelectorAll('[data-rf-wa]').forEach((b) => b.addEventListener('click', () => {
      const name = b.dataset.name;
      const code = b.dataset.code;
      const link = b.dataset.link;
      const phone = String(b.dataset.phone || '').replace(/\D/g, '').replace(/^00/, '');
      const intl = phone.startsWith('225') ? phone : `225${phone.replace(/^0/, '')}`;
      window.open(wa(intl, `Bonjour ${name}, merci pour votre fidélité ! 🎁\nPartagez ce lien à un ami : il commande, et vous gagnez ${num(referralSettings().reward)} points.\n${link}\nVotre code : ${code}`), '_blank');
    }));
    container.querySelectorAll('[data-rf-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.rfCopy, 'Lien de parrainage copié')));
  }

  async function renderProductLinks(query) {
    const list = container.querySelector('#gw-prod-list');
    if (!list) return;
    try {
      if (!products) {
        const rows = await api.get('/api/products');
        products = Array.isArray(rows) ? rows : (rows.items || []);
      }
      const q = String(query || '').toLowerCase();
      const items = products
        .filter((p) => p.active !== false && (!q || String(p.name).toLowerCase().includes(q)))
        .slice(0, 60);
      const slug = (overview?.url || '').split('/boutique/')[1] || '';
      list.innerHTML = items.length ? items.map((p) => {
        const link = `${location.origin}/boutique/${slug}/produit/${p.slug || slugifyLocal(p.name)}`;
        return `<div class="row" style="gap:8px;align-items:center;padding:6px 0;border-bottom:1px dashed var(--border,#e2e8f0)">
          <div style="flex:1;min-width:0" class="small"><strong>${esc(p.name)}</strong>
            <div class="muted">${money(p.price)}${Number(p.stock) > 0 ? '' : ' · rupture'}</div></div>
          <button class="btn btn-sm" data-plink="${esc(link)}">Copier</button>
          <a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(link)}">Voir</a>
        </div>`;
      }).join('') : `<p class="small muted">${emptyState('box', 'Aucun produit', 'Ajoutez des produits pour créer leurs pages.')}</p>`;
      list.querySelectorAll('[data-plink]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.plink, 'Lien du produit copié')));
    } catch (err) {
      list.innerHTML = `<p class="small muted">${esc(err.message)}</p>`;
    }
  }

  /* ----------------------- Onglet 2 : campagnes ------------------ */
  function campaignHtml() {
    const segs = [
      ['all', 'Tous les clients'],
      ['loyal', 'Clients fidèles (20 pts +)'],
      ['vip', 'Meilleurs clients (Or)'],
      ['sleeping', 'Absents depuis 30 j'],
    ];
    const models = [
      `Bonjour 👋 Aujourd’hui seulement : -10 % sur tout le magasin.\nCommandez en ligne, on livre : ${fullUrl()}`,
      `Nouveaux articles disponibles 🎉\nRegardez la boutique et commandez en 30 secondes : ${fullUrl()}`,
      `Bonjour, vous nous manquez ! 🎁 -1 000 FCFA dès 10 000 FCFA d’achat cette semaine.\n${fullUrl()}`,
    ];
    const rows = campaign.list || [];
    return `
      <div class="stack">
        <div class="card card-pad">
          <h3 style="margin:0 0 6px;font-size:.95rem">${icon('bell')} Envoyer une offre à vos clients</h3>
          <p class="small muted" style="margin:0 0 10px">Le message part sur WhatsApp, client par client, avec votre lien.
            ${num(overview.clients.reachable)} client(s) ont un numéro joignable.</p>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">
            ${segs.map(([id, label]) => `<button class="btn btn-sm ${campaign.segment === id ? 'btn-primary' : ''}" data-seg="${id}">${esc(label)}</button>`).join('')}
          </div>
          <div class="field"><label>Message</label>
            <textarea class="input" id="cp-msg" rows="5" maxlength="700"
              placeholder="Ex. Aujourd’hui -10 % sur tout, commandez en ligne…">${esc(campaign.message)}</textarea></div>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin:6px 0 10px">
            <span class="small muted">Modèles :</span>
            ${models.map((m, i) => `<button class="btn btn-sm" data-model="${esc(m)}">Modèle ${i + 1}</button>`).join('')}
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm" id="cp-preview">👁️ Voir combien de clients</button>
            <button class="btn btn-sm btn-primary" id="cp-send">📨 Préparer l’envoi</button>
            <span class="small muted" id="cp-count"></span>
          </div>
        </div>

        ${rows.length ? `<div class="card card-pad">
          <h3 style="margin:0 0 8px;font-size:.95rem">Campagnes envoyées</h3>
          <div class="stack" style="gap:8px">
            ${rows.map((c) => `<div class="row" style="gap:10px;align-items:center;padding:9px 12px;border:1px solid var(--border,#e2e8f0);border-radius:10px">
              <div style="flex:1"><strong class="small">${esc(c.label)}</strong>
                <div class="small muted">${num(c.targets?.length || 0)} client(s) · ${fmtDate(c.createdAt)} · ${esc(c.status)}</div></div>
              <button class="btn btn-sm" data-cp-open="${esc(c.id)}">Ouvrir</button>
            </div>`).join('')}
          </div>
        </div>` : ''}
      </div>`;
  }

  async function loadCampaignData() {
    try {
      const d = await api.get('/api/campaigns');
      campaign.list = d.campaigns || [];
      campaign.loaded = true;
      paintTab();
    } catch { /* silencieux */ }
  }

  async function previewCampaign() {
    const msg = container.querySelector('#cp-msg')?.value || '';
    campaign.message = msg;
    try {
      const d = await api.post('/api/campaigns/preview', { segment: campaign.segment, message: msg });
      const el = container.querySelector('#cp-count');
      if (el) el.textContent = `→ ${num(d.count)} client(s) recevront le message`;
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function sendCampaign() {
    const msg = container.querySelector('#cp-msg')?.value?.trim() || '';
    if (msg.length < 10) { toast('Écrivez d’abord le message', { type: 'danger' }); return; }
    try {
      const d = await api.post('/api/campaigns', {
        label: msg.slice(0, 50), segment: campaign.segment, message: msg,
      });
      toast(`Campagne prête : ${d.campaign.targets.length} client(s)`, { type: 'success' });
      openCampaign(d.campaign.id, d);
      campaign.message = '';
      loadCampaignData();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  function openCampaign(id, fresh = null) {
    const c = fresh?.campaign || (campaign.list || []).find((x) => x.id === id);
    if (!c) return;
    const links = (c.targets || []).map((t) => ({ ...t, href: wa(t.phone, c.message) }));
    const m = openModal({
      title: `Campagne : ${c.label}`,
      body: `
        <div class="row" style="gap:8px;margin-bottom:10px;flex-wrap:wrap">
          <span class="pill">${num(c.targets?.length || 0)} client(s)</span>
          <span class="pill">${esc(c.status)}</span>
          <span class="small muted">${fmtDate(c.createdAt)}</span>
        </div>
        <div class="card card-pad" style="margin-bottom:10px;background:var(--bg-subtle,#f8fafc)">
          <div class="small muted">Message envoyé</div>
          <div class="small" style="white-space:pre-wrap;margin-top:4px">${esc(c.message)}</div>
        </div>
        <p class="small muted">Ouvrez chaque ligne pour envoyer le message prérempli.
          Envoyez-en 10 à 20 par jour : WhatsApp ne bloque pas les envois réguliers.</p>
        <div style="max-height:320px;overflow:auto;border:1px solid var(--border,#e2e8f0);border-radius:10px">
          ${links.map((t) => `<div class="row" style="gap:8px;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border,#e2e8f0)">
            <div style="flex:1"><strong class="small">${esc(t.name)}</strong>
              <div class="small muted">${esc(t.phone)}</div></div>
            <a class="btn btn-sm" target="_blank" rel="noopener" href="${esc(t.href)}">${icon('whatsapp')} Envoyer</a>
          </div>`).join('')}
        </div>`,
      footer: `<button class="btn" data-close>Fermer</button>
        <button class="btn btn-primary" data-done>Marquer comme envoyée</button>`,
      wide: true,
    });
    m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-done]')?.addEventListener('click', async () => {
      try {
        await api.post(`/api/campaigns/${c.id}/send`, {});
        m.close();
        toast('Campagne marquée comme envoyée', { type: 'success' });
        loadCampaignData();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  /* ---------------------- Onglet 3 : parrainage ------------------ */
  function referralSettings() {
    return { enabled: !!referral?.enabled, reward: Number(referral?.reward || 500) };
  }

  function referralHtml() {
    if (!referral) return '<div class="center"><div class="spinner"></div></div>';
    const r = referral;
    return `
      <div class="stack">
        <div class="card card-pad">
          <div class="row" style="gap:12px;align-items:center;flex-wrap:wrap">
            <div style="flex:1;min-width:220px">
              <h3 style="margin:0 0 4px;font-size:.95rem">🎁 Chaque client devient un vendeur</h3>
              <p class="small muted" style="margin:0">Donnez à vos clients un code personnel. Quand un ami commande avec ce code,
                le parrain gagne des points de fidélité — et le filleul reçoit un cadeau de bienvenue.</p>
            </div>
            <label class="row" style="gap:8px;align-items:center">
              <input type="checkbox" id="rf-on" ${r.enabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand-600)" />
              <span class="small">Parrainage actif</span>
            </label>
          </div>
          <div class="row" style="gap:12px;margin-top:12px;flex-wrap:wrap;align-items:flex-end">
            <div class="field" style="margin:0;max-width:220px">
              <label>Points offerts au parrain</label>
              <input class="input" id="rf-reward" type="number" min="0" max="50000" step="100" value="${num(r.reward)}" />
            </div>
            <div class="pill">${num(r.total)} parrainage(s)</div>
            <div class="pill">${num(r.rewarded)} récompense(s)</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>Codes de vos clients</h3>
            <div class="spacer"></div>
            <span class="small muted">${num((r.codes || []).length)} client(s) avec numéro</span></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Client</th><th>Code</th><th>Utilisations</th><th></th></tr></thead>
              <tbody>
                ${(r.codes || []).length ? r.codes.map((c) => `<tr>
                  <td><strong>${esc(c.name)}</strong><div class="small muted">${esc(c.phone)}</div></td>
                  <td><span class="pill">${esc(c.code)}</span></td>
                  <td>${num(c.uses)}</td>
                  <td class="r">
                    <button class="btn btn-sm" data-rf-copy="${esc(c.link)}">Copier le lien</button>
                    <button class="btn btn-sm" data-rf-wa="1" data-name="${esc(c.name)}" data-code="${esc(c.code)}"
                      data-phone="${esc(c.phone)}" data-link="${esc(c.link)}">${icon('whatsapp')} Inviter</button>
                  </td></tr>`).join('')
      : `<tr><td colspan="4">${emptyState('user', 'Aucun client avec numéro', 'Ajoutez un numéro de téléphone aux clients pour créer leurs codes.')}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        ${(r.recent || []).length ? `<div class="card card-pad">
          <h3 style="margin:0 0 8px;font-size:.95rem">Derniers parrainages réussis</h3>
          <div class="stack" style="gap:6px">
            ${r.recent.map((x) => `<div class="row" style="gap:8px;align-items:center">
              <span>🎉</span><div style="flex:1" class="small"><strong>${esc(x.referrerName || '')}</strong> a amené ${esc(x.phone || '')}
                <span class="muted">· ${fmtDate(x.createdAt)}</span></div>
              <span class="pill pill-success">+${num(x.reward)} pts</span></div>`).join('')}
          </div>
        </div>` : ''}
      </div>`;
  }

  async function loadReferral() {
    try {
      referral = await api.get('/api/referrals');
      paintTab();
    } catch (err) {
      const body = container.querySelector('#gw-body');
      if (body) body.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  }

  async function saveReferral() {
    try {
      const enabled = container.querySelector('#rf-on')?.checked;
      const reward = Number(container.querySelector('#rf-reward')?.value || 500);
      await api.put('/api/referrals/settings', { enabled, reward });
      toast('Parrainage enregistré', { type: 'success' });
      referral = null;
      loadReferral();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  /* --------------------------- Actions -------------------------- */
  async function shareNow() {
    const text = `🛒 Commandez chez nous en ligne !\nTous les prix affichés, livraison possible.\n📲 ${fullUrl()}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Notre boutique en ligne', text, url: fullUrl() }); return; } catch { /* annulé */ }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  }

  function showPoster() {
    if (!poster?.poster) { toast('Affiche indisponible', { type: 'danger' }); return; }
    window.open(poster.poster, '_blank');
  }

  async function fix(id) {
    if (id === 'shop') {
      try {
        await api.put('/api/shop/settings', { active: true });
        toast('Boutique ouverte — elle est maintenant visible', { type: 'success' });
        await load();
        onRefresh?.();
      } catch (err) { toast(err.message, { type: 'danger' }); }
      return;
    }
    if (id === 'referral') { tab = 'referral'; referral = null; paint(); return; }
    if (id === 'share') { tab = 'campaign'; paint(); return; }
    if (id === 'seo') { tab = 'publish'; paint(); openPublicUrlModal(); return; }
    if (id === 'photos' || id === 'desc') { window.open('/#/produits', '_self'); return; }
    toast('À faire depuis l’écran Produits ou Réglages', { type: 'info' });
  }

  function openPublicUrlModal() {
    const m = openModal({
      title: 'Adresse publique de la boutique',
      body: `<p class="small muted">Indiquez l’adresse Internet de votre GestiStock (celle que vous ouvrez sur votre téléphone).
        Elle sert à créer les liens que Google et WhatsApp utilisent.</p>
        <div class="field"><label>Adresse</label>
          <input class="input" id="pu-url" placeholder="https://gestistock-ob02.onrender.com" value="${esc(overview?.seo?.publicUrl || location.origin)}" /></div>`,
      footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-close]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        await api.put('/api/growth/public-url', { url: m.overlay.querySelector('#pu-url').value.trim() });
        m.close();
        toast('Adresse enregistrée', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  function slugifyLocal(text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'article';
  }

  await load();
  return () => {};
}
