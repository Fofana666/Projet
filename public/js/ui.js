import { api } from './api.js';

/* =================================================================
   Composants UI : icônes, formatage, toasts, modales, confirmations
   ================================================================= */

/* ----------------------------- Icônes ---------------------------- */
const P = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.4 11.2a2 2 0 0 0 2 1.6h7.9a2 2 0 0 0 2-1.5L21 8H6"/>',
  box: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
  bill: '<path d="M6 2h12a1 1 0 0 1 1 1v18l-3-2-2 2-2-2-2 2-2-2-2 2V3a1 1 0 0 1 1-1z"/><path d="M9 7h6M9 11h6M9 15h3"/>',
  users: '<circle cx="9" cy="8" r="3.4"/><path d="M2.5 21a6.5 6.5 0 0 1 13 0"/><path d="M17 11.5a3 3 0 1 0 0-6"/><path d="M18.5 21a5.5 5.5 0 0 0-3-4.9"/>',
  truck: '<rect x="1" y="6" width="13" height="10" rx="1.5"/><path d="M14 9h4l3 3v4h-7"/><circle cx="6" cy="18.5" r="1.6"/><circle cx="17.5" cy="18.5" r="1.6"/>',
  chart: '<path d="M3 20V10M9 20V4M15 20v-7M21 20V7"/>',
  bell: '<path d="M18 9a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6"/><path d="M13.7 20a2 2 0 0 1-3.4 0"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 8.9 19a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 4.5 15a1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>',
  print: '<path d="M6 9V2h12v7"/><rect x="2" y="9" width="20" height="8" rx="2"/><path d="M6 14h12v8H6z"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  wallet: '<path d="M20 7H4a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7H4"/><circle cx="17" cy="13" r="1.2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  barcode: '<path d="M3 5v14M7 5v14M11 5v10M15 5v14M19 5v14"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  home: '<path d="M3 10l9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  tag: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0l-8-8A2 2 0 0 1 2 11.2V4a2 2 0 0 1 2-2h7.2a2 2 0 0 1 1.4.6l8 8a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.3"/>',
  whatsapp: '<path d="M12 2a10 10 0 0 0-8.5 15.2L2 22l4.9-1.4A10 10 0 1 0 12 2z"/><path d="M8.5 7.8c-.3 0-.7.1-.9.5-.3.4-.9 1-.9 2 0 1 .7 2.1 1 2.4.3.4 1.6 2.4 3.9 3.4 1.9.8 2.3.7 2.7.6.5 0 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2 0-.1-.2-.2-.4-.3l-1.5-.7c-.2-.1-.4-.1-.5.1l-.7.8c-.1.2-.3.2-.5.1-.2-.1-.9-.3-1.6-1-.6-.5-1-1.2-1.1-1.4-.1-.2 0-.3.1-.4l.4-.5c.1-.2.2-.3.2-.5 0-.1 0-.2-.1-.3l-.6-1.5c-.2-.4-.4-.4-.5-.4z"/>',
  store: '<path d="M3 9l1.5-5h15L21 9"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/><path d="M3 9h18"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
  phoneDown: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12 18h.01"/>',
  desktop: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  eye: '<path d="M1.5 12S5 5.5 12 5.5 22.5 12 22.5 12 19 18.5 12 18.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3.2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L20 3l2 2-1.5 1.5L22 8l-2 2-1.5-1.5L17 10l1.5 1.5"/>',
  code: '<path d="m8 8-4 4 4 4m8-8 4 4-4 4m-3-11-2 14"/>',
  external: '<path d="M14 3h7v7m0-7L10 14"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
  credit: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M2 10h20"/><path d="M6 15h4"/>',
};

export function icon(name, cls = '') {
  const d = P[name] || P.box;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

/* --------------------------- Formatage --------------------------- */
export function currency() {
  try {
    return window.__gsCurrency || 'FCFA';
  } catch { return 'FCFA'; }
}

export function money(n) {
  const value = Math.round(Number(n) || 0);
  const s = value.toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
  return `${s} ${currency()}`;
}

export function moneyShort(n) {
  const v = Math.abs(Number(n) || 0);
  if (v >= 1000000) return `${(v / 1000000).toFixed(1).replace('.0', '')} M`;
  if (v >= 1000) return `${(v / 1000).toFixed(0)} k`;
  return String(Math.round(v));
}

export function num(n) {
  return Number(n || 0).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ');
}

export function fmtDate(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const opts = { day: '2-digit', month: 'short', year: 'numeric' };
  if (withTime) { opts.hour = '2-digit'; opts.minute = '2-digit'; }
  return d.toLocaleDateString('fr-FR', opts);
}

export function fmtTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(iso) {
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return '—';
  const diff = Math.round((Date.now() - d) / 1000);
  if (diff < 45) return 'à l’instant';
  if (diff < 3600) return `il y a ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.round(diff / 3600)} h`;
  if (diff < 172800) return 'hier';
  if (diff < 604800) return `il y a ${Math.round(diff / 86400)} j`;
  return fmtDate(iso, false);
}

export function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '').join('') || '?';
}

