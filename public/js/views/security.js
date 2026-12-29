import { api, state } from '../api.js';
import { icon, esc, toast, fmtDate, openModal, emptyState, num, timeAgo, confirmDialog } from '../ui.js';

/* =================================================================
   Écran Sécurité — le tableau de bord du blindage
   -----------------------------------------------------------------
   Note de sécurité, code & mot de passe, double authentification,
   appareils connectés, règles, journal inviolable, installation.
   ================================================================= */

const CHECKS_HELP = {
  owner_pin: 'Un code court ou évident (1234, 1111) se devine en quelques essais.',
  owner_password: 'Le mot de passe est une deuxième serrure : sans lui, un code volé ne suffit pas.',
  owner_2fa: 'Le code à 6 chiffres change toutes les 30 secondes : impossible à deviner.',
  employee_lock: 'Sans ce verrou, un employé peut modifier prix et stocks sans vous.',
  session_short: 'Une session courte limite l’usage d’un téléphone oublié.',
  bruteforce: 'Après quelques essais ratés, le compte se bloque : les devinettes deviennent inutiles.',
  backup: 'Une panne de disque sans sauvegarde = tout le commerce perdu.',
  staff_pins: 'Les codes des employés sont souvent les plus faciles à deviner.',
  https: 'Sans HTTPS, le code circule en clair sur le réseau Wi-Fi.',
};

