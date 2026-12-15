import { api, state } from '../api.js';
import {
  icon, esc, timeAgo, fmtDate, toast, emptyState, money, openModal,
} from '../ui.js';

const TYPES = {
  all: { label: 'Tout', ico: '🔔' },
  sale: { label: 'Ventes', ico: '🧾' },
  credit: { label: 'Crédits', ico: '📝' },
  stock: { label: 'Stock', ico: '⚠️' },
  money: { label: 'Dépenses', ico: '💸' },
  other: { label: 'Autres', ico: 'ℹ️' },
};

const TYPE_MAP = {
  sale: 'sale', large_sale: 'sale', cancel: 'sale',
  credit: 'credit', payment: 'credit',
  low_stock: 'stock', out_of_stock: 'stock', inventory: 'stock', purchase: 'stock', transfer: 'stock',
  expense: 'money',
  online_payment: 'sale', daily_summary: 'other', subscription: 'other',
  replenishment: 'stock', return: 'stock', expiry: 'stock',
  info: 'other', login: 'other',
};

const ICONS = {
  sale: '🧾', large_sale: '💰', credit: '📝', payment: '✅', low_stock: '⚠️',
  out_of_stock: '🚫', purchase: '📦', transfer: '🚚', expense: '💸', login: '🔐', cancel: '↩️',
  inventory: '📋', info: 'ℹ️',
  online_payment: '💳', replenishment: '🔄', return: '↩️', expiry: '⏳', daily_summary: '📊', subscription: '📅',
};