export function todayLabel() {
  return new Date().toLocaleDateString('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}

/* ----------------------------- Toasts ---------------------------- */
let toastSeq = 0;
export function toast(message, { type = 'success', title = '', duration = 4200 } = {}) {
  const root = document.getElementById('toasts');
  if (!root) return;
  const icons = { success: '✅', danger: '⛔', warning: '⚠️', info: 'ℹ️' };
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `
    <span class="t-ico">${icons[type] || 'ℹ️'}</span>
    <div style="flex:1;min-width:0">
      ${title ? `<div class="t-title">${esc(title)}</div>` : ''}
      <div class="t-msg">${esc(message)}</div>
    </div>`;
  root.appendChild(el);
  const id = ++toastSeq;
  el.dataset.id = String(id);
  const kill = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  };
  el.addEventListener('click', kill);
  setTimeout(kill, duration);
  // limite à 4 toasts visibles
  const all = root.querySelectorAll('.toast');
  if (all.length > 4) all[0].remove();
}

/* ----------------------------- Modales --------------------------- */
let modalStack = [];

export function openModal({ title, body, footer = '', wide = false, narrow = false, onClose = null, dismissible = true }) {
  const root = document.getElementById('modal-root');
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''} ${narrow ? 'narrow' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3>${esc(title)}</h3>
        <button class="close-x" data-close aria-label="Fermer">✕</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;
  root.appendChild(overlay);

  const close = () => {
    overlay.remove();
    modalStack = modalStack.filter((m) => m !== close);
    onClose?.();
  };
  overlay.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', (e) => {
    if (b.tagName === 'A' || b.tagName === 'BUTTON') e.preventDefault();
    close();
  }));
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && dismissible) close();
  });
  const instance = {
    overlay,
    close,
    get root() { return overlay.querySelector('.modal'); },
    get body() { return overlay.querySelector('.modal-body'); },
    setError(msg) {
      let box = overlay.querySelector('.modal-error');
      if (!box) {
        box = document.createElement('div');
        box.className = 'modal-error insight danger';
        box.style.marginBottom = '12px';
        overlay.querySelector('.modal-body').prepend(box);
      }
      box.textContent = msg;
    },
  };
  modalStack.push(close);
  const firstInput = overlay.querySelector('input, select, textarea');
  if (firstInput) setTimeout(() => firstInput.focus(), 80);
  return instance;
}

export function closeTopModal() {
  const last = modalStack[modalStack.length - 1];
  if (last) last();
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeTopModal();
});

/* --------------------------- Confirmation ------------------------ */
export function confirmDialog({
  title = 'Confirmer', message = '', confirmLabel = 'Confirmer',
  danger = false, requirePin = false, pinLabel = 'Code du propriétaire',
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const m = openModal({
      title,
      narrow: true,
      body: `
        <p class="soft" style="font-size:.92rem">${esc(message)}</p>
        ${requirePin ? `
          <div class="field" style="margin-top:16px">
            <label>${esc(pinLabel)}</label>
            <input class="input" type="password" inputmode="numeric" maxlength="8" data-pin placeholder="••••" />
          </div>` : ''}`,
      footer: `
        <button class="btn" data-cancel>Annuler</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(confirmLabel)}</button>`,
      onClose: () => { if (!settled) resolve(requirePin ? null : false); },
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => { settled = true; m.close(); resolve(false); });
    const submit = () => {
      settled = true;
      if (requirePin) {
        const pin = m.overlay.querySelector('[data-pin]')?.value || '';
        m.close();
        resolve(pin);
      } else {
        m.close();
        resolve(true);
      }
    };
    m.overlay.querySelector('[data-ok]').addEventListener('click', submit);
    const pinInput = m.overlay.querySelector('[data-pin]');
    if (pinInput) pinInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  });
}

/* --------------------------- Petits helpers ---------------------- */
export function emptyState(ico, title, desc = '') {
  return `<div class="empty"><span class="ico">${ico}</span>
    <div class="strong" style="color:var(--text-soft)">${esc(title)}</div>
    ${desc ? `<div class="small" style="margin-top:4px">${esc(desc)}</div>` : ''}</div>`;
}

/* Trois états, les mots du commerçant :
   Disponible → Alerté (sous le minimum) → Rupture. */
