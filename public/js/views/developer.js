import { api, state, setToken } from '../api.js';
import { icon, esc, toast, fmtDate, money, openModal, confirmDialog } from '../ui.js';
import { developerUrl, supportPortal } from '../support-access.js';

const STATUS = {
  waiting: { label: 'En attente', className: 'pill-info' },
  active: { label: 'Active', className: 'pill-success' },
  expired: { label: 'Expirée', className: 'pill-warning' },
  revoked: { label: 'Révoquée', className: 'pill-danger' },
  ended: { label: 'Terminée', className: '' },
};

const durationLabel = (minutes) => minutes < 60 ? `${minutes} min` : `${minutes / 60} h`;
const scopeLabel = (scope) => scope === 'instance' ? 'Instance · lecture seule' : 'Diagnostic uniquement';

async function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const field = document.createElement('textarea');
  field.value = text;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  const ok = document.execCommand('copy');
  field.remove();
  if (!ok) throw new Error('Copie impossible sur ce navigateur. Sélectionnez le texte manuellement.');
}

export async function renderDeveloper(root, ctx = {}) {
  const portal = supportPortal(location);
  const user = state.user;
  const isOwner = portal === 'owner' && user?.role === 'owner';
  const isSupport = portal === 'developer' && user?.role === 'developer';
  if (!isOwner && !isSupport) {
    root.innerHTML = '<div class="card card-pad"><div class="insight danger">Cet accès est réservé.</div></div>';
    return;
  }
  const demo = String(state.token || '').startsWith('demo-');
  let diagnostics = null;
  let invites = [];
  let error = '';
  let expiryScheduled = false;
  let active = true;
  ctx.setCleanup?.(() => { active = false; });

  async function load() {
    root.innerHTML = '<div class="center"><div class="spinner"></div></div>';
    error = '';
    try {
      const requests = [api.get('/api/support/diagnostics')];
      if (isOwner) requests.push(api.get('/api/support/invites'));
      const [diag, list] = await Promise.all(requests);
      diagnostics = diag || null;
      invites = list?.invites || [];
    } catch (err) { error = err.message; }
    if (active && state.user?.id === user.id && state.user?.role === user.role && supportPortal(location) === portal) paint();
  }

  function paint() {
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad developer-hero">
          <div class="row" style="gap:12px;align-items:flex-start">
            <div class="avatar lg">${icon('code')}</div>
            <div style="flex:1;min-width:0">
              <h2>${isOwner ? 'Autorisation développeur' : 'Espace développeur'}</h2>
              <p class="soft small" style="margin-top:4px">Code source et diagnostic technique pour résoudre un problème sans partager les données du commerce.</p>
            </div>
            <div class="row" style="gap:6px;flex-wrap:wrap;justify-content:flex-end">${isOwner ? '<a class="btn btn-sm" href="/">Retour à l’application</a>' : ''}<button class="btn btn-sm" id="developer-refresh">${icon('refresh')} Actualiser</button></div>
          </div>
          <div class="insight info" style="margin-top:14px"><span class="ii">🔒</span>
            <div><strong>Accès en lecture seule.</strong> ${isSupport && user.supportScope === 'instance'
    ? 'Le propriétaire a autorisé la consultation des données du commerce. Aucun secret ni modification n’est accessible.'
    : 'Cet espace ne donne pas accès aux ventes, clients, codes, paramètres sensibles ou modifications du commerce.'}</div></div>
        </div>

        ${error ? `<div class="card card-pad"><div class="insight danger">${esc(error)}</div></div>` : ''}

        ${isSupport ? `<div class="card card-pad">
          <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
            <span class="pill pill-success">Session temporaire</span>
            <div class="small muted" style="flex:1">Expire le <strong>${esc(fmtDate(user.supportExpiresAt))}</strong>. ${esc(scopeLabel(user.supportScope))}. L’accès se ferme automatiquement.</div>
            <button class="btn btn-danger btn-sm" id="developer-logout">${icon('logout')} Fermer l’accès</button>
          </div>
          ${user.supportScope === 'instance' ? '<button class="btn btn-primary" id="developer-instance" style="margin-top:10px">Consulter l’instance autorisée</button>' : ''}
        </div>` : ''}

        <div class="grid-2">
          <div class="card">
            <div class="card-head"><h3>${icon('code')} Code source</h3></div>
            <div class="card-pad stack" style="gap:10px">
              <p class="soft small">Ouvrez le dépôt du projet pour consulter le code, les instructions et les versions. Si le dépôt est privé, votre compte GitHub doit y être autorisé.</p>
              ${diagnostics?.sourceUrl
    ? `<a class="btn btn-primary" href="${esc(diagnostics.sourceUrl)}" target="_blank" rel="noopener noreferrer">${icon('external')} Ouvrir le code source</a>`
    : '<span class="muted small">Aucun dépôt source configuré.</span>'}
              <div class="small muted">Le lien ne donne pas accès aux données de cette boutique.</div>
            </div>
          </div>

          <div class="card">
            <div class="card-head"><h3>${icon('shield')} Diagnostic technique</h3></div>
            <div class="card-pad stack" style="gap:10px">
              ${diagnostics ? diagnosticRows(diagnostics) : '<div class="muted small">Le diagnostic n’a pas pu être chargé.</div>'}
              <button class="btn" id="developer-copy" ${diagnostics ? '' : 'disabled'}>${icon('file')} Copier le diagnostic</button>
            </div>
          </div>
        </div>

        ${isOwner ? `<div class="card">
          <div class="card-head"><h3>${icon('key')} Autoriser le développeur</h3></div>
          <div class="card-pad stack" style="gap:12px">
            <p class="soft small">Créez un code à usage unique et transmettez-le uniquement à votre développeur. Le diagnostic seul ne donne pas accès aux données commerciales.</p>
            <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
              <div class="field" style="min-width:180px;margin:0"><label>Durée de la session</label>
                <select class="select" id="developer-duration"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60" selected>1 heure</option><option value="120">2 heures</option></select>
              </div>
              <div class="field" style="min-width:230px;margin:0"><label>Périmètre autorisé</label>
                <select class="select" id="developer-scope"><option value="diagnostic">Diagnostic technique uniquement</option><option value="instance">Instance : consulter les données du commerce</option></select>
              </div>
              <button class="btn btn-primary" id="developer-invite" ${demo ? 'disabled' : ''}>${icon('plus')} Créer un code d’accès</button>
            </div>
            <div class="small muted">L’option instance autorise la consultation des produits, ventes et clients en lecture seule. Aucune modification ni aucun secret n’est autorisé.</div>
            <div class="small muted">Le code est valable 24 h, à usage unique. La session peut être révoquée à tout moment.</div>
            ${demo ? '<div class="insight warning"><span class="ii">ℹ️</span><div>La démo est en lecture seule : aucun code réel n’est créé.</div></div>' : ''}
            ${inviteTable(invites)}
          </div>
        </div>` : ''}
      </div>`;

    root.querySelector('#developer-refresh')?.addEventListener('click', load);
    root.querySelector('#developer-copy')?.addEventListener('click', async () => {
      try { await copyText(JSON.stringify(diagnostics, null, 2)); toast('Diagnostic copié', { type: 'success' }); }
      catch (err) { toast(err.message, { type: 'danger' }); }
    });
    root.querySelector('#developer-invite')?.addEventListener('click', openInvite);
    root.querySelector('#developer-instance')?.addEventListener('click', () => ctx.navigate?.('support-instance'));
    root.querySelector('#developer-logout')?.addEventListener('click', () => closeSupport(true));
    root.querySelectorAll('[data-revoke]').forEach((button) => button.addEventListener('click', () => revoke(button.dataset.revoke)));

    if (isSupport && user.supportExpiresAt && ctx.setTimer && !expiryScheduled) {
      expiryScheduled = true;
      ctx.setTimer(() => {
        if (state.user?.id === user.id && user.supportExpiresAt && Date.now() >= new Date(user.supportExpiresAt).getTime()) closeSupport(false);
      }, 30000);
    }
  }

  function diagnosticRows(d) {
    const runtime = d.runtime === 'cloudflare' ? 'Cloudflare Workers' : d.runtime === 'demo' ? 'Démonstration' : 'Node.js';
    const integrity = d.audit?.integrity === true ? 'Intacte' : d.audit?.integrity === false ? 'À vérifier' : 'Non disponible';
    return `<dl class="developer-diagnostics">
      <div><dt>Version</dt><dd>${esc(d.version || '—')}</dd></div>
      <div><dt>Exécution</dt><dd>${esc(runtime)}${d.nodeVersion ? ` · ${esc(d.nodeVersion)}` : ''}</dd></div>
      <div><dt>Stockage</dt><dd>${esc(d.storage || '—')}</dd></div>
      <div><dt>Dossier des données</dt><dd class="mono">${esc(d.dataDir || '—')}</dd></div>
      <div><dt>Sauvegardes</dt><dd>${Number(d.backups?.count || 0)} · dernière : ${esc(d.backups?.lastAt ? fmtDate(d.backups.lastAt) : 'jamais')}</dd></div>
      <div><dt>Sauvegarde automatique</dt><dd>${d.backups?.automaticHours ? `Toutes les ${esc(d.backups.automaticHours)} h` : 'Désactivée'}</dd></div>
      <div><dt>Journal d’audit</dt><dd>${esc(integrity)} · ${Number(d.audit?.checked || 0)} entrée(s)</dd></div>
      <div><dt>Incidents sur 24 h</dt><dd>${Number(d.audit?.serverErrors24h || 0)} erreur(s) serveur · ${Number(d.audit?.loginFailures24h || 0)} échec(s) de connexion</dd></div>
      <div><dt>Pare-feu</dt><dd>${Number(d.firewall?.blocked || 0)} blocage(s) · ${Number(d.firewall?.watched || 0)} suivi(s)</dd></div>
    </dl>`;
  }

  function inviteTable(rows) {
    if (!rows.length) return '<div class="muted small">Aucune invitation créée.</div>';
    return `<div class="table-wrap"><table><thead><tr><th>Créée</th><th>Durée</th><th>Périmètre</th><th>État</th><th>Expiration</th><th></th></tr></thead><tbody>
      ${rows.map((invite) => {
        const status = STATUS[invite.status] || STATUS.expired;
        return `<tr><td>${esc(fmtDate(invite.createdAt))}</td><td>${esc(durationLabel(invite.sessionMinutes))}</td>
          <td>${esc(scopeLabel(invite.scope))}</td><td><span class="pill ${status.className}">${status.label}</span></td>
          <td>${esc(fmtDate(invite.sessionExpiresAt || invite.expiresAt))}</td>
          <td style="text-align:right">${['waiting', 'active'].includes(invite.status)
    ? `<button class="btn btn-sm btn-danger" data-revoke="${esc(invite.id)}">${invite.status === 'active' ? 'Fermer l’accès' : 'Révoquer'}</button>` : '—'}</td></tr>`;
      }).join('')}
    </tbody></table></div>`;
  }

  function openInvite() {
    const minutes = Number(root.querySelector('#developer-duration')?.value || 60);
    const scope = root.querySelector('#developer-scope')?.value || 'diagnostic';
    const m = openModal({
      title: 'Autoriser le développeur', narrow: true,
      body: `<div class="insight warning" style="margin-bottom:12px"><span class="ii">🔐</span><div>Confirmez avec votre code propriétaire. Le code d’accès généré sera affiché une seule fois. ${scope === 'instance' ? 'Vous autorisez la consultation des produits, ventes et clients en lecture seule.' : 'Seul le diagnostic technique sera accessible.'}</div></div>
        <div class="field"><label>Code PIN propriétaire</label><input class="input" id="support-owner-pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="Votre code PIN" /></div>`,
      footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="support-create">Créer le code</button>',
    });
    const input = m.overlay.querySelector('#support-owner-pin');
    const submit = async () => {
      const pin = input.value.trim();
      if (!pin) return m.setError('Saisissez votre code propriétaire.');
      const button = m.overlay.querySelector('#support-create');
      button.disabled = true;
      try {
        const result = await api.post('/api/support/invites', { pin, minutes, scope });
        m.close();
        showCode(result.code, result.invite);
        await load();
      } catch (err) { m.setError(err.message); button.disabled = false; }
    };
    m.overlay.querySelector('#support-create').addEventListener('click', submit);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
    input.focus();
  }

  function showCode(code, invite) {
    const link = developerUrl(location.origin);
    const m = openModal({
      title: 'Code d’accès développeur', narrow: true,
      body: `<div class="insight warning" style="margin-bottom:12px"><span class="ii">⚠️</span><div>Ne partagez ce code qu’avec votre développeur. Il est valable 24 h et ne peut être utilisé qu’une fois.</div></div>
        <div class="developer-code" id="support-code">${esc(code)}</div>
        <p class="small muted" style="margin-top:10px">Session : ${esc(durationLabel(invite.sessionMinutes))} · ${esc(scopeLabel(invite.scope))}. Transmettez séparément le lien privé et le code au développeur.</p>`,
      footer: '<button class="btn" id="support-copy-link">Copier le lien</button><button class="btn btn-primary" id="support-copy-code">Copier le code</button>',
    });
    m.overlay.querySelector('#support-copy-code').addEventListener('click', async () => {
      try { await copyText(code); toast('Code copié', { type: 'success' }); }
      catch (err) { m.setError(err.message); }
    });
    m.overlay.querySelector('#support-copy-link').addEventListener('click', async () => {
      try { await copyText(link); toast('Lien copié (sans le code)', { type: 'success' }); }
      catch (err) { m.setError(err.message); }
    });
  }

  async function revoke(id) {
    const ok = await confirmDialog({
      title: 'Révoquer cet accès ?', message: 'Le code ou la session développeur sera immédiatement désactivé.',
      confirmLabel: 'Révoquer', danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/support/invites/${encodeURIComponent(id)}`);
      toast('Accès développeur révoqué', { type: 'success' });
      await load();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function closeSupport(callApi) {
    if (state.user?.id !== user.id) return;
    if (callApi) { try { await api.post('/api/auth/logout'); } catch { /* session déjà expirée */ } }
    setToken('');
    state.user = null;
    location.reload();
  }

  await load();
}

export async function renderSupportInstance(root, ctx = {}) {
  const user = state.user;
  if (supportPortal(location) !== 'developer' || user?.role !== 'developer' || user.supportScope !== 'instance') {
    root.innerHTML = '<div class="card card-pad"><div class="insight danger">Le propriétaire n’a pas autorisé cet accès.</div></div>';
    return;
  }
  let section = 'overview';
  let store = '';
  let data = null;
  let error = '';
  let active = true;
  ctx.setCleanup?.(() => { active = false; });

  const sections = [['overview', 'Vue d’ensemble'], ['products', 'Produits & stock'], ['sales', 'Ventes'], ['clients', 'Clients']];

  async function load() {
    root.innerHTML = '<div class="center"><div class="spinner"></div></div>';
    error = '';
    try {
      const query = new URLSearchParams({ section, ...(store ? { store } : {}) });
      data = await api.get(`/api/support/instance?${query}`);
      if (data?.store?.id) store = data.store.id;
    } catch (err) { error = err.message; }
    if (active && state.user?.id === user.id && state.user?.role === user.role && supportPortal(location) === 'developer') paint();
  }

  function paint() {
    root.innerHTML = `<div class="stack">
      <div class="card card-pad developer-hero"><div class="row" style="gap:12px;align-items:flex-start">
        <div class="avatar lg">${icon('home')}</div><div style="flex:1;min-width:0"><h2>Instance autorisée</h2>
          <p class="soft small" style="margin-top:4px">Consultation en lecture seule des données de cette instance, avec l’accord du propriétaire.</p></div>
        <button class="btn btn-sm" id="instance-back">${icon('code')} Diagnostic</button>
      </div><div class="insight warning" style="margin-top:14px"><span class="ii">🔒</span><div>Chaque consultation est tracée. Aucune modification, aucun paramètre sensible et aucun secret ne sont accessibles.</div></div></div>
      <div class="card card-pad"><div class="row" style="gap:10px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="margin:0;min-width:200px"><label>Boutique</label><select class="select" id="instance-store">${data?.stores?.length
    ? data.stores.map((s) => `<option value="${esc(s.id)}" ${s.id === store ? 'selected' : ''}>${esc(s.name)}</option>`).join('')
    : '<option value="">Instance principale</option>'}</select></div>
        <div class="segmented" aria-label="Sections de l’instance">${sections.map(([key, label]) => `<button data-section="${key}" class="${section === key ? 'active' : ''}">${esc(label)}</button>`).join('')}</div>
        <button class="btn btn-sm" id="instance-refresh">${icon('refresh')} Actualiser</button>
      </div></div>
      ${error ? `<div class="card card-pad"><div class="insight danger">${esc(error)}</div></div>` : ''}
      ${data ? renderData(data) : ''}
    </div>`;
    root.querySelector('#instance-back')?.addEventListener('click', () => ctx.navigate?.('developer'));
    root.querySelector('#instance-refresh')?.addEventListener('click', load);
    root.querySelector('#instance-store')?.addEventListener('change', (event) => { store = event.target.value; load(); });
    root.querySelectorAll('[data-section]').forEach((button) => button.addEventListener('click', () => { section = button.dataset.section; load(); }));
  }

  function renderData(d) {
    if (section === 'overview') return `<div class="stats-grid"><div class="stat"><div class="stat-label">Produits</div><div class="stat-value">${Number(d.totals?.products || 0)}</div></div><div class="stat"><div class="stat-label">Ventes</div><div class="stat-value">${Number(d.totals?.sales || 0)}</div></div><div class="stat"><div class="stat-label">Clients</div><div class="stat-value">${Number(d.totals?.clients || 0)}</div></div></div><div class="card card-pad small muted">Choisissez une section pour consulter les données autorisées. Seules les 50 premières lignes sont affichées.</div>`;
    const rows = d.rows || [];
    if (!rows.length) return '<div class="card card-pad small muted">Aucune donnée dans cette section.</div>';
    const headers = section === 'products' ? ['Produit', 'Code', 'Stock', 'Prix'] : section === 'sales' ? ['Vente', 'Date', 'Client', 'Total', 'État'] : ['Client', 'Téléphone'];
    const cells = (row) => section === 'products'
      ? [row.name, row.sku || row.barcode || '—', row.stock, money(row.price)]
      : section === 'sales' ? [row.number || row.id, fmtDate(row.createdAt), row.clientName || '—', money(row.total), row.cancelled ? 'Annulée' : 'Active']
        : [row.name, row.phone || '—'];
    return `<div class="card"><div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${cells(row).map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  }

  if (ctx.setTimer && user.supportExpiresAt) {
    ctx.setTimer(() => {
      if (state.user?.id === user.id && user.supportExpiresAt && Date.now() >= new Date(user.supportExpiresAt).getTime()) {
        setToken(''); state.user = null; location.reload();
      }
    }, 30000);
  }
  await load();
}