export async function renderNotifications(root, ctx) {
  let items = [];
  let unread = 0;
  let filter = 'all';
  let unreadOnly = false;
  const isOwner = state.user.role === 'owner';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  async function load() {
    try {
      const data = await api.get('/api/notifications?limit=200');
      items = data.items;
      unread = data.unread;
      state.unread = unread;
      ctx.refreshShell();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
      return;
    }
    paint();
  }

  function paint() {
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:13px 16px">
          <div class="row" style="gap:9px">
            <div class="row" style="gap:6px;overflow-x:auto;flex-wrap:nowrap;flex:1">
              ${Object.entries(TYPES).map(([key, t]) => `
                <button class="pill ${filter === key ? 'pill-success' : ''}" data-filter="${key}"
                  style="cursor:pointer;border:0;padding:6px 11px">${t.ico} ${t.label}</button>`).join('')}
            </div>
            <label class="checkbox" style="margin:0;white-space:nowrap">
              <input type="checkbox" id="unread-only" ${unreadOnly ? 'checked' : ''} /> Non lues
            </label>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>${icon('bell')} ${unread > 0 ? `${unread} notification(s) non lue(s)` : 'Toutes les notifications sont lues'}</h3>
            <div class="spacer"></div>
            ${unread > 0 ? `<button class="btn btn-sm" id="mark-all">${icon('check')} Tout marquer lu</button>` : ''}
            ${isOwner && items.length ? `<button class="btn btn-sm btn-ghost" id="clear-all" title="Effacer l'historique">${icon('trash')}</button>` : ''}
          </div>
          <div id="notif-list"></div>
        </div>

        ${isOwner ? `
        <div class="card card-pad">
          <h3 style="margin-bottom:10px;font-size:.95rem">${icon('bell')} Comment ça marche ?</h3>
          <div class="stack" style="gap:8px">
            <div class="insight info"><span class="ii">🔔</span><div><strong>En temps réel</strong> — gardez cette page ouverte (ou l'application sur votre téléphone) : chaque vente déclenche une alerte instantanée, sans recharger.</div></div>
            <div class="insight success"><span class="ii">⚙️</span><div><strong>Choisissez vos alertes</strong> dans Paramètres → Notifications : chaque vente, ventes à crédit, dépenses, ruptures de stock, grosses ventes au-delà d'un montant.</div></div>
            <div class="insight info"><span class="ii">💬</span><div><strong>Alertes sur votre téléphone</strong> — ouvrez une notification puis
              « Partager sur WhatsApp » pour l'envoyer au numéro du propriétaire renseigné à l'installation
              (ou activez l'envoi automatique dans Paramètres → Alertes WhatsApp / SMS).</div></div>
            <div class="insight warning"><span class="ii">📵</span><div><strong>Si vous fermez l'application</strong>, les notifications restent enregistrées ici : ouvrez cette page pour tout retrouver, horodaté et signé par le caissier.</div></div>
          </div>
        </div>` : ''}
      </div>`;

    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
      filter = b.dataset.filter;
      paint();
    }));
    root.querySelector('#unread-only').addEventListener('change', (e) => {
      unreadOnly = e.target.checked;
      paint();
    });
    root.querySelector('#mark-all')?.addEventListener('click', async () => {
      try {
        await api.post('/api/notifications/read', {});
        items = items.map((n) => ({ ...n, read: true }));
        unread = 0;
        state.unread = 0;
        ctx.refreshShell();
        paint();
        toast('Notifications marquées comme lues', { type: 'success' });
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
    root.querySelector('#clear-all')?.addEventListener('click', async () => {
      const { confirmDialog } = await import('../ui.js');
      const ok = await confirmDialog({
        title: 'Effacer toutes les notifications ?',
        message: 'L’historique des alertes sera supprimé. Les ventes restent intactes.',
        confirmLabel: 'Effacer', danger: true,
      });
      if (!ok) return;
      try {
        await api.del('/api/notifications');
        items = [];
        unread = 0;
        state.unread = 0;
        ctx.refreshShell();
        paint();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });

    renderList();
  }

  function renderList() {
    const box = root.querySelector('#notif-list');
    let list = items;
    if (filter !== 'all') list = list.filter((n) => TYPE_MAP[n.type] === filter);
    if (unreadOnly) list = list.filter((n) => !n.read);

    if (!list.length) {
      box.innerHTML = emptyState('🔔', 'Aucune notification', unreadOnly
        ? 'Tout est lu, rien à signaler.' : 'Les événements de votre commerce apparaîtront ici.');
      return;
    }

    box.innerHTML = list.map((n) => `
      <div class="notif-item ${n.read ? '' : 'unread'}" data-nid="${esc(n.id)}">
        <div class="notif-ico ${n.severity}">${ICONS[n.type] || 'ℹ️'}</div>
        <div class="notif-body">
          <div class="notif-title">${esc(n.title)}</div>
          <div class="notif-msg">${esc(n.message)}</div>
          <div class="notif-meta">
            ${n.alertStatus ? `<span class="pill ${n.alertStatus === 'sent' ? 'pill-success' : 'pill-info'}" style="font-size:.64rem">${n.alertStatus === 'sent' ? '📤 envoyée' : '📱 prête'}</span>` : ''}
            <span>${timeAgo(n.createdAt)}</span>
            <span>· ${fmtDate(n.createdAt)}</span>
            ${n.actor ? `<span>· ${esc(n.actor)}</span>` : ''}
            <span class="pill" style="font-size:.66rem;padding:1px 7px">${labelFor(n.type)}</span>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;align-items:center">
          ${!n.read ? '<span class="dot-live"></span>' : ''}
          ${['sale', 'large_sale', 'credit', 'low_stock', 'out_of_stock', 'cancel'].includes(n.type)
    ? `<button class="btn btn-ghost btn-sm" data-wa="${esc(n.id)}" title="Envoyer sur WhatsApp">💬</button>` : ''}
        </div>
      </div>`).join('');

    box.querySelectorAll('[data-wa]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const n = items.find((x) => x.id === b.dataset.wa);
      if (n) sendWhatsApp(n);
    }));

    box.querySelectorAll('[data-nid]').forEach((el) => {
      el.addEventListener('click', async () => {
        const n = items.find((x) => x.id === el.dataset.nid);
        if (!n) return;
        queuedText = '';
        try {
          const link = await api.get(`/api/notifications/${n.id}/link`);
          queuedText = link.whatsapp
            ? decodeURIComponent(new URL(link.whatsapp).searchParams.get('text') || '')
            : '';
        } catch { queuedText = ''; }
        if (!n.read) {
          try {
            await api.post('/api/notifications/read', { ids: [n.id] });
            n.read = true;
            unread = Math.max(0, unread - 1);
            state.unread = unread;
            ctx.refreshShell();
            el.classList.remove('unread');
            el.querySelector('.dot-live')?.remove();
          } catch { /* ignore */ }
        }
        openDetail(n);
      });
    });
  }

  function labelFor(type) {
    const key = TYPE_MAP[type];
    return TYPES[key]?.label || 'Info';
  }

  async function sendWhatsApp(n) {
    /* Cloud API branchée : envoi direct, sans quitter l'application */
    if (state.settings.waProvider === 'cloud' && n.alertStatus === 'sent') {
      toast('Cette alerte a déjà été envoyée sur WhatsApp', { type: 'info' });
      return;
    }
    try {
      const data = await api.get(`/api/notifications/${n.id}/link`);
      if (!data.hasPhone) {
        toast('Renseignez le numéro du propriétaire dans Paramètres → Alertes', { type: 'warning' });
        return;
      }
      if (state.settings.waProvider === 'cloud' && n.alertId) {
        await api.post(`/api/alerts/${n.alertId}/resend`);
        toast('Alerte renvoyée par l’API WhatsApp', { type: 'success' });
        return;
      }
      window.open(data.whatsapp, '_blank');
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  let queuedText = '';
  function openDetail(n) {
    const modal = openModal({
      title: n.title,
      body: `
        <div class="insight ${n.severity}" style="margin-bottom:14px">
          <span class="ii">${ICONS[n.type] || 'ℹ️'}</span>
          <div style="white-space:pre-line">${esc(n.message)}</div>
        </div>
        <div class="field">
          <label>Message prêt à envoyer (WhatsApp / SMS)</label>
          <textarea class="textarea mono" readonly rows="9" style="font-size:.76rem"
            >${esc(queuedText)}</textarea>
          <span class="help">Date, heure, article, quantité, prix unitaire et stock restant sont inclus.</span>
        </div>
        <table>
          <tbody>
            <tr><td class="muted small">Date</td><td class="small strong">${fmtDate(n.createdAt)}</td></tr>
            <tr><td class="muted small">Type</td><td class="small">${labelFor(n.type)}</td></tr>
            ${n.actor ? `<tr><td class="muted small">Par</td><td class="small strong">${esc(n.actor)}</td></tr>` : ''}
            ${n.meta?.total !== undefined ? `<tr><td class="muted small">Montant</td><td class="small strong">${money(n.meta.total)}</td></tr>` : ''}
            ${n.meta?.due !== undefined ? `<tr><td class="muted small">Reste dû</td><td class="small strong">${money(n.meta.due)}</td></tr>` : ''}
          </tbody>
        </table>`,
      footer: `<button class="btn" data-close>Fermer</button>
        <button class="btn btn-primary" id="wa-notif">💬 Partager sur WhatsApp</button>`,
    });
    modal.overlay.querySelector('#wa-notif')?.addEventListener('click', () => sendWhatsApp(n));
    return modal;
  }

  /* Nouvelles notifications en direct */
  window.__gsOnNotification = (notif) => {
    items.unshift(notif);
    unread += 1;
    state.unread = unread;
    ctx.refreshShell();
    if (root.querySelector('#notif-list')) {
      const active = root.querySelector('[data-filter].pill-success');
      paint();
      if (active) { /* filtre conservé */ }
    }
  };
  ctx.setCleanup(() => { window.__gsOnNotification = null; });

  await load();
}