export function statePill(state, extra = '') {
  if (state === 'out') return `<span class="pill pill-danger">${extra}Rupture</span>`;
  if (state === 'low') return '<span class="pill pill-warning">⚠️ Sous le minimum</span>';
  return '<span class="pill pill-success">✓ Disponible</span>';
}

export function debounce(fn, ms = 220) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function downloadText(filename, text, mime = 'application/json') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function toCSV(rows) {
  return rows.map((r) => r.map((cell) => {
    const s = String(cell ?? '');
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(';')).join('\r\n');
}

/* ------------------------------------------------------------------ */
/*  Autorisation propriétaire                                          */
/*  Un employé ne corrige rien sans le code du propriétaire.           */
/* ------------------------------------------------------------------ */
const OWNER_ACTION_LABELS = {
  product_create: 'Créer un produit',
  product_update: 'Modifier un produit',
  product_delete: 'Supprimer un produit',
  stock_adjust: 'Corriger une quantité en stock',
  sale_cancel: 'Annuler une vente',
  expense_large: 'Enregistrer une grosse dépense',
};

/**
 * Demande le code PIN du propriétaire et le renvoie (ou null si annulé).
 * Le code n'est jamais enregistré sur l'appareil.
 */
export function askOwnerPin(reason = 'Cette correction est réservée au propriétaire du magasin.') {
  return new Promise((resolve) => {
    let settled = false;
    const m = openModal({
      title: 'Code du propriétaire',
      narrow: true,
      body: `
        <div class="insight warning"><span class="ii">🔒</span><div>${esc(reason)}</div></div>
        <div class="field" style="margin-top:14px">
          <label>Code confidentiel du propriétaire</label>
          <input class="input" type="password" inputmode="numeric" maxlength="8"
            autocomplete="off" data-owner-pin placeholder="••••" />
          <div class="hint">L’opération sera enregistrée dans le journal à votre nom.</div>
        </div>
        <label class="row" style="gap:9px;margin-top:10px;cursor:pointer;align-items:flex-start">
          <input type="checkbox" data-unlock style="width:20px;height:20px;margin-top:2px;accent-color:var(--brand-600)" />
          <span class="small">Rester déverrouillé quelques minutes (plusieurs corrections d'affilée)</span>
        </label>
        <div data-pin-error></div>`,
      footer: `<button class="btn" data-cancel>Annuler</button>
        <button class="btn btn-primary" data-ok>Autoriser</button>`,
      onClose: () => { if (!settled) resolve(null); },
    });
    const input = m.overlay.querySelector('[data-owner-pin]');
    input.focus();
    const submit = () => {
      const pin = input.value.trim();
      if (!pin) { input.focus(); return; }
      const unlock = !!m.overlay.querySelector('[data-unlock]')?.checked;
      settled = true;
      m.close();
      resolve(unlock ? { pin, unlock } : pin);
    };
    m.overlay.querySelector('[data-ok]').addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => { settled = true; m.close(); resolve(null); });
  });
}

/**
 * Enveloppe une requête sensible : si le serveur répond « code propriétaire
 * requis », on demande le code à l'écran puis on relance une seule fois.
 * @param {(pin?:string)=>Promise<any>} action
 * @param {{action?:string, reason?:string}} opts
 */
export async function withOwnerPin(action, { action: actionKey = '', reason } = {}) {
  let pin;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await action(pin);
    } catch (err) {
      const needsPin = err?.data?.needsOwnerPin || err?.needsOwnerPin
        || (/code du propriétaire/i.test(err?.message || '') && err?.status === 403);
      if (!needsPin) throw err;
      // Mauvais code : on redemande tout de suite, sans perdre la saisie du formulaire.
      const label = err?.data?.actionLabel || OWNER_ACTION_LABELS[actionKey] || '';
      const wrong = pin ? 'Code refusé. Réessayez avec le bon code du propriétaire.' : '';
      const answer = await askOwnerPin(reason || (label
        ? `${wrong} « ${label} » est réservé au propriétaire. Demandez-lui son code pour valider cette correction.`
        : `${wrong} Cette correction est réservée au propriétaire du magasin.`));
      pin = answer && typeof answer === 'object' ? answer.pin : answer;
      // déverrouillage temporaire demandé : il ouvre plusieurs corrections d'affilée
      if (answer && typeof answer === 'object' && answer.unlock) {
        try {
          await api.post('/api/security/unlock', { pin });
          toast('Déverrouillé pour quelques minutes', { type: 'success' });
        } catch (e) { toast(e.message, { type: 'danger' }); }
      }
      if (!pin) {
        const cancel = new Error('Opération annulée : le code du propriétaire est nécessaire.');
        cancel.cancelled = true;
        throw cancel;
      }
    }
  }
  throw new Error('Code du propriétaire incorrect (trop de tentatives).');
}
