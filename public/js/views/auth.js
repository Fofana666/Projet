import { api, state, setToken, setStore } from '../api.js';
import { icon, toast, esc, initials, openModal, fmtDate } from '../ui.js';
import { ACTIVITIES, ACTIVITY_IDS, DEFAULT_ACTIVITY } from '../activities.js';
import { supportPortal } from '../support-access.js';
import { generateAccessCode } from '../roles.js';

const SIDE = `
  <div class="auth-side">
    <div>
      <div class="brand" style="padding:0 0 26px">
        <div class="brand-logo" style="width:44px;height:44px;font-size:22px">📦</div>
        <div>
          <div class="brand-name" style="font-size:1.3rem;color:#fff">GestiStock</div>
          <div class="brand-sub" style="color:rgba(255,255,255,.65)">Gestion de stock &amp; caisse</div>
        </div>
      </div>
      <h2>Chaque vente est<br/>suivie, en direct.</h2>
      <p>Le caissier encaisse. Vous recevez la notification sur votre téléphone, le stock se met à jour tout seul.</p>
      <div class="auth-features">
        <div class="auth-feature">
          <div class="fic">🔔</div>
          <div><div class="ftitle">Notifications instantanées</div>
          <div class="fdesc">Chaque achat, crédit ou rupture de stock vous est signalé.</div></div>
        </div>
        <div class="auth-feature">
          <div class="fic">📦</div>
          <div><div class="ftitle">Stock toujours juste</div>
          <div class="fdesc">Réception, inventaire, seuils d'alerte par produit.</div></div>
        </div>
        <div class="auth-feature">
          <div class="fic">📊</div>
          <div><div class="ftitle">Rapports &amp; marges</div>
          <div class="fdesc">Recettes du jour, bénéfices, meilleurs produits.</div></div>
        </div>
      </div>
    </div>
    <div style="position:relative;z-index:1;font-size:.78rem;color:rgba(255,255,255,.6)">
      Fonctionne sur téléphone, tablette et ordinateur — même hors ligne quelques instants.
    </div>
  </div>`;