export async function renderSecurity(root) {
  let tab = 'posture';
  let sec = null;
  let auditData = null;
  let sessions = [];
  let settings = null;
  let team = [];

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  async function load() {
    try {
      const [stateSec, audit, ses] = await Promise.all([
        api.get('/api/security/state'),
        sec?.isOwner !== false ? api.get('/api/audit?limit=150').catch(() => ({ entries: [], total: 0 })) : { entries: [], total: 0 },
        api.get('/api/security/sessions').catch(() => ({ sessions: [] })),
      ]);
      sec = stateSec || {};
      /* Réponse incomplète (réseau capricieux, démo publique) : la page
         s'affiche quand même, au lieu de rester figée sur une erreur. */
      if (!sec.posture) {
        sec.posture = {
          score: 0, grade: '—', checks: [], advice: [],
          note: 'Le bilan de sécurité n’a pas pu être chargé. Rechargez la page.',
          counts: {},
        };
      }
      auditData = audit;
      sessions = ses.sessions || [];
      settings = state.settings?.businessName ? state.settings : await api.get('/api/settings');
      try {
        const list = await api.get('/api/users');
        team = Array.isArray(list) ? list : (list.users || []);
      } catch { team = []; }
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
      return;
    }
    paint();
  }

  const isOwner = () => sec?.isOwner;

  /* --------------------------- Coquille -------------------------- */
  function paint() {
    const p = sec.posture;
    root.innerHTML = `
      <div class="stack">
        ${scoreCard(p)}
        <div class="segmented" style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;width:100%">
          ${[['posture', '🛡️ Protection'], ['compte', '🔑 Mon compte'], ['appareils', '📱 Appareils'],
    ['journal', '📜 Journal'], ['regles', '⚙️ Règles'], ['install', '📲 Installation']]
    .filter(([k]) => (k === 'posture' || k === 'compte' || k === 'appareils' || k === 'install') || isOwner())
    .map(([v, l]) => `<button data-tab="${v}" class="${tab === v ? 'active' : ''}" style="font-size:.78rem">${l}</button>`).join('')}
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

  function scoreCard(p) {
    const color = p.score >= 95 ? 'var(--brand-500)' : p.score >= 80 ? 'var(--blue-500)' : p.score >= 60 ? 'var(--amber-500)' : 'var(--red-500)';
    const emoji = p.score >= 95 ? '🫆' : p.score >= 80 ? '🛡️' : p.score >= 60 ? '⚠️' : '🚨';
    return `
      <div class="card card-pad" style="background:linear-gradient(120deg,#0b1220,#111827 55%,#1f2937);color:#fff;border:0;position:relative;overflow:hidden">
        <div style="position:absolute;right:-60px;top:-70px;width:220px;height:220px;border-radius:50%;background:rgba(255,255,255,.05)"></div>
        <div class="row" style="gap:16px;align-items:center;position:relative">
          <div style="position:relative;width:96px;height:96px;flex:0 0 96px">
            <svg viewBox="0 0 100 100" style="transform:rotate(-90deg)">
              <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="9"/>
              <circle cx="50" cy="50" r="42" fill="none" stroke="${color}" stroke-width="9"
                stroke-linecap="round" stroke-dasharray="${(2 * Math.PI * 42).toFixed(1)}"
                stroke-dashoffset="${(2 * Math.PI * 42 * (1 - p.score / 100)).toFixed(1)}"/>
            </svg>
            <div style="position:absolute;inset:0;display:grid;place-items:center;font-size:1.35rem;font-weight:800">
              ${p.score}<span style="font-size:.7rem;opacity:.7">/100</span>
            </div>
          </div>
          <div style="flex:1;min-width:0">
            <div style="font-size:.74rem;letter-spacing:.08em;text-transform:uppercase;opacity:.7;font-weight:700">
              Note de sécurité
            </div>
            <div style="font-size:1.3rem;font-weight:800;margin-top:2px">
              ${emoji} Protection ${esc(p.level)}
            </div>
            <div style="font-size:.82rem;opacity:.85;margin-top:4px">
              ${p.advice.length === 0
    ? 'Tout est en place : votre commerce est protégé au maximum.'
    : `${p.advice.length} point(s) à renforcer pour atteindre 100 %.`}
            </div>
            ${p.advice.length ? `<button class="btn btn-sm" id="fix-all" style="margin-top:9px;background:rgba(255,255,255,.16);border:0;color:#fff">
              Corriger maintenant</button>` : ''}
          </div>
        </div>
        <div class="row" style="gap:14px;margin-top:14px;font-size:.76rem;opacity:.85;flex-wrap:wrap;position:relative">
          <span>👥 ${num(p.counts.users)} compte(s)</span>
          <span>🔐 ${num(p.counts.twoFactor)} en 2FA</span>
          <span>📱 ${num(p.counts.sessions)} session(s)</span>
          <span>🚫 ${num(p.counts.failures24h)} échec(s) sur 24 h</span>
        </div>
      </div>`;
  }

  function renderTab() {
    const box = root.querySelector('#sec-body');
    if (!box) return;
    box.innerHTML = tab === 'posture' ? tabPosture()
      : tab === 'compte' ? tabAccount()
        : tab === 'appareils' ? tabDevices()
          : tab === 'journal' ? tabJournal()
            : tab === 'regles' ? tabRules()
              : tabInstall();
    if (tab === 'compte' || tab === 'appareils') bindAccountActions(box);
    if (tab === 'journal') bindJournal(box);
    if (tab === 'regles') bindRules(box);
    if (tab === 'install') bindInstall(box);
    bindScoreCard(box);
  }

  function bindScoreCard(box) {
    box.querySelector('#fix-all')?.addEventListener('click', () => {
      const first = sec.posture.advice[0];
      if (!first) return;
      tab = ['owner_pin', 'owner_password', 'owner_2fa'].includes(first.id) ? 'compte' : 'regles';
      root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
      renderTab();
      toast(first.advice, { type: 'info', duration: 6000 });
    });
  }

  /* ------------------------- Protection ------------------------- */
  function tabPosture() {
    const p = sec.posture;
    const done = p.checks.filter((c) => c.ok);
    const todo = p.checks.filter((c) => !c.ok);
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('shield')} Ce qui protège déjà</h3>
            <div class="spacer"></div><span class="pill pill-success">${done.length} actif(s)</span></div>
          <div class="card-pad stack" style="gap:7px">
            ${done.length ? done.map((c) => `
              <div class="row" style="gap:9px;padding:7px 0;border-bottom:1px solid var(--border)">
                <span style="color:var(--brand-600);font-weight:800">✅</span>
                <div style="flex:1"><div class="small strong">${esc(c.label)}</div></div>
              </div>`).join('') : '<div class="empty">Rien n’est encore activé.</div>'}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('alert')} À renforcer</h3>
            <div class="spacer"></div><span class="pill ${todo.length ? 'pill-warning' : 'pill-success'}">${todo.length}</span></div>
          <div class="card-pad stack" style="gap:9px">
            ${todo.length ? todo.map((c) => `
              <div class="insight ${c.weight >= 15 ? 'warning' : 'info'}">
                <span class="ii">${c.weight >= 15 ? '⚠️' : '💡'}</span>
                <div>
                  <strong>${esc(c.label)}</strong> <span class="muted small">(+${c.weight} pts)</span><br/>
                  ${esc(c.advice)}
                  <div class="small muted" style="margin-top:3px">${esc(CHECKS_HELP[c.id] || '')}</div>
                </div>
              </div>`).join('')
    : `<div class="insight success"><span class="ii">🫆</span>
        <div><strong>Protection maximale atteinte.</strong><br/>
        Code solide, mot de passe, 2FA, verrou employé, sauvegarde récente et HTTPS : tout est en place.</div></div>`}
          </div>
        </div>
      </div>

      ${isOwner() ? `
      <div class="card">
        <div class="card-head"><h3>${icon('lock')} Ce que les employés ne peuvent pas faire</h3></div>
        <div class="card-pad">
          <div class="grid-3">
            <div><div class="stat-label">Corriger un produit</div>
              <div class="strong" style="color:var(--red-500)">Code propriétaire</div></div>
            <div><div class="stat-label">Corriger le stock</div>
              <div class="strong" style="color:var(--red-500)">Code propriétaire</div></div>
            <div><div class="stat-label">Annuler une vente</div>
              <div class="strong" style="color:var(--red-500)">Code propriétaire</div></div>
            <div><div class="stat-label">Voir les marges / le capital</div>
              <div class="strong" style="color:var(--red-500)">Propriétaire seulement</div></div>
            <div><div class="stat-label">Consulter le journal</div>
              <div class="strong" style="color:var(--red-500)">Propriétaire seulement</div></div>
            <div><div class="stat-label">Exporter / restaurer</div>
              <div class="strong" style="color:var(--red-500)">Propriétaire seulement</div></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('alert')} Pare-feu et intégrité</h3></div>
        <div class="card-pad stack" style="gap:10px">
          <div class="row" style="gap:10px;flex-wrap:wrap">
            <span class="pill ${sec.integrity?.ok ? 'pill-success' : 'pill-danger'}">
              ${sec.integrity?.ok ? `Journal intact (${sec.integrity.checked} entrées vérifiées)` : '⚠️ Journal modifié !'}
            </span>
            <span class="pill ${sec.firewall?.active ? 'pill-warning' : 'pill-info'}">
              Pare-feu : ${sec.firewall?.active || 0} adresse(s) bloquée(s)
            </span>
            <span class="pill">${sec.auditSize} opération(s) enregistrée(s)</span>
          </div>
          ${sec.integrity?.ok === false ? `<div class="insight danger"><span class="ii">🚨</span>
            <div><strong>Le journal de sécurité a été modifié hors de l'application.</strong><br/>
            ${esc(sec.integrity.detail || '')}<br/>
            Restaurez une sauvegarde saine et changez immédiatement vos codes.</div></div>` : ''}
          <div class="small muted">
            Chaque opération du journal contient l’empreinte de la précédente : effacer ou modifier
            une ligne casse la chaîne et déclenche une alerte. C’est votre preuve en cas de litige.
          </div>
        </div>
      </div>` : ''}`;
  }

  /* --------------------------- Mon compte ----------------------- */
  function tabAccount() {
    const o = sec.owner || {};
    const policy = sec.policy;
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('key')} Code du propriétaire</h3></div>
          <div class="card-pad stack">
            <div class="insight ${o.pinWeak ? 'warning' : 'success'}">
              <span class="ii">${o.pinWeak ? '⚠️' : '✅'}</span>
              <div>${o.pinWeak
    ? 'Votre code actuel est faible (1234, 1111, suite logique…). Changez-le : c’est la clé de toutes les corrections.'
    : 'Votre code est considéré comme solide.'}</div>
            </div>
            ${pinStrengthWidget('pin-new', 'Nouveau code PIN', policy.minPinLength)}
            <div class="row" style="gap:8px">
              <button class="btn btn-primary" id="pin-save">${icon('check')} Changer mon code</button>
            </div>
            <div class="small muted">Le code doit rester secret. Ne le notez pas sur la caisse.</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('lock')} Mot de passe</h3>
            <div class="spacer"></div>
            <span class="pill ${o.hasPassword ? 'pill-success' : 'pill-warning'}">${o.hasPassword ? 'défini' : 'absent'}</span></div>
          <div class="card-pad stack">
            <div class="insight ${o.hasPassword ? 'success' : 'info'}">
              <span class="ii">${o.hasPassword ? '🔐' : '🔓'}</span>
              <div>${o.hasPassword
    ? 'À la connexion, votre mot de passe est demandé après le code PIN.'
    : 'Sans mot de passe, quiconque devine votre code entre dans le logiciel.'}</div>
            </div>
            ${o.hasPassword ? `<div class="field"><label>Mot de passe actuel</label>
              <input class="input" type="password" id="pw-current" autocomplete="current-password" /></div>` : ''}
            ${pinStrengthWidget('pw-new', o.hasPassword ? 'Nouveau mot de passe' : 'Créer un mot de passe', 8, true)}
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <button class="btn btn-primary" id="pw-save">${icon('check')} Enregistrer</button>
              ${o.hasPassword ? '<button class="btn btn-ghost" id="pw-remove">Supprimer</button>' : ''}
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('shield')} Double authentification (2FA)</h3>
          <div class="spacer"></div>
          <span class="pill ${o.totpEnabled ? 'pill-success' : 'pill-warning'}">${o.totpEnabled ? 'activée' : 'désactivée'}</span></div>
        <div class="card-pad stack">
          ${o.totpEnabled ? `
            <div class="insight success"><span class="ii">🫆</span>
              <div><strong>Protection maximale.</strong> Même avec votre code PIN et votre mot de passe,
              personne ne peut entrer sans le code à 6 chiffres de votre téléphone.</div></div>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <button class="btn" id="totp-backup">Voir mes codes de secours</button>
              <button class="btn btn-ghost" id="totp-disable">Désactiver la 2FA</button>
            </div>` : `
            <div class="insight info"><span class="ii">📱</span>
              <div>Une application gratuite (Google Authenticator, Authy, Microsoft Authenticator)
              affiche un code qui change toutes les 30 secondes. C’est la protection la plus forte.</div></div>
            <div class="steps">
              <div class="step"><span class="n">1</span><div>Installez l’application sur votre téléphone.</div></div>
              <div class="step"><span class="n">2</span><div>Cliquez sur « Activer » : un QR code et une clé s’affichent.</div></div>
              <div class="step"><span class="n">3</span><div>Scannez, puis saisissez le code à 6 chiffres pour confirmer.</div></div>
            </div>
            <button class="btn btn-primary" id="totp-enable" style="align-self:flex-start">${icon('shield')} Activer la 2FA</button>`}
        </div>
      </div>

      ${isOwner() ? `
      <div class="card">
        <div class="card-head"><h3>${icon('users')} Codes de l’équipe</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Personne</th><th>Rôle</th><th>Code</th><th></th></tr></thead>
            <tbody>
              ${team.map((u) => `<tr>
                <td class="strong small">${esc(u.name)}</td>
                <td class="small">${esc(roleLabel(u.role))}</td>
                <td>${u.role === 'owner'
    ? `<span class="pill ${sec.owner?.pinWeak ? 'pill-warning' : 'pill-success'}">${sec.owner?.pinWeak ? 'faible' : 'solide'}</span>`
    : `<span class="pill ${u.pinWeak ? 'pill-warning' : 'pill-success'}">${u.pinWeak ? 'faible' : 'solide'}</span>`}</td>
                <td>${u.role === 'owner' ? '<span class="muted small">géré plus haut</span>'
    : `<button class="btn btn-sm" data-reset-pin="${esc(u.id)}" data-name="${esc(u.name)}">Changer son code</button>`}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : ''}`;
  }

  function pinStrengthWidget(id, label, min, password = false) {
    return `<div class="field">
      <label>${esc(label)}</label>
      <input class="input" type="${password ? 'password' : 'text'}" id="${id}"
        inputmode="${password ? 'text' : 'numeric'}" autocomplete="new-password"
        placeholder="${password ? 'au moins 8 caractères' : `au moins ${min} chiffres`}" />
      <div class="strength" id="${id}-strength" style="margin-top:6px">
        <div class="strength-bar"><span></span></div>
        <div class="strength-label small muted">—</div>
      </div>
    </div>`;
  }

  /* Barre de robustesse en direct (côté client, mêmes règles que le serveur) */
  function watchStrength(inputId) {
    const input = root.querySelector(`#${inputId}`);
    const box = root.querySelector(`#${inputId}-strength`);
    if (!input || !box) return;
    const bar = box.querySelector('.strength-bar span');
    const label = box.querySelector('.strength-label');
    const evaluate = () => {
      const v = input.value;
      let score = 0;
      const issues = [];
      if (v.length < 4) issues.push('trop court');
      if (['1234', '1111', '0000', '2222', '123456', 'azerty'].includes(v)) { issues.push('trop courant'); score -= 1; }
      if (/^(\d)\1+$/.test(v)) { issues.push('chiffre répété'); score -= 1; }
      if (v.length >= 4) score += 1;
      if (v.length >= 6) score += 1;
      if (v.length >= 10) score += 1;
      if (/[a-zA-Z]/.test(v) && /\d/.test(v)) score += 1;
      if (/[^a-zA-Z0-9]/.test(v)) score += 1;
      const n = Math.max(0, Math.min(4, score));
      const names = ['très faible', 'faible', 'moyen', 'bon', 'excellent'];
      const colors = ['var(--red-500)', 'var(--red-500)', 'var(--amber-500)', 'var(--blue-500)', 'var(--brand-500)'];
      bar.style.width = `${(n / 4) * 100}%`;
      bar.style.background = colors[n];
      label.textContent = v ? `${names[n]}${issues.length ? ` — ${issues.join(', ')}` : ''}` : '—';
      label.style.color = colors[n];
    };
    input.addEventListener('input', evaluate);
    evaluate();
  }

  /* --------------------------- Appareils ------------------------- */
  function tabDevices() {
    return `
      <div class="card">
        <div class="card-head"><h3>${icon('phoneDown')} Appareils connectés</h3>
          <div class="spacer"></div>
          <button class="btn btn-sm" id="revoke-all">Tout déconnecter</button></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Appareil</th><th>Adresse</th><th>Dernière activité</th><th>Expire</th><th></th></tr></thead>
            <tbody>
              ${sessions.length ? sessions.map((s) => `<tr>
                <td>
                  <div class="strong small">${esc(s.device)} ${s.current ? '<span class="pill pill-success" style="font-size:.6rem">cet appareil</span>' : ''}</div>
                  <div class="muted" style="font-size:.68rem">${esc((s.agent || '').slice(0, 48))}</div>
                </td>
                <td class="small muted">${esc(s.ip || '—')}</td>
                <td class="small">${esc(timeAgo(s.lastSeenAt))}</td>
                <td class="small muted">${esc(fmtDate(s.expiresAt, false))}</td>
                <td>${s.current ? '' : `<button class="btn btn-sm btn-ghost" data-revoke="${esc(s.id)}">Déconnecter</button>`}</td>
              </tr>`).join('') : '<tr><td colspan="5" class="empty">Aucun appareil enregistré</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="card-pad small muted" style="border-top:1px solid var(--border)">
          Déconnecter un appareil ferme sa session immédiatement, même si quelqu’un a copié le jeton.
          Faites-le si un téléphone a été perdu ou prêté.
        </div>
      </div>`;
  }

  /* ---------------------------- Journal -------------------------- */
  function tabJournal() {
    const items = auditData?.entries || [];
    return `
      <div class="card">
        <div class="card-head">
          <h3>${icon('file')} Journal des opérations</h3>
          <div class="spacer"></div>
          <span class="pill">${num(auditData?.total || 0)} entrée(s)</span>
        </div>
        <div class="row" style="gap:7px;padding:0 16px 12px;flex-wrap:wrap">
          <button class="btn btn-sm" id="export-audit">${icon('download')} Exporter</button>
          <button class="btn btn-sm" id="verify-audit">${icon('shield')} Vérifier l’intégrité</button>
          <span class="pill ${sec.integrity?.ok ? 'pill-success' : 'pill-warning'}">
            ${sec.integrity?.ok ? 'chaîne intacte' : 'à vérifier'}</span>
        </div>
        ${items.length === 0 ? emptyState('🕊️', 'Aucune opération enregistrée',
    'Chaque création, correction ou suppression apparaîtra ici avec son auteur et l’heure exacte.') : `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Qui</th><th>Action</th><th class="hide-mobile">Détail</th><th>Niveau</th></tr></thead>
            <tbody>
              ${items.map((e) => `<tr>
                <td class="small" style="white-space:nowrap">${esc(fmtDate(e.createdAt, true))}
                  <div class="muted" style="font-size:.64rem">${esc(e.id || '')}</div></td>
                <td><div class="strong small">${esc(e.actorName || '—')}</div>
                  <div class="muted" style="font-size:.68rem">${esc(roleLabel(e.actorRole))}</div></td>
                <td><div class="small strong">${esc(e.label || e.action)}</div>
                  ${e.reason ? `<div class="muted" style="font-size:.68rem">${esc(e.reason)}</div>` : ''}</td>
                <td class="small hide-mobile" style="max-width:340px">
                  ${changeChips(e) || `<span class="muted">${esc(e.target || '—')}</span>`}
                  ${e.ownerAuthorized ? '<span class="pill pill-success" style="font-size:.6rem">validé propriétaire</span>' : ''}
                </td>
                <td>${sevPill(e.severity)}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`}
      </div>
      <div class="insight info"><span class="ii">🔗</span>
        <div>Chaque ligne est scellée par une empreinte qui dépend de la précédente. Si un fichier est
        modifié à la main, la vérification le détecte et l’alerte est enregistrée.</div></div>`;
  }

  function bindJournal(box) {
    box.querySelector('#export-audit')?.addEventListener('click', () => {
      const rows = [['Date', 'Utilisateur', 'Role', 'Action', 'Cible', 'Niveau', 'Motif', 'Empreinte']];
      for (const e of (auditData.entries || [])) {
        rows.push([new Date(e.createdAt).toLocaleString('fr-FR'), e.actorName, e.actorRole,
          e.label || e.action, e.target || '', e.severity || '', e.reason || '', e.hash || '']);
      }
      const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `journal-securite-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      toast('Journal exporté', { type: 'success' });
    });
    box.querySelector('#verify-audit')?.addEventListener('click', async () => {
      try {
        const r = await api.get('/api/security/audit-integrity');
        toast(r.ok ? `Journal intact : ${r.checked} entrées vérifiées` : 'ALERTE : le journal a été modifié !',
          { type: r.ok ? 'success' : 'danger', duration: 7000 });
        await load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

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

  /* ----------------------------- Règles -------------------------- */
  function tabRules() {
    const s = settings || {};
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('lock')} Ce qui exige votre code</h3></div>
          <div class="card-pad stack" style="gap:2px">
            ${switchRow('employeeLock', 'Verrouillage employé', s.employeeLock !== false,
    'Sans ce code, l’employé ne corrige rien (recommandé).')}
            ${switchRow('requirePinForProductEdit', 'Créer / modifier un produit', s.requirePinForProductEdit !== false,
    'Prix, nom, photo, seuil d’alerte.')}
            ${switchRow('requirePinForStockAdjust', 'Corriger le stock', s.requirePinForStockAdjust !== false,
    'Entrées, pertes, inventaire.')}
            ${switchRow('requirePinForCancel', 'Annuler une vente', s.requirePinForCancel !== false,
    'Une vente annulée disparaît des recettes.')}
            ${switchRow('requirePinForExpense', 'Dépense au-dessus du plafond', s.requirePinForExpense !== false,
    'L’employé déclare les petites dépenses seulement.')}
            ${switchRow('requirePinForReprint', 'Réimprimer un ancien reçu', s.requirePinForReprint === true,
    'Optionnel : évite les doubles impressions.')}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h3>${icon('clock')} Limites et durées</h3></div>
          <div class="card-pad stack">
            <div class="field"><label>Plafond de dépense employé (${esc(s.currency || 'FCFA')})</label>
              <input class="input" type="number" min="0" step="500" id="max-exp" value="${Number(s.maxExpenseEmployee || 0)}" /></div>
            <div class="field"><label>Délai d’inactivité avant déconnexion (heures)</label>
              <input class="input" type="number" min="1" max="720" id="sess-hours" value="${Number(s.sessionHours || 168)}" />
              <div class="hint">La session est renouvelée à chaque utilisation : en rouvrant l’application, on reprend la session ouverte sans se reconnecter. Déconnexion seulement après ce délai sans ouvrir l’application (168 h = 7 jours par défaut, 720 h = 30 jours).</div></div>
            <div class="field"><label>Tentatives avant blocage d’un compte</label>
              <input class="input" type="number" min="3" max="20" id="max-attempts" value="${Number(s.maxLoginAttempts || 6)}" /></div>
            <div class="field"><label>Durée du blocage (minutes)</label>
              <input class="input" type="number" min="1" max="120" id="lock-min" value="${Number(s.lockoutMinutes || 15)}" /></div>
            <div class="field"><label>Validité du déverrouillage propriétaire (minutes)</label>
              <input class="input" type="number" min="1" max="60" id="unlock-min" value="${Number(s.ownerUnlockMinutes || 10)}" />
              <div class="hint">L’employé saisit votre code une fois, corrige pendant ce délai, puis tout se reverrouille.</div></div>
            <div class="field"><label>Longueur minimale d’un code PIN</label>
              <input class="input" type="number" min="4" max="8" id="min-pin" value="${Number(s.minPinLength || 4)}" /></div>
            ${switchRow('passwordRequiredForOwner', 'Mot de passe obligatoire pour le propriétaire', s.passwordRequiredForOwner !== false,
    'Demandé après le code PIN à chaque connexion.')}
            ${switchRow('twoFactorRequired', 'Exiger la 2FA (recommandation affichée)', s.twoFactorRequired === true,
    'Rappelle à l’équipe d’activer la double authentification.')}
            <div class="field"><label>Sauvegarde automatique (heures)</label>
              <input class="input" type="number" min="0" max="168" id="auto-backup" value="${Number(s.autoBackupHours || 0)}" />
              <div class="hint">0 = désactivée. 24 = une copie par jour, automatiquement.</div></div>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <button class="btn btn-primary" id="save-rules">${icon('check')} Enregistrer</button>
              <button class="btn" id="backup-now">${icon('download')} Sauvegarder maintenant</button>
            </div>
            <div class="small muted">
              Dernière sauvegarde : <strong>${s.lastBackupAt ? esc(timeAgo(s.lastBackupAt)) : 'jamais'}</strong>
            </div>
          </div>
        </div>
      </div>

      ${isOwner() ? `
      <div class="card">
        <div class="card-head"><h3>${icon('alert')} Danger — opérations lourdes</h3></div>
        <div class="card-pad stack" style="gap:9px">
          <div class="insight warning"><span class="ii">⚠️</span>
            <div>Ces actions touchent toutes vos données. Elles demandent votre code propriétaire
            et sont enregistrées dans le journal.</div></div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn" id="export-data">Exporter les données (sans secrets)</button>
            <button class="btn btn-danger" id="revoke-sessions-all">Déconnecter tous les appareils</button>
          </div>
        </div>
      </div>` : ''}`;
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
      patch.sessionHours = Math.min(720, Math.max(1, Number(box.querySelector('#sess-hours').value || 168)));
      patch.maxLoginAttempts = Math.min(20, Math.max(3, Number(box.querySelector('#max-attempts').value || 6)));
      patch.lockoutMinutes = Math.min(120, Math.max(1, Number(box.querySelector('#lock-min').value || 15)));
      patch.ownerUnlockMinutes = Math.min(60, Math.max(1, Number(box.querySelector('#unlock-min').value || 10)));
      patch.minPinLength = Math.min(8, Math.max(4, Number(box.querySelector('#min-pin').value || 4)));
      patch.autoBackupHours = Math.min(168, Math.max(0, Number(box.querySelector('#auto-backup').value || 0)));
      try {
        settings = await api.put('/api/settings', patch);
        state.settings = settings;
        toast('Règles de sécurité enregistrées', { type: 'success' });
        await load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
    box.querySelector('#backup-now')?.addEventListener('click', async () => {
      try {
        const r = await api.post('/api/backups');
        toast(`Sauvegarde créée (${r.file})`, { type: 'success' });
        await load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
    box.querySelector('#export-data')?.addEventListener('click', () => {
      window.open('/api/export', '_blank');
      toast('Export lancé (sans codes ni secrets)', { type: 'info' });
    });
    box.querySelector('#revoke-sessions-all')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Déconnecter tous les appareils ?',
        message: 'Toutes les sessions seront fermées, sauf la vôtre. Les employés devront se reconnecter.',
        confirmLabel: 'Tout déconnecter', danger: true,
      });
      if (!ok) return;
      try {
        const r = await api.post('/api/security/sessions/revoke-all', { keepCurrent: true });
        toast(`${r.revoked} appareil(s) déconnecté(s)`, { type: 'success' });
        await load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  /* -------------------------- Installation ----------------------- */
  function tabInstall() {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches
      || window.navigator.standalone === true;
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>${icon('phoneDown')} Sur votre téléphone</h3></div>
          <div class="card-pad stack">
            ${standalone
    ? '<div class="insight success"><span class="ii">✅</span><div>L’application est déjà installée sur cet appareil.</div></div>'
    : `<button class="btn btn-primary btn-block" id="install-btn">${icon('download')} Installer sur cet appareil</button>`}
            <div class="steps">
              <div class="step"><span class="n">1</span><div><strong>Android (Chrome)</strong><br/>
                Menu ⋮ → « Ajouter à l’écran d’accueil » → Installer.</div></div>
              <div class="step"><span class="n">2</span><div><strong>iPhone (Safari)</strong><br/>
                Partager ⤴ → « Sur l’écran d’accueil » → Ajouter.</div></div>
            </div>
            ${isIOS ? '<div class="insight info"><span class="ii">📱</span><div>Sur iPhone, utilisez Safari : Partager → Sur l’écran d’accueil.</div></div>' : ''}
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
              <div>Pour un poste de caisse, gardez la fenêtre ouverte : ventes et alertes arrivent en direct.</div></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>${icon('shield')} Les 4 règles d’or</h3></div>
        <div class="card-pad stack" style="gap:10px">
          <div class="insight warning"><span class="ii">1</span>
            <div><strong>Un compte par personne.</strong> Le propriétaire avec son code, chaque employé avec le sien.
            Ne laissez jamais un employé se connecter « en propriétaire ».</div></div>
          <div class="insight warning"><span class="ii">2</span>
            <div><strong>HTTPS obligatoire hors du réseau local.</strong> Si l’adresse commence par <code>http://</code>
            et n’est pas <code>localhost</code>, votre code circule en clair.</div></div>
          <div class="insight warning"><span class="ii">3</span>
            <div><strong>Le téléphone du propriétaire reste joignable</strong> pour recevoir les alertes WhatsApp.</div></div>
          <div class="insight warning"><span class="ii">4</span>
            <div><strong>Le serveur reste chez vous</strong> (ou sur votre hébergement) : sauvegardez-le chaque semaine.</div></div>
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

  /* --------------------------- Actions --------------------------- */
  function bindAccountActions(box) {
    watchStrength('pin-new');
    watchStrength('pw-new');

    box.querySelector('#pin-save')?.addEventListener('click', async () => {
      const pin = box.querySelector('#pin-new').value.trim();
      try {
        await api.post('/api/security/pin', { pin });
        toast('Code PIN modifié. Reconnectez-vous.', { type: 'success' });
        await load();
        tab = 'compte';
        renderTab();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });

    box.querySelector('#pw-save')?.addEventListener('click', async () => {
      const password = box.querySelector('#pw-new').value;
      const currentPassword = box.querySelector('#pw-current')?.value || '';
      try {
        await api.post('/api/security/password', { password, currentPassword });
        toast('Mot de passe enregistré. Reconnectez-vous.', { type: 'success' });
        await load();
        renderTab();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });

    box.querySelector('#pw-remove')?.addEventListener('click', async () => {
      const currentPassword = box.querySelector('#pw-current')?.value || '';
      try {
        await api.post('/api/security/password/remove', { currentPassword });
        toast('Mot de passe supprimé', { type: 'warning' });
        await load();
        renderTab();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });

    box.querySelector('#totp-enable')?.addEventListener('click', () => openTotpSetup());
    box.querySelector('#totp-disable')?.addEventListener('click', () => openTotpDisable());
    box.querySelector('#totp-backup')?.addEventListener('click', () => {
      openModal({
        title: 'Codes de secours',
        narrow: true,
        body: `<p class="small soft">Ils ont été affichés une seule fois, à l’activation. Si vous les avez perdus,
          désactivez puis réactivez la 2FA pour en générer de nouveaux.</p>`,
        footer: '<button class="btn" data-close>Fermer</button>',
      });
    });

    box.querySelectorAll('[data-reset-pin]').forEach((b) => b.addEventListener('click', async () => {
      const name = b.dataset.name;
      const pin = await confirmDialog({
        title: `Nouveau code pour ${name}`,
        message: 'Choisissez un code de 6 chiffres que la personne peut retenir, sans suite logique.',
        confirmLabel: 'Enregistrer', requirePin: true, pinLabel: 'Nouveau code PIN',
      });
      if (!pin) return;
      try {
        await api.post('/api/security/pin', { userId: b.dataset.resetPin, pin });
        toast(`Code de ${name} modifié`, { type: 'success' });
        await load();
        renderTab();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    }));

    box.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await api.post(`/api/security/sessions/${b.dataset.revoke}/revoke`);
        toast('Appareil déconnecté', { type: 'success' });
        await load();
        tab = 'appareils';
        renderTab();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    }));

    box.querySelector('#revoke-all')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Tout déconnecter ?',
        message: 'Tous les appareils seront déconnectés, y compris celui-ci. Vous devrez vous reconnecter.',
        confirmLabel: 'Tout déconnecter', danger: true,
      });
      if (!ok) return;
      try {
        const r = await api.post('/api/security/sessions/revoke-all', { keepCurrent: false });
        toast(`${r.revoked} appareil(s) déconnecté(s). Reconnectez-vous.`, { type: 'info' });
        location.reload();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  /* ------------------------- 2FA : assistant --------------------- */
  async function openTotpSetup() {
    let setup;
    try {
      setup = await api.get('/api/security/2fa/setup');
    } catch (err) { toast(err.message, { type: 'danger' }); return; }
    const qr = `https://api.qrserver.com/v1/create-qr-code/?size=190x190&margin=8&data=${encodeURIComponent(setup.otpauth)}`;
    const m = openModal({
      title: 'Activer la double authentification',
      narrow: true,
      body: `
        <div class="insight info"><span class="ii">📱</span>
          <div>Ouvrez <strong>Google Authenticator</strong> (ou Authy, Microsoft Authenticator), puis
          ajoutez un compte en scannant ce code.</div></div>
        <div style="text-align:center;margin:14px 0">
          <img src="${qr}" alt="QR code 2FA" width="190" height="190"
            style="border-radius:12px;border:1px solid var(--border);background:#fff" />
        </div>
        <div class="small muted" style="text-align:center;margin-bottom:8px">
          Pas de scan possible ? Saisissez cette clé :<br/>
          <code class="mono" style="font-size:.85rem;letter-spacing:.12em;user-select:all">${esc(setup.manual)}</code>
        </div>
        <div class="field">
          <label>Code affiché par l’application</label>
          <input class="input" id="totp-code" inputmode="numeric" maxlength="6" placeholder="000000"
            style="text-align:center;font-size:1.2rem;letter-spacing:.3em" />
        </div>
        <div id="totp-msg"></div>`,
      footer: '<button class="btn" data-close>Plus tard</button><button class="btn btn-primary" id="totp-ok">Activer</button>',
    });
    const input = m.overlay.querySelector('#totp-code');
    input.focus();
    const go = async () => {
      const code = input.value.trim();
      if (code.length !== 6) {
        m.overlay.querySelector('#totp-msg').innerHTML = '<div class="insight warning" style="margin-top:8px">Saisissez les 6 chiffres</div>';
        return;
      }
      try {
        const r = await api.post('/api/security/2fa/enable', { code });
        m.close();
        openBackupCodes(r.backupCodes || []);
        await load();
        tab = 'compte';
        renderTab();
      } catch (err) {
        m.overlay.querySelector('#totp-msg').innerHTML =
          `<div class="insight danger" style="margin-top:8px">${esc(err.message)}</div>`;
      }
    };
    m.overlay.querySelector('#totp-ok').addEventListener('click', go);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    input.addEventListener('input', () => { if (input.value.length === 6) go(); });
  }

  function openBackupCodes(codes) {
    openModal({
      title: 'Codes de secours — à conserver',
      narrow: true,
      body: `
        <div class="insight warning"><span class="ii">⚠️</span>
          <div>Ces 8 codes remplacent le code à 6 chiffres si vous perdez votre téléphone.
          <strong>Ils ne seront plus affichés.</strong> Notez-les sur papier, pas dans le téléphone.</div></div>
        <div class="grid-3" style="margin-top:12px">
          ${codes.map((c) => `<div class="mono" style="padding:8px;border:1px dashed var(--border);border-radius:8px;text-align:center">${esc(c)}</div>`).join('')}
        </div>`,
      footer: '<button class="btn btn-primary" data-close>J’ai noté les codes</button>',
    });
  }

  function openTotpDisable() {
    openModal({
      title: 'Désactiver la 2FA',
      narrow: true,
      body: `
        <div class="insight warning"><span class="ii">⚠️</span>
          <div>Sans 2FA, votre compte n’est protégé que par le code PIN et le mot de passe.</div></div>
        <div class="field" style="margin-top:12px">
          <label>Code à 6 chiffres (pour confirmer)</label>
          <input class="input" id="dis-code" inputmode="numeric" maxlength="6" placeholder="000000" />
        </div>
        <div id="dis-msg"></div>`,
      footer: '<button class="btn" data-close>Annuler</button><button class="btn btn-danger" id="dis-ok">Désactiver</button>',
    });
    document.querySelector('#dis-ok').addEventListener('click', async () => {
      try {
        await api.post('/api/security/2fa/disable', { code2fa: document.querySelector('#dis-code').value.trim() });
        document.querySelector('.overlay:last-of-type')?.remove();
        toast('2FA désactivée', { type: 'warning' });
        await load();
        tab = 'compte';
        renderTab();
      } catch (err) {
        document.querySelector('#dis-msg').innerHTML = `<div class="insight danger" style="margin-top:8px">${esc(err.message)}</div>`;
      }
    });
  }

  await load();
}

const FIELD_LABELS = {
  stock: 'stock', price: 'prix', cost: 'coût', name: 'nom', total: 'total',
  paid: 'payé', cancelled: 'annulée', items: 'articles', active: 'actif',
  role: 'rôle', amount: 'montant',
};

function roleLabel(r) {
  return { owner: 'Propriétaire', caissier: 'Caissier', gerant: 'Gérant', magasinier: 'Magasinier', system: 'Système' }[r] || r || '';
}
