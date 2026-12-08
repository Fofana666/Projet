import { api, state } from '../api.js';
import { icon, esc, toast, fmtDate, openModal, emptyState, num } from '../ui.js';

const FIELD_LABELS = {
  stock: 'stock',
  price: 'prix',
  cost: 'coût',
  name: 'nom',
  total: 'total',
  paid: 'payé',
  cancelled: 'annulée',
  items: 'articles',
  active: 'actif',
  role: 'rôle',
  amount: 'montant',
};

/* =================================================================
   Écran Sécurité — le propriétaire seul peut modifier le logiciel
   Journal d'audit horodaté + réglages du verrou employé.
   ================================================================= */
export async function renderSecurity(root) {
  let tab = 'journal';
  let auditData = null;
  let sec = null;
  let settings = null;
  let team = [];
  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  async function load() {
    try {
      [sec, auditData] = await Promise.all([
        api.get('/api/security/state'),
        api.get('/api/audit?limit=120'),
      ]);
      settings = state.settings || await api.get('/api/settings');
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
      return;
    }
    paint();
  }

  function paint() {
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="background:linear-gradient(120deg,#111827,#1f2937 60%,#374151);color:#fff;border:0">
          <div class="row" style="gap:13px;align-items:flex-start">
            <div style="font-size:2rem">🛡️</div>
            <div style="flex:1">
              <div style="font-size:1.15rem;font-weight:800">Le propriétaire seul corrige le logiciel</div>
              <div style="font-size:.85rem;opacity:.85;margin-top:4px">
                Un employé peut vendre et consulter le stock. Pour <strong>modifier un produit, corriger un stock
                ou supprimer une vente</strong>, il doit saisir votre code confidentiel : l'opération est alors
                enregistrée à votre nom. Rien ne se fait en votre absence sans votre accord.
              </div>
            </div>
            <span class="pill ${sec.locked ? 'pill-success' : 'pill-warning'}"
              style="${sec.locked ? '' : 'background:#fef3c7;color:#92400e'}">
              ${sec.locked ? '🔒 verrouillé' : '🔓 ouvert'}
            </span>
          </div>
        </div>

        <div class="segmented" style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px">
          ${[['journal', '📜 Journal'], ['rules', '🔐 Règles'], ['install', '📲 Installation']]
    .map(([v, l]) => `<button data-tab="${v}" class="${tab === v ? 'active' : ''}">${l}</button>`).join('')}
        </div>

        <div id="sec-body"></div>
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      tab = b.dataset.tab;
      root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
      renderTab();
    }));
    renderTab();
  }

  function renderTab() {
    const box = root.querySelector('#sec-body');
    if (!box) return;
    box.innerHTML = tab === 'journal' ? journalView() : tab === 'rules' ? rulesView() : installView();
    if (tab === 'journal') bindJournal(box);
    if (tab === 'rules') bindRules(box);
    if (tab === 'install') bindInstall(box);
  }

  /* ---------------------- Journal d'audit -------------------- */
  function journalView() {
    const items = auditData?.entries || [];
    return `
      <div class="card">
        <div class="card-head">
          <h3>${icon('file')} Journal des modifications</h3>
          <div class="spacer"></div>
          <span class="pill">${num(auditData?.total || 0)} entrée(s)</span>
        </div>
        <div class="row" style="gap:7px;padding:0 16px 12px">
          <button class="btn btn-sm" id="export-audit">${icon('download')} Exporter le journal</button>
        </div>
        ${items.length === 0 ? emptyState('🕊️', 'Aucune modification enregistrée',
    'Chaque création, correction ou suppression apparaîtra ici avec son auteur et l’heure exacte.') : `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Qui</th><th>Action</th><th class="hide-mobile">Détail</th><th>Niveau</th></tr></thead>
            <tbody>
              ${items.map((e) => `<tr>
                <td class="small" style="white-space:nowrap">
                  ${esc(fmtDate(e.createdAt, true))}
                  <div class="muted" style="font-size:.66rem">${esc(e.ip || '')}</div>
                </td>
                <td>
                  <div class="strong small">${esc(e.actorName || '—')}</div>
                  <div class="muted" style="font-size:.68rem">${esc(roleLabel(e.actorRole))}</div>
                </td>
                <td>
                  <div class="small strong">${esc(e.label || e.action)}</div>
                  ${e.reason ? `<div class="muted" style="font-size:.68rem">${esc(e.reason)}</div>` : ''}
                </td>
                <td class="small hide-mobile" style="max-width:340px">
                  ${changeChips(e) || `<span class="muted">${esc(e.target || '—')}</span>`}
                  ${e.ownerAuthorized ? '<span class="pill pill-success" style="font-size:.6rem">validé par le propriétaire</span>' : ''}
                </td>
                <td>${sevPill(e.severity)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`}
      </div>
      <div class="insight info">
        <span class="ii">ℹ️</span>
        <div>Ce journal est conservé sur votre serveur, sans limite de durée utile (3 000 dernières opérations).
        Exportez-le régulièrement si vous devez prouver une erreur.</div>
      </div>`;
  }

  /* Pastilles lisibles à partir des états avant / après */
  function changeChips(e) {
    const before = e.before && typeof e.before === 'object' ? e.before : null;
    const after = e.after && typeof e.after === 'object' ? e.after : null;
    if (!before && !after) return '';
    const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])];
    return keys.slice(0, 4).map((k) => {
      const a = before?.[k];
      const b = after?.[k];
      const fmt = (v) => (v === null || v === undefined || v === '' ? '∅'
        : typeof v === 'object' ? '—' : String(v).slice(0, 28));
      if (fmt(a) === fmt(b)) return '';
      return `<span class="pill" style="font-size:.62rem;margin:1px 3px 1px 0">
        ${esc(FIELD_LABELS[k] || k)} : ${esc(fmt(a))} → ${esc(fmt(b))}</span>`;
    }).join('');
  }

  function sevPill(sev) {
    if (sev === 'danger') return '<span class="pill pill-danger">grave</span>';
    if (sev === 'warning') return '<span class="pill pill-warning">à voir</span>';
    return '<span class="pill pill-info">normal</span>';
  }

  function roleLabel(r) {
    return { owner: 'Propriétaire', caissier: 'Caissier', magasinier: 'Magasinier' }[r] || r || '';
  }

  function bindJournal(box) {
    box.querySelector('#export-audit')?.addEventListener('click', () => {
      const rows = [['Date', 'Utilisateur', 'Role', 'Action', 'Cible', 'Niveau', 'Motif']];
      for (const e of (auditData.entries || [])) {
        rows.push([new Date(e.createdAt).toLocaleString('fr-FR'), e.actorName, e.actorRole,
          e.label || e.action, e.target || '', e.severity || '', e.reason || '']);
      }
      const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `journal-securite-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      toast('Journal exporté', { type: 'success' });
    });
  }

  /* ------------------------- Règles ------------------------- */
  function rulesView() {
    const s = settings;
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('lock')} Ce qui exige votre code</h3></div>
          <div class="card-pad stack" style="gap:2px">
            ${switchRow('employeeLock', 'Verrouillage employé', s.employeeLock !== false,
    'Sans ce code, l’employé ne peut rien corriger (recommandé).')}
            ${switchRow('requirePinForProductEdit', 'Créer / modifier un produit', s.requirePinForProductEdit !== false,
    'Prix, nom, photo, seuil d’alerte.')}
            ${switchRow('requirePinForStockAdjust', 'Corriger le stock', s.requirePinForStockAdjust !== false,
    'Entrées, pertes, inventaire.')}
            ${switchRow('requirePinForCancel', 'Supprimer une vente', s.requirePinForCancel !== false,
    'Une vente supprimée disparaît des recettes : toujours contrôler.')}
            ${switchRow('requirePinForExpense', 'Dépense au-dessus du plafond', s.requirePinForExpense !== false,
    'L’employé déclare les petites dépenses seulement.')}
            ${switchRow('requirePinForReprint', 'Réimprimer un ancien reçu', s.requirePinForReprint === true,
    'Optionnel : évite les reçus réimprimés en double.')}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('wallet')} Limites et durées</h3></div>
          <div class="card-pad stack">
            <div class="field">
              <label>Plafond de dépense pour un employé (${esc(settings.currency || 'FCFA')})</label>
              <input class="input" type="number" min="0" step="500" id="max-exp"
                value="${Number(s.maxExpenseEmployee || 0)}" />
              <div class="hint">Au-delà, votre code est demandé. 0 = toute dépense exige votre code.</div>
            </div>
            <div class="field">
              <label>Durée de session d'un employé (heures)</label>
              <input class="input" type="number" min="1" max="12" id="sess-hours"
                value="${Number(s.employeeSessionHours || 8)}" />
              <div class="hint">Après ce délai, le code doit être ressaisi. Court = plus sûr.</div>
            </div>
            <div class="row" style="gap:8px">
              <button class="btn btn-primary" id="save-rules">${icon('check')} Enregistrer</button>
              <button class="btn" id="test-pin">${icon('shield')} Tester mon code</button>
            </div>
            <div class="insight warning" style="margin-top:6px">
              <span class="ii">⚠️</span>
              <div>Ne communiquez jamais votre code à un employé pour « aller plus vite » : le journal
              enregistrerait toutes ses actions à votre nom, et vous ne pourriez plus distinguer vos
              corrections des siennes.</div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('users')} Votre équipe aujourd’hui</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Personne</th><th>Rôle</th><th>Peut modifier le logiciel</th></tr></thead>
            <tbody>
              ${team.map((u) => `<tr>
                <td class="strong small">${esc(u.name)}</td>
                <td>${esc(roleLabel(u.role))}</td>
                <td>${u.role === 'owner'
    ? '<span class="pill pill-success">oui, sans code</span>'
    : '<span class="pill pill-warning">seulement avec votre code</span>'}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function switchRow(key, label, checked, hint) {
    return `<label class="switch-row" style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);cursor:pointer">
      <div style="flex:1">
        <div class="strong small">${esc(label)}</div>
        <div class="muted" style="font-size:.7rem">${esc(hint)}</div>
      </div>
      <input type="checkbox" data-rule="${key}" ${checked ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand-600)" />
    </label>`;
  }

  function bindRules(box) {
    box.querySelector('#save-rules')?.addEventListener('click', async () => {
      const patch = {};
      box.querySelectorAll('[data-rule]').forEach((i) => { patch[i.dataset.rule] = i.checked; });
      patch.maxExpenseEmployee = Number(box.querySelector('#max-exp').value || 0);
      patch.employeeSessionHours = Math.min(12, Math.max(1, Number(box.querySelector('#sess-hours').value || 8)));
      try {
        settings = await api.put('/api/settings', patch);
        state.settings = settings;
        toast('Règles de sécurité enregistrées', { type: 'success' });
        await load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
    box.querySelector('#test-pin')?.addEventListener('click', () => {
      openModal({
        title: 'Tester votre code propriétaire',
        narrow: true,
        body: `<div class="field"><label>Code PIN</label>
          <input class="input" type="password" inputmode="numeric" id="pin-test" autocomplete="off" /></div>
          <div id="pin-result"></div>`,
        footer: '<button class="btn" data-close>Fermer</button><button class="btn btn-primary" id="pin-go">Vérifier</button>',
      });
      document.querySelector('#pin-go').addEventListener('click', async () => {
        const pin = document.querySelector('#pin-test').value;
        try {
          await api.post('/api/security/verify-owner', { pin });
          document.querySelector('#pin-result').innerHTML =
            '<div class="insight success"><span class="ii">✅</span><div>Code valide. C’est bien vous le propriétaire.</div></div>';
        } catch (err) {
          document.querySelector('#pin-result').innerHTML =
            `<div class="insight danger"><span class="ii">⛔</span><div>${esc(err.message)}</div></div>`;
        }
      });
    });
  }

  /* ----------------------- Installation ---------------------- */
  function installView() {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches
      || navigator.standalone === true;
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('phoneDown')} Sur votre téléphone</h3></div>
          <div class="card-pad stack">
            ${standalone
    ? `<div class="insight success"><span class="ii">✅</span><div>L’application est déjà installée sur cet appareil.</div></div>`
    : `<button class="btn btn-primary btn-block" id="install-btn">${icon('download')} Installer sur cet appareil</button>`}
            <div class="steps">
              <div class="step"><span class="n">1</span><div><strong>Android (Chrome)</strong><br/>
                Menu ⋮ → « Ajouter à l’écran d’accueil » → Installer.</div></div>
              <div class="step"><span class="n">2</span><div><strong>iPhone (Safari)</strong><br/>
                Bouton Partager ⤴ → « Sur l’écran d’accueil » → Ajouter.</div></div>
            </div>
            ${isIOS ? '<div class="insight info"><span class="ii">📱</span><div>Vous êtes sur iPhone : utilisez Safari, puis Partager → Sur l’écran d’accueil.</div></div>' : ''}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('desktop')} Sur votre ordinateur</h3></div>
          <div class="card-pad stack">
            <div class="steps">
              <div class="step"><span class="n">1</span><div><strong>Chrome / Edge</strong><br/>
                Icône « Installer » à droite de la barre d’adresse.</div></div>
              <div class="step"><span class="n">2</span><div><strong>Menu du navigateur</strong><br/>
                ⋮ → Applications → « Installer GestiStock ».</div></div>
              <div class="step"><span class="n">3</span><div><strong>Raccourci</strong><br/>
                L’application s’ouvre dans sa propre fenêtre, comme un logiciel.</div></div>
            </div>
            <div class="insight info"><span class="ii">🖥️</span>
              <div>Pour un poste de caisse, gardez la fenêtre ouverte : les ventes et alertes arrivent en direct
              (aucun rechargement).</div></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('shield')} Avant d’installer : les 3 règles</h3></div>
        <div class="card-pad stack" style="gap:10px">
          <div class="insight warning"><span class="ii">1</span>
            <div><strong>Chaque téléphone a son propre compte.</strong> Le propriétaire se connecte avec son
            code ; chaque employé avec le sien. Ne laissez jamais un employé se connecter « en propriétaire ».</div></div>
          <div class="insight warning"><span class="ii">2</span>
            <div><strong>Le téléphone du propriétaire doit rester joignable</strong> pour recevoir les alertes
            WhatsApp. Activez les notifications WhatsApp et ne coupez pas les données.</div></div>
          <div class="insight warning"><span class="ii">3</span>
            <div><strong>Le serveur reste chez vous.</strong> L’application installée n’est qu’une fenêtre :
            les données vivent sur votre ordinateur serveur. Sauvegardez-le chaque semaine.</div></div>
        </div>
      </div>`;
  }

  function bindInstall(box) {
    box.querySelector('#install-btn')?.addEventListener('click', async () => {
      const prompt = window.__deferredInstall;
      if (!prompt) {
        toast('Utilisez le menu du navigateur : « Installer l’application »', { type: 'info', duration: 6000 });
        return;
      }
      prompt.prompt();
      const { outcome } = await prompt.userChoice;
      window.__deferredInstall = null;
      toast(outcome === 'accepted' ? 'Application installée 🎉' : 'Installation annulée',
        { type: outcome === 'accepted' ? 'success' : 'info' });
    });
  }

  await load();
  try {
    const list = await api.get('/api/users');
    team = Array.isArray(list) ? list : (list.users || []);
    if (tab === 'rules') renderTab();
  } catch { /* non-propriétaire */ }
}
