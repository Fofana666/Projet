/* ==================================================================
   Comptabilité SYSCOHADA simplifiée + factures pro + multi-devises
   ------------------------------------------------------------------
   - Journaux (ventes, achats, caisse, banque, opérations diverses)
   - Plan de comptes réduit et écritures équilibrées à chaque opération
   - Factures numérotées sans trou (FA-2026-0001), mentions IFU/RCCM/TVA
   - Multi-devises : montants stockés en devise principale, secondaire
     calculée à l'affichage avec le taux du jour.
   ================================================================== */
import { getDb, save, uid, nowISO } from './store.js';
import { audit } from './audit.js';

const fail = (status, message, extra) => {
  const err = new Error(message);
  err.status = status;
  err.extra = extra;
  throw err;
};
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((err) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status) || 500;
  if (status >= 500) console.error(err);
  return res.status(status).json({ error: status >= 500 ? 'Erreur serveur' : (err?.message || 'Requête refusée'), ...(err?.extra || {}) });
});
const round = (n) => Math.round(Number(n) || 0);
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const fmtRateFr = (n) => Number(n || 0).toLocaleString('fr-FR', {
  minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const fmtDateTimeFr = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? escHtml(iso || '')
    : d.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
};

/* ------------------------------------------------------------------ */
/*  Plan de comptes (extrait SYSCOHADA révisé, adapté au commerce)     */
/* ------------------------------------------------------------------ */
export const CHART = [
  { code: '101', label: 'Capital', type: 'passif' },
  { code: '401', label: 'Fournisseurs', type: 'passif' },
  { code: '411', label: 'Clients', type: 'actif' },
  { code: '421', label: 'Personnel — salaires', type: 'passif' },
  { code: '443', label: 'TVA facturée', type: 'passif' },
  { code: '445', label: 'TVA récupérable', type: 'actif' },
  { code: '521', label: 'Banque', type: 'actif' },
  { code: '531', label: 'Mobile Money', type: 'actif' },
  { code: '571', label: 'Caisse (espèces)', type: 'actif' },
  { code: '601', label: 'Achats de marchandises', type: 'charge' },
  { code: '605', label: 'Autres achats', type: 'charge' },
  { code: '622', label: 'Locations', type: 'charge' },
  { code: '661', label: 'Charges de personnel', type: 'charge' },
  { code: '646', label: 'Transports', type: 'charge' },
  { code: '658', label: 'Autres charges', type: 'charge' },
  { code: '701', label: 'Ventes de marchandises', type: 'produit' },
  { code: '707', label: 'Autres produits', type: 'produit' },
];

const PAYMENT_ACCOUNT = {
  espèces: '571',
  'mobile money': '531',
  carte: '521',
  banque: '521',
  'en ligne': '521',
  crédit: '411',
  mixte: '571',
};

const EXPENSE_ACCOUNT = {
  Loyer: '622',
  Transports: '646',
  Transport: '646',
  Salaires: '661',
  Électricité: '658',
  'Électricité / eau': '658',
  'Internet / crédit': '658',
  Emballage: '605',
  Entretien: '658',
  Fournitures: '605',
  Taxes: '658',
  Divers: '658',
};

/* ------------------------------------------------------------------ */
/*  Journaux                                                           */
/* ------------------------------------------------------------------ */
export function journals(db = getDb()) {
  if (!Array.isArray(db.journals)) db.journals = [];
  return db.journals;
}

/** Écrit une pièce comptable équilibrée (débit = crédit). */
export function postEntry(db, {
  journal = 'OD', date = nowISO(), label = '', ref = '', storeId = '', lines = [], user = '',
}) {
  const clean = lines
    .map((l) => ({ ...l, debit: round(l.debit), credit: round(l.credit) }))
    .filter((l) => l.debit || l.credit);
  const totalDebit = clean.reduce((s, l) => s + l.debit, 0);
  const totalCredit = clean.reduce((s, l) => s + l.credit, 0);
  if (!clean.length) return null;
  if (totalDebit !== totalCredit) {
    // On équilibre automatiquement sur le compte d'attente : jamais d'écriture fausse.
    const diff = totalDebit - totalCredit;
    const account = diff > 0 ? '471' : '471';
    clean.push({
      account,
      label: 'Écart d’arrondi',
      debit: diff < 0 ? -diff : 0,
      credit: diff > 0 ? diff : 0,
    });
  }
  const entry = {
    id: uid('jr_'), journal, date, label: String(label).slice(0, 160), ref,
    storeId, user, lines: clean, createdAt: nowISO(),
    totalDebit: clean.reduce((s, l) => s + l.debit, 0),
  };
  journals(db).unshift(entry);
  if (journals(db).length > 5000) db.journals.length = 5000;
  return entry;
}

/** Écritures d'une vente : 701 au crédit, caisse/client au débit, TVA. */
export function postSale(db, sale, { vatAmount = 0 } = {}) {
  const lines = [];
  const paid = round(sale.paid);
  const due = round(sale.total) - paid;
  if (paid > 0) lines.push({ account: PAYMENT_ACCOUNT[sale.paymentMethod] || '571', label: `Encaissement ${sale.number}`, debit: paid });
  if (due > 0) lines.push({ account: '411', label: `Créance ${sale.clientName || 'client'}`, debit: due });
  if (vatAmount > 0) lines.push({ account: '443', label: 'TVA facturée', credit: vatAmount });
  lines.push({ account: '701', label: `Vente ${sale.number}`, credit: round(sale.total) - round(vatAmount) });
  return postEntry(db, {
    journal: 'VE', date: sale.createdAt, label: `Vente ${sale.number}`,
    ref: sale.id, storeId: sale.storeId, user: sale.cashierName, lines,
  });
}

export function postExpense(db, expense) {
  const account = EXPENSE_ACCOUNT[expense.category] || '658';
  const payAccount = PAYMENT_ACCOUNT[expense.paymentMethod] || '571';
  return postEntry(db, {
    journal: 'CA', date: expense.createdAt, label: `Dépense : ${expense.label}`,
    ref: expense.id, storeId: expense.storeId, user: expense.createdBy,
    lines: [
      { account, label: expense.label, debit: round(expense.amount) },
      { account: payAccount, label: `Règlement ${expense.paymentMethod || 'espèces'}`, credit: round(expense.amount) },
    ],
  });
}

export function postPurchase(db, purchase) {
  return postEntry(db, {
    journal: 'AC', date: purchase.createdAt, label: `Achat ${purchase.number}`,
    ref: purchase.id, storeId: purchase.storeId, user: purchase.createdBy,
    lines: [
      { account: '601', label: 'Achats de marchandises', debit: round(purchase.total) },
      { account: PAYMENT_ACCOUNT[purchase.paymentMethod] || '401', label: 'Règlement fournisseur', credit: round(purchase.total) },
    ],
  });
}

/* ------------------------------------------------------------------ */
/*  Factures                                                           */
/* ------------------------------------------------------------------ */
export function nextInvoiceNumber(db) {
  const year = new Date().getFullYear();
  if (!Array.isArray(db.invoices)) db.invoices = [];
  const prefix = `${db.settings.invoicePrefix || 'FA'}-${year}-`;
  const last = db.invoices
    .filter((i) => i.number.startsWith(prefix))
    .map((i) => Number(i.number.slice(prefix.length)) || 0)
    .reduce((a, b) => Math.max(a, b), 0);
  return `${prefix}${String(last + 1).padStart(4, '0')}`;
}

export function vatRateOf(db = getDb()) {
  const raw = db.settings?.vatRate;
  const rate = Number(raw);
  return raw === undefined || raw === null || raw === '' || Number.isNaN(rate) ? 18 : rate;
}

export function vatOf(amount, db = getDb()) {
  const s = db.settings;
  if (!s.vatEnabled) return 0;
  const rate = vatRateOf(db);
  if (s.vatMode === 'inclus') return round(amount - amount / (1 + rate / 100));
  return round(amount * (rate / 100));
}

/** Nettoie la liste des taxes additionnelles configurées (nom + taux %). */
export function sanitizeAdditionalTaxes(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const t of list.slice(0, 5)) {
    const name = String(t?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const rate = Math.min(30, Math.max(0, Number(t?.rate) || 0));
    if (name && rate > 0) out.push({ name, rate });
  }
  return out;
}

/** Taxes applicables sur une facture : TVA (Côte d’Ivoire : 18 %) + taxes additionnelles. */
export function configuredTaxes(db = getDb()) {
  const s = db.settings || {};
  const taxes = [];
  if (s.vatEnabled) taxes.push({ name: 'TVA', kind: 'vat', rate: vatRateOf(db) });
  for (const t of sanitizeAdditionalTaxes(s.additionalTaxes)) taxes.push({ ...t, kind: 'other' });
  return taxes.filter((t) => t.rate > 0);
}

/**
 * Calcule le détail des taxes d'une facture.
 * - mode 'inclus' : le montant est TTC (toutes taxes comprises) ;
 *   on en extrait le HT et chaque taxe.
 * - mode 'exclu' : le montant est HT ; les taxes s'y ajoutent.
 */
export function taxesOf(amount, db = getDb(), modeOverride) {
  const s = db.settings || {};
  const mode = ['inclus', 'exclu'].includes(modeOverride)
    ? modeOverride
    : (s.vatMode === 'inclus' ? 'inclus' : 'exclu');
  const base = round(amount);
  const defs = configuredTaxes(db);
  const vatDef = defs.find((t) => t.kind === 'vat') || null;
  if (!defs.length || base <= 0) {
    return {
      mode, ht: base, total: base, taxTotal: 0, taxes: [],
      vat: 0, vatRate: vatDef?.rate || 0,
    };
  }
  const combinedRate = defs.reduce((sum, t) => sum + t.rate, 0);
  if (mode === 'inclus') {
    let ht = round(base / (1 + combinedRate / 100));
    const taxes = defs.map((d) => ({ ...d, amount: round(ht * d.rate / 100) }));
    const taxTotal = taxes.reduce((sum, t) => sum + t.amount, 0);
    /* Ajustement d'arrondi sur la taxe principale (TVA) : HT + taxes = TTC. */
    const adjust = base - ht - taxTotal;
    if (adjust) {
      const main = taxes.find((t) => t.kind === 'vat') || taxes[0];
      main.amount = Math.max(0, main.amount + adjust);
    }
    const finalTaxTotal = taxes.reduce((sum, t) => sum + t.amount, 0);
    ht = base - finalTaxTotal;
    return {
      mode, ht, total: base, taxTotal: finalTaxTotal, taxes,
      vat: taxes.find((t) => t.kind === 'vat')?.amount || 0,
      vatRate: vatDef?.rate || 0,
    };
  }
  const ht = base;
  const taxes = defs.map((d) => ({ ...d, amount: round(ht * d.rate / 100) }));
  const taxTotal = taxes.reduce((sum, t) => sum + t.amount, 0);
  return {
    mode, ht, total: ht + taxTotal, taxTotal, taxes,
    vat: taxes.find((t) => t.kind === 'vat')?.amount || 0,
    vatRate: vatDef?.rate || 0,
  };
}

function invoiceVatInfo(invoice) {
  const subtotal = round(invoice.subtotal);
  const legacyVat = round(invoice.vat);
  const total = round(invoice.total);
  const snapshot = (Array.isArray(invoice.taxes) ? invoice.taxes : [])
    .map((t) => ({
      name: String(t.name || 'Taxe').slice(0, 40),
      kind: t.kind === 'vat' ? 'vat' : 'other',
      rate: Math.max(0, Number(t.rate) || 0),
      amount: round(t.amount),
    }))
    .filter((t) => t.amount > 0 || t.rate > 0);
  const mode = invoice.vatMode === 'inclus' || invoice.vatMode === 'exclu'
    ? invoice.vatMode
    : (legacyVat > 0 && subtotal === total ? 'inclus' : 'exclu');
  const taxes = snapshot.length
    ? snapshot
    : (legacyVat > 0 ? [{ name: 'TVA', kind: 'vat', rate: Number(invoice.vatRate || 0), amount: legacyVat }] : []);
  const taxTotal = invoice.taxTotal === undefined
    ? taxes.reduce((s, t) => s + t.amount, 0)
    : round(invoice.taxTotal);
  const vatTax = taxes.find((t) => t.kind === 'vat');
  const applicable = taxes.length > 0
    || (typeof invoice.vatApplicable === 'boolean' ? invoice.vatApplicable : legacyVat > 0 || total > subtotal);
  const ht = invoice.ht !== undefined
    ? round(invoice.ht)
    : (mode === 'inclus' ? total - taxTotal : subtotal);
  return {
    subtotal,
    vat: vatTax ? vatTax.amount : legacyVat,
    taxTotal,
    taxes,
    total,
    mode,
    applicable,
    rate: Number(vatTax?.rate ?? invoice.vatRate ?? 0),
    ht,
  };
}

function invoicePage(invoice, db) {
  const s = db.settings || {};
  const store = (db.stores || []).find((x) => x.id === invoice.storeId) || null;
  const info = invoiceVatInfo(invoice);
  const currency = invoice.currency || s.currency || 'FCFA';
  const money = (n) => `${round(n).toLocaleString('fr-FR')} ${escHtml(currency)}`;
  const countryCode = String(s.paymentCountry || s.ownerPhoneCountry || 'CI').trim().toUpperCase() || 'CI';
  const isCI = countryCode === 'CI';
  const countryName = isCI ? 'Côte d’Ivoire' : countryCode;
  const taxAuthority = isCI ? 'Direction Générale des Impôts (DGI)' : 'administration fiscale compétente';
  const sellerName = store?.name || s.businessName || 'Entreprise';
  const sellerAddress = store?.address || s.address || '';
  const sellerPhone = store?.phone || s.phone || '';
  const legalLines = [
    ['IFU / NIF', s.companyTaxId],
    ['RCCM', s.companyRccm],
    ['N° TVA', s.vatNumber],
  ].filter(([, v]) => String(v || '').trim());
  const paid = round(invoice.paid);
  const due = info.total - paid;
  /* Vente d’origine éventuelle : mode de paiement et vendeur sur la facture */
  const saleLink = invoice.saleId ? (db.sales || []).find((x) => x.id === invoice.saleId) || null : null;
  const cancelled = invoice.status === 'annulée';
  const rows = (invoice.items || []).map((it) => {
    const qty = Number(it.qty || 0);
    const price = Number(it.price || 0);
    const lineTotal = it.lineTotal === undefined ? round(qty * price) : round(it.lineTotal);
    const promoLine = Number(it.saved) > 0
      ? `<br/><span class="small muted">Promotion${it.promoLabel ? ` (${escHtml(it.promoLabel)})` : ''} : −${money(it.saved)} (déjà déduite du prix)</span>`
      : '';
    return `<tr><td>${escHtml(it.name || 'Article')}${promoLine}</td><td class="c">${escHtml(qty)}</td><td class="r">${money(price)}</td><td class="r">${money(lineTotal)}</td></tr>`;
  }).join('');

  const taxRows = info.taxes.map((t) => `
        <div class="vat-row"><span>${escHtml(t.name)} ${fmtRateFr(t.rate)} % (${info.mode === 'inclus' ? 'incluse' : 'ajoutée'})</span><strong>${money(t.amount)}</strong></div>`).join('');
  const vatBlock = info.taxes.length
    ? `
      <div class="vat-box">
        <div class="vat-head"><span>Taxes — ${escHtml(countryName)}</span><span>${info.mode === 'inclus' ? 'Toutes taxes comprises' : 'Ajoutées au total HT'}</span></div>
        ${taxRows}
        <div class="vat-row vat-total"><span>Total des taxes ${info.mode === 'inclus' ? 'comprises dans le prix' : 'ajoutées'}</span><strong>${money(info.taxTotal)}</strong></div>
        <p>${info.mode === 'inclus'
          ? `Les prix de cette facture sont toutes taxes comprises (TTC) : le montant hors taxes ressort à ${money(info.ht)}.`
          : `Les taxes ci-dessus sont ajoutées au montant hors taxes pour obtenir le total TTC.`}</p>
      </div>`
    : `
      <div class="vat-box muted-box">
        <div class="vat-head"><span>Taxes — ${escHtml(countryName)}</span><span>—</span></div>
        <div class="vat-row"><span>Aucune taxe applicable sur cette facture</span><strong>${money(0)}</strong></div>
      </div>`;

  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Facture ${escHtml(invoice.number || '')} — ${escHtml(sellerName)}</title>
<style>
  :root{color-scheme:light}
  *{box-sizing:border-box}
  body{margin:0;padding:20px;background:#f1f5f9;color:#0f172a;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  .sheet{max-width:840px;margin:0 auto;background:#fff;border-radius:14px;padding:34px;box-shadow:0 12px 34px rgba(15,23,42,.12);position:relative}
  .sheet:before{content:"";position:absolute;inset:0 0 auto 0;height:6px;border-radius:14px 14px 0 0;background:linear-gradient(90deg,#009e60 0 34%,#fff 34% 66%,#f77f00 66%)}
  header{display:flex;justify-content:space-between;gap:24px;padding-top:4px}
  h1{font-size:15px;margin:0 0 6px} .seller{font-size:22px;font-weight:800;margin:0} .doc{font-size:28px;font-weight:800;letter-spacing:.04em;text-align:right;margin:0}
  .muted{color:#64748b;font-size:13px;line-height:1.55} .small{font-size:12px}
  .legal{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.legal span{border:1px solid #e2e8f0;border-radius:999px;padding:3px 9px;background:#f8fafc}
  .badge{display:inline-block;margin-top:8px;padding:4px 10px;border-radius:999px;background:#dcfce7;color:#166534;font-size:12px;font-weight:700}
  .badge.cancelled{background:#fee2e2;color:#991b1b}
  .parties{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:26px 0}
  .box{border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px}.box h2{font-size:12px;text-transform:uppercase;color:#64748b;margin:0 0 8px;letter-spacing:.06em}.box p{margin:0;line-height:1.55}
  table{width:100%;border-collapse:collapse;margin:8px 0 18px;font-size:14px}
  th{font-size:12px;text-transform:uppercase;color:#64748b;text-align:left;padding:8px;border-bottom:2px solid #e2e8f0}
  td{padding:9px 8px;border-bottom:1px solid #eef2f7;vertical-align:top}.c{text-align:center}.r{text-align:right;white-space:nowrap}
  .totals{width:360px;margin-left:auto}
  .tot{display:flex;justify-content:space-between;gap:16px;padding:7px 0;font-size:14px}
  .tot.grand{font-size:20px;font-weight:800;border-top:2px solid #0f172a;margin-top:6px;padding-top:12px}
  .vat-box{border:2px solid #009e60;background:#f0fdf4;border-radius:12px;padding:14px 16px;margin:18px 0 8px}
  .vat-box.muted-box{border-color:#cbd5e1;background:#f8fafc}
  .vat-head{display:flex;justify-content:space-between;font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:#065f46}
  .muted-box .vat-head{color:#475569}
  .vat-row{display:flex;justify-content:space-between;gap:16px;padding:8px 0 2px;font-size:15px}
  .vat-total{border-top:1px solid #bbf7d0;margin-top:4px;padding-top:8px;font-weight:700}
  .vat-box p{margin:4px 0 0;font-size:12px;color:#475569;line-height:1.5}
  .note{border-left:4px solid #f77f00;background:#fff7ed;padding:10px 12px;border-radius:0 8px 8px 0;margin-top:20px;font-size:13px}
  footer{margin-top:28px;padding-top:14px;border-top:1px solid #e2e8f0;color:#64748b;font-size:12px;line-height:1.6}
  .actions{text-align:center;margin-top:18px}.btn{border:0;border-radius:10px;background:#0f766e;color:#fff;padding:11px 18px;font-size:14px;font-weight:700;cursor:pointer}
  @media(max-width:640px){body{padding:10px}.sheet{padding:22px}header,.parties{grid-template-columns:1fr;display:block}.doc{text-align:left;margin-top:14px}.totals{width:100%}}
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border-radius:0;max-width:none}.actions{display:none}}
</style></head><body>
<main class="sheet">
  <header>
    <div>
      <p class="seller">${escHtml(sellerName)}</p>
      ${sellerAddress ? `<p class="muted" style="margin:4px 0 0">${escHtml(sellerAddress)}</p>` : ''}
      ${sellerPhone ? `<p class="muted" style="margin:0">Tél : ${escHtml(sellerPhone)}</p>` : ''}
      ${legalLines.length ? `<div class="legal small">${legalLines.map(([k, v]) => `<span><strong>${escHtml(k)} :</strong> ${escHtml(v)}</span>`).join('')}</div>` : ''}
    </div>
    <div>
      <h1 class="doc">FACTURE</h1>
      <p style="margin:4px 0 0;text-align:right"><strong>${escHtml(invoice.number || '')}</strong></p>
      <p class="muted" style="margin:2px 0 0;text-align:right">Émise le ${fmtDateTimeFr(invoice.createdAt)}</p>
      <p style="margin:6px 0 0;text-align:right"><span class="badge ${cancelled ? 'cancelled' : ''}">${escHtml(invoice.status || 'émise')}</span></p>
    </div>
  </header>

  <section class="parties">
    <div class="box"><h2>Facturé à</h2><p><strong>${escHtml(invoice.clientName || 'Client comptant')}</strong>
      ${invoice.clientAddress ? `<br/>${escHtml(invoice.clientAddress)}` : ''}
      ${invoice.clientPhone ? `<br/>Tél : ${escHtml(invoice.clientPhone)}` : ''}</p></div>
    <div class="box"><h2>Émetteur</h2><p><strong>${escHtml(sellerName)}</strong>
      ${sellerAddress ? `<br/>${escHtml(sellerAddress)}` : ''}
      ${sellerPhone ? `<br/>Tél : ${escHtml(sellerPhone)}` : ''}
      ${s.companyTaxId ? `<br/>IFU / NIF : ${escHtml(s.companyTaxId)}` : ''}
      ${s.companyRccm ? `<br/>RCCM : ${escHtml(s.companyRccm)}` : ''}
      ${s.vatNumber ? `<br/>N° TVA : ${escHtml(s.vatNumber)}` : ''}</p></div>
  </section>

  <table>
    <thead><tr><th>Désignation</th><th class="c">Qté</th><th class="r">Prix unitaire ${info.mode === 'inclus' ? 'TTC' : 'HT'}</th><th class="r">Montant ${info.mode === 'inclus' ? 'TTC' : 'HT'}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <section class="totals" aria-label="Totaux et TVA">
    <div class="tot"><span>Total HT</span><span>${money(info.ht)}</span></div>
    ${vatBlock}
    <div class="tot grand"><span>Total TTC</span><span>${money(info.total)}</span></div>
    ${saleLink?.paymentMethod ? `<div class="tot"><span>Mode de paiement</span><span>${escHtml(saleLink.paymentMethod)}</span></div>` : ''}
    ${paid ? `<div class="tot"><span>Montant payé</span><span>${money(paid)}</span></div>` : ''}
    ${paid > info.total ? `<div class="tot"><span>Rendu</span><span>${money(paid - info.total)}</span></div>` : ''}
    ${due > 0 ? `<div class="tot"><span>Reste à payer</span><strong>${money(due)}</strong></div>` : ''}
    ${saleLink?.cashierName ? `<div class="tot"><span>Vendeur</span><span>${escHtml(saleLink.cashierName)}</span></div>` : ''}
  </section>

  ${invoice.note ? `<div class="note">${escHtml(invoice.note)}</div>` : ''}
  ${cancelled && invoice.cancelledAt ? `<div class="note"><strong>Facture annulée le ${fmtDateTimeFr(invoice.cancelledAt)}.</strong>${invoice.cancelReason ? ` Motif : ${escHtml(invoice.cancelReason)}` : ''}</div>` : ''}

  <footer>
    ${info.taxes.length
      ? `${info.mode === 'inclus' ? 'Facture toutes taxes comprises (TTC)' : 'Facture avec taxes ajoutées au HT'} en ${escHtml(countryName)} — ${escHtml(taxAuthority)} : HT ${money(info.ht)} + taxes ${money(info.taxTotal)} = TTC ${money(info.total)}. `
      : `Aucune taxe applicable sur cette facture. `}
    Facture ${escHtml(invoice.number || '')} émise le ${fmtDateTimeFr(invoice.createdAt)}.
  </footer>
</main>
<div class="actions"><button class="btn" onclick="window.print()">Imprimer / Enregistrer en PDF</button></div>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/*  Multi-devises                                                      */
/* ------------------------------------------------------------------ */
export function convert(amount, db = getDb()) {
  const s = db.settings;
  const rate = Number(s.secondaryRate || 0);
  if (!s.secondaryEnabled || !s.secondaryCurrency || !rate) return null;
  return {
    currency: s.secondaryCurrency,
    rate,
    amount: Math.round((Number(amount) || 0) * rate * 100) / 100,
    label: `${Math.round(Number(amount) || 0).toLocaleString('fr-FR')} ${s.currency} = ${(Math.round((Number(amount) || 0) * rate * 100) / 100).toLocaleString('fr-FR')} ${s.secondaryCurrency}`,
  };
}

/* ------------------------------------------------------------------ */
/*  Routes                                                             */
/* ------------------------------------------------------------------ */
export function mountAccounting(app, { requireAuth, requirePerm, scopeOf, writeStore, inStore }) {
  const owner = (req) => req.user?.role === 'owner';

  /* --------------------------- Écritures ------------------------- */
  app.get('/api/accounting/entries', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const from = req.query.from ? new Date(String(req.query.from)).toISOString() : '';
    const to = req.query.to ? new Date(`${String(req.query.to)}T23:59:59`).toISOString() : '';
    const journal = String(req.query.journal || '');
    const account = String(req.query.account || '');
    let rows = journals(db);
    if (from) rows = rows.filter((e) => e.date >= from);
    if (to) rows = rows.filter((e) => e.date <= to);
    if (journal) rows = rows.filter((e) => e.journal === journal);
    if (account) rows = rows.filter((e) => e.lines.some((l) => String(l.account).startsWith(account)));
    const limit = Math.min(400, Number(req.query.limit || 150));
    res.json({
      entries: rows.slice(0, limit),
      total: rows.length,
      journals: [...new Set(journals(db).map((e) => e.journal))],
      chart: CHART,
    });
  }));

  /* ---------------------- Balance & résultat --------------------- */
  app.get('/api/accounting/balance', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const year = Number(req.query.year || new Date().getFullYear());
    const start = new Date(year, 0, 1).toISOString();
    const end = new Date(year, 11, 31, 23, 59, 59).toISOString();
    const rows = journals(db).filter((e) => e.date >= start && e.date <= end);
    const map = new Map();
    for (const e of rows) {
      for (const l of e.lines) {
        const cur = map.get(l.account) || { account: l.account, debit: 0, credit: 0 };
        cur.debit += Number(l.debit || 0);
        cur.credit += Number(l.credit || 0);
        map.set(l.account, cur);
      }
    }
    const chartMap = new Map(CHART.map((c) => [c.code, c]));
    const lines = [...map.values()].map((r) => {
      const meta = chartMap.get(r.account) || { label: 'Compte', type: 'divers' };
      return { ...r, label: meta.label, type: meta.type, solde: r.debit - r.credit };
    }).sort((a, b) => a.account.localeCompare(b.account));
    const totalDebit = lines.reduce((s, l) => s + l.debit, 0);
    const totalCredit = lines.reduce((s, l) => s + l.credit, 0);
    const produits = lines.filter((l) => l.type === 'produit').reduce((s, l) => s + l.credit - l.debit, 0);
    const charges = lines.filter((l) => l.type === 'charge').reduce((s, l) => s + l.debit - l.credit, 0);
    res.json({
      year, lines, totalDebit, totalCredit, produits, charges,
      resultat: produits - charges,
      equilibre: Math.abs(totalDebit - totalCredit) <= 2,
    });
  }));

  /* --------------------------- Factures -------------------------- */
  app.get('/api/invoices', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const rows = (db.invoices || []).filter((i) => (i.storeId || scope.id) === scope.id).slice(0, 200);
    res.json({
      invoices: rows,
      enabled: !!db.settings.invoicesEnabled,
      nextNumber: nextInvoiceNumber(db),
      company: {
        name: db.settings.businessName, address: db.settings.address, phone: db.settings.phone,
        taxId: db.settings.companyTaxId, rccm: db.settings.companyRccm, vatNumber: db.settings.vatNumber,
        vatEnabled: db.settings.vatEnabled, vatRate: db.settings.vatRate, vatMode: db.settings.vatMode,
        additionalTaxes: sanitizeAdditionalTaxes(db.settings.additionalTaxes),
      },
    });
  }));

  app.post('/api/invoices', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const b = req.body || {};
    const scope = scopeOf(req);
    let sale = null;
    if (b.saleId) {
      sale = db.sales.find((s) => s.id === b.saleId);
      if (!sale) fail(404, 'Vente introuvable');
      const existing = (db.invoices || []).find((i) => i.saleId === b.saleId);
      if (existing) return res.json({ invoice: existing, replay: true });
    }
    const client = db.clients.find((c) => c.id === (b.clientId || sale?.clientId));
    const items = sale
      ? sale.items.map((it) => ({
        name: it.name, qty: it.qty, price: it.price, lineTotal: it.lineTotal,
        ...(it.promoLabel ? { promoLabel: String(it.promoLabel).slice(0, 60) } : {}),
        saved: Math.max(0, Number(it.saved) || 0),
      }))
      : (Array.isArray(b.items) ? b.items : []).map((it) => ({
        name: String(it.name || 'Article'),
        qty: Number(it.qty || 1),
        price: round(it.price),
        lineTotal: round(Number(it.qty || 1) * Number(it.price || 0)),
        ...(it.promoLabel ? { promoLabel: String(it.promoLabel).slice(0, 60) } : {}),
        saved: Math.max(0, Number(it.saved) || 0),
      }));
    if (!items.length) fail(400, 'Aucune ligne à facturer');
    const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
    /* Présentation choisie pour CETTE facture : toutes taxes comprises
       (TTC) ou hors taxes + taxes ajoutées. À défaut, le réglage de
       l'entreprise s'applique (TTC par défaut en Côte d'Ivoire). */
    const taxMode = ['inclus', 'exclu'].includes(b.vatMode)
      ? b.vatMode
      : (['inclus', 'exclu'].includes(b.taxMode) ? b.taxMode : undefined);
    const calc = taxesOf(subtotal, db, taxMode);
    const invoice = {
      id: uid('inv_'),
      number: nextInvoiceNumber(db),
      storeId: writeStore(req)?.id || '',
      saleId: sale?.id || '',
      clientName: client?.name || String(b.clientName || 'Client comptant'),
      clientPhone: client?.phone || String(b.clientPhone || '').slice(0, 40),
      clientAddress: String(b.clientAddress || ''),
      items,
      subtotal,
      ht: calc.ht,
      taxes: calc.taxes.map((t) => ({ name: t.name, kind: t.kind, rate: t.rate, amount: t.amount })),
      taxTotal: calc.taxTotal,
      vatRate: calc.vatRate,
      vatMode: calc.mode,
      pricesIncludeTax: calc.mode === 'inclus',
      vatApplicable: calc.taxes.length > 0,
      currency: db.settings.currency || 'FCFA',
      vat: calc.vat,
      total: calc.total,
      paid: sale ? round(sale.paid) : round(b.paid ?? 0),
      status: 'émise',
      note: String(b.note || ''),
      source: sale ? 'sale' : (b.source === 'capture' ? 'capture' : 'manual'),
      sourceRef: String(b.sourceRef || '').slice(0, 60),
      sourceDate: String(b.sourceDate || '').slice(0, 40),
      createdAt: nowISO(),
      createdBy: req.user.name,
    };
    if (!Array.isArray(db.invoices)) db.invoices = [];
    db.invoices.unshift(invoice);
    save({ immediate: true });
    postEntry(db, {
      journal: 'VE', date: invoice.createdAt, label: `Facture ${invoice.number}`,
      ref: invoice.id, storeId: invoice.storeId, user: req.user.name,
      lines: [
        { account: '411', label: `Client ${invoice.clientName}`, debit: invoice.total },
        ...calc.taxes.map((t) => ({ account: '443', label: `${t.name} facturée`, credit: t.amount })),
        { account: '701', label: 'Ventes de marchandises', credit: invoice.total - calc.taxTotal },
      ],
    });
    audit({ action: 'invoice_create', actor: req.user, storeId: invoice.storeId, target: invoice.id, label: `Facture ${invoice.number} — ${invoice.total}` });
    res.status(201).json({ invoice });
  }));

  app.post('/api/invoices/:id/cancel', requireAuth, wrap((req, res) => {
    if (!owner(req)) fail(403, 'Annulation de facture réservée au propriétaire');
    const db = getDb();
    const inv = (db.invoices || []).find((i) => i.id === req.params.id);
    if (!inv) fail(404, 'Facture introuvable');
    if (inv.status === 'annulée') fail(409, 'Facture déjà annulée');
    inv.status = 'annulée';
    inv.cancelledAt = nowISO();
    inv.cancelReason = String(req.body?.reason || '');
    const cancelledInfo = invoiceVatInfo(inv);
    postEntry(db, {
      journal: 'OD', date: inv.cancelledAt, label: `Annulation facture ${inv.number}`,
      ref: inv.id, storeId: inv.storeId, user: req.user.name,
      lines: [
        { account: '701', label: 'Annulation vente', debit: inv.total - cancelledInfo.taxTotal },
        { account: '411', label: 'Annulation créance', credit: inv.total },
        ...cancelledInfo.taxes.map((t) => ({ account: '443', label: `Annulation ${t.name}`, debit: t.amount })),
      ],
    });
    save({ immediate: true });
    audit({ action: 'invoice_cancel', actor: req.user, storeId: inv.storeId, target: inv.id, label: `Facture ${inv.number} annulée`, severity: 'warning' });
    res.json({ invoice: inv });
  }));

  /* Page imprimable de la facture (lien utilisé dans Comptabilité).
     Le jeton peut venir du header ou de ?token=... : la page s'ouvre dans
     un nouvel onglet, sans accès aux autres données de l'application. */
  app.get('/facture/:id', requireAuth, requirePerm('reports.view'), wrap((req, res) => {
    const db = getDb();
    const scope = scopeOf(req);
    const invoice = (db.invoices || []).find((i) => i.id === req.params.id);
    if (!invoice) fail(404, 'Facture introuvable');
    if (invoice.storeId && scope.id && invoice.storeId !== scope.id) {
      fail(403, 'Facture hors de la boutique courante');
    }
    res.set({
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
    });
    res.type('html').send(invoicePage(invoice, db));
  }));

  /* ------------------------- Multi-devises ----------------------- */
  app.get('/api/currency', requireAuth, wrap((req, res) => {
    const db = getDb();
    res.json({
      main: db.settings.currency || 'FCFA',
      secondary: db.settings.secondaryCurrency || '',
      rate: Number(db.settings.secondaryRate || 0),
      enabled: !!db.settings.secondaryEnabled,
      sample: convert(10000, db),
    });
  }));

  app.put('/api/currency', requireAuth, wrap((req, res) => {
    if (!owner(req)) fail(403, 'Réglages réservés au propriétaire');
    const db = getDb();
    const b = req.body || {};
    const rate = Number(b.rate || 0);
    if (b.enabled && (!(rate > 0) || !String(b.secondary || '').trim())) {
      fail(400, 'Indiquez la devise secondaire et un taux supérieur à 0');
    }
    db.settings.secondaryEnabled = !!b.enabled;
    db.settings.secondaryCurrency = String(b.secondary || '').trim().toUpperCase().slice(0, 6);
    db.settings.secondaryRate = rate;
    save();
    audit({ action: 'settings_update', actor: req.user, label: `Devise secondaire ${db.settings.secondaryCurrency || 'désactivée'} (taux ${rate})` });
    res.json({ ok: true, ...convert(10000, db) });
  }));

  /* ---------------------- Paramètres comptables ------------------ */
  app.put('/api/accounting/settings', requireAuth, wrap((req, res) => {
    if (!owner(req)) fail(403, 'Réglages réservés au propriétaire');
    const db = getDb();
    const b = req.body || {};
    for (const k of ['companyTaxId', 'companyRccm', 'vatNumber', 'invoicePrefix']) {
      if (b[k] !== undefined) db.settings[k] = String(b[k]).slice(0, 40);
    }
    for (const k of ['vatEnabled', 'invoicesEnabled']) {
      if (b[k] !== undefined) db.settings[k] = !!b[k];
    }
    if (b.vatRate !== undefined) db.settings.vatRate = Math.min(30, Math.max(0, Number(b.vatRate)));
    if (['exclu', 'inclus'].includes(b.vatMode)) db.settings.vatMode = b.vatMode;
    if (b.additionalTaxes !== undefined) db.settings.additionalTaxes = sanitizeAdditionalTaxes(b.additionalTaxes);
    save();
    audit({ action: 'settings_update', actor: req.user, label: 'Réglages comptables modifiés' });
    res.json({ ok: true });
  }));
}
