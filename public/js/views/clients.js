import { api, state, loadClients } from '../api.js';
import {
  icon, money, num, esc, toast, openModal, confirmDialog, emptyState,
  fmtDate, debounce, initials, toCSV, downloadText,
} from '../ui.js';

export async function renderClients(root, ctx) {
  let clients = [];
  let search = '';

  root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;

  try {
    clients = await loadClients();
  } catch (err) {
    root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    return;
  }

  function paint() {
    const totalDebt = clients.reduce((s, c) => s + Number(c.debt || 0), 0);
    const debtors = clients.filter((c) => c.debt > 0);

    root.innerHTML = `
      <div class="stack">
        <div class="stats-grid">
          <div class="stat">
            <div class="stat-icon">📝</div>
            <div class="stat-label">Total des crédits</div>
            <div class="stat-value" style="color:${totalDebt ? 'var(--amber-600)' : 'inherit'}">${money(totalDebt)}</div>
            <div class="stat-hint">Argent à recouvrer</div>
          </div>
          <div class="stat">
            <div class="stat-icon">👥</div>
            <div class="stat-label">Clients enregistrés</div>
            <div class="stat-value">${num(clients.length)}</div>
            <div class="stat-hint">${debtors.length} avec dette en cours</div>
          </div>
          <div class="stat">
            <div class="stat-icon">🏆</div>
            <div class="stat-label">Plus grosse dette</div>
            <div class="stat-value sm">${money(debtors[0]?.debt || 0)}</div>
            <div class="stat-hint">${esc(debtors[0]?.name || 'Aucune dette')}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head" style="flex-wrap:wrap;gap:9px">
            <div class="search-wrap" style="min-width:200px">
              ${icon('search')}
              <input class="input" id="c-search" placeholder="Rechercher un client…" value="${esc(search)}" />
            </div>
            <div class="spacer"></div>
            <button class="btn btn-sm" id="c-export">${icon('download')} Exporter</button>
            <button class="btn btn-primary btn-sm" id="c-add">${icon('plus')} Nouveau client</button>
          </div>
          <div id="c-list"></div>
        </div>
      </div>`;

    root.querySelector('#c-add').addEventListener('click', openClientForm);
    root.querySelector('#c-search').addEventListener('input', debounce((e) => {
      search = e.target.value;
      renderList();
    }, 180));
    root.querySelector('#c-export').addEventListener('click', () => {
      const rows = [['Client', 'Téléphone', 'Dette', 'Ventes ouvertes', 'Note']];
      for (const c of clients) rows.push([c.name, c.phone, c.debt || 0, c.openSales || 0, c.note || '']);
      downloadText(`clients-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${toCSV(rows)}`, 'text/csv;charset=utf-8');
      toast('Liste des clients exportée', { type: 'success' });
    });
    renderList();
  }

  function renderList() {
    const box = root.querySelector('#c-list');
    const q = search.trim().toLowerCase();
    let list = clients.slice();
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || (c.phone || '').includes(q));
    list.sort((a, b) => Number(b.debt || 0) - Number(a.debt || 0) || a.name.localeCompare(b.name, 'fr'));

    if (!list.length) {
      box.innerHTML = emptyState('👤', 'Aucun client', 'Créez un client pour enregistrer des ventes à crédit et suivre les dettes.');
      return;
    }

    box.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr>
            <th>Client</th><th class="hide-mobile">Téléphone</th>
            <th class="num">Dette</th><th class="hide-mobile">Ventes ouvertes</th>
            <th style="width:1%"></th>
          </tr></thead>
          <tbody>
            ${list.map((c) => `<tr data-cid="${esc(c.id)}">
              <td>
                <div class="row" style="gap:9px">
                  <div class="avatar" style="width:30px;height:30px;flex-basis:30px;font-size:.72rem">${esc(initials(c.name))}</div>
                  <div>
                    <div class="strong small">${esc(c.name)}</div>
                    ${c.note ? `<div class="muted" style="font-size:.71rem">${esc(c.note)}</div>` : ''}
                  </div>
                </div>
              </td>
              <td class="hide-mobile small soft">${c.phone ? esc(c.phone) : '<span class="muted">—</span>'}</td>
              <td class="num">
                ${Number(c.debt) > 0
    ? `<strong style="color:var(--amber-600)">${money(c.debt)}</strong>`
    : '<span class="pill pill-success">à jour</span>'}
              </td>
              <td class="hide-mobile num muted small">${num(c.openSales || 0)}</td>
              <td style="text-align:right;white-space:nowrap">
                ${Number(c.debt) > 0 ? `<button class="btn btn-soft btn-sm" data-act="pay">Régler</button>` : ''}
                <button class="btn btn-ghost btn-sm" data-act="detail" title="Détails">${icon('file')}</button>
                <button class="btn btn-ghost btn-sm" data-act="edit" title="Modifier">${icon('edit')}</button>
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;

    box.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const c = clients.find((x) => x.id === btn.closest('tr').dataset.cid);
        if (btn.dataset.act === 'pay') openPayment(c);
        if (btn.dataset.act === 'detail') openDetail(c);
        if (btn.dataset.act === 'edit') openClientForm(c);
      });
    });
  }

  function openClientForm(c = null) {
    const isEdit = !!c;
    const m = openModal({
      title: isEdit ? `Modifier ${c.name}` : 'Nouveau client',
      narrow: true,
      body: `
        <div class="field"><label>Nom complet *</label>
          <input class="input" id="cf-name" value="${esc(c?.name || '')}" placeholder="Ex : Mariam Koné" /></div>
        <div class="field"><label>Téléphone</label>
          <input class="input" id="cf-phone" value="${esc(c?.phone || '')}" placeholder="+225 …" /></div>
        <div class="field"><label>Note intérieure</label>
          <textarea class="textarea" id="cf-note" placeholder="Ex : voisine, paie en fin de mois…">${esc(c?.note || '')}</textarea></div>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="cf-save">${isEdit ? 'Enregistrer' : 'Créer'}</button>`,
    });
    m.overlay.querySelector('#cf-save').addEventListener('click', async () => {
      const name = m.overlay.querySelector('#cf-name').value.trim();
      if (!name) return m.setError('Le nom est obligatoire');
      const payload = {
        name,
        phone: m.overlay.querySelector('#cf-phone').value.trim(),
        note: m.overlay.querySelector('#cf-note').value.trim(),
      };
      try {
        if (isEdit) await api.put(`/api/clients/${c.id}`, payload);
        else await api.post('/api/clients', payload);
        m.close();
        clients = await loadClients();
        paint();
        toast(isEdit ? 'Client modifié' : 'Client créé', { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  async function openPayment(c) {
    let detail;
    try {
      const sales = await api.get(`/api/sales?clientId=${encodeURIComponent(c.id)}&limit=200`);
      detail = sales.filter((s) => !s.cancelled && Number(s.due) > 0);
    } catch { detail = []; }
    const m = openModal({
      title: `Règlement — ${c.name}`,
      body: `
        <div class="insight warning" style="margin-bottom:14px">
          <span class="ii">📝</span>
          <div>Dette totale : <strong>${money(c.debt)}</strong> sur ${num(detail.length)} vente(s).</div>
        </div>
        <div class="table-wrap" style="max-height:210px;overflow-y:auto;margin-bottom:14px">
          <table>
            <thead><tr><th>Reçu</th><th>Date</th><th class="num">Reste</th></tr></thead>
            <tbody>
              ${detail.map((s) => `<tr>
                <td class="small strong">${esc(s.number)}</td>
                <td class="small muted">${fmtDate(s.createdAt, false)}</td>
                <td class="num">${money(s.due)}</td>
              </tr>`).join('') || '<tr><td colspan="3" class="muted small">Aucune vente ouverte</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="field">
          <label>Montant reçu *</label>
          <input class="input" id="pay-amount" inputmode="numeric" placeholder="${c.debt}" />
          <span class="help">Le paiement est imputé aux ventes les plus anciennes.</span>
        </div>
        <div class="row" style="gap:6px">
          <button class="btn btn-sm" id="pay-half">Moitié</button>
          <button class="btn btn-sm" id="pay-all">Tout régler (${money(c.debt)})</button>
        </div>`,
      footer: `<button class="btn" data-close>Annuler</button>
        <button class="btn btn-primary" id="pay-save">Encaisser</button>`,
    });
    m.overlay.querySelector('#pay-half').addEventListener('click', () => {
      m.overlay.querySelector('#pay-amount').value = Math.round(Number(c.debt) / 2);
    });
    m.overlay.querySelector('#pay-all').addEventListener('click', () => {
      m.overlay.querySelector('#pay-amount').value = Math.round(Number(c.debt));
    });
    m.overlay.querySelector('#pay-save').addEventListener('click', async () => {
      const amount = Number(m.overlay.querySelector('#pay-amount').value);
      if (!(amount > 0)) return m.setError('Saisissez un montant valide');
      try {
        const res = await api.post(`/api/clients/${c.id}/pay`, { amount });
        m.close();
        clients = await loadClients();
        paint();
        toast(`${money(res.applied)} encaissé(s) — reste ${money(res.remaining)}`, { type: 'success' });
      } catch (err) { m.setError(err.message); }
    });
  }

  async function openDetail(c) {
    const m = openModal({
      title: `Fiche client — ${c.name}`,
      wide: true,
      body: `<div class="empty"><div class="spinner" style="margin:0 auto"></div></div>`,
    });
    try {
      const sales = await api.get(`/api/sales?clientId=${encodeURIComponent(c.id)}&limit=200`);
      const active = sales.filter((s) => !s.cancelled);
      const total = active.reduce((s, x) => s + Number(x.total || 0), 0);
      m.body.innerHTML = `
        <div class="row" style="gap:10px;margin-bottom:14px;flex-wrap:wrap">
          <span class="pill">📞 ${esc(c.phone || 'téléphone non renseigné')}</span>
          <span class="pill pill-info">${num(active.length)} achat(s)</span>
          <span class="pill pill-success">${money(total)} au total</span>
          ${c.debt > 0 ? `<span class="pill pill-warning">Dette ${money(c.debt)}</span>` : '<span class="pill pill-success">À jour</span>'}
        </div>
        ${c.note ? `<div class="insight info" style="margin-bottom:12px"><span class="ii">📄</span><div>${esc(c.note)}</div></div>` : ''}
        <div class="table-wrap" style="max-height:50vh;overflow-y:auto">
          <table>
            <thead><tr><th>Reçu</th><th>Date</th><th>Articles</th><th class="num">Total</th><th>Statut</th></tr></thead>
            <tbody>
              ${active.map((s) => `<tr>
                <td class="small strong">${esc(s.number)}</td>
                <td class="small muted">${fmtDate(s.createdAt, false)}</td>
                <td class="small soft">${esc(s.items.map((i) => `${i.qty}× ${i.name}`).join(', '))}</td>
                <td class="num strong">${money(s.total)}</td>
                <td>${Number(s.due) > 0 ? `<span class="pill pill-warning">Reste ${money(s.due)}</span>` : '<span class="pill pill-success">Payé</span>'}</td>
              </tr>`).join('') || '<tr><td colspan="5" class="muted small">Aucun achat enregistré</td></tr>'}
            </tbody>
          </table>
        </div>`;
    } catch (err) {
      m.body.innerHTML = `<div class="insight danger">${esc(err.message)}</div>`;
    }
  }

  paint();
}
