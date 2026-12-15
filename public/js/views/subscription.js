/* Abonnement GestiStock : offres mensuelle et annuelle, échéances,
   encaissement par les prestataires de paiement en ligne existants. */
import { api, state, loadSettings } from '../api.js';
import {
  icon, num, esc, toast, openModal, confirmDialog, money, fmtDate, downloadText, toCSV,
} from '../ui.js';

const STATUS = {
  free: { label: 'Application gratuite', tone: 'pill-info', ico: 'ℹ️' },
  trial: { label: 'Période d’essai', tone: 'pill-info', ico: '🎁' },
  active: { label: 'Abonnement actif', tone: 'pill-success', ico: '✅' },
  grace: { label: 'Paiement en retard', tone: 'pill-warning', ico: '⏳' },
  expired: { label: 'Abonnement requis', tone: 'pill-danger', ico: '⛔' },
  cancelled: { label: 'Abonnement résilié', tone: 'pill-danger', ico: '⛔' },
};

const PAY_STATUS = {
  pending: { label: 'En attente', tone: 'pill-warning' },
  paid: { label: 'Payée', tone: 'pill-success' },
  failed: { label: 'Échouée', tone: 'pill-danger' },
  expired: { label: 'Expirée', tone: 'pill' },
  refunded: { label: 'Remboursée', tone: 'pill-info' },
};

const moneyIn = (amount, currency) => `${Math.round(Number(amount) || 0).toLocaleString('fr-FR')} ${currency || state.settings.currency || 'FCFA'}`;

