import { api, state } from '../api.js';
import {
  icon, money, num, esc, toast, emptyState, openModal, fmtDate, downloadText, toCSV,
} from '../ui.js';
import { recognizeInvoiceImage } from '../invoice-ocr.js';

/* ==================================================================
   Comptabilité & factures (SYSCOHADA simplifiée)
   - Journaux équilibrés, balance, résultat
   - Factures numérotées sans trou avec mentions IFU / RCCM / TVA,
     toutes taxes comprises (TTC) par défaut en Côte d’Ivoire
   - Création manuelle ou par capture photo d'une facture (OCR français)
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
                <div class="stat-value sm">${co.vatEnabled ? `${co.vatRate || 18}% — Côte d’Ivoire (${co.vatMode === 'exclu' ? 'HT + taxes' : 'TTC'})${(co.additionalTaxes || []).length ? ` + ${(co.additionalTaxes || []).length} taxe(s)` : ''}` : 'désactivée'}</div>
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
                <thead><tr><th>Numéro</th><th>Client</th><th>Date</th><th class="r">HT</th><th class="r">Taxes</th><th class="r">Total TTC</th><th>Statut</th><th></th></tr></thead>
                <tbody>
                  ${invoices.invoices.length ? invoices.invoices.map((i) => `
                    <tr>
                      <td><strong>${esc(i.number)}</strong></td>
                      <td>${esc(i.clientName)}</td>
                      <td class="small">${fmtDate(i.createdAt, false)}</td>
                      <td class="r">${money(i.ht ?? (i.vatMode === 'inclus' ? i.total - (i.taxTotal ?? i.vat ?? 0) : i.subtotal))}</td>
                      <td class="r">${money(i.taxTotal ?? i.vat ?? 0)}</td>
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
    const taxRowHtml = (t = {}) => `
      <div class="row lg-tax-row" style="gap:6px">
        <input class="input lg-tax-name" placeholder="Nom de la taxe" value="${esc(t.name || '')}" style="flex:1" />
        <input class="input lg-tax-rate" type="number" min="0" max="30" step="0.5" placeholder="%" value="${esc(t.rate ?? '')}" style="width:90px" />
        <button type="button" class="btn btn-ghost btn-sm lg-tax-rm" title="Retirer cette taxe">✕</button>
      </div>`;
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
          <div class="field"><label>Présentation des prix</label>
            <select class="input" id="lg-mode">
              <option value="inclus" ${c.vatMode !== 'exclu' ? 'selected' : ''}>Toutes taxes comprises (TTC)</option>
              <option value="exclu" ${c.vatMode === 'exclu' ? 'selected' : ''}>Hors taxes (taxes ajoutées)</option>
            </select></div>
        </div>
        <div class="field" style="margin-top:12px"><label>Taxes additionnelles comprises dans le prix (facultatif)</label>
          <div id="lg-taxes" class="stack" style="gap:6px">
            ${(c.additionalTaxes || []).map((t) => taxRowHtml(t)).join('')}
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="lg-tax-add" style="align-self:flex-start;margin-top:6px">+ Ajouter une taxe</button>
          <span class="help">Nom + taux % de chaque taxe en plus de la TVA (par exemple une taxe locale). Elles sont détaillées sur la facture remise au client.</span>
        </div>
        <div class="hint">En Côte d’Ivoire, le taux standard de TVA est de 18 %. La facture client est présentée
          toutes taxes comprises (TTC) par défaut : prix TTC, détail de la TVA et des autres taxes, total HT,
          avec les mentions IFU, RCCM et numéro de TVA.</div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Enregistrer</button>',
    });
    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    const taxesBox = m.overlay.querySelector('#lg-taxes');
    taxesBox?.addEventListener('click', (e) => {
      const btn = e.target.closest('.lg-tax-rm');
      if (btn) btn.closest('.lg-tax-row')?.remove();
    });
    m.overlay.querySelector('#lg-tax-add')?.addEventListener('click', () => {
      const rows = taxesBox.querySelectorAll('.lg-tax-row');
      if (rows.length >= 5) return toast('5 taxes additionnelles maximum', { type: 'danger' });
      taxesBox.insertAdjacentHTML('beforeend', taxRowHtml());
      taxesBox.querySelector('.lg-tax-row:last-child .lg-tax-name')?.focus();
    });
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
          additionalTaxes: [...m.overlay.querySelectorAll('.lg-tax-row')]
            .map((row) => ({
              name: row.querySelector('.lg-tax-name').value.trim(),
              rate: Number(row.querySelector('.lg-tax-rate').value || 0),
            }))
            .filter((t) => t.name && t.rate > 0),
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
    const co = invoices.company || {};
    const defaultTaxMode = co.vatMode === 'exclu' ? 'exclu' : 'inclus';
    let mode = 'manual';
    let captureFile = null;
    let captureUrl = '';
    let captureData = null;
    let captureItems = [];
    let captureBusy = false;

    const m = openModal({
      title: 'Nouvelle facture',
      wide: true,
      onClose: () => { if (captureUrl) URL.revokeObjectURL(captureUrl); },
      body: `
        <div class="segmented" style="margin-bottom:14px">
          <button type="button" data-inv-mode="manual" class="active">✍️ Saisie manuelle</button>
          <button type="button" data-inv-mode="capture">📷 Capture d’une facture</button>
        </div>

        <div id="inv-manual">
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
        </div>

        <div id="inv-capture" hidden>
          <div class="insight info"><span class="ii">📷</span><div>
            <strong>Capture automatique :</strong> prenez en photo ou importez la facture reçue
            (photo nette, bien droite, bonne lumière). Client, articles, quantités et prix seront
            remplis automatiquement — vous pourrez tout corriger avant d’émettre.
          </div></div>
          <input type="file" id="cap-file" accept="image/*" capture="environment" hidden />
          <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px">
            <button type="button" class="btn" id="cap-pick">📷 Prendre / importer la facture</button>
            <button type="button" class="btn btn-primary" id="cap-run" disabled>🔍 Lire la capture automatiquement</button>
          </div>
          <div id="cap-preview" style="margin-top:10px"></div>
          <div id="cap-status"></div>
          <div id="cap-result" hidden>
            <div class="grid-2" style="margin-top:12px">
              <div class="field"><label>Client</label><input class="input" id="cap-client" placeholder="Nom du client lu sur la facture" /></div>
              <div class="field"><label>Adresse (facultatif)</label><input class="input" id="cap-addr" /></div>
              <div class="field"><label>Téléphone (facultatif)</label><input class="input" id="cap-phone" /></div>
            </div>
            <div class="field"><label>Articles lus automatiquement — vérifiez et corrigez si besoin</label>
              <div id="cap-items"></div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="cap-add">+ Ajouter un article</button>
            <div id="cap-totals" style="margin-top:10px"></div>
            <div id="cap-detected" class="small muted" style="margin-top:8px"></div>
            <details style="margin-top:8px">
              <summary class="small muted">Texte lu sur la capture</summary>
              <pre id="cap-raw" style="white-space:pre-wrap;font-size:.72rem;max-height:180px;overflow:auto;background:var(--bg-soft);padding:10px;border-radius:10px"></pre>
            </details>
          </div>
        </div>

        <div class="field" style="margin-top:14px"><label>Présentation des taxes sur la facture remise au client</label>
          <select class="input" id="inv-tax-mode">
            <option value="inclus" ${defaultTaxMode === 'inclus' ? 'selected' : ''}>Toutes taxes comprises (TTC) — TVA et taxes incluses dans les prix</option>
            <option value="exclu" ${defaultTaxMode === 'exclu' ? 'selected' : ''}>Hors taxes — TVA et taxes ajoutées au total HT</option>
          </select>
          <span class="help">Côte d’Ivoire : TVA ${esc(co.vatRate || 18)} %${(co.additionalTaxes || []).length ? ` + ${(co.additionalTaxes || []).length} autre(s) taxe(s) configurée(s)` : ''}, détaillée(s) sur la facture.</span>
        </div>
        <div class="field"><label>Note (facultatif)</label><input class="input" id="inv-note" /></div>`,
      footer: '<button class="btn" data-cancel>Annuler</button><button class="btn btn-primary" data-ok>Émettre la facture</button>',
    });

    const $ = (s) => m.overlay.querySelector(s);
    const sel = $('#inv-sale');
    const free = $('#inv-free');
    const taxModeSel = $('#inv-tax-mode');

    /* ----- Aperçu des taxes (miroir du calcul serveur) ----- */
    function taxDefs() {
      const defs = [];
      if (co.vatEnabled) defs.push({ name: 'TVA', rate: Number(co.vatRate || 18) });
      for (const t of co.additionalTaxes || []) defs.push({ name: t.name, rate: Number(t.rate || 0) });
      return defs.filter((t) => t.rate > 0);
    }
    function previewTotals(amount) {
      const defs = taxDefs();
      const base = Math.round(Number(amount) || 0);
      const taxMode = taxModeSel.value;
      if (!defs.length || base <= 0) return { taxMode, defs, ht: base, taxTotal: 0, total: base, taxes: [] };
      const combined = defs.reduce((s, t) => s + t.rate, 0);
      if (taxMode === 'inclus') {
        const ht = Math.round(base / (1 + combined / 100));
        const taxes = defs.map((d) => ({ ...d, amount: Math.round(ht * d.rate / 100) }));
        const adjust = base - ht - taxes.reduce((s, t) => s + t.amount, 0);
        if (adjust) {
          const main = taxes.find((t) => t.name === 'TVA') || taxes[0];
          main.amount = Math.max(0, main.amount + adjust);
        }
        const taxTotal = taxes.reduce((s, t) => s + t.amount, 0);
        return { taxMode, defs, ht: base - taxTotal, taxTotal, total: base, taxes };
      }
      const taxes = defs.map((d) => ({ ...d, amount: Math.round(base * d.rate / 100) }));
      const taxTotal = taxes.reduce((s, t) => s + t.amount, 0);
      return { taxMode, defs, ht: base, taxTotal, total: base + taxTotal, taxes };
    }
    function totalsHtml(amount) {
      const p = previewTotals(amount);
      if (!p.defs.length) {
        return `<div class="total-line"><span>Aucune taxe applicable</span><span>${money(p.total)}</span></div>
          <div class="total-line big"><span>Total</span><span>${money(p.total)}</span></div>`;
      }
      const detail = p.taxes.map((t) => `${esc(t.name)} ${t.rate} % : ${money(t.amount)}`).join(' · ');
      return `<div class="total-line"><span>Total HT</span><span>${money(p.ht)}</span></div>
        <div class="total-line"><span>${p.taxMode === 'inclus' ? 'Dont taxes comprises' : 'Taxes ajoutées'} (${detail})</span><span>${money(p.taxTotal)}</span></div>
        <div class="total-line big"><span>Total TTC — toutes taxes comprises</span><span>${money(p.total)}</span></div>`;
    }
    function captureTotalAmount() {
      return captureItems.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
    }
    function renderCaptureItems() {
      const box = $('#cap-items');
      if (!box) return;
      const inclus = taxModeSel.value === 'inclus';
      box.innerHTML = captureItems.length ? `
        <div class="table-wrap"><table>
          <thead><tr><th>Désignation</th><th style="width:90px">Qté</th><th style="width:150px">Prix ${inclus ? 'TTC' : 'HT'}</th><th class="num" style="width:140px">Total ${inclus ? 'TTC' : 'HT'}</th><th style="width:44px"></th></tr></thead>
          <tbody>${captureItems.map((it, i) => `
            <tr>
              <td><input class="input cap-name" data-i="${i}" value="${esc(it.name || '')}" placeholder="Désignation" /></td>
              <td><input class="input cap-qty" data-i="${i}" type="number" min="0" step="any" value="${esc(it.qty ?? 1)}" /></td>
              <td><input class="input cap-price" data-i="${i}" type="number" min="0" step="any" value="${esc(it.price ?? 0)}" /></td>
              <td class="num strong cap-total">${money((Number(it.qty) || 0) * (Number(it.price) || 0))}</td>
              <td><button type="button" class="btn btn-ghost btn-sm" data-rm="${i}" title="Retirer">✕</button></td>
            </tr>`).join('')}
          </tbody>
        </table></div>`
        : `<div class="insight warning"><span class="ii">⚠️</span><div>Aucun article détecté dans la capture. Ajoutez les lignes à la main, ou basculez en saisie manuelle.</div></div>`;
      const totalsBox = $('#cap-totals');
      if (totalsBox) totalsBox.innerHTML = totalsHtml(captureTotalAmount());
      box.querySelectorAll('.cap-name').forEach((el) => el.addEventListener('input', (e) => {
        captureItems[Number(e.target.dataset.i)].name = e.target.value;
      }));
      const onNum = (e) => {
        const i = Number(e.target.dataset.i);
        if (e.target.classList.contains('cap-qty')) captureItems[i].qty = e.target.value;
        else captureItems[i].price = e.target.value;
        const cell = e.target.closest('tr')?.querySelector('.cap-total');
        if (cell) cell.textContent = money((Number(captureItems[i].qty) || 0) * (Number(captureItems[i].price) || 0));
        if (totalsBox) totalsBox.innerHTML = totalsHtml(captureTotalAmount());
      };
      box.querySelectorAll('.cap-qty, .cap-price').forEach((el) => el.addEventListener('input', onNum));
      box.querySelectorAll('[data-rm]').forEach((btn) => btn.addEventListener('click', () => {
        captureItems.splice(Number(btn.dataset.rm), 1);
        renderCaptureItems();
      }));
    }

    /* ----- Choix du mode : manuel ou capture ----- */
    function setMode(next) {
      mode = next;
      m.overlay.querySelectorAll('[data-inv-mode]').forEach((b) => b.classList.toggle('active', b.dataset.invMode === next));
      $('#inv-manual').hidden = next !== 'manual';
      $('#inv-capture').hidden = next !== 'capture';
    }
    m.overlay.querySelectorAll('[data-inv-mode]').forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.invMode)));
    sel.addEventListener('change', () => { free.hidden = !!sel.value; });
    taxModeSel.addEventListener('change', () => renderCaptureItems());

    /* ----- Capture : photo, lecture OCR, remplissage ----- */
    function setOcrStatus(kind, msg) {
      const boxEl = $('#cap-status');
      if (!boxEl) return;
      boxEl.innerHTML = msg
        ? `<div class="insight ${kind || 'info'}" style="margin-top:10px"><span class="ii">${kind === 'danger' ? '⛔' : kind === 'warning' ? '⚠️' : kind === 'success' ? '✅' : '📷'}</span><div>${esc(msg)}</div></div>`
        : '';
    }
    $('#cap-pick')?.addEventListener('click', () => $('#cap-file')?.click());
    $('#cap-file')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setOcrStatus('danger', 'Ce fichier n’est pas une image. Prenez une photo de la facture.');
        return;
      }
      if (file.size > 12 * 1024 * 1024) {
        setOcrStatus('danger', 'Photo trop lourde (12 Mo maximum).');
        return;
      }
      captureFile = file;
      if (captureUrl) URL.revokeObjectURL(captureUrl);
      captureUrl = URL.createObjectURL(file);
      $('#cap-preview').innerHTML = `<img src="${esc(captureUrl)}" alt="Facture capturée" style="max-width:100%;max-height:280px;border-radius:10px;border:1px solid var(--border)" />`;
      $('#cap-run').disabled = false;
      setOcrStatus('info', `Photo prête (${file.name || 'capture'}). Lancez la lecture automatique.`);
    });
    $('#cap-run')?.addEventListener('click', async () => {
      if (!captureFile || captureBusy) return;
      captureBusy = true;
      const btn = $('#cap-run');
      btn.disabled = true;
      const progressLabel = (info) => {
        const status = String(info?.status || '');
        if (status.includes('recognizing')) return `Lecture des articles… ${Math.round((Number(info.progress) || 0) * 100)} %`;
        if (status.includes('traineddata') || status.includes('language')) return 'Chargement du français pour l’OCR…';
        if (status.includes('core')) return 'Chargement du moteur de lecture…';
        return 'Lecture de la capture…';
      };
      setOcrStatus('info', 'Lecture de la capture… (la première fois, le lecteur français se prépare quelques secondes.)');
      try {
        const parsed = await recognizeInvoiceImage(captureFile, {
          onProgress: (info) => setOcrStatus('info', progressLabel(info)),
        });
        captureData = parsed;
        captureItems = parsed.items.map((it) => ({ name: it.name, qty: it.qty, price: it.price }));
        if (!captureItems.length) captureItems = [{ name: '', qty: 1, price: 0 }];
        if (parsed.clientName) $('#cap-client').value = parsed.clientName;
        if (parsed.clientAddress) $('#cap-addr').value = parsed.clientAddress;
        if (parsed.clientPhone) $('#cap-phone').value = parsed.clientPhone;
        const detected = [];
        if (parsed.invoiceNumber) detected.push(`N° source : ${parsed.invoiceNumber}`);
        if (parsed.date) detected.push(`Date source : ${parsed.date}`);
        if (parsed.totals?.totalTtc) detected.push(`Total lu sur la capture : ${money(parsed.totals.totalTtc)}`);
        $('#cap-detected').textContent = detected.join(' · ');
        $('#cap-raw').textContent = parsed.rawText || '';
        if (!$('#inv-note').value.trim() && (parsed.invoiceNumber || parsed.date)) {
          $('#inv-note').value = `D’après la facture capturée${parsed.invoiceNumber ? ` n° ${parsed.invoiceNumber}` : ''}${parsed.date ? ` du ${parsed.date}` : ''} — lignes lues automatiquement puis vérifiées.`;
        }
        $('#cap-result').hidden = false;
        renderCaptureItems();
        if (parsed.items.length) {
          setOcrStatus('success', `${parsed.items.length} article(s) lu(s) automatiquement. Vérifiez les désignations, quantités et prix avant d’émettre.`);
        } else {
          setOcrStatus('warning', 'Aucun article n’a pu être lu sur cette photo : reprenez-en une plus nette, ou complétez les lignes à la main ci-dessous.');
        }
      } catch (err) {
        setOcrStatus('danger', `${err.message} Vous pouvez aussi basculer en « Saisie manuelle ».`);
      } finally {
        captureBusy = false;
        btn.disabled = !captureFile;
      }
    });
    $('#cap-add')?.addEventListener('click', () => {
      captureItems.push({ name: '', qty: 1, price: 0 });
      renderCaptureItems();
    });

    m.overlay.querySelector('[data-cancel]').addEventListener('click', () => m.close());
    m.overlay.querySelector('[data-ok]').addEventListener('click', async () => {
      const body = { note: $('#inv-note').value, vatMode: taxModeSel.value };
      if (mode === 'manual' && sel.value) {
        body.saleId = sel.value;
      } else if (mode === 'manual') {
        body.clientName = $('#inv-client').value;
        body.clientAddress = $('#inv-addr').value;
        body.items = [{ name: $('#inv-item').value || 'Prestation', qty: 1, price: Number($('#inv-amount').value || 0) }];
        body.source = 'manual';
      } else {
        if (!captureData) return m.setError('Lancez d’abord la lecture de la capture, ou basculez en saisie manuelle.');
        const items = captureItems
          .map((it) => ({ name: String(it.name || '').trim(), qty: Number(it.qty || 0), price: Number(it.price || 0) }))
          .filter((it) => it.name && it.qty > 0);
        if (!items.length) return m.setError('Ajoutez au moins un article lu ou saisi dans la capture.');
        if (items.some((it) => !(it.price >= 0))) return m.setError('Prix invalide sur un article.');
        body.clientName = $('#cap-client').value;
        body.clientAddress = $('#cap-addr').value;
        body.clientPhone = $('#cap-phone').value;
        body.items = items;
        body.source = 'capture';
        body.sourceRef = captureData.invoiceNumber || '';
        body.sourceDate = captureData.date || '';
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
