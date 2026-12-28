import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, downloadText, toCSV,
} from '../ui.js';

/* ==================================================================
   Comptabilité & factures (SYSCOHADA simplifiée)
   - Journaux équilibrés, balance, résultat
   - Factures numérotées sans trou avec mentions IFU / RCCM / TVA
   - Multi-devises (devise principale + devise secondaire au taux du jour)
   ================================================================== */

export async function renderAccounting(root, ctx) {
  let tab = 'balance';
  let balance = null;
  let entries = null;
  let invoices = null;
  let currency = null;
  let year = new Date().getFullYear();
  const invoiceUrl = (id) => `/facture/${encodeURIComponent(id)}?token=${encodeURIComponent(state.token || '')}${state.store ? `&store=${encodeURIComponent(state.store)}` : ''}`;

  root.innerHTML = '<div class="center"><div class="spinner"></div></div>';

  async function load() {
    try {
      [balance, entries, invoices, currency] = await Promise.all([
        api.get(`/api/accounting/balance?year=${year}`),
        api.get(`/api/accounting/entries?year=${year}&limit=120`),
        api.get('/api/invoices'),
        api.get('/api/currency'),
      ]);
      paint();
    } catch (err) {
      root.innerHTML = `<div class="card card-pad"><div class="insight danger">${esc(err.message)}</div></div>`;
    }
  }

  function paint() {
    const b = balance;
    const co = invoices.company;
    root.innerHTML = `
      <div class="stack">
        <div class="card card-pad" style="padding:12px 16px">
          <div class="row" style="gap:9px;flex-wrap:wrap">
            <div class="segmented">
              ${[['balance', 'Balance & résultat'], ['entries', 'Écritures'], ['invoices', 'Factures'], ['devises', 'Devises']]
    .map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'active' : ''}">${l}</button>`).join('')}
            </div>
            <div class="spacer"></div>
            <span class="pill ${b.equilibre ? 'pill-success' : 'pill-danger'}">
              ${b.equilibre ? 'Écritures équilibrées' : 'Déséquilibre détecté'}</span>
            <button class="btn btn-sm" id="ac-settings">${icon('settings')} Mentions légales</button>
          </div>
        </div>

        ${tab === 'balance' ? `
          <div class="stats-grid">
            <div class="stat"><div class="stat-accent" style="background:var(--brand-500)"></div>
              <div class="stat-icon">📈</div><div class="stat-label">Produits (classes 7)</div>
              <div class="stat-value">${money(b.produits)}</div><div class="stat-hint">ventes de l'exercice ${year}</div></div>
            <div class="stat"><div class="stat-icon">📉</div><div class="stat-label">Charges (classe 6)</div>
              <div class="stat-value">${money(b.charges)}</div><div class="stat-hint">achats, loyers, salaires…</div></div>
            <div class="stat"><div class="stat-icon">🏦</div><div class="stat-label">Résultat</div>
              <div class="stat-value" style="color:${b.resultat >= 0 ? 'var(--brand-600)' : 'var(--red-500)'}">${money(b.resultat)}</div>
              <div class="stat-hint">produits − charges</div></div>
            <div class="stat"><div class="stat-icon">⚖️</div><div class="stat-label">Contrôle</div>
              <div class="stat-value sm">${money(b.totalDebit)}</div><div class="stat-hint">total débit = total crédit</div></div>
          </div>
          <div class="card">
            <div class="card-head"><h3>${icon('chart')} Balance générale ${year}</h3>
              <div class="spacer"></div>
              <button class="btn btn-sm" id="ac-csv">${icon('download')} Exporter</button></div>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Compte</th><th>Intitulé</th><th class="r">Débit</th><th class="r">Crédit</th><th class="r">Solde</th></tr></thead>
                <tbody>
                  ${b.lines.length ? b.lines.map((l) => `
                    <tr><td><strong>${esc(l.account)}</strong></td><td>${esc(l.label)}</td>
                      <td class="r">${l.debit ? money(l.debit) : '—'}</td>
                      <td class="r">${l.credit ? money(l.credit) : '—'}</td>
                      <td class="r"><strong>${money(Math.abs(l.solde))} ${l.solde >= 0 ? 'D' : 'C'}</strong></td></tr>`).join('')
    : `<tr><td colspan="5">${emptyState('chart', 'Aucune écriture', 'Les ventes, achats et dépenses créent automatiquement les écritures.')}</td></tr>`}
                </tbody>
                <tfoot><tr><th colspan="2">Totaux</th>
                  <th class="r">${money(b.totalDebit)}</th><th class="r">${money(b.totalCredit)}</th><th></th></tr></tfoot>
              </table>
            </div>
          </div>
          <div class="insight info"><span class="ii">🧮</span><div>
            <strong>Comment lire cette page ?</strong> Chaque vente, achat et dépense génère une écriture
            équilibrée (débit = crédit). Le <strong>résultat</strong> est ce que l'entreprise gagne réellement
            sur l'exercice. Le comptable peut repartir de l'export CSV.
          </div></div>` : ''}

        ${tab === 'entries' ? `
          <div class="card">
            <div class="card-head"><h3>${icon('bill')} Journal des écritures</h3>
              <div class="spacer"></div><span class="small muted">${num(entries.total)} pièce(s)</span></div>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Date</th><th>Journal</th><th>Libellé</th><th>Comptes</th><th class="r">Montant</th></tr></thead>
                <tbody>
                  ${entries.entries.length ? entries.entries.map((e) => `
                    <tr>
                      <td class="small">${fmtDate(e.date, false)}</td>
                      <td><span class="pill">${esc(e.journal)}</span></td>
                      <td>${esc(e.label)}<div class="muted small">${esc(e.user || '')}</div></td>
                      <td class="small">${e.lines.map((l) => `${esc(l.account)}${l.debit ? ` D${num(l.debit)}` : ` C${num(l.credit)}`}`).join(' · ')}</td>
                      <td class="r">${money(e.totalDebit)}</td>
                    </tr>`).join('') : `<tr><td colspan="5">${emptyState('bill', 'Aucune écriture')}</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>` : ''}

        ${tab === 'invoices' ? `
          <div class="card card-pad">
            <div class="row" style="gap:10px;flex-wrap:wrap">
              <div>
                <div class="stat-label">Prochaine facture</div>
                <div class="stat-value sm">${esc(invoices.nextNumber)}</div>
              </div>
              <div>
                <div class="stat-label">TVA</div>
                <div class="stat-value sm">${co.vatEnabled ? `${co.vatRate || 18}% — Côte d’Ivoire (${co.vatMode === 'inclus' ? 'TTC' : 'HT + TVA'})` : 'désactivée'}</div>
              </div>
              <div>
                <div class="stat-label">Mentions</div>
                <div class="small muted">IFU : ${esc(co.taxId || 'non renseigné')}<br/>RCCM : ${esc(co.rccm || 'non renseigné')}</div>
              </div>
              <div class="spacer"></div>
              <button class="btn btn-primary btn-sm" id="inv-new">${icon('plus')} Nouvelle facture</button>
            </div>
          </div>
          <div class="card">
            <div class="card-head"><h3>${icon('file')} Factures émises</h3></div>
            <div class="table-wrap">
              <table class="table">
                <thead><tr><th>Numéro</th><th>Client</th><th>Date</th><th class="r">HT</th><th class="r">TVA</th><th class="r">Total</th><th>Statut</th><th></th></tr></thead>
                <tbody>
                  ${invoices.invoices.length ? invoices.invoices.map((i) => `
                    <tr>
                      <td><strong>${esc(i.number)}</strong></td>
                      <td>${esc(i.clientName)}</td>
                      <td class="small">${fmtDate(i.createdAt, false)}</td>
                      <td class="r">${money(i.subtotal)}</td>
                      <td class="r">${money(i.vat)}</td>
                      <td class="r"><strong>${money(i.total)}</strong></td>
                      <td><span class="pill ${i.status === 'annulée' ? 'pill-danger' : 'pill-success'}">${esc(i.status)}</span></td>
                      <td class="r"><a class="btn btn-sm" target="_blank" rel="noopener" href="${invoiceUrl(i.id)}" title="Imprimer la facture">${icon('print')}</a></td>
                    </tr>`).join('') : `<tr><td colspan="8">${emptyState('file', 'Aucune facture',
    'Créez une facture depuis une vente ou pour un service. La numérotation est continue : aucun trou, même en cas d\'annulation.')}</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>` : ''}

        ${tab === 'devises' ? `
          <div class="card card-pad">
            <h3 style="margin:0 0 10px;font-size:.95rem">${icon('wallet')} Devise principale</h3>
            <div class="row" style="gap:12px;flex-wrap:wrap">
              <div><div class="stat-label">Monnaie de la boutique</div>
                <div class="stat-value sm">${esc(currency.main)}</div></div>
              <div><div class="stat-label">Devise secondaire</div>
                <div class="stat-value sm">${currency.enabled ? esc(currency.secondary) : 'désactivée'}</div></div>
              ${currency.enabled ? `<div><div class="stat-label">Taux</div>
                <div class="stat-value sm">1 ${esc(currency.main)} = ${currency.rate} ${esc(currency.secondary)}</div></div>` : ''}
            </div>
            <div class="hint" style="margin-top:10px">Les montants sont toujours stockés en
              <strong>${esc(currency.main)}</strong> (comptabilité fiable). La deuxième devise est
              affichée à titre indicatif : ticket, boutique en ligne, devis.</div>
            <button class="btn btn-sm" id="cur-edit" style="margin-top:12px">${icon('edit')} Modifier</button>
          </div>
          <div class="insight info"><span class="ii">💱</span><div>
            <strong>Exemple courant :</strong> boutique à Abidjan facturée en FCFA mais clients qui paient
            en euros ou en dollars ? Activez la devise secondaire avec le taux du jour : la caisse reste
            tenue en FCFA, mais le client voit l'équivalent.</div></div>` : ''}
      </div>`;

    root.querySelectorAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      tab = btn.dataset.tab;
      paint();
    }));
    root.querySelector('#ac-settings')?.addEventListener('click', legalSettings);
    root.querySelector('#ac-csv')?.addEventListener('click', () => {
      const rows = [['Compte', 'Intitulé', 'Débit', 'Crédit', 'Solde']];
      for (const l of b.lines) rows.push([l.account, l.label, Math.round(l.debit), Math.round(l.credit), Math.round(l.solde)]);
      rows.push([], ['Totaux', '', Math.round(b.totalDebit), Math.round(b.totalCredit), ''], [],
        ['Produits', Math.round(b.produits)], ['Charges', Math.round(b.charges)], ['Résultat', Math.round(b.resultat)]);
      downloadText(`balance-${year}.csv`, toCSV(rows), 'text/csv');
      toast('Export prêt pour votre comptable', { type: 'success' });
    });
    root.querySelector('#inv-new')?.addEventListener('click', newInvoice);
    root.querySelector('#cur-edit')?.addEventListener('click', currencyEdit);
  }

  function legalSettings() {
    const c = invoices.company;
    const m = openModal({
      title: 'Mentions légales des factures',
      body: `
        <div class="grid-2">
          <div class="field"><label>Numéro IFU / NIF</label>
            <input class="input" id="lg-tax" value="${esc(c.taxId || '')}" placeholder="Ex : CI-1234567 X" /></div>
          <div class="field"><label>RCCM</label>
            <input class="input" id="lg-rccm" value="${esc(c.rccm || '')}" placeholder="Ex : CI-ABJ-2020-B-123" /></div>
        </div>
        <div class="grid-2">
          <div class="field"><label>Numéro de TVA</label>
            <input class="input" id="lg-vatnum" value="${esc(c.vatNumber || '')}" /></div>
          <div class="field"><label>Préfixe des factures</label>
            <input class="input" id="lg-prefix" value="${esc(state.settings.invoicePrefix || 'FA')}" maxlength="6" /></div>
        </div>
        <label class="row" style="gap:9px;align-items:center;margin-top:8px">
          <input type="checkbox" id="lg-vat" ${c.vatEnabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand-600)" />
          <span>Appliquer la TVA sur les factures — Côte d’Ivoire (18 % par défaut)</span></label>
        <div class="grid-2" style="margin-top:10px">
          <div class="field"><label>Taux de TVA (%)</label>
            <input class="input" id="lg-rate" type="number" min="0" max="30" step="0.5" value="${c.vatRate || 18}" /></div>
          <div class="field"><label>Prix affichés</label>
            <select class="input" id="lg-mode">
              <option value="exclu" ${c.vatMode === 'exclu' ? 'selected' : ''}>Hors taxes (TVA ajoutée)</option>
              <option value="inclus" ${c.vatMode === 'inclus' ? 'selected' : ''}>TTC (TVA incluse)</option>
            </select></div>
        </div>
        <div class="hint">En Côte d’Ivoire, le taux standard de TVA est de 18 %. La facture imprimée affiche le montant HT,
          la TVA (18 %) et le total TTC, avec les mentions IFU, RCCM et numéro de TVA.</div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        await api.put('/api/accounting/settings', {
          companyTaxId: m.overlay.querySelector('#lg-tax').value,
          companyRccm: m.overlay.querySelector('#lg-rccm').value,
          vatNumber: m.overlay.querySelector('#lg-vatnum').value,
          invoicePrefix: m.overlay.querySelector('#lg-prefix').value,
          vatEnabled: m.overlay.querySelector('#lg-vat').checked,
          vatRate: Number(m.overlay.querySelector('#lg-rate').value || 18),
          vatMode: m.overlay.querySelector('#lg-mode').value,
          invoicesEnabled: true,
        });
        m.close();
        toast('Mentions enregistrées', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  async function newInvoice() {
    let sales = [];
    try { sales = await api.get('/api/sales?limit=20'); } catch { sales = []; }
    const m = openModal({
      title: 'Nouvelle facture',
      body: `
        <div class="field"><label>Facturer une vente existante</label>
          <select class="input" id="inv-sale">
            <option value="">— Facture libre (service, travaux…) —</option>
            ${sales.map((s) => `<option value="${esc(s.id)}">${esc(s.number)} · ${money(s.total)} · ${esc(s.clientName || 'Client comptant')}</option>`).join('')}
          </select></div>
        <div id="inv-free">
          <div class="grid-2">
            <div class="field"><label>Client</label><input class="input" id="inv-client" placeholder="Nom du client" /></div>
            <div class="field"><label>Adresse (facultatif)</label><input class="input" id="inv-addr" /></div>
          </div>
          <div class="grid-2">
            <div class="field"><label>Désignation</label><input class="input" id="inv-item" placeholder="Ex : prestation de livraison" /></div>
            <div class="field"><label>Montant</label><input class="input" id="inv-amount" type="number" min="0" step="100" /></div>
          </div>
        </div>
        <div class="field"><label>Note (facultatif)</label><input class="input" id="inv-note" /></div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Émettre la facture</button>',
    });
    const sel = m.overlay.querySelector('#inv-sale');
    const free = m.overlay.querySelector('#inv-free');
    sel.addEventListener('change', () => { free.hidden = !!sel.value; });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      const body = { note: m.overlay.querySelector('#inv-note').value };
      if (sel.value) body.saleId = sel.value;
      else {
        body.clientName = m.overlay.querySelector('#inv-client').value;
        body.clientAddress = m.overlay.querySelector('#inv-addr').value;
        body.items = [{ name: m.overlay.querySelector('#inv-item').value || 'Prestation', qty: 1, price: Number(m.overlay.querySelector('#inv-amount').value || 0) }];
      }
      try {
        const res = await api.post('/api/invoices', body);
        m.close();
        toast(`Facture ${res.invoice.number} émise`, { type: 'success' });
        window.open(invoiceUrl(res.invoice.id), '_blank');
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  function currencyEdit() {
    const m = openModal({
      title: 'Devise secondaire',
      narrow: true,
      body: `
        <label class="row" style="gap:9px;align-items:center">
          <input type="checkbox" id="cu-on" ${currency.enabled ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand-600)" />
          <span>Afficher une deuxième devise</span></label>
        <div class="field" style="margin-top:12px"><label>Code (EUR, USD, GHS…)</label>
          <input class="input" id="cu-code" maxlength="6" value="${esc(currency.secondary || '')}" placeholder="EUR" /></div>
        <div class="field"><label>Taux : 1 ${esc(currency.main)} = ?</label>
          <input class="input" id="cu-rate" type="number" step="0.000001" min="0" value="${currency.rate || ''}" placeholder="0.0015" /></div>
        <div class="hint">Exemple : 1 FCFA = 0,0015 EUR. Mettez à jour le taux quand il bouge.</div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      try {
        await api.put('/api/currency', {
          enabled: m.overlay.querySelector('#cu-on').checked,
          secondary: m.overlay.querySelector('#cu-code').value,
          rate: Number(m.overlay.querySelector('#cu-rate').value || 0),
        });
        m.close();
        toast('Devise enregistrée', { type: 'success' });
        load();
      } catch (err) { toast(err.message, { type: 'danger' }); }
    });
  }

  await load();
  if (ctx?.setCleanup) ctx.setCleanup(() => {});
}
