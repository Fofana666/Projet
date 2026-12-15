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

export function vatOf(amount, db = getDb()) {
  const s = db.settings;
  if (!s.vatEnabled) return 0;
  const rate = Number(s.vatRate || 18);
  if (s.vatMode === 'inclus') return round(amount - amount / (1 + rate / 100));
  return round(amount * (rate / 100));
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
      ? sale.items.map((it) => ({ name: it.name, qty: it.qty, price: it.price, lineTotal: it.lineTotal }))
      : (Array.isArray(b.items) ? b.items : []).map((it) => ({
        name: String(it.name || 'Article'),
        qty: Number(it.qty || 1),
        price: round(it.price),
        lineTotal: round(Number(it.qty || 1) * Number(it.price || 0)),
      }));
    if (!items.length) fail(400, 'Aucune ligne à facturer');
    const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
    const vat = vatOf(subtotal, db);
    const total = db.settings.vatMode === 'inclus' ? subtotal : subtotal + vat;
    const invoice = {
      id: uid('inv_'),
      number: nextInvoiceNumber(db),
      storeId: writeStore(req)?.id || '',
      saleId: sale?.id || '',
      clientName: client?.name || String(b.clientName || 'Client comptant'),
      clientPhone: client?.phone || '',
      clientAddress: String(b.clientAddress || ''),
      items,
      subtotal,
      vatRate: Number(db.settings.vatRate || 0),
      vat,
      total,
      paid: sale ? round(sale.paid) : round(b.paid ?? 0),
      status: 'émise',
      note: String(b.note || ''),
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
        ...(vat ? [{ account: '443', label: 'TVA facturée', credit: vat }] : []),
        { account: '701', label: 'Ventes de marchandises', credit: invoice.total - vat },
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
    postEntry(db, {
      journal: 'OD', date: inv.cancelledAt, label: `Annulation facture ${inv.number}`,
      ref: inv.id, storeId: inv.storeId, user: req.user.name,
      lines: [
        { account: '701', label: 'Annulation vente', debit: inv.total - inv.vat },
        { account: '411', label: 'Annulation créance', credit: inv.total },
        ...(inv.vat ? [{ account: '443', label: 'Annulation TVA', debit: inv.vat }] : []),
      ],
    });
    save({ immediate: true });
    audit({ action: 'invoice_cancel', actor: req.user, storeId: inv.storeId, target: inv.id, label: `Facture ${inv.number} annulée`, severity: 'warning' });
    res.json({ invoice: inv });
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
    save();
    audit({ action: 'settings_update', actor: req.user, label: 'Réglages comptables modifiés' });
    res.json({ ok: true });
  }));
}
