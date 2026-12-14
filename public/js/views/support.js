import { api } from '../api.js';
import { esc, fmtDate, icon, openModal, toast } from '../ui.js';

const STATUS_LABELS = {
  open: 'Nouveau',
  in_progress: 'En cours',
  waiting_customer: 'En attente de votre réponse',
  resolved: 'Résolu',
  closed: 'Fermé',
};

const CATEGORIES = [
  ['bug', 'Erreur / bug'],
  ['access', 'Connexion / accès'],
  ['sales', 'Caisse / ventes'],
  ['stock', 'Produits / stock'],
  ['data', 'Données / sauvegarde'],
  ['other', 'Autre'],
];
const CATEGORY_LABELS = Object.fromEntries(CATEGORIES);

function diagnostics() {
  let timeZone = '';
  try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* facultatif */ }
  const ua = navigator.userAgent || '';
  const browserMatch = ua.match(/(Edg|Chrome|Firefox|Version)\/([\d.]+)/i);
  const browserName = browserMatch
    ? ({ edg: 'Edge', chrome: 'Chrome', firefox: 'Firefox', version: 'Safari' }[browserMatch[1].toLowerCase()] || 'Navigateur')
    : 'Navigateur inconnu';
  const browserVersion = browserMatch?.[2] || '';
  const platform = /Android/i.test(ua) ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua) ? 'iOS'
      : /Windows/i.test(ua) ? 'Windows'
        : /Mac OS|Macintosh/i.test(ua) ? 'macOS'
          : /Linux/i.test(ua) ? 'Linux' : 'Inconnu';
  return {
    appVersion: '1.0.0',
    page: location.pathname,
    browser: `${browserName} ${browserVersion}`.trim(),
    platform,
    language: navigator.language || '',
    timeZone,
    online: navigator.onLine,
    serviceWorker: Boolean(navigator.serviceWorker?.controller),
  };
}

function statusClass(status) {
  if (status === 'resolved' || status === 'closed') return 'pill-success';
  if (status === 'waiting_customer') return 'pill-warning';
  return 'pill-info';
}

function ticketCard(ticket) {
  return `<button type="button" class="support-ticket-row" data-ticket="${esc(ticket.id)}">
    <span class="support-ticket-main">
      <strong>${esc(ticket.subject)}</strong>
      <span class="small muted">${esc(ticket.id)} · ${esc(CATEGORY_LABELS[ticket.category] || 'Autre')} · ${esc(fmtDate(ticket.updatedAt || ticket.createdAt))}</span>
    </span>
    <span class="pill ${statusClass(ticket.status)}">${esc(STATUS_LABELS[ticket.status] || 'En cours')}</span>
  </button>`;
}

async function showTicket(ticketId, onUpdated) {
  let ticket;
  try {
    ticket = (await api.get(`/api/support/tickets/${encodeURIComponent(ticketId)}`)).ticket;
  } catch (error) {
    toast(error.message || 'Impossible d’ouvrir le ticket.', { type: 'danger' });
    return;
  }
  const messages = (ticket.messages || []).map((message) => `
    <article class="support-message ${message.authorType === 'support' ? 'from-support' : ''}">
      <div class="row"><strong>${esc(message.authorName || 'Utilisateur')}</strong><span class="spacer"></span>
        <span class="small muted">${esc(fmtDate(message.createdAt))}</span></div>
      <p>${esc(message.body || '').replace(/\n/g, '<br>')}</p>
    </article>`).join('');
  const modal = openModal({
    title: ticket.subject,
    wide: true,
    body: `<div class="stack">
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <span class="pill ${statusClass(ticket.status)}">${esc(STATUS_LABELS[ticket.status] || 'En cours')}</span>
        <span class="small muted">${esc(ticket.id)} · ouvert le ${esc(fmtDate(ticket.createdAt))}</span>
      </div>
      <div class="support-thread">${messages || '<p class="muted">Aucun message.</p>'}</div>
      ${ticket.status === 'closed' ? '<div class="insight info">Ce ticket est fermé. Envoyez un nouveau signalement si le problème revient.</div>' : `
      <form id="support-reply-form" class="stack">
        <label class="field"><span>Votre réponse</span>
          <textarea class="input" name="message" rows="3" maxlength="1500" required placeholder="Ajoutez une précision ou répondez au support…"></textarea>
        </label>
        <div><button class="btn btn-primary" type="submit">${icon('check')} Envoyer la réponse</button></div>
      </form>`}
      <p class="small muted">N’ajoutez pas de PIN, mot de passe, clé API ou données personnelles.</p>
    </div>`,
    footer: '<button class="btn" data-close>Fermer</button>',
  });
  modal.overlay.querySelector('#support-reply-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await api.post(`/api/support/tickets/${encodeURIComponent(ticket.id)}/messages`, {
        message: new FormData(form).get('message'),
      });
      modal.close();
      toast('Votre réponse a été envoyée.', { type: 'success' });
      await onUpdated();
    } catch (error) {
      button.disabled = false;
      modal.setError(error.message || 'La réponse n’a pas pu être envoyée.');
    }
  });
}

