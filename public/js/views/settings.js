import { api, state, loadSettings, setToken } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState,
  fmtDate, initials, timeAgo,
} from '../ui.js';

export async function renderSettings(root, ctx) {
  const isOwner = state.user.role === 'owner';
  const cur = () => state.settings.currency || 'FCFA';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  if (isOwner) {
    try { state.settings = await api.get('/api/settings'); } catch { /* ignore */ }
  }

  root.innerHTML = `
    <div class="stack">
      <div class="card card-pad">
        <div class="row" style="gap:14px">
          <div class="avatar lg">${esc(initials(state.user.name))}</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:1.1rem;font-weight:750">${esc(state.user.name)}</div>
            <div class="small muted">${esc(roleLabel(state.user.role))} · ${esc(state.settings.businessName || '')}</div>
          </div>
          <button class="btn btn-sm" id="switch-user">${icon('logout')} Changer de compte</button>
        </div>
      </div>

      ${isOwner ? `
      <div class="card">
        <div class="card-head"><h3>${icon('home')} Ma boutique</h3></div>
        <div class="card-pad">
          <form id="shop-form" class="form-grid">
            <div class="field"><label>Nom du commerce</label>
              <input class="input" name="businessName" value="${esc(state.settings.businessName || '')}" /></div>
            <div class="field"><label>Propriétaire</label>
              <input class="input" name="ownerName" value="${esc(state.settings.ownerName || '')}" /></div>
            <div class="field"><label>Adresse</label>
              <input class="input" name="address" value="${esc(state.settings.address || '')}" /></div>
            <div class="field"><label>Téléphone</label>
              <input class="input" name="phone" value="${esc(state.settings.phone || '')}" /></div>
            <div class="field"><label>Bas de reçu</label>
              <input class="input" name="receiptFooter" value="${esc(state.settings.receiptFooter || '')}" /></div>
            <div class="field"><label>Préfixe des reçus</label>
              <input class="input" name="receiptPrefix" value="${esc(state.settings.receiptPrefix || 'VT')}" maxlength="6" /></div>
            <div class="field"><label>Monnaie</label>
              <select class="select" name="currency">
                ${['FCFA', '€', '$', 'MAD', 'GNF', 'CDF', 'NGN', 'GHS'].map((c) =>
    `<option ${state.settings.currency === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select></div>
            <div class="field"><label>TVA (% optionnelle)</label>
              <input class="input" name="taxRate" inputmode="decimal" value="${state.settings.taxRate || 0}" /></div>
            <div style="grid-column:1/-1">
              <button class="btn btn-primary" type="submit">${icon('check')} Enregistrer</button>
            </div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('bell')} Alertes & notifications</h3>
          <div class="spacer"></div>
          <span class="pill pill-success"><span class="dot-live"></span> temps réel</span>
        </div>
        <div class="card-pad" id="notif-settings">
          ${switchRow('notifyOnEverySale', 'Alerte à chaque vente', 'Recevoir une notification pour chaque encaissement.')}
          ${switchRow('notifyOnCredit', 'Alertes ventes à crédit', 'Savoir immédiatement quand un client part sans payer.')}
          ${switchRow('notifyOnExpense', 'Alertes dépenses', 'Être informé de chaque sortie de caisse.')}
          ${switchRow('lowStockAlerts', 'Alertes de stock bas', 'Prévenu quand un produit passe sous son seuil.')}
          ${switchRow('notifyOnLogin', 'Ouverture de caisse', 'Savoir quand un caissier se connecte.')}
          ${switchRow('dailyReportEnabled', 'Rappel du rapport du soir', 'Une notification récapitulative en fin de journée.')}
          <div class="form-grid" style="margin-top:14px">
            <div class="field"><label>Montant « grosse vente » (${cur()})</label>
              <input class="input" name="largeSaleThreshold" inputmode="numeric" value="${num(state.settings.largeSaleThreshold || 0)}" />
              <span class="help">Alerte supplémentaire au-delà de ce montant. 0 = désactivé.</span></div>
            <div class="field"><label>Seuil d'alerte par défaut</label>
              <input class="input" name="defaultAlertThreshold" inputmode="numeric" value="${state.settings.defaultAlertThreshold ?? 5}" />
              <span class="help">Utilisé quand un produit n'a pas de seuil propre.</span></div>
            <div class="field"><label>Numéro WhatsApp du propriétaire</label>
              <input class="input" name="whatsappNumber" value="${esc(state.settings.whatsappNumber || '')}" placeholder="+225 …" />
              <span class="help">Affiché pour partager un rapport rapidement.</span></div>
          </div>
          <button class="btn btn-primary" style="margin-top:14px" id="save-notifs">${icon('check')} Enregistrer les alertes</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('cart')} Règles de caisse</h3></div>
        <div class="card-pad" id="pos-settings">
          ${switchRow('allowNegativeStock', 'Autoriser les stocks négatifs', 'Déconseillé : permet de vendre sans stock disponible.')}
          ${switchRow('requirePinForCancel', 'Code propriétaire pour annuler', 'Un caissier ne peut pas annuler seul une vente.')}
          ${switchRow('requirePinForDiscount', 'Code propriétaire pour forte remise', 'Au-delà du pourcentage autorisé ci-dessous.')}
          ${switchRow('autoPrintReceipt', 'Imprimer le reçu automatiquement', 'Ouvre la boîte d’impression après chaque vente.')}
          <div class="form-grid" style="margin-top:14px">
            <div class="field"><label>Remise max. sans validation (%)</label>
              <input class="input" id="max-discount" inputmode="numeric" value="${state.settings.maxDiscountPercent ?? 20}" /></div>
          </div>
          <button class="btn btn-primary" style="margin-top:14px" id="save-pos">${icon('check')} Enregistrer</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('users')} Équipe & accès</h3><div class="spacer"></div>
          <button class="btn btn-primary btn-sm" id="add-user">${icon('plus')} Ajouter</button></div>
        <div class="table-wrap" id="users-table"></div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('shield')} Sauvegardes & données</h3></div>
        <div class="card-pad">
          <div class="insight info" style="margin-bottom:14px">
            <span class="ii">💾</span>
            <div>Toutes les données sont enregistrées sur votre serveur (journal de ventes, stock, clients). Faites une sauvegarde chaque semaine : c'est votre sécurité en cas de panne de téléphone.</div>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn" id="make-backup">${icon('download')} Créer une sauvegarde</button>
            <button class="btn" id="export-json">${icon('file')} Exporter toutes les données</button>
            <button class="btn" id="show-backups">${icon('clock')} Voir les sauvegardes</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('tag')} Catégories de produits</h3><div class="spacer"></div>
          <button class="btn btn-sm" id="add-cat">${icon('plus')} Catégorie</button></div>
        <div class="card-pad row" style="gap:8px" id="cats"></div>
      </div>
      ` : `
      <div class="card">
        <div class="card-head"><h3>${icon('shield')} Mon compte</h3></div>
        <div class="card-pad">
          <p class="soft small" style="margin-bottom:12px">
            Vous êtes connecté(e) en tant que <strong>${esc(roleLabel(state.user.role))}</strong>.
            Seul le propriétaire peut modifier les paramètres de la boutique.
          </p>
          <button class="btn" id="change-pin">${icon('shield')} Changer mon code PIN</button>
        </div>
      </div>`}

      <div class="card card-pad" style="text-align:center">
        <div class="brand" style="justify-content:center;padding:0 0 8px">
          <div class="brand-logo" style="width:32px;height:32px;font-size:16px">📦</div>
          <div class="brand-name" style="font-size:.95rem">GestiStock</div>
        </div>
        <p class="small muted">Gestion de stock & caisse avec notifications en direct · version 1.0</p>
        <p class="small muted" style="margin-top:4px">Fait pour les commerçants qui veulent garder l'œil sur tout.</p>
      </div>
    </div>`;

  /* ---------------------- Actions ------------------------- */
  root.querySelector('#switch-user').addEventListener('click', async () => {
    if (state.user.role === 'caissier' || state.user.role === 'magasinier') {
      setToken('');
      state.user = null;
      location.reload();
      return;
    }
    try { await api.post('/api/auth/logout'); } catch { /* ignore */ }
    setToken('');
    state.user = null;
    location.reload();
  });

  if (!isOwner) {
    root.querySelector('#change-pin')?.addEventListener('click', () => openPinChange(state.user));
    return;
  }

  root.querySelector('#shop-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    fd.taxRate = Number(fd.taxRate) || 0;
    try {
      state.settings = await api.put('/api/settings', fd);
      window.__gsCurrency = state.settings.currency;
      toast('Informations de la boutique enregistrées', { type: 'success' });
      ctx.setSub('Boutique, équipe et alertes');
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#save-notifs').addEventListener('click', async () => {
    const box = root.querySelector('#notif-settings');
    const payload = {};
    box.querySelectorAll('input[type=checkbox]').forEach((i) => { payload[i.dataset.key] = i.checked; });
    payload.largeSaleThreshold = Number(box.querySelector('[name=largeSaleThreshold]').value.replace(/[^0-9]/g, '')) || 0;
    payload.defaultAlertThreshold = Number(box.querySelector('[name=defaultAlertThreshold]').value) || 5;
    payload.whatsappNumber = box.querySelector('[name=whatsappNumber]').value;
    try {
      state.settings = await api.put('/api/settings', payload);
      toast('Préférences d’alertes enregistrées', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#save-pos').addEventListener('click', async () => {
    const box = root.querySelector('#pos-settings');
    const payload = {};
    box.querySelectorAll('input[type=checkbox]').forEach((i) => { payload[i.dataset.key] = i.checked; });
    payload.maxDiscountPercent = Number(box.querySelector('#max-discount').value) || 0;
    try {
      state.settings = await api.put('/api/settings', payload);
      toast('Règles de caisse enregistrées', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#add-user').addEventListener('click', () => openUserForm());
  root.querySelector('#add-cat').addEventListener('click', async () => {
    const m = openModal({
      title: 'Nouvelle catégorie', narrow: true,
      body: `<div class="field"><label>Nom</label><input class="input" id="nc-name" placeholder="Ex : Électronique" /></div>
        <div class="field"><label>Couleur</label><input class="input" type="color" id="nc-color" value="#0d9488" style="height:44px;padding:4px" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="nc-save">Créer</button>`,
    });
    m.overlay.querySelector('#nc-save').addEventListener('click', async () => {
      const name = m.overlay.querySelector('#nc-name').value.trim();
      if (!name) return m.setError('Nom requis');
      try {
        await api.post('/api/categories', { name, color: m.overlay.querySelector('#nc-color').value });
        m.close();
        state.categories = await api.get('/api/categories');
        renderCats();
        toast('Catégorie créée', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  });

  root.querySelector('#make-backup').addEventListener('click', async () => {
    try {
      const res = await api.post('/api/backups');
      toast(`Sauvegarde créée : ${res.file}`, { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#export-json').addEventListener('click', async () => {
    try {
      const data = await api.get('/api/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gestistock-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Données exportées', { type: 'success' });
    } catch (err) { toast(err.message, { type: 'danger' }); }
  });

  root.querySelector('#show-backups').addEventListener('click', async () => {
    const m = openModal({
      title: 'Sauvegardes', wide: true,
      body: `<div class="empty"><div class="spinner" style="margin:0 auto"></div></div>`,
    });
    try {
      const { backups, dataDir } = await api.get('/api/backups');
      m.body.innerHTML = `
        <div class="insight info" style="margin-bottom:12px"><span class="ii">📍</span>
          <div>Dossier des données : <code class="mono">${esc(dataDir)}</code></div></div>
        ${backups.length ? `<div class="table-wrap"><table>
          <thead><tr><th>Fichier</th><th>Date</th><th class="num">Taille</th><th></th></tr></thead>
          <tbody>${backups.map((b) => `<tr>
            <td class="small mono">${esc(b.file)}</td>
            <td class="small muted">${fmtDate(b.date)}</td>
            <td class="num small">${(b.size / 1024).toFixed(0)} Ko</td>
            <td style="text-align:right"><button class="btn btn-sm" data-restore="${esc(b.file)}">Restaurer</button></td>
          </tr>`).join('')}</tbody></table></div>`
    : emptyState('💾', 'Aucune sauvegarde', 'Cliquez sur « Créer une sauvegarde ».')}`;
      m.body.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Restaurer cette sauvegarde ?',
          message: 'Les données actuelles seront remplacées par celles de la sauvegarde.',
          confirmLabel: 'Restaurer', danger: true,
        });
        if (!ok) return;
        try {
          await api.post('/api/backups/restore', { file: b.dataset.restore });
          toast('Sauvegarde restaurée, rechargement…', { type: 'success' });
          setTimeout(() => location.reload(), 900);
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
    } catch (err) {
      m.body.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  });

  /* ---------------------- Équipe -------------------------- */
  async function loadUsers() {
    const box = root.querySelector('#users-table');
    if (!box) return;
    try {
      const users = await api.get('/api/users');
      box.innerHTML = `
        <table>
          <thead><tr><th>Membre</th><th>Rôle</th><th class="hide-mobile">Dernière connexion</th>
            <th class="num hide-mobile">Ventes</th><th>Statut</th><th></th></tr></thead>
          <tbody>
            ${users.map((u) => `<tr>
              <td><div class="row" style="gap:9px">
                <div class="avatar" style="width:30px;height:30px;flex-basis:30px;font-size:.72rem">${esc(initials(u.name))}</div>
                <div><div class="strong small">${esc(u.name)}</div>
                ${u.phone ? `<div class="muted" style="font-size:.71rem">${esc(u.phone)}</div>` : ''}</div>
              </div></td>
              <td><span class="pill ${u.role === 'owner' ? 'pill-success' : ''}">${esc(roleLabel(u.role))}</span></td>
              <td class="small muted hide-mobile">${u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'jamais'}</td>
              <td class="num small hide-mobile">${num(u.sales)}</td>
              <td>${u.active !== false ? '<span class="pill pill-success">actif</span>' : '<span class="pill pill-danger">désactivé</span>'}</td>
              <td style="text-align:right;white-space:nowrap">
                <button class="btn btn-ghost btn-sm" data-uedit="${esc(u.id)}" title="Modifier">${icon('edit')}</button>
                ${u.id !== state.user.id ? `<button class="btn btn-ghost btn-sm" data-udel="${esc(u.id)}" title="Supprimer">${icon('trash')}</button>` : ''}
              </td>
            </tr>`).join('')}
          </tbody>
        </table>`;
      box.querySelectorAll('[data-uedit]').forEach((b) => b.addEventListener('click', () => {
        openUserForm(users.find((u) => u.id === b.dataset.uedit));
      }));
      box.querySelectorAll('[data-udel]').forEach((b) => b.addEventListener('click', async () => {
        const u = users.find((x) => x.id === b.dataset.udel);
        const ok = await confirmDialog({
          title: `Supprimer ${u.name} ?`,
          message: 'Ce compte ne pourra plus se connecter. Les ventes déjà réalisées restent dans l’historique.',
          confirmLabel: 'Supprimer', danger: true,
        });
        if (!ok) return;
        try {
          await api.del(`/api/users/${u.id}`);
          loadUsers();
          toast('Compte supprimé', { type: 'info' });
        } catch (err) { toast(err.message, { type: 'danger' }); }
      }));
    } catch (err) {
      box.innerHTML = `<div class="insight danger" style="margin:14px">${esc(err.message)}</div>`;
    }
  }

  function openUserForm(user = null) {
    const isEdit = !!user;
    const m = openModal({
      title: isEdit ? `Modifier ${user.name}` : 'Ajouter un membre',
      narrow: true,
      body: `
        <div class="field"><label>Nom *</label>
          <input class="input" id="uf-name" value="${esc(user?.name || '')}" placeholder="Ex : Koffi" /></div>
        <div class="field"><label>Téléphone</label>
          <input class="input" id="uf-phone" value="${esc(user?.phone || '')}" placeholder="+225 …" /></div>
        <div class="field"><label>Rôle</label>
          <select class="select" id="uf-role">
            <option value="caissier" ${user?.role === 'caissier' ? 'selected' : ''}>Caissier — encaisse les ventes</option>
            <option value="magasinier" ${user?.role === 'magasinier' ? 'selected' : ''}>Magasinier — gère le stock</option>
            <option value="owner" ${user?.role === 'owner' ? 'selected' : ''}>Propriétaire — accès complet</option>
          </select></div>
        <div class="field"><label>${isEdit ? 'Nouveau code PIN (laisser vide pour ne pas changer)' : 'Code PIN *'}</label>
          <input class="input" id="uf-pin" type="password" inputmode="numeric" maxlength="8" placeholder="4 à 8 chiffres" /></div>
        ${isEdit ? `<div class="field"><label>Statut</label>
          <select class="select" id="uf-active">
            <option value="1" ${user.active !== false ? 'selected' : ''}>Actif</option>
            <option value="0" ${user.active === false ? 'selected' : ''}>Désactivé</option>
          </select></div>` : ''}`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="uf-save">${isEdit ? 'Enregistrer' : 'Créer le compte'}</button>`,
    });
    m.overlay.querySelector('#uf-save').addEventListener('click', async () => {
      const payload = {
        name: m.overlay.querySelector('#uf-name').value.trim(),
        phone: m.overlay.querySelector('#uf-phone').value.trim(),
        role: m.overlay.querySelector('#uf-role').value,
      };
      const pin = m.overlay.querySelector('#uf-pin').value;
      if (pin) payload.pin = pin;
      if (isEdit) payload.active = m.overlay.querySelector('#uf-active').value === '1';
      if (!payload.name) return m.setError('Le nom est obligatoire');
      if (!isEdit && !pin) return m.setError('Un code PIN est obligatoire');
      try {
        if (isEdit) await api.put(`/api/users/${user.id}`, payload);
        else await api.post('/api/users', payload);
        m.close();
        loadUsers();
        toast(isEdit ? 'Compte mis à jour' : 'Compte créé', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  function openPinChange(user) {
    const m = openModal({
      title: 'Changer mon code PIN', narrow: true,
      body: `<div class="field"><label>Nouveau code PIN</label>
        <input class="input" id="pc-pin" type="password" inputmode="numeric" maxlength="8" placeholder="4 à 8 chiffres" /></div>`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="pc-save">Enregistrer</button>`,
    });
    m.overlay.querySelector('#pc-save').addEventListener('click', async () => {
      const pin = m.overlay.querySelector('#pc-pin').value;
      if (pin.length < 4) return m.setError('4 chiffres minimum');
      try {
        await api.put(`/api/users/${user.id}`, { pin });
        m.close();
        toast('Code PIN modifié', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  function renderCats() {
    const box = root.querySelector('#cats');
    if (!box) return;
    box.innerHTML = state.categories.map((c) => `
      <span class="pill" style="background:${esc(c.color)}22;color:${esc(c.color)};padding:6px 12px">
        ${esc(c.name)}
        <button data-cat-del="${esc(c.id)}" style="border:0;background:none;color:inherit;cursor:pointer;font-size:1rem;line-height:1;padding:0 0 0 4px">×</button>
      </span>`).join('') || '<span class="muted small">Aucune catégorie</span>';
    box.querySelectorAll('[data-cat-del]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.del(`/api/categories/${b.dataset.catDel}`);
        state.categories = await api.get('/api/categories');
        renderCats();
        toast('Catégorie supprimée', { type: 'info' });
      } catch (err) { toast(err.message, { type: 'danger' }); }
    }));
  }

  loadUsers();
  if (!state.categories.length) {
    try { state.categories = await api.get('/api/categories'); } catch { /* ignore */ }
  }
  renderCats();
}

function switchRow(key, label, desc) {
  const checked = state.settings[key] ? 'checked' : '';
  return `<div class="switch-row">
    <div><div class="lbl">${esc(label)}</div><div class="desc">${esc(desc)}</div></div>
    <label class="switch"><input type="checkbox" data-key="${key}" ${checked} /><span class="track"></span></label>
  </div>`;
}

function roleLabel(role) {
  return { owner: 'Propriétaire', caissier: 'Caissier', magasinier: 'Magasinier' }[role] || role;
}