export function renderLogin(root, { onDone, demoCredentials, onDemoPick } = {}) {
  const app = { users: [], selected: null, pin: '' };
  let needsSetup = false;
  const portal = !demoCredentials ? supportPortal(location) : '';
  const supportOnly = portal === 'developer';
  const ownerOnly = portal === 'owner';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  bootstrap();

  async function bootstrap() {
    try {
      /* Démo publique : on saute la vérification d'installation */
      if (!demoCredentials) {
        const status = await api.get('/api/setup/status');
        needsSetup = status.needsSetup;
        if (needsSetup && supportOnly) return renderDeveloperPortalSetup();
        if (needsSetup) return renderSetup(status);
      }
      await renderLoginScreen();
    } catch (err) {
      root.innerHTML = `<div class="center"><div class="card card-pad" style="max-width:420px;text-align:center">
        <div style="font-size:2rem">😕</div>
        <h3 style="margin:8px 0">Le serveur ne répond pas</h3>
        <p class="soft small">${esc(err.message)}</p>
        <p class="small muted" style="margin-top:10px">
          Vérifiez que <code>npm start</code> tourne bien sur l'ordinateur serveur,
          puis réessayez.</p>
        <button class="btn btn-primary btn-block" style="margin-top:14px" onclick="location.reload()">Réessayer</button>
      </div></div>`;
    }
  }

  async function renderDeveloperPortalSetup() {
    let configured = false;
    try { configured = !!(await api.get('/api/subscription/trial/status'))?.configured; } catch { configured = false; }
    root.innerHTML = `<div class="auth-wrap">${SIDE}<div class="auth-panel"><div class="auth-card">
        <h2 style="font-size:1.35rem;margin-bottom:4px">Accès développeur</h2>
        <p class="muted small" style="margin:12px 0">L’application n’est pas encore installée : le code d’accès de diagnostic sera disponible une fois le commerce configuré par le propriétaire.</p>
        ${configured ? `<div class="insight info" style="margin-bottom:12px"><span class="ii">🔑</span><div>Vous êtes le <strong>concepteur</strong> de GestiStock ? L’Espace concepteur fonctionne dès maintenant, sans installation : il suffit de votre clé <code>GESTISTOCK_EDITOR_KEY</code> pour accorder une période d’essai.</div></div>
        <button class="btn btn-primary btn-block" id="editor-login">${icon('key')} Espace concepteur</button>` : ''}
        <button class="btn btn-ghost btn-block" id="support-normal" style="margin-top:4px">Retour à l’application</button>
      </div></div></div>`;
    editorConfigured = configured;
    root.querySelector('#editor-login')?.addEventListener('click', openEditorLogin);
    root.querySelector('#support-normal')?.addEventListener('click', () => { location.href = new URL('/', location.origin).href; });
  }

  /* ------- Console concepteur : périodes d’essai accordées par le concepteur -------
     Réservée au concepteur de l’application : la clé secrète GESTISTOCK_EDITOR_KEY
     n’est demandée qu’ici, échangée contre un jeton de session court (jamais
     conservée en clair dans le navigateur), puis un code d’essai signé de la durée
     choisie est généré pour être transmis à qui le concepteur veut. */
  const EDITOR_SESSION_KEY = 'gestistock.editor.session';
  let editorConfigured = false;

  function readEditorSession() {
    try {
      const raw = sessionStorage.getItem(EDITOR_SESSION_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data?.token || !data.expiresAt || Date.parse(data.expiresAt) <= Date.now()) return null;
      return data;
    } catch { return null; }
  }
  function saveEditorSession(session) {
    try { sessionStorage.setItem(EDITOR_SESSION_KEY, JSON.stringify(session)); } catch { /* stockage indisponible */ }
  }
  function clearEditorSession() {
    try { sessionStorage.removeItem(EDITOR_SESSION_KEY); } catch { /* stockage indisponible */ }
  }
  async function copyEditorText(text) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const ok = document.execCommand('copy');
    field.remove();
    if (!ok) throw new Error('Copie impossible sur ce navigateur.');
  }

  function openEditorLogin() {
    const m = openModal({
      title: 'Espace concepteur', narrow: true,
      body: `<div class="insight info" style="margin-bottom:12px"><span class="ii">🔐</span><div>Réservé au concepteur de l’application. Saisissez la clé secrète du serveur (<code>GESTISTOCK_EDITOR_KEY</code>) pour accorder une période d’essai.</div></div>
        <div class="field"><label>Clé concepteur</label><input class="input mono" id="editor-key-input" type="password" autocomplete="off" spellcheck="false" placeholder="Clé secrète du serveur" /></div>`,
      footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="editor-key-submit">Ouvrir la console</button>',
    });
    const input = m.overlay.querySelector('#editor-key-input');
    const button = m.overlay.querySelector('#editor-key-submit');
    const submit = async () => {
      const key = input.value.trim();
      if (!key) return m.setError('Saisissez la clé concepteur.');
      button.disabled = true;
      try {
        const res = await api.post('/api/subscription/trial/session', { key });
        const session = { token: res.token, expiresAt: res.expiresAt, maxDays: res.maxDays, codeTtlDays: res.codeTtlDays };
        saveEditorSession(session);
        m.close();
        renderEditorConsole(session);
      } catch (err) { m.setError(err.message); button.disabled = false; }
    };
    button.addEventListener('click', submit);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
    input.focus();
  }

  function renderEditorConsole(session) {
    const maxDays = Number(session.maxDays || 3650);
    root.innerHTML = `<div class="auth-wrap">${SIDE}
      <div class="auth-panel">
        <div class="auth-card auth-card-wide">
          <span class="pill pill-info" style="margin-bottom:10px">Concepteur · GestiStock</span>
          <h2 style="font-size:1.3rem;margin-bottom:4px">Console concepteur</h2>
          <p class="muted small" style="margin-bottom:12px">Accordez une période d’essai à qui vous voulez : choisissez la durée en jours, puis transmettez le code signé obtenu. Le commerçant le saisit dans son application — écran « Abonnement requis » → « J’ai un code d’essai », ou menu Abonnement → Code d’essai. Chaque code est à usage unique par installation.</p>
          <div id="editor-error" class="small" style="color:var(--red-500);min-height:18px" aria-live="polite"></div>
          <div class="field"><label>Durée de l’essai (jours)</label>
            <input class="input" id="editor-days" type="number" inputmode="numeric" min="1" max="${maxDays}" step="1" value="14" /></div>
          <div class="field"><label>Libellé (optionnel, visible dans l’historique du commerçant)</label>
            <input class="input" id="editor-label" maxlength="60" placeholder="Ex : Boutique Awa — essai" /></div>
          <button class="btn btn-primary btn-block" id="editor-generate">Générer le code d’essai</button>
          <div id="editor-result"></div>
          <button class="btn btn-ghost btn-block" id="editor-leave" style="margin-top:10px">Quitter la console</button>
          <p class="small muted" style="margin-top:10px">Session concepteur ouverte jusqu’au ${esc(fmtDate(session.expiresAt))} sur cet appareil. Utilitaire hors navigateur : <code>npm run trial:code -- --days 30</code> (avec <code>GESTISTOCK_EDITOR_KEY</code>).</p>
        </div>
      </div>
    </div>`;

    const daysInput = root.querySelector('#editor-days');
    const labelInput = root.querySelector('#editor-label');
    const errorBox = root.querySelector('#editor-error');
    const result = root.querySelector('#editor-result');
    const generate = root.querySelector('#editor-generate');

    generate.addEventListener('click', async () => {
      const days = Number(daysInput.value);
      const label = labelInput.value.trim();
      if (!Number.isInteger(days) || days < 1 || days > maxDays) {
        errorBox.textContent = `Indiquez un nombre entier de jours entre 1 et ${maxDays}.`;
        return;
      }
      errorBox.textContent = '';
      generate.disabled = true;
      try {
        const res = await api.post('/api/subscription/trial/code', { days, label }, {
          headers: { 'X-Editor-Token': session?.token || '' },
        });
        const code = res.code || '';
        const grant = res.grant || { days, expiry: '' };
        const expiry = grant.expiresAt ? fmtDate(grant.expiresAt, false) : '—';
        const message = `Bonjour, voici un code d’essai GestiStock de ${Number(grant.days || days)} jour(s) :\n${code}\n\nDans l’application : sur l’écran « Abonnement requis », bouton « J’ai un code d’essai » (ou menu Abonnement → Code d’essai). Le code est à usage unique et utilisable jusqu’au ${expiry}.`;
        result.innerHTML = `<div class="insight success" style="margin-top:12px"><span class="ii">🎁</span><div>
            <strong>Code d’essai de ${Number(grant.days || days)} jour(s)</strong>
            <div class="small">À usage unique sur une installation · utilisable jusqu’au ${esc(expiry)}.</div>
          </div></div>
          <div class="developer-code" id="editor-code">${esc(code)}</div>
          <button class="btn btn-block" id="editor-copy">Copier le code</button>
          <button class="btn btn-ghost btn-block" id="editor-copy-message" style="margin-top:6px">Copier le message à envoyer</button>`;
        result.querySelector('#editor-copy').addEventListener('click', async () => {
          try { await copyEditorText(code); toast('Code copié', { type: 'success' }); }
          catch (err) { errorBox.textContent = err.message; }
        });
        result.querySelector('#editor-copy-message').addEventListener('click', async () => {
          try { await copyEditorText(message); toast('Message copié', { type: 'success' }); }
          catch (err) { errorBox.textContent = err.message; }
        });
      } catch (err) {
        errorBox.textContent = err.message;
        if (err.status === 401 || err.status === 403) {
          clearEditorSession();
          openEditorLogin();
        }
      } finally {
        const button = root.querySelector('#editor-generate');
        if (button) button.disabled = false;
      }
    });
    root.querySelector('#editor-leave')?.addEventListener('click', () => {
      clearEditorSession();
      renderLoginScreen();
    });
    daysInput.focus();
  }

  /* ------------------------- Connexion ------------------------- */
  async function renderLoginScreen() {
    root.innerHTML = `<div class="auth-wrap">${SIDE}
      <div class="auth-panel">
        <div class="auth-card">
          <div class="brand only-mobile" style="padding:0 0 18px">
            <div class="brand-logo">📦</div>
            <div><div class="brand-name">GestiStock</div>
            <div class="brand-sub">Gestion de stock &amp; caisse</div></div>
          </div>
          ${!supportOnly && !portal && !demoCredentials?.length ? `<div class="insight info" style="margin-bottom:14px"><span class="ii">👋</span><div><strong>Bienvenue sur GestiStock.</strong> Première fois sur cet appareil ? Choisissez ci-dessous : <strong>créer un compte propriétaire</strong> ou <strong>vous connecter</strong> à votre boutique.</div></div>` : ''}
          ${!supportOnly && !portal && !demoCredentials?.length ? `<div class="segmented" style="display:flex;margin-bottom:16px">
            <button type="button" data-auth-tab="login" class="active" style="flex:1">🔑 Se connecter</button>
            <button type="button" data-auth-tab="create" style="flex:1">👑 Créer un compte propriétaire</button>
          </div>` : ''}
          <h2 id="auth-title" style="font-size:1.35rem;margin-bottom:4px">${supportOnly ? 'Accès développeur' : ownerOnly ? 'Autorisation développeur' : 'Qui êtes-vous ?'}</h2>
          <p class="muted small" id="auth-sub" style="margin-bottom:16px">${supportOnly ? 'Deux accès sur cette page : le code d’accès fourni par le propriétaire pour le diagnostic, ou l’Espace concepteur avec votre clé pour accorder une période d’essai.' : ownerOnly ? 'Connectez-vous avec le compte propriétaire pour créer ou révoquer une invitation.' : 'Choisissez votre profil, saisissez son PIN complet, puis appuyez sur OK.'}</p>
          <div id="auth-login-pane">
            <div class="user-pick" id="user-pick" ${supportOnly ? 'hidden' : ''}></div>
            <div id="pin-zone" style="margin-top:18px" ${supportOnly ? 'hidden' : ''}></div>
            <div id="login-msg" class="small" style="margin-top:12px;min-height:20px"></div>
            ${supportOnly ? `<button class="btn btn-ghost btn-block" id="support-login" style="margin-top:10px">${icon('code')} Saisir le code d’accès</button>` : ''}
            ${supportOnly ? `<button class="btn btn-ghost btn-block" id="editor-login" style="margin-top:4px" hidden>${icon('key')} Espace concepteur</button>` : ''}
            ${portal ? '<button class="btn btn-ghost btn-block" id="support-normal" style="margin-top:4px">Retour à l’application</button>' : ''}
          </div>
          ${!supportOnly && !portal && !demoCredentials?.length ? `<div id="auth-create-pane" hidden>
            <div class="insight info" style="margin-bottom:14px"><span class="ii">👑</span><div>
              Nouveau compte <strong>propriétaire</strong> : accès complet à la boutique, comme le premier propriétaire. La création doit être autorisée par le code PIN d’un propriétaire actuel.
            </div></div>
            <div class="field"><label>Nom du nouveau propriétaire *</label>
              <input class="input" id="co-name" autocomplete="name" placeholder="Ex : Awa Traoré" /></div>
            <div class="field"><label>Téléphone</label>
              <input class="input" id="co-phone" inputmode="tel" placeholder="+225 …" /></div>
            <div class="field"><label>Son code d’accès *</label>
              <div class="row" style="gap:6px">
                <input class="input" id="co-pin" type="password" inputmode="numeric" maxlength="8" placeholder="4 à 8 chiffres" style="flex:1" />
                <button class="btn btn-ghost" id="co-gen" type="button" title="Générer un code à 6 chiffres">🎲 Générer</button>
                <button class="btn btn-ghost" id="co-show" type="button" title="Afficher / masquer le code">👁</button>
              </div>
              <span class="help">C’est ce code que le nouveau propriétaire utilisera pour se connecter, avec son nom.</span></div>
            <div class="field"><label>Code PIN d’un propriétaire actuel *</label>
              <input class="input" id="co-ownerpin" type="password" inputmode="numeric" maxlength="8" placeholder="Autorisation du propriétaire actuel" />
              <span class="help">Sans ce code, aucun compte propriétaire ne peut être créé depuis cet écran.</span></div>
            <div id="co-msg" class="small" style="min-height:20px;margin-bottom:8px"></div>
            <button class="btn btn-primary btn-block" id="co-submit">👑 Créer le compte propriétaire</button>
          </div>` : ''}
          ${demoCredentials?.length ? `<div style="margin-top:22px;padding-top:14px;border-top:1px solid var(--border)" class="small muted">
            Démonstration locale uniquement :
            ${demoCredentials.map((u) => `<div><strong>${esc(u.name)}</strong> (${esc(u.role)}) · PIN <strong>${esc(u.pin)}</strong></div>`).join('')}
          </div>` : ''}
        </div>
      </div>
    </div>`;

    const list = root.querySelector('#user-pick');
    const pinZone = root.querySelector('#pin-zone');
    const msg = root.querySelector('#login-msg');
    let pin = '';
    let errorState = false;

    /* ----- Deux parties sur l’écran : se connecter / créer un propriétaire ----- */
    const loginPane = root.querySelector('#auth-login-pane');
    const createPane = root.querySelector('#auth-create-pane');
    function setAuthTab(tab) {
      const create = tab === 'create';
      root.querySelectorAll('[data-auth-tab]').forEach((b) => b.classList.toggle('active', b.dataset.authTab === tab));
      if (loginPane) loginPane.hidden = create;
      if (createPane) createPane.hidden = !create;
      const title = root.querySelector('#auth-title');
      const sub = root.querySelector('#auth-sub');
      if (title) title.textContent = create ? 'Nouveau compte propriétaire' : 'Qui êtes-vous ?';
      if (sub) sub.textContent = create
        ? 'Créez un accès propriétaire complet, autorisé par le code PIN d’un propriétaire actuel.'
        : 'Choisissez votre profil, saisissez son PIN complet, puis appuyez sur OK.';
      if (create) root.querySelector('#co-name')?.focus();
    }
    root.querySelectorAll('[data-auth-tab]').forEach((b) => b.addEventListener('click', () => setAuthTab(b.dataset.authTab)));
    const coPin = root.querySelector('#co-pin');
    root.querySelector('#co-gen')?.addEventListener('click', () => {
      if (coPin) { coPin.value = generateAccessCode(); coPin.type = 'text'; }
      const toggle = root.querySelector('#co-show');
      if (toggle) toggle.textContent = '🙈';
    });
    root.querySelector('#co-show')?.addEventListener('click', (e) => {
      if (!coPin) return;
      coPin.type = coPin.type === 'password' ? 'text' : 'password';
      e.currentTarget.textContent = coPin.type === 'password' ? '👁' : '🙈';
    });
    root.querySelector('#co-submit')?.addEventListener('click', async (event) => {
      const btn = event.currentTarget;
      const cmsg = root.querySelector('#co-msg');
      const failMsg = (text) => { if (cmsg) cmsg.innerHTML = `<span style="color:var(--red-500);font-weight:600">${esc(text)}</span>`; };
      const name = root.querySelector('#co-name')?.value.trim() || '';
      const phone = root.querySelector('#co-phone')?.value.trim() || '';
      const newPin = coPin?.value.trim() || '';
      const ownerPin = root.querySelector('#co-ownerpin')?.value.trim() || '';
      if (name.length < 2) return failMsg('Indiquez le nom du nouveau propriétaire.');
      if (!/^\d{4,8}$/.test(newPin)) return failMsg('Choisissez (ou générez) un code d’accès de 4 à 8 chiffres.');
      if (ownerPin.length < 4) return failMsg('Indiquez le code PIN d’un propriétaire actuel pour autoriser la création.');
      btn.disabled = true;
      if (cmsg) cmsg.innerHTML = '<span class="muted">Création du compte…</span>';
      try {
        const data = await api.post('/api/auth/register-owner', { name, phone, pin: newPin, ownerPin });
        toast(`Compte propriétaire créé pour ${name} — bienvenue !`, { type: 'success' });
        if (data.token) finish(data);
        else { setAuthTab('login'); await loadUsers(); }
      } catch (err) {
        failMsg(err.message);
        btn.disabled = false;
      }
    });

    async function loadUsers() {
      try {
        // Les comptes sont exposés via un endpoint public limité (nom + rôle)
        if (demoCredentials) {
          app.users = demoCredentials.map((u, i) => ({
            id: `demo-${i}`, name: u.name, roleLabel: u.role,
          }));
        } else {
          const data = await api.get('/api/auth/users-public');
          app.users = (data.users || []).filter((user) => !ownerOnly || user.role === 'owner');
        }
      } catch {
        app.users = [];
      }
      if (!app.users.length) {
        list.innerHTML = ownerOnly
          ? `<div class="insight warning">Aucun compte propriétaire accessible.</div>`
          : `<div class="insight warning"><div>Aucun compte accessible pour le moment. Si c’est votre <strong>première utilisation</strong> sur cet appareil, utilisez l’onglet <strong>« Créer un compte propriétaire »</strong> ci-dessus — ou rechargez la page si le serveur vient de démarrer.<div style="margin-top:8px"><button type="button" class="btn btn-ghost btn-sm" onclick="location.reload()">↻ Recharger</button></div></div></div>`;
        return;
      }
      list.innerHTML = app.users.map((u) => `
        <button class="user-option" data-id="${esc(u.id)}">
          <div class="avatar">${esc(initials(u.name))}</div>
          <div style="flex:1">
            <div class="strong" style="font-size:.9rem">${esc(u.name)}</div>
            <div class="small muted">${esc(u.roleLabel)}</div>
          </div>
          <span class="muted">→</span>
        </button>`).join('');
      list.querySelectorAll('.user-option').forEach((btn) => {
        btn.addEventListener('click', () => {
          app.selected = app.users.find((u) => u.id === btn.dataset.id);
          pin = '';
          renderPin();
        });
      });
    }

    function renderPin() {
      const u = app.selected;
      list.querySelectorAll('.user-option').forEach((b) => {
        b.classList.toggle('selected', b.dataset.id === u.id);
      });
      pinZone.innerHTML = `
        <div class="row" style="justify-content:center;gap:8px;margin-bottom:4px">
          <div class="avatar" style="width:30px;height:30px;flex-basis:30px;font-size:.75rem">${esc(initials(u.name))}</div>
          <strong style="font-size:.92rem">${esc(u.name)}</strong>
          <button class="btn btn-ghost btn-sm" id="change-user">changer</button>
        </div>
        <div class="pin-display" id="pin-dots"></div>
        <p class="small muted" style="text-align:center;margin:0 0 10px">Entrez les 4 à 8 chiffres, puis touchez <strong>OK</strong>.</p>
        <div class="keypad" id="keypad">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join('')}
          <button class="fn" data-k="del">⌫</button>
          <button data-k="0">0</button>
          <button class="fn" data-k="ok">OK</button>
        </div>`;
      pinZone.querySelector('#change-user').addEventListener('click', () => {
        app.selected = null;
        pin = '';
        pinZone.innerHTML = '';
        list.querySelectorAll('.user-option').forEach((b) => b.classList.remove('selected'));
        msg.textContent = '';
      });
      pinZone.querySelectorAll('[data-k]').forEach((b) => {
        b.addEventListener('click', () => {
          const k = b.dataset.k;
          if (errorState && k !== 'ok') {
            errorState = false;
            pin = '';
            updateDots();
            msg.textContent = '';
          }
          if (k === 'del') { pin = pin.slice(0, -1); updateDots(); msg.textContent = ''; return; }
          if (k === 'ok') { submit(pin); return; }
          if (pin.length < 8) { pin += k; updateDots(); msg.textContent = ''; }
        });
      });
      document.addEventListener('keydown', keyHandler);
      updateDots();
    }

    function updateDots() {
      const dotsBox = pinZone.querySelector('#pin-dots');
      if (!dotsBox) return;
      const n = Math.max(4, Math.min(pin.length, 8));
      if (dotsBox.children.length !== n) {
        dotsBox.innerHTML = Array.from({ length: n }, () => '<span class="pin-dot"></span>').join('');
      }
      [...dotsBox.children].forEach((d, i) => {
        d.classList.toggle('on', i < pin.length);
        d.classList.toggle('err', errorState);
      });
    }

    function keyHandler(e) {
      const cp = root.querySelector('#auth-create-pane');
      if (cp && !cp.hidden) return;
      if (!app.selected || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (/^[0-9]$/.test(e.key)) {
        if (errorState) { errorState = false; pin = ''; }
        if (pin.length < 8) pin += e.key;
        updateDots();
        msg.textContent = '';
      } else if (e.key === 'Backspace') {
        pin = pin.slice(0, -1);
        updateDots();
        msg.textContent = '';
      } else if (e.key === 'Enter') {
        submit(pin);
      }
    }

    /* --------- Connexion en plusieurs étapes : PIN → mot de passe → 2FA ------ */
    let busy = false;
    let stage = { step: 1, password: '', code2fa: '' };

    function finish(data) {
      if (ownerOnly && data.user?.role !== 'owner') return resetToPin('Ce portail est réservé au propriétaire.');
      if (supportOnly && data.user?.role !== 'developer') return;
      setToken(data.token);
      state.user = data.user;
      if (data.settings) state.settings = { ...state.settings, ...data.settings };
      if (data.user?.role === 'developer') {
        setStore('');
        state.products = []; state.clients = []; state.notifications = []; state.unread = 0;
      }
      document.removeEventListener('keydown', keyHandler);
      toast(`Bienvenue ${data.user.name} !`, { type: 'success' });
      onDone();
    }

    function openSupportLogin() {
      const m = openModal({
        title: 'Accès développeur / support', narrow: true,
        body: `<div class="insight info" style="margin-bottom:12px"><span class="ii">🔒</span><div>Saisissez le code à usage unique fourni par le propriétaire. Aucun PIN du commerce n’est nécessaire.</div></div>
          <div class="field"><label>Code d’accès développeur</label><input class="input mono" id="support-code-input" type="text" maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="gs_…" /></div>
          ${editorConfigured ? '<div class="small muted" style="margin-top:10px">Vous êtes le concepteur de GestiStock et voulez accorder une période d’essai ? <button class="btn btn-sm btn-primary" id="support-to-editor" type="button" style="margin-top:6px">Espace concepteur</button></div>' : ''}`,
        footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="support-code-submit">Ouvrir le diagnostic</button>',
      });
      const input = m.overlay.querySelector('#support-code-input');
      const button = m.overlay.querySelector('#support-code-submit');
      m.overlay.querySelector('#support-to-editor')?.addEventListener('click', () => { m.close(); openEditorLogin(); });
      const submit = async () => {
        const code = input.value.trim();
        if (!code) return m.setError('Saisissez le code fourni par le propriétaire.');
        /* Un code d’essai (gse_…) n’ouvre pas le diagnostic : il se saisit
           dans l’application du commerçant, pas ici. */
        if (/^gse_/i.test(code)) {
          return m.setError('Ce code (gse_…) est un code d’essai : il se saisit dans l’application du commerçant, écran « Abonnement requis » → « J’ai un code d’essai » (ou Abonnement → Code d’essai). Pour émettre un code d’essai, ouvrez l’Espace concepteur.');
        }
        button.disabled = true;
        try {
          const data = await api.post('/api/support/redeem', { code });
          m.close();
          finish(data);
        } catch (err) { m.setError(err.message); button.disabled = false; }
      };
      button.addEventListener('click', submit);
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
      input.focus();
    }

    function resetToPin(message) {
      stage = { step: 1, password: '', code2fa: '' };
      errorState = true;
      pin = '';
      updateDots();
      if (message) msg.innerHTML = `<span style="color:var(--red-500);font-weight:600">${esc(message)}</span>`;
    }

    async function submit(pinOverride) {
      if (!app.selected || busy) return;
      const pinValue = typeof pinOverride === 'string' ? pinOverride : pin;
      if (stage.step === 1 && pinValue.length < 4) {
        msg.innerHTML = '<span style="color:var(--red-500);font-weight:600">Le PIN doit contenir au moins 4 chiffres.</span>';
        return;
      }
      busy = true;
      msg.innerHTML = '<span class="muted">Connexion…</span>';
      const body = { name: app.selected.name, pin: pinValue };
      if (stage.step >= 2) body.password = stage.password;
      if (stage.step >= 3) body.code2fa = stage.code2fa;
      try {
        const data = await api.post('/api/auth/login', body);
        finish(data);
      } catch (err) {
        /* Démo publique : le bon code PIN ouvre le profil correspondant */
        if (demoCredentials) {
          const match = demoCredentials.find((u) => u.name === app.selected.name && String(u.pin) === pinValue);
          if (match && onDemoPick) {
            document.removeEventListener('keydown', keyHandler);
            onDemoPick(match.key);
            return;
          }
          busy = false;
          return resetToPin('Code PIN incorrect pour ce profil.');
        }
        const info = err.data || {};
        if (info.needsPassword) {
          stage = { step: 2, password: '', code2fa: '' };
          renderSecondFactor('password');
          msg.innerHTML = '<span class="muted">Mot de passe demandé pour ce compte.</span>';
        } else if (info.needs2fa) {
          stage = { step: 3, password: stage.password, code2fa: '' };
          renderSecondFactor('2fa');
          msg.innerHTML = '<span class="muted">Ouvrez votre application d’authentification.</span>';
        } else {
          resetToPin(err.message);
        }
      } finally {
        busy = false;
      }
    }

    /* Écran mot de passe (2e facteur) ou code à 6 chiffres (3e facteur) */
    function renderSecondFactor(kind) {
      const isCode = kind === '2fa';
      pinZone.innerHTML = `
        <div class="row" style="justify-content:center;gap:8px;margin-bottom:8px">
          <div class="avatar" style="width:30px;height:30px;flex-basis:30px;font-size:.75rem">${esc(initials(app.selected.name))}</div>
          <strong style="font-size:.92rem">${esc(app.selected.name)}</strong>
          <button class="btn btn-ghost btn-sm" id="back-pin">← code PIN</button>
        </div>
        <div class="insight info" style="margin-bottom:10px">
          <span class="ii">${isCode ? '🔐' : '🔑'}</span>
          <div>${isCode
    ? 'Saisissez le code à 6 chiffres de votre application (Google Authenticator, Authy, Microsoft…).'
    : 'Ce compte est protégé par un mot de passe. Saisissez-le pour continuer.'}</div>
        </div>
        <div class="field">
          <label>${isCode ? 'Code à 6 chiffres' : 'Mot de passe'}</label>
          <input class="input" id="factor-input" type="${isCode ? 'tel' : 'password'}"
            inputmode="${isCode ? 'numeric' : 'text'}" maxlength="${isCode ? 6 : 80}"
            autocomplete="${isCode ? 'one-time-code' : 'current-password'}"
            placeholder="${isCode ? '000000' : '••••••••'}"
            style="text-align:center;font-size:1.15rem;letter-spacing:${isCode ? '.3em' : '0'}" />
        </div>
        <button class="btn btn-primary btn-block" id="factor-ok" style="margin-top:10px">Valider</button>`;
      const input = pinZone.querySelector('#factor-input');
      input.focus();
      pinZone.querySelector('#back-pin').addEventListener('click', () => {
        resetToPin('');
        msg.textContent = '';
        renderPin();
      });
      const go = () => {
        const v = input.value.trim();
        if (isCode) {
          if (v.length < 6) { msg.innerHTML = '<span style="color:var(--red-500)">Code incomplet</span>'; return; }
          stage.code2fa = v;
        } else {
          if (v.length < 1) { msg.innerHTML = '<span style="color:var(--red-500)">Saisissez votre mot de passe</span>'; return; }
          stage.password = v;
        }
        submit(pin);
      };
      pinZone.querySelector('#factor-ok').addEventListener('click', go);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      if (isCode) input.addEventListener('input', () => { if (input.value.length === 6) go(); });
    }

    root.querySelector('#support-login')?.addEventListener('click', openSupportLogin);
    root.querySelector('#support-normal')?.addEventListener('click', () => { location.href = new URL('/', location.origin).href; });
    if (supportOnly) {
      const editorButton = root.querySelector('#editor-login');
      try {
        const status = await api.get('/api/subscription/trial/status');
        editorConfigured = !!status?.configured;
      } catch { editorConfigured = false; }
      if (editorConfigured && editorButton) {
        editorButton.hidden = false;
        editorButton.classList.replace('btn-ghost', 'btn-primary');
        editorButton.addEventListener('click', openEditorLogin);
      }
    }
    if (!supportOnly) await loadUsers();
    if (supportOnly) {
      const savedSession = editorConfigured ? readEditorSession() : null;
      if (savedSession) renderEditorConsole(savedSession);
      /* Console concepteur disponible : on laisse le choix sur l’écran (bouton
         « Espace concepteur ») au lieu d’ouvrir d’office la fenêtre du code
         support, qui masquerait ce bouton. Sinon : fenêtre du code support. */
      else if (!editorConfigured) openSupportLogin();
    }
  }

  /* ------------------------- Configuration --------------------- */
  function renderSetup(status) {
    root.innerHTML = `<div class="auth-wrap">${SIDE}
      <div class="auth-panel">
        <div class="auth-card">
          <span class="pill pill-success" style="margin-bottom:12px">Première utilisation</span>
          <h2 style="font-size:1.4rem;margin-bottom:4px">Créons votre commerce</h2>
          <p class="muted small" style="margin-bottom:18px">Ces informations apparaissent sur vos reçus. Vous pourrez les modifier plus tard.</p>
          <form id="setup-form">
            <fieldset class="activity-fieldset">
              <legend>Quelle est votre activité ?</legend>
              <div class="activity-options">
                ${ACTIVITY_IDS.map((id) => { const activity = ACTIVITIES[id]; return `
                  <label class="activity-option">
                    <input type="radio" name="activity" value="${id}" ${(status.activity || DEFAULT_ACTIVITY) === id ? 'checked' : ''} required />
                    <span class="activity-icon" aria-hidden="true">${activity.icon}</span>
                    <span><strong>${esc(activity.label)}</strong><small>${esc(activity.description)}</small></span>
                  </label>`; }).join('')}
              </div>
              <p class="help">Vous pourrez changer plus tard dans les paramètres.</p>
            </fieldset>
            <div class="field">
              <label>Nom de la boutique / du commerce</label>
              <input class="input" name="businessName" required placeholder="Ex : Boutique Awa" value="${esc(status.businessName || '')}" />
            </div>
            <div class="field">
              <label>Votre nom (propriétaire)</label>
              <input class="input" name="ownerName" required placeholder="Ex : Awa Traoré" />
            </div>
            <div class="form-grid">
              <div class="field">
                <label>Adresse</label>
                <input class="input" name="address" placeholder="Ex : Marché de Cocody, Abidjan" />
              </div>
              <div class="field">
                <label>Téléphone</label>
                <input class="input" name="phone" placeholder="+225 …" />
              </div>
            </div>
            <div class="field" style="padding:12px;border-radius:12px;background:var(--bg-soft)">
              <label style="display:flex;align-items:center;gap:6px">
                📱 Numéro du propriétaire (alertes WhatsApp / SMS) *
              </label>
              <div class="row" style="gap:6px;margin-top:4px">
                <select class="select" name="ownerPhoneCountry" style="width:auto;min-width:112px">
                  <option value="CI" selected>🇨🇮 +225</option>
                  <option value="SN">🇸🇳 +221</option>
                  <option value="ML">🇲🇱 +223</option>
                  <option value="BF">🇧🇫 +226</option>
                  <option value="GN">🇬🇳 +224</option>
                  <option value="TG">🇹🇬 +228</option>
                  <option value="BJ">🇧🇯 +229</option>
                  <option value="CM">🇨🇲 +237</option>
                  <option value="CD">🇨🇩 +243</option>
                  <option value="NG">🇳🇬 +234</option>
                  <option value="GH">🇬🇭 +233</option>
                  <option value="FR">🇫🇷 +33</option>
                </select>
                <input class="input" name="ownerPhone" required inputmode="tel" placeholder="07 00 00 00 00" style="flex:1" />
              </div>
              <span class="help">C'est sur ce numéro que vous recevrez chaque vente, crédit ou rupture de stock. Modifiable plus tard.</span>
            </div>
            <div class="field">
              <label>Comment souhaitez-vous être alerté ?</label>
              <div class="user-pick" id="channel-pick" style="grid-template-columns:1fr 1fr">
                ${[['whatsapp', '💬 WhatsApp', 'Ouvrir WhatsApp (gratuit)'],
    ['sms', '✉️ SMS', 'Nécessite un forfait SMS'],
    ['both', '🔔 Les deux', 'WhatsApp + SMS'],
    ['app', '📱 Application seule', 'Sans frais, écran ouvert']]
    .map(([v, l, d]) => `
                  <button type="button" class="user-option ${v === 'whatsapp' ? 'selected' : ''}" data-channel="${v}">
                    <div style="flex:1;text-align:left">
                      <div class="strong" style="font-size:.85rem">${l}</div>
                      <div class="small muted">${d}</div>
                    </div>
                  </button>`).join('')}
              </div>
              <input type="hidden" name="alertsChannel" value="whatsapp" />
            </div>
            <div class="form-grid">
              <div class="field">
                <label>Monnaie</label>
                <select class="select" name="currency">
                  <option value="FCFA" selected>FCFA (XOF/XAF)</option>
                  <option value="€">Euro (€)</option>
                  <option value="$">Dollar ($)</option>
                  <option value="MAD">Dirham (MAD)</option>
                  <option value="GNF">Franc guinéen (GNF)</option>
                  <option value="CDF">Franc congolais (CDF)</option>
                </select>
              </div>
              <div class="field">
                <label>Code PIN propriétaire</label>
                <input class="input" name="pin" type="password" inputmode="numeric" required minlength="4" maxlength="8" placeholder="4 à 8 chiffres" />
                <span class="help">Sert à annuler une vente ou valider une remise forte.</span>
              </div>
            </div>
            <button class="btn btn-primary btn-lg btn-block" type="submit" style="margin-top:8px">
              ${icon('check')} Créer mon commerce
            </button>
          </form>
          <p class="small muted" style="margin-top:14px;text-align:center">
            Astuce : ajoutez l'application à l'écran d'accueil de votre téléphone.
          </p>
        </div>
      </div>
    </div>`;

    const form = root.querySelector('#setup-form');
    const channelInput = form.querySelector('[name=alertsChannel]');
    form.querySelectorAll('[data-channel]').forEach((b) => b.addEventListener('click', () => {
      form.querySelectorAll('[data-channel]').forEach((x) => x.classList.remove('selected'));
      b.classList.add('selected');
      channelInput.value = b.dataset.channel;
    }));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      const fd = new FormData(form);
      btn.disabled = true;
      btn.textContent = 'Création…';
      try {
        const data = await api.post('/api/setup', Object.fromEntries(fd.entries()));
        setToken(data.token);
        state.user = data.user;
        if (data.settings) state.settings = { ...state.settings, ...data.settings };
        if (data.stores) state.stores = data.stores;
        if (data.store?.id) setStore(data.store.id);
        toast('Votre commerce est prêt ! Vous recevrez vos alertes sur ce numéro.', {
          type: 'success', title: 'Bienvenue',
        });
        onDone();
      } catch (err) {
        toast(err.message, { type: 'danger' });
        btn.disabled = false;
        btn.innerHTML = `${icon('check')} Créer mon commerce`;
      }
    });
  }
}