export async function renderSupport(root) {
  root.innerHTML = `<div class="stack">
    <div class="card card-pad">
      <div class="row" style="gap:12px;align-items:flex-start">
        <div class="avatar" style="background:var(--brand-50,#ecfdf5);color:var(--brand-700,#047857)">${icon('phone')}</div>
        <div>
          <h2 style="margin:0 0 6px">Aide et support</h2>
          <p class="muted" style="margin:0">Signalez un problème et suivez la réponse de l’équipe GestiStock.</p>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>${icon('alert')} Signaler un problème</h3></div>
      <div class="card-pad">
        <form id="support-form" class="stack">
          <div class="form-grid">
            <label class="field"><span>Type de problème</span>
              <select class="select" name="category">${CATEGORIES.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
            </label>
            <label class="field"><span>Sujet</span>
              <input class="input" name="subject" maxlength="120" minlength="4" required placeholder="Ex. La vente ne s’enregistre pas" />
            </label>
          </div>
          <label class="field"><span>Que s’est-il passé ?</span>
            <textarea class="input" name="description" rows="5" maxlength="3000" minlength="10" required
              placeholder="Décrivez les étapes et le message affiché. Évitez les noms de clients et les informations sensibles."></textarea>
          </label>
          <label class="support-diagnostics-option">
            <input type="checkbox" name="includeDiagnostics" checked />
            <span><strong>Joindre les diagnostics techniques expurgés</strong>
              <small>Navigateur, version, écran, langue et connexion uniquement — aucun PIN, mot de passe, jeton ou donnée de vente.</small></span>
          </label>
          <div class="row" style="gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary" type="submit">${icon('check')} Envoyer le signalement</button>
            <span class="small muted">Les pièces jointes ne sont pas envoyées.</span>
          </div>
        </form>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3>${icon('file')} Mes signalements</h3>
        <div class="spacer"></div><button type="button" class="btn btn-sm" id="support-refresh">${icon('refresh')} Actualiser</button>
      </div>
      <div class="card-pad" id="support-ticket-list"><div class="center"><div class="spinner"></div></div></div>
    </div>
  </div>`;

  const list = root.querySelector('#support-ticket-list');
  const refresh = async () => {
    list.innerHTML = '<div class="center"><div class="spinner"></div></div>';
    try {
      const result = await api.get('/api/support/tickets');
      const tickets = result.tickets || [];
      list.innerHTML = tickets.length
        ? `<div class="support-ticket-list">${tickets.map(ticketCard).join('')}</div>`
        : '<div class="support-empty"><div class="empty-icon">📨</div><div>Aucun signalement pour le moment.</div></div>';
      list.querySelectorAll('[data-ticket]').forEach((button) => button.addEventListener('click', () => {
        showTicket(button.dataset.ticket, refresh);
      }));
    } catch (error) {
      list.innerHTML = `<div class="insight danger">${esc(error.message || 'Impossible de charger les signalements.')}</div>`;
    }
  };

  root.querySelector('#support-refresh').addEventListener('click', refresh);
  root.querySelector('#support-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const values = new FormData(form);
    button.disabled = true;
    try {
      const result = await api.post('/api/support/tickets', {
        category: values.get('category'),
        subject: values.get('subject'),
        description: values.get('description'),
        diagnostics: values.get('includeDiagnostics') ? diagnostics() : {},
      });
      form.reset();
      toast(`Signalement envoyé · ${result.ticket?.id || ''}`, { type: 'success', duration: 6000 });
      await refresh();
    } catch (error) {
      toast(error.message || 'Le signalement n’a pas pu être envoyé.', { type: 'danger', duration: 6000 });
    } finally {
      button.disabled = false;
    }
  });

  await refresh();
}