export async function renderSubscription(root, ctx) {
  const isOwner = state.user.role === 'owner';
  let data = null;
  let busy = false;

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      data = await api.get('/api/subscription');
      if (data.settings) {
        state.settings = {
          ...state.settings,
          subscriptionEnabled: data.settings.subscriptionEnabled,
          subscriptionGraceDays: data.settings.subscriptionGraceDays,
          subscriptionReminderDays: data.settings.subscriptionReminderDays,
          subscriptionMonthlyPrice: data.settings.subscriptionMonthlyPrice,
          subscriptionAnnualPrice: data.settings.subscriptionAnnualPrice,
        };
      }
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function statusOf() {
    const base = STATUS[data?.status] || STATUS.free;
    const label = data?.statusLabel || base.label;
    return { ...base, label };
  }

  function summaryHtml() {
    const s = data || {};
    if (!s.enabled) {
      return `<div class="insight info"><span class="ii">🆓</span><div>
        <strong>L’abonnement est désactivé.</strong> Toutes les fonctions de GestiStock sont utilisées gratuitement, sans échéance.
        ${isOwner ? 'Vous pouvez activer l’abonnement mensuel ou annuel dans Paramètres → Abonnement.' : ''}
      </div></div>`;
    }
    const st = statusOf();
    const grace = s.status === 'grace';
    const endDate = s.status === 'trial' ? s.trialEndsAt
      : grace ? s.graceEndsAt
        : s.status === 'active' ? s.paidUntil : null;
    const lines = [];
    if (s.status === 'trial') {
      lines.push(`Période d’essai accordée par le concepteur de GestiStock${s.trialLabel ? ` (${esc(s.trialLabel)})` : ''} : il reste <strong>${num(s.daysLeft)} jour(s)</strong> jusqu’au ${fmtDate(s.trialEndsAt, false)}.`);
    } else if (s.status === 'active') {
      lines.push(`Offre <strong>${esc(s.planName || s.planId || '')}</strong> active : prochaine échéance le <strong>${fmtDate(s.paidUntil, false)}</strong> (${num(s.daysLeft)} jour(s) restant(s)).`);
      if (s.cancelAtPeriodEnd) lines.push('Renouvellement désactivé : l’accès restera ouvert jusqu’à l’échéance, puis l’application sera bloquée.');
    } else if (grace) {
      lines.push(`L’abonnement a expiré le ${fmtDate(s.paidUntil, false)}. <strong>Délai de grâce : ${num(s.daysLeft)} jour(s)</strong> (jusqu’au ${fmtDate(s.graceEndsAt, false)}). Sans renouvellement, l’application sera bloquée.`);
    } else if (s.status === 'expired') {
      if (s.paidUntil) lines.push(`L’abonnement a expiré le ${fmtDate(s.paidUntil, false)} : l’application est bloquée pour tous les comptes (propriétaire compris).`);
      else if (s.trialEndsAt) lines.push(`La période d’essai accordée par le concepteur s’est terminée le ${fmtDate(s.trialEndsAt, false)} : l’application est bloquée pour tous les comptes (propriétaire compris).`);
      else lines.push('L’abonnement n’a pas encore été réglé : les menus de l’application sont fermés jusqu’au paiement.');
    } else if (s.status === 'cancelled') {
      lines.push(`L’abonnement est résilié depuis le ${fmtDate(s.cancelledAt || s.paidUntil, false)} : l’application est bloquée.`);
    }
    if (s.status === 'expired' && s.trialEndsAt && s.paidUntil) lines.push(`Dernière période d’essai accordée : fin le ${fmtDate(s.trialEndsAt, false)}.`);
    if (s.lastPaidAt) lines.push(`Dernier paiement : ${fmtDate(s.lastPaidAt, false)}${s.lastPaymentNumber ? ` (${esc(s.lastPaymentNumber)})` : ''}.`);
    if (endDate && ['trial', 'active', 'grace'].includes(s.status)) {
      lines.push(`Fin de la période en cours : ${fmtDate(endDate, false)}.`);
    }
    const tone = s.blocked ? 'danger' : grace ? 'warning' : (s.status === 'active' ? 'success' : 'info');
    return `<div class="insight ${tone}"><span class="ii">${st.ico}</span><div>
      <strong>${esc(st.label)}</strong>${s.planName && s.status === 'active' ? ` · ${esc(s.planName)}` : ''}
      <div class="small" style="margin-top:4px">${lines.join('<br/>')}</div>
      ${s.blocked ? (isOwner ? `<div style="margin-top:10px"><button class="btn btn-primary btn-sm" id="sub-go-pay">${s.paidUntil ? 'Renouveler l’abonnement' : 'Payer l’abonnement'}</button></div>`
        : '<div class="small" style="margin-top:6px">Seul le propriétaire peut régler l’abonnement.</div>') : ''}
    </div></div>`;
  }

  function planHtml(plan, featured) {
    const s = data || {};
    const disabled = busy || !isOwner || !s.enabled || (s.provider && s.provider.ready === false);
    const current = s.status === 'active' && s.planId === plan.id;
    const price = moneyIn(plan.price, plan.currency);
    return `<div class="plan-card ${featured ? 'featured' : ''} ${current ? 'current' : ''}" data-plan="${esc(plan.id)}">
      <div class="plan-head">
        <div>
          <div class="plan-name">${esc(plan.name)}</div>
          <div class="small muted">${esc(plan.description)}</div>
        </div>
        ${plan.savingsPercent > 0 ? `<span class="pill pill-success">-${num(plan.savingsPercent)} %</span>` : (current ? '<span class="pill pill-success">Offre actuelle</span>' : '')}
      </div>
      <div class="plan-price">${price}<span class="plan-period"> / ${esc(plan.periodLabel)}</span></div>
      ${plan.id === 'annual' ? `<div class="small muted">soit ${moneyIn(plan.perMonth, plan.currency)} par mois · ${esc(num(plan.days))} jours d’accès</div>`
    : `<div class="small muted">${esc(num(plan.days))} jours d’accès, sans engagement</div>`}
      <ul class="plan-features">${(plan.features || []).map((f) => `<li>${icon('check')} ${esc(f)}</li>`).join('')}</ul>
      <button class="btn ${featured ? 'btn-primary' : ''} btn-block" data-buy="${esc(plan.id)}" ${disabled ? 'disabled' : ''}>
        ${current ? 'Prolonger de ' + esc(plan.periodLabel) : (plan.id === 'annual' ? 'Choisir l’annuel' : 'Choisir le mensuel')}
      </button>
    </div>`;
  }

  function paymentsHtml() {
    const payments = data?.payments || [];
    const rows = payments.slice(0, 40);
    if (!rows.length) {
      return `<div class="empty"><span class="ico">🧾</span><div class="strong" style="color:var(--text-soft)">Aucun paiement d’abonnement</div>
        <div class="small" style="margin-top:4px">Choisissez une offre ci-dessus pour régler votre abonnement.</div></div>`;
    }
    return `<div class="table-wrap"><table>
      <thead><tr><th>Référence</th><th>Offre</th><th class="hide-mobile">Date</th><th class="num">Montant</th><th>État</th><th></th></tr></thead>
      <tbody>${rows.map((p) => {
    const st = PAY_STATUS[p.status] || { label: p.status, tone: 'pill' };
    return `<tr data-payment="${esc(p.id)}">
          <td><div class="strong small">${esc(p.number)}</div><div class="small muted">${esc(p.providerLabel || p.provider || '')}</div></td>
          <td class="small">${esc(p.planName || p.planId || '')}${p.periodDays ? `<div class="small muted">${num(p.periodDays)} jours</div>` : ''}</td>
          <td class="hide-mobile small muted">${fmtDate(p.createdAt)}</td>
          <td class="num strong">${moneyIn(p.total, p.currency)}</td>
          <td><span class="pill ${st.tone}">${esc(st.label)}</span>${p.status === 'paid' && p.subscriptionUntil ? `<div class="small muted">actif jusqu’au ${fmtDate(p.subscriptionUntil, false)}</div>` : ''}</td>
          <td style="text-align:right;white-space:nowrap">
            ${p.status === 'pending' ? `
              <button class="btn btn-ghost btn-sm" data-act="link" title="Copier le lien de paiement">🔗</button>
              <button class="btn btn-ghost btn-sm" data-act="verify" title="Vérifier le paiement">${icon('check')}</button>
              <button class="btn btn-ghost btn-sm" data-act="cancel" title="Annuler">✕</button>` : ''}
          </td>
        </tr>`;
  }).join('')}</tbody>
    </table></div>`;
  }

  /* Code d’essai : seul le concepteur de GestiStock peut accorder une
     période d’essai (durée libre par octroi). Le propriétaire saisit ici
     le code signé reçu ; l’application s’ouvre jusqu’au terme accordé. */
  function trialCardHtml() {
    if (!isOwner || !data?.enabled) return '';
    const grants = Array.isArray(data.trialGrants) ? data.trialGrants : [];
    const history = grants.length
      ? `<div class="small muted" style="margin-top:2px">Périodes d’essai accordées :<br/>${grants.slice(0, 5).map((g) => `· ${num(g.days)} jour(s) le ${fmtDate(g.grantedAt, false)}${g.label ? ` — ${esc(g.label)}` : ''} (fin ${fmtDate(g.endsAt, false)})`).join('<br/>')}</div>`
      : '';
    return `<div class="card" id="sub-trial-card">
      <div class="card-head"><h3>${icon('key')} Code d’essai</h3>
        <div class="spacer"></div><span class="pill">Concepteur</span></div>
      <div class="card-pad stack" style="gap:10px">
        <p class="soft small">Le concepteur de GestiStock peut accorder une période d’essai, d’une durée choisie à chaque fois. Si vous avez reçu un code d’essai, saisissez-le ici : l’accès s’ouvre immédiatement jusqu’au terme de la période accordée.</p>
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
          <div class="field" style="flex:1;min-width:220px;margin:0"><label>Code d’essai</label>
            <input class="input mono" id="sub-trial-code" maxlength="400" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="gse_…" /></div>
          <button class="btn btn-primary" id="sub-trial-redeem">Activer l’essai</button>
        </div>
        <span id="sub-trial-result" class="small" aria-live="polite"></span>
        ${history}
      </div>
    </div>`;
  }

  function settingsHtml() {
    if (!isOwner) return '';
    const s = data?.settings || {};
    if (data?.editable === false) {
      return `<div class="card" id="sub-settings-card">
        <div class="card-head"><h3>${icon('settings')} Réglages de l’abonnement</h3>
          <div class="spacer"></div><span class="pill">Éditeur</span></div>
        <div class="card-pad"><div class="insight info"><span class="ii">🔒</span><div>
          L’abonnement GestiStock est géré par l’éditeur : les offres, prix et délai de grâce sont définis par l’éditeur
          (<code>GESTISTOCK_BILLING_*</code>) et ne peuvent pas être modifiés depuis cette boutique.
          Les périodes d’essai sont accordées uniquement par le concepteur de l’application, sous forme de code à saisir ci-dessous.
          ${esc(data?.seller || 'GestiStock')} encaisse directement les paiements d’abonnement.
        </div></div></div>
      </div>`;
    }
    return `<div class="card" id="sub-settings-card">
      <div class="card-head"><h3>${icon('settings')} Réglages de l’abonnement</h3>
        <div class="spacer"></div><span class="pill">Propriétaire</span></div>
      <div class="card-pad">
        <div class="switch-row">
          <div><div class="lbl">Activer l’abonnement</div>
            <div class="desc">Activé : l’abonnement doit être réglé avant d’ouvrir les menus (propriétaire compris). Désactivé : application gratuite, sans échéance — réservé au mode local, l’éditeur peut l’imposer.</div></div>
          <label class="switch"><input type="checkbox" data-key="subscriptionEnabled" ${s.subscriptionEnabled ? 'checked' : ''} /><span class="track"></span></label>
        </div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>Prix de l’offre mensuelle (${esc(data?.currency || state.settings.currency || 'FCFA')})</label>
            <input class="input" id="sub-price-monthly" inputmode="numeric" value="${num(s.subscriptionMonthlyPrice ?? 5000).replace(/\s/g, '')}" /></div>
          <div class="field"><label>Prix de l’offre annuelle (${esc(data?.currency || state.settings.currency || 'FCFA')})</label>
            <input class="input" id="sub-price-annual" inputmode="numeric" value="${num(s.subscriptionAnnualPrice ?? 50000).replace(/\s/g, '')}" /></div>
          <div class="field"><label>Délai de grâce après l’échéance (jours)</label>
            <input class="input" id="sub-grace-days" inputmode="numeric" value="${Number(s.subscriptionGraceDays ?? 3)}" />
            <span class="help">Période pendant laquelle l’application reste ouverte après l’échéance, avant le blocage.</span></div>
          <div class="field"><label>Premier rappel avant l’échéance (jours)</label>
            <input class="input" id="sub-reminder-days" inputmode="numeric" value="${Number(s.subscriptionReminderDays ?? 7)}" />
            <span class="help">Des rappels sont aussi envoyés à 3 jours et 1 jour de l’échéance.</span></div>
        </div>
        <div class="insight info" style="margin-top:12px"><span class="ii">💳</span><div>
          Encaissement des abonnements par <strong>${esc(data?.provider?.label || data?.provider?.provider || '—')}</strong>${data?.provider?.ready ? '' : ' — aucune clé éditeur (<code>GESTISTOCK_BILLING_*</code>) : page de paiement de démonstration'}.
          Le renouvellement est manuel : une demande crée un lien de paiement sécurisé (ou la page de démonstration) et l’abonnement se prolonge dès la confirmation.
        </div></div>
        <div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap">
          <button class="btn btn-primary" id="sub-settings-save">${icon('check')} Enregistrer les réglages</button>
          <span id="sub-settings-result" class="small" aria-live="polite"></span>
        </div>
      </div>
    </div>`;
  }

  function paint() {
    const s = data || {};
    const plans = s.plans || [];
    const st = statusOf();
    const owner = isOwner;
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad">
          <div class="row" style="gap:12px;flex-wrap:wrap">
            <div style="flex:1;min-width:200px">
              <div class="small muted">Abonnement GestiStock</div>
              <div style="font-size:1.15rem;font-weight:750">${esc(st.label)}${s.enabled && s.planName && s.status === 'active' ? ` · ${esc(s.planName)}` : ''}</div>
              <div class="small muted">${s.enabled
    ? (s.status === 'trial' ? `Essai jusqu’au ${fmtDate(s.trialEndsAt, false)}` : s.status === 'active' ? `Actif jusqu’au ${fmtDate(s.paidUntil, false)}` : s.status === 'grace' ? `Grâce jusqu’au ${fmtDate(s.graceEndsAt, false)}` : 'Accès bloqué : paiement de l’abonnement requis')
    : 'Abonnement désactivé : application gratuite'}</div>
            </div>
            <span class="pill ${st.tone}" style="align-self:center">${st.ico} ${esc(st.label)}</span>
          </div>
        </div>

        ${summaryHtml()}

        ${s.enabled ? `
        <div class="plans-grid">
          ${plans.map((p) => planHtml(p, p.id === 'annual')).join('')}
        </div>
        ${!owner ? '<p class="small muted">Seul le propriétaire peut souscrire ou renouveler l’abonnement.</p>' : ''}
        ${owner && !s.blocked && s.status !== 'trial' ? `<div class="row" style="gap:8px;flex-wrap:wrap">
          ${s.cancelAtPeriodEnd
    ? `<button class="btn btn-sm" id="sub-resume">${icon('refresh')} Réactiver le renouvellement</button>`
    : `<button class="btn btn-sm btn-ghost" id="sub-cancel">Désactiver le renouvellement</button>`}
          <span class="small muted">${s.cancelAtPeriodEnd ? 'Le renouvellement est désactivé : l’accès s’arrêtera à l’échéance.' : 'Sans renouvellement, l’accès s’arrêtera à l’échéance.'}</span>
        </div>` : ''}
        ` : ''}

        ${owner ? `
        <div class="card">
          <div class="card-head"><h3>${icon('bill')} Paiements de l’abonnement</h3>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="sub-export" ${(s.payments || []).length ? '' : 'disabled'}>${icon('download')} CSV</button>
          </div>
          <div id="sub-payments">${paymentsHtml()}</div>
        </div>` : ''}

        ${trialCardHtml()}

        ${settingsHtml()}
      </div>`;

    bind();
  }

  function bind() {
    root.querySelector('#sub-go-pay')?.addEventListener('click', () => {
      root.querySelector('.plans-grid')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
    root.querySelectorAll('[data-buy]').forEach((btn) => btn.addEventListener('click', () => buy(btn.dataset.buy)));
    root.querySelector('#sub-cancel')?.addEventListener('click', cancelRenewal);
    root.querySelector('#sub-resume')?.addEventListener('click', resumeRenewal);
    root.querySelector('#sub-export')?.addEventListener('click', exportCsv);
    root.querySelectorAll('tr[data-payment]').forEach((tr) => {
      const payment = (data?.payments || []).find((p) => p.id === tr.dataset.payment);
      tr.querySelectorAll('[data-act]').forEach((btn) => btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        if (act === 'link') showLink(payment);
        else if (act === 'verify') verifyPayment(payment);
        else if (act === 'cancel') cancelPayment(payment);
      }));
    });
    root.querySelector('#sub-settings-save')?.addEventListener('click', saveSettings);
    root.querySelector('#sub-trial-redeem')?.addEventListener('click', redeemTrial);
    root.querySelector('#sub-trial-code')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') redeemTrial();
    });
  }

  async function redeemTrial() {
    const input = root.querySelector('#sub-trial-code');
    const result = root.querySelector('#sub-trial-result');
    const button = root.querySelector('#sub-trial-redeem');
    const code = String(input?.value || '').trim();
    if (!code) {
      if (result) result.textContent = 'Saisissez le code d’essai reçu du concepteur.';
      return;
    }
    if (button) button.disabled = true;
    try {
      const res = await api.post('/api/subscription/trial/redeem', { code });
      if (result) result.textContent = 'Période d’essai activée.';
      toast(`Période d’essai activée jusqu’au ${fmtDate(res.subscription?.trialEndsAt, false)}`, { type: 'success' });
      await load();
      if (typeof ctx.refreshShell === 'function') ctx.refreshShell();
    } catch (err) {
      if (result) result.textContent = err.message;
      toast(err.message, { type: 'danger' });
    } finally {
      const next = root.querySelector('#sub-trial-redeem');
      if (next) next.disabled = false;
    }
  }

  async function buy(planId) {
    if (busy) return;
    const plan = (data?.plans || []).find((p) => p.id === planId);
    if (!plan) return;
    const m = openModal({
      title: `Souscrire — ${plan.label}`,
      narrow: true,
      body: `
        <div class="insight info"><span class="ii">📅</span><div>
          <strong>${esc(plan.label)}</strong> · ${moneyIn(plan.price, plan.currency)} pour ${esc(num(plan.days))} jours.
          ${data?.status === 'active' ? 'La nouvelle période s’ajoute à votre échéance actuelle.' : 'L’accès est rouvert dès que le paiement est confirmé.'}
        </div></div>
        <div class="field" style="margin-top:12px"><label>Nom sur le reçu</label>
          <input class="input" id="sub-buy-name" value="${esc(state.user.name || '')}" /></div>
        <div class="field"><label>Téléphone (optionnel)</label>
          <input class="input" id="sub-buy-phone" value="${esc(state.settings.ownerPhone || '')}" placeholder="+225 …" /></div>
        <div class="field"><label>E-mail (optionnel, requis par certains prestataires)</label>
          <input class="input" id="sub-buy-email" type="email" placeholder="nom@exemple.com" /></div>
        <p class="small muted">Prestataire : <strong>${esc(data?.provider?.label || data?.provider?.provider || '—')}</strong>${data?.provider?.ready ? '' : ' (clés manquantes)'}.</p>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="sub-buy-go">Payer ${moneyIn(plan.price, plan.currency)}</button>`,
    });
    m.overlay.querySelector('#sub-buy-go').addEventListener('click', async () => {
      const go = m.overlay.querySelector('#sub-buy-go');
      go.disabled = true;
      busy = true;
      try {
        const res = await api.post('/api/subscription/checkout', {
          planId: plan.id,
          customerName: m.overlay.querySelector('#sub-buy-name').value.trim(),
          customerPhone: m.overlay.querySelector('#sub-buy-phone').value.trim(),
          customerEmail: m.overlay.querySelector('#sub-buy-email').value.trim(),
        });
        m.close();
        await load();
        const order = res.order || {};
        const url = res.publicUrl ? `${location.origin}${res.publicUrl}` : (res.checkoutUrl || '');
        const provider = order.provider || data?.provider?.provider || '';
        if (provider === 'demo' && res.publicUrl) {
          window.open(res.publicUrl, '_blank', 'noopener');
          toast('Page de paiement de démonstration ouverte : validez le paiement pour activer l’abonnement', { type: 'info', duration: 6500 });
          showLink(order, res.publicUrl);
        } else if (provider === 'demo') {
          toast('Démonstration : cliquez sur « Vérifier » dans la liste des paiements pour simuler la confirmation.', { type: 'info', duration: 6500 });
          showLink(order, res.publicUrl);
        } else {
          showLink(order, res.publicUrl, res.checkoutUrl);
          if (res.checkoutUrl) window.open(res.checkoutUrl, '_blank', 'noopener');
        }
      } catch (err) {
        m.setError(err.message);
        go.disabled = false;
      } finally {
        busy = false;
      }
    });
  }

  function showLink(order, publicUrl = '', checkoutUrl = '') {
    const url = publicUrl || order?.publicUrl || '';
    const absolute = url ? `${location.origin}${url}` : '';
    const checkout = checkoutUrl || order?.checkoutUrl || '';
    const m = openModal({
      title: `Paiement de l’abonnement — ${order?.number || ''}`,
      body: `
        <div class="insight info"><span class="ii">🔗</span><div>
          Terminez le paiement pour activer l’abonnement. Dès que le prestataire confirme, l’application se rouvre automatiquement
          (vous pouvez aussi cliquer sur « Vérifier le paiement » dans la liste).
        </div></div>
        <div class="field" style="margin-top:12px"><label>Lien de paiement</label>
          <input class="input" id="sub-link" readonly value="${esc(checkout || absolute)}" /></div>
        <p class="small muted">Montant : <strong>${moneyIn(order?.total, order?.currency)}</strong> · ${esc(order?.planName || '')}${order?.expiresAt ? ` · valable jusqu’à ${fmtDate(order.expiresAt)}` : ''}</p>`,
      footer: `<button class="btn" data-close>Fermer</button>
        ${checkout ? `<a class="btn" href="${esc(checkout)}" target="_blank" rel="noopener">Ouvrir le paiement</a>` : ''}
        ${absolute ? `<a class="btn" href="${esc(absolute)}" target="_blank" rel="noopener">Page de paiement</a>` : ''}
        <button class="btn btn-primary" id="sub-link-copy">Copier le lien</button>`,
    });
    m.overlay.querySelector('#sub-link-copy').addEventListener('click', async () => {
      const value = checkout || absolute;
      try { await navigator.clipboard.writeText(value); toast('Lien copié', { type: 'success' }); }
      catch { m.overlay.querySelector('#sub-link').select(); toast('Sélectionnez puis copiez le lien', { type: 'info' }); }
    });
  }

  async function verifyPayment(payment) {
    try {
      const res = await api.post(`/api/subscription/payments/${payment.id}/verify`, {});
      const status = res.order?.status;
      toast(status === 'paid' ? 'Paiement confirmé — abonnement activé' : `État : ${res.order?.statusLabel || status || 'en attente'}`,
        { type: status === 'paid' ? 'success' : 'info' });
      await load();
      if (status === 'paid' && typeof ctx.refreshShell === 'function') ctx.refreshShell();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function cancelPayment(payment) {
    const ok = await confirmDialog({
      title: `Annuler la demande ${payment.number} ?`,
      message: 'Le lien de paiement ne sera plus utilisable. Aucun montant n’est débité.',
      confirmLabel: 'Annuler la demande', danger: true,
    });
    if (!ok) return;
    try {
      await api.post(`/api/subscription/payments/${payment.id}/cancel`, {});
      toast('Demande annulée', { type: 'info' });
      await load();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function cancelRenewal() {
    const ok = await confirmDialog({
      title: 'Désactiver le renouvellement ?',
      message: 'L’abonnement reste actif jusqu’à son échéance, puis l’application sera bloquée jusqu’à un nouveau paiement.',
      confirmLabel: 'Désactiver', danger: true,
    });
    if (!ok) return;
    try {
      await api.post('/api/subscription/cancel', {});
      toast('Renouvellement désactivé', { type: 'info' });
      await load();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function resumeRenewal() {
    try {
      await api.post('/api/subscription/resume', {});
      toast('Renouvellement réactivé', { type: 'success' });
      await load();
    } catch (err) { toast(err.message, { type: 'danger' }); }
  }

  async function saveSettings() {
    const box = root.querySelector('#sub-settings-card');
    if (!box) return;
    const result = root.querySelector('#sub-settings-result');
    const payload = {
      subscriptionEnabled: box.querySelector('input[data-key="subscriptionEnabled"]')?.checked ?? false,
      subscriptionMonthlyPrice: Number(String(box.querySelector('#sub-price-monthly').value).replace(/[^\d.]/g, '')) || 0,
      subscriptionAnnualPrice: Number(String(box.querySelector('#sub-price-annual').value).replace(/[^\d.]/g, '')) || 0,
      subscriptionGraceDays: Number(box.querySelector('#sub-grace-days').value) || 0,
      subscriptionReminderDays: Number(box.querySelector('#sub-reminder-days').value) || 7,
    };
    try {
      await api.put('/api/settings', payload);
      await loadSettings().catch(() => {});
      if (result) result.textContent = 'Réglages enregistrés.';
      toast('Réglages de l’abonnement enregistrés', { type: 'success' });
      await load();
    } catch (err) {
      if (result) result.textContent = err.message;
      toast(err.message, { type: 'danger' });
    }
  }

  function exportCsv() {
    const rows = data?.payments || [];
    const csv = toCSV([
      ['Référence', 'Offre', 'Jours', 'Date', 'Montant', 'Devise', 'État', 'Prestataire', 'Payée le', 'Actif jusqu’au'],
      ...rows.map((p) => [p.number, p.planName, p.periodDays, p.createdAt, p.total, p.currency, p.statusLabel, p.providerLabel, p.paidAt || '', p.subscriptionUntil || '']),
    ]);
    downloadText(`abonnements-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
  }

  await load();
  /* Retour d’une page de paiement hébergée (?sub_return=<jeton>) : on vérifie
     tout de suite auprès du prestataire et l’abonnement se met à jour. */
  try {
    const ret = new URLSearchParams(location.search || '').get('sub_return');
    if (ret && isOwner && data?.payments?.some((p) => p.status === 'pending')) {
      await api.post(`/api/subscription/payments/${encodeURIComponent(ret)}/verify`, {}).catch(() => {});
      await load();
    }
  } catch { /* paramètre absent ou URL incomplète */ }
}
