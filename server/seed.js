import { getDb, save, uid, nowISO, defaultDb, defaultSettings, initializeStore, persistStore, backupNow } from './store.js';
import { hashPin } from './auth.js';
import { notify } from './events.js';
import { AUDIT_LABELS } from './audit.js';
import { chainAudit } from './firewall.js';
import { ensureSubscription, activateSubscription, paywallEnabled } from './billing.js';

/* ------------------------------------------------------------------ */
/*  Générateur de démonstration                                        */
/*  Usage : node server/seed.js            (ajoute si vide)            */
/*          node server/seed.js --reset    (efface puis recharge)      */
/*          node server/seed.js --empty    (efface tout, prêt à vendre)*/
/* ------------------------------------------------------------------ */

const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];
const daysAgo = (d, h = 10, m = 0) => {
  const x = new Date();
  x.setDate(x.getDate() - d);
  x.setHours(h, m, rand(60), 0);
  return x.toISOString();
};
const dateOnly = (x) => x.toISOString().slice(0, 10);

export function seedDemo({ blank = false } = {}) {
  const db = getDb();
  if (db.users.length > 0 && !blank) return false;

  const settings = {
    ...defaultSettings(),
    businessName: 'Boutique Awa',
    ownerName: 'Awa Traoré',
    address: 'Marché de Cocody, Abidjan',
    phone: '+225 07 00 00 00',
    currency: 'FCFA',
    receiptFooter: 'Merci de votre visite et à bientôt !',
    largeSaleThreshold: 20000,
    defaultAlertThreshold: 6,
    // Numéro du propriétaire renseigné à l'installation → alertes WhatsApp
    ownerPhone: '+2250700000000',
    ownerPhoneCountry: 'CI',
    alertsChannel: 'whatsapp',
    smsProvider: 'simule',
    alertMinAmount: 0,
    // Impression thermique d'un reçu 58 mm
    // API WhatsApp Business (à renseigner par le propriétaire dans Paramètres)
    waProvider: 'link',
    waPhoneNumberId: '',
    waToken: '',
    waVerifyToken: 'gestistock-demo',
    waApiVersion: 'v20.0',
    waSendPhoto: true,
    thermalEnabled: true,
    thermalWidth: '58',
    autoPrintThermal: false,
    taxRate: 0,
    // Intelligence (moteur local, gratuit) + protection du logiciel
    aiEnabled: true,
    aiProvider: 'local',
    aiCoverageDays: 14,
    aiSafetyDays: 3,
    aiBriefingHour: '07:00',
    employeeLock: true,
    requirePinForProductEdit: true,
    requirePinForStockAdjust: true,
    requirePinForExpense: true,
    requirePinForCancel: true,
    requirePinForReprint: false,
    maxExpenseEmployee: 5000,
    sessionHours: 8,
    maxLoginAttempts: 6,
    lockoutMinutes: 15,
    ownerUnlockMinutes: 10,
    minPinLength: 4,
    lastBackupAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    /* Nouveautés 1.14 : paiements en ligne (mode démonstration pour la vitrine),
       alertes de péremption, résumé quotidien et notifications push. */
    onlinePaymentsEnabled: true,
    paymentProvider: 'demo',
    paymentCountry: 'CI',
    paymentReserveStock: true,
    paymentAutoExpireMinutes: 30,
    paymentBaseUrl: '',
    expiryAlertDays: 7,
    pushEnabled: true,
    dailyReportHour: '20:00',
  };

  /* Deux boutiques pour la démonstration multi-boutiques */
  const mainStore = {
    id: uid('str_'),
    name: 'Boutique Awa — Cocody',
    address: 'Marché de Cocody, Abidjan',
    phone: '+225 07 00 00 00',
    manager: 'Awa Traoré',
    active: true,
    createdAt: daysAgo(60, 9),
  };
  const secondStore = {
    id: uid('str_'),
    name: 'Dépôt Awa — Yopougon',
    address: 'Yopougon Selmer, Abidjan',
    phone: '+225 05 00 00 00',
    manager: 'Fatou',
    active: true,
    createdAt: daysAgo(20, 9),
  };

  const mkUser = (name, pin, role, phone) => ({
    id: uid('usr_'), name, role, phone,
    pinHash: hashPin(pin), active: true,
    createdAt: daysAgo(60, 9),
  });

  const users = [
    mkUser('Awa', '1234', 'owner', '+225 07 00 00 00'),
    mkUser('Adama', '5555', 'gerant', '+225 03 00 00 00'),
    mkUser('Koffi', '1111', 'caissier', '+225 05 00 00 00'),
    mkUser('Fatou', '2222', 'magasinier', '+225 01 00 00 00'),
  ];
  // les codes de démonstration sont volontairement simples : on le signale
  users.forEach((u) => { u.pinWeak = true; });
  users[0].storeIds = [mainStore.id, secondStore.id];
  users[0].activeStoreId = mainStore.id;
  users[1].storeIds = [mainStore.id, secondStore.id]; // Adama gère les deux boutiques
  users[1].activeStoreId = mainStore.id;
  users[2].storeIds = [mainStore.id];          // Koffi tient la caisse principale
  users[2].activeStoreId = mainStore.id;
  users[3].storeIds = [mainStore.id, secondStore.id];
  users[3].activeStoreId = secondStore.id;     // Fatou s'occupe du dépôt

  const cats = [
    { id: uid('cat_'), name: 'Alimentation', color: '#f59e0b' },
    { id: uid('cat_'), name: 'Boissons', color: '#3b82f6' },
    { id: uid('cat_'), name: 'Hygiène', color: '#10b981' },
    { id: uid('cat_'), name: 'Divers', color: '#8b5cf6' },
  ].map((c) => ({ ...c, storeId: mainStore.id, createdAt: daysAgo(60) }));

  const [ali, boi, hyg, div] = cats.map((c) => c.id);

  const productDefs = [
    ['Riz parfumé 5 kg', ali, 4500, 3800, 26, 'sac'],
    ['Sucre en poudre 1 kg', ali, 750, 600, 48, 'paquet'],
    ['Huile Dinor 1 L', ali, 1600, 1300, 30, 'bouteille'],
    ['Lait Nido 400 g', ali, 2500, 2100, 18, 'boîte'],
    ['Spaghetti 500 g', ali, 500, 380, 64, 'paquet'],
    ['Pain de mie', ali, 1200, 950, 12, 'paquet'],
    ['Coca-Cola 1,5 L', boi, 1200, 900, 42, 'bouteille'],
    ['Eau minérale 1,5 L', boi, 400, 250, 96, 'bouteille'],
    ['Jus Ivoirien 1 L', boi, 1500, 1150, 24, 'brique'],
    ['Bière Beaufort 65 cl', boi, 1000, 750, 60, 'bouteille'],
    ['Savon Orpaillage', hyg, 300, 200, 80, 'pièce'],
    ['Dentifrice Signal', hyg, 1250, 950, 22, 'tube'],
    ['Papier hygiénique', hyg, 900, 650, 36, 'rouleau'],
    ['Piles LR6 (paire)', div, 1000, 700, 15, 'paquet'],
    ['Bougie', div, 150, 90, 120, 'pièce'],
    ['Recharge gaz 6 kg', div, 7500, 6500, 4, 'bouteille'],
    ['Détergent Omo 500 g', hyg, 1800, 1450, 9, 'sachet'],
    ['Thon Petit Navire', ali, 1100, 850, 3, 'boîte'],
  ];

  const products = productDefs.map(([name, categoryId, price, cost, stock, unit], i) => ({
    id: uid('prd_'),
    storeId: mainStore.id,
    name,
    sku: `P${String(i + 1).padStart(4, '0')}`,
    barcode: String(6000000000000 + i * 137),
    categoryId,
    unit,
    price,
    cost,
    stock,
    /* stock minimum : seuil d'alerte propre à l'article */
    alertThreshold: stock <= 12 ? stock + 3 : 5,   // les articles faibles passent sous le minimum
    supplierId: '',
    active: true,
    createdAt: daysAgo(50 - i),
    updatedAt: daysAgo(1),
  }));

  /* Quelques produits propres au dépôt (multi-boutiques) */
  const depotDefs = [
    ['Riz parfumé 5 kg', 4500, 3800, 14, 'sac'],
    ['Sucre en poudre 1 kg', 750, 600, 30, 'paquet'],
    ['Eau minérale 1,5 L', 400, 250, 72, 'bouteille'],
    ['Savon Orpaillage', 300, 200, 45, 'pièce'],
    ['Bougie', 150, 90, 60, 'pièce'],
    ['Huile Dinor 1 L', 1600, 1300, 12, 'bouteille'],
  ];
  depotDefs.forEach(([name, price, cost, stock, unit], i) => {
    const base = products.find((p) => p.name === name);
    products.push({
      id: uid('prd_'),
      storeId: secondStore.id,
      name,
      sku: `D${String(i + 1).padStart(4, '0')}`,
      barcode: String(6100000000000 + i * 211),
      categoryId: base?.categoryId || cats[0].id,
      unit,
      price, cost, stock,
      alertThreshold: stock <= 15 ? stock + 2 : 5,
      supplierId: '',
      active: true,
      createdAt: daysAgo(18 - i),
      updatedAt: daysAgo(1),
    });
  });

  /* Variantes de démonstration : tailles / contenances, avec leur propre prix et stock */
  const variantDefs = [
    ['Coca-Cola 1,5 L', [['Bouteille 1,5 L', 1200, 30], ['Canette 33 cl', 500, 12]]],
    ['Spaghetti 500 g', [['500 g', 500, 40], ['1 kg', 950, 24]]],
    ['Savon Orpaillage', [['Petit format 100 g', 200, 50], ['Grand format 250 g', 300, 30]]],
  ];
  for (const [name, variants] of variantDefs) {
    const product = products.find((p) => p.name === name && p.storeId === mainStore.id);
    if (!product) continue;
    product.variants = variants.map(([vname, price, stock]) => ({
      id: uid('var_'), name: vname, sku: '', barcode: '', price, cost: product.cost,
      stock, active: true,
    }));
  }

  /* Lots de marchandises : certains sans souci, un bientôt périmé, un périmé */
  const mkLot = (productName, number, expiresInDays, qty, supplierName) => {
    const product = products.find((p) => p.name === productName && p.storeId === mainStore.id);
    if (!product) return null;
    return {
      id: uid('lot_'), productId: product.id, productName: product.name, storeId: product.storeId,
      number, expiresAt: expiresInDays === null ? '' : dateOnly(new Date(Date.now() + expiresInDays * 86400000)),
      qty, remainingQty: qty, cost: product.cost, supplierName,
      receivedAt: daysAgo(10, 9), actor: 'Awa', status: 'active',
    };
  };
  const lots = [
    mkLot('Lait Nido 400 g', 'L-2601', 4, 12, 'Grossiste Adjamé'),
    mkLot('Pain de mie', 'L-2602', -2, 6, 'Grossiste Adjamé'),
    mkLot('Dentifrice Signal', 'L-2603', 120, 20, 'Brasco Distribution'),
    mkLot('Spaghetti 500 g', 'L-2604', 45, 50, 'Marché de gros'),
    mkLot('Thon Petit Navire', 'L-2605', 12, 10, 'Grossiste Adjamé'),
  ].filter(Boolean);

  /* Demandes de réassort de démonstration (le dépôt demande à la boutique principale) */
  const replenishments = [
    {
      id: uid('rep_'), number: 'RA-2026-0001', fromStoreId: mainStore.id, fromStoreName: mainStore.name,
      toStoreId: secondStore.id, toStoreName: secondStore.name, status: 'pending',
      items: (() => {
        const p = products.find((x) => x.name === 'Bougie' && x.storeId === secondStore.id);
        if (!p) return [];
        return [{
          productId: p.id, name: p.name, sku: p.sku || '', barcode: p.barcode || '', unit: p.unit || 'pièce',
          price: Number(p.price || 0), cost: Number(p.cost || 0), quantity: 20,
          sourceProductId: products.find((x) => x.name === 'Bougie' && x.storeId === mainStore.id)?.id || null,
          sourceProductName: 'Bougie', sourceAvailable: 60,
        }];
      })(),
      note: 'Ventes du week-end', priority: 'normale', createdBy: 'Fatou', createdById: users[3].id,
      createdAt: daysAgo(1, 10), decidedAt: null, decidedBy: '', decisionNote: '', transferId: null,
    },
  ].filter((r) => r.items.length);

  const clients = [
    { id: uid('cli_'), name: 'Mariam Koné', phone: '+225 07 11 22 33', note: 'Voisine du quartier' },
    { id: uid('cli_'), name: 'Ibrahim Diallo', phone: '+225 05 44 55 66', note: 'Achète souvent à crédit' },
    { id: uid('cli_'), name: 'Restaurant Chez Tanti', phone: '+225 01 77 88 99', note: 'Client professionnel' },
    { id: uid('cli_'), name: 'Client comptoir', phone: '', note: '' },
  ].map((c) => ({ ...c, storeId: mainStore.id, createdAt: daysAgo(45) }));

  const suppliers = [
    { id: uid('sup_'), name: 'Grossiste Adjamé', phone: '+225 27 20 00 00', note: 'Livraison le lundi' },
    { id: uid('sup_'), name: 'Brasco Distribution', phone: '+225 27 21 00 00', note: 'Boissons' },
    { id: uid('sup_'), name: 'Marché de gros', phone: '', note: '' },
  ].map((s) => ({ ...s, createdAt: daysAgo(50) }));

  /* ---- ventes historiques ---- */
  const sales = [];
  const movements = [];
  const cashiers = [users[2], users[0]];
  const methods = ['espèces', 'espèces', 'espèces', 'mobile money', 'crédit'];
  let seq = 0;
  let seqSecond = 0;

  for (let d = 13; d >= 0; d -= 1) {
    const nb = 2 + rand(5) + (d % 7 === 0 ? 2 : 0);
    for (let k = 0; k < nb; k += 1) {
      const cashier = pick(cashiers);
      const nItems = 1 + rand(4);
      const items = [];
      const used = new Set();
      for (let j = 0; j < nItems; j += 1) {
        const p = pick(products);
        if (used.has(p.id)) continue;
        used.add(p.id);
        const qty = 1 + rand(3);
        items.push({
          productId: p.id, name: p.name, qty,
          price: p.price, cost: p.cost, lineTotal: qty * p.price,
        });
      }
      if (!items.length) continue;
      const subtotal = items.reduce((s, it) => s + it.lineTotal, 0);
      const discount = Math.random() < 0.12 ? Math.round((subtotal * 0.05) / 50) * 50 : 0;
      const total = subtotal - discount;
      let method = pick(methods);
      if (total > 15000) method = pick(['espèces', 'mobile money']);
      const client = method === 'crédit' ? pick(clients.slice(0, 3)) : null;
      const paid = method === 'crédit' ? (Math.random() < 0.5 ? 0 : Math.round(total * 0.5)) : total;
      const inSecond = Math.random() < 0.22;
      const store = inSecond ? secondStore : mainStore;
      const storeSeq = inSecond ? ++seqSecond : seq += 1;
      const sale = {
        id: uid('sal_'),
        storeId: store.id,
        storeName: store.name,
        number: `${inSecond ? 'DP' : 'VT'}-${String(storeSeq).padStart(4, '0')}`,
        items,
        subtotal,
        discount,
        tax: 0,
        total,
        paid,
        change: Math.max(0, paid - total),
        paymentMethod: method,
        clientId: client?.id || '',
        clientName: client?.name || '',
        cashierId: cashier.id,
        cashierName: cashier.name,
        note: '',
        cancelled: false,
        createdAt: daysAgo(d, 8 + rand(10), rand(60)),
      };
      if (Math.random() < 0.03) {
        sale.cancelled = true;
        sale.cancelledAt = daysAgo(d, 18);
        sale.cancelledBy = 'Awa';
        sale.cancelReason = 'Erreur de saisie';
      }
      sales.push(sale);
      if (!sale.cancelled) {
        for (const it of items) {
          movements.push({
            storeId: store.id,
            id: uid('mvt_'), productId: it.productId, productName: it.name,
            type: 'out', qty: it.qty, before: 0, after: 0,
            reason: `Vente ${sale.number}`, actor: cashier.name,
            ref: sale.id, createdAt: sale.createdAt,
          });
        }
      }
    }
  }
  sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  /* ---- achats ---- */
  const purchases = [{
    id: uid('pur_'),
    storeId: mainStore.id,
    number: 'AC-0001',
    supplierId: suppliers[0].id,
    supplierName: suppliers[0].name,
    items: [
      { productId: products[0].id, name: products[0].name, qty: 20, unitCost: 3800, lineTotal: 76000 },
      { productId: products[4].id, name: products[4].name, qty: 50, unitCost: 380, lineTotal: 19000 },
    ],
    total: 95000,
    paid: 95000,
    note: 'Réassort mensuel',
    createdBy: 'Fatou',
    createdAt: daysAgo(6, 9),
  }, {
    id: uid('pur_'),
    storeId: mainStore.id,
    number: 'AC-0002',
    supplierId: suppliers[1].id,
    supplierName: suppliers[1].name,
    items: [
      { productId: products[6].id, name: products[6].name, qty: 24, unitCost: 900, lineTotal: 21600 },
      { productId: products[7].id, name: products[7].name, qty: 60, unitCost: 250, lineTotal: 15000 },
    ],
    total: 36600,
    paid: 20000,
    note: 'Solde à régler la semaine prochaine',
    createdBy: 'Fatou',
    createdAt: daysAgo(3, 11),
  }];

  /* ---- dépenses ---- */
  const expenses = [
    { id: uid('exp_'), storeId: mainStore.id, label: 'Loyer boutique', category: 'Loyer', amount: 45000, note: '', createdBy: 'Awa', createdAt: daysAgo(9, 8) },
    { id: uid('exp_'), storeId: mainStore.id, label: 'Électricité (CIE)', category: 'Électricité', amount: 18500, note: '', createdBy: 'Awa', createdAt: daysAgo(5, 10) },
    { id: uid('exp_'), storeId: mainStore.id, label: 'Transport marchandises', category: 'Transport', amount: 6000, note: '', createdBy: 'Fatou', createdAt: daysAgo(2, 15) },
    { id: uid('exp_'), storeId: mainStore.id, label: 'Sachets et emballages', category: 'Fournitures', amount: 4500, note: '', createdBy: 'Koffi', createdAt: daysAgo(1, 9) },
  ];

  /* ---- notifications récentes ---- */
  const recent = sales.slice(0, 12);
  const notifications = recent.map((s) => ({
    id: uid('ntf_'), type: 'sale', storeId: s.storeId,
    title: `Vente ${s.number} — ${s.total.toLocaleString('fr-FR')} FCFA`,
    message: s.items.map((it) => `${it.qty}× ${it.name}`).join(', '),
    actor: s.cashierName, severity: 'success',
    meta: { saleId: s.id, total: s.total },
    read: false, readBy: [], createdAt: s.createdAt,
  }));
  notifications.unshift({
    id: uid('ntf_'), type: 'low_stock', storeId: mainStore.id,
    title: `Stock bas : ${products[17].name}`,
    message: `Il ne reste que 3 boîte(s) de « ${products[17].name} ».`,
    actor: 'Système', severity: 'warning',
    meta: { productId: products[17].id }, read: false, readBy: [],
    createdAt: daysAgo(0, 8, 15),
  });
  notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const fresh = defaultDb();
  const next = {
    ...fresh,
    meta: { ...fresh.meta, currentStoreId: mainStore.id, schema: 2 },
    stores: [mainStore, secondStore],
    outbox: [{
      id: uid('out_'), type: 'sale', to: '+2250700000000', channel: 'whatsapp',
      message: `[Boutique Awa] Vente VT-0060 — 13 650 FCFA\n2× Riz parfumé 5 kg\nEncaissé par Koffi · espèces`,
      meta: { amount: 13650 }, status: 'sent', provider: 'simule',
      attempts: 1, lastError: '', createdAt: daysAgo(0, 9), sentAt: daysAgo(0, 9),
    }],
    settings,
    users,
    categories: cats,
    products,
    movements: movements.slice(0, 400),
    sales,
    purchases,
    suppliers,
    clients,
    expenses,
    notifications,
    lots,
    replenishments,
    audit: seedAudit({ users, mainStore, products, sales }),
  };
  Object.assign(db, next);
  chainAudit();   // scelle le journal de démonstration (chaîne d'empreintes)
  /* Abonnement de démonstration : instance abonnée (offre annuelle), donc
     l’application de démo s’ouvre directement sur les menus. */
  if (paywallEnabled(db.settings)) {
    db.subscription = null;
    ensureSubscription(db);
    activateSubscription({
      id: 'pay_seed_sub_annual', purpose: 'subscription', number: 'ABO-DEMO-0001',
      planId: 'annual', planName: 'Abonnement annuel', period: 'year', periodDays: 365,
      total: Number(db.settings.subscriptionAnnualPrice ?? 50000), currency: db.settings.currency || 'FCFA',
      status: 'paid', paidAt: nowISO(), storeId: mainStore.id,
    }, { actorName: 'Démonstration' });
  }
  save({ immediate: true });
  return true;
}


/* Journal d'audit de démonstration : quelques corrections tracées */
function seedAudit({ users, mainStore, products, sales }) {
  const owner = users.find((u) => u.role === 'owner');
  const cashier = users.find((u) => u.role === 'caissier');
  const mk = (o) => ({
    id: uid('aud_'),
    actorId: o.actor.id,
    actorName: o.actor.name,
    actorRole: o.actor.role,
    storeId: mainStore.id,
    target: o.target || '',
    before: o.before || null,
    after: o.after || null,
    reason: o.reason || '',
    ownerAuthorized: !!o.ownerAuthorized,
    severity: o.severity || 'info',
    ...o,
  });
  const entries = [
    mk({
      action: 'stock_adjust', actor: cashier, target: products[17].id,
      label: products[17].name, before: { stock: 6 }, after: { stock: 3 },
      reason: 'Inventaire', ownerAuthorized: true, severity: 'info',
      createdAt: daysAgo(2, 18, 20),
    }),
    mk({
      action: 'product_update', actor: owner, target: products[8].id,
      label: products[8].name, before: { price: 2400 }, after: { price: 2500 },
      reason: 'Nouveau tarif fournisseur', severity: 'info',
      createdAt: daysAgo(4, 9, 5),
    }),
    mk({
      action: 'sale_cancel', actor: cashier, target: sales.find((s) => s.cancelled)?.id || '',
      label: 'Vente annulée (erreur de saisie)',
      before: { total: 2400 }, after: { cancelled: true },
      reason: 'Article scanné deux fois', ownerAuthorized: true, severity: 'warning',
      createdAt: daysAgo(6, 17, 40),
    }),
    mk({
      action: 'stock_adjust_denied', actor: cashier, label: 'Tentative refusée : Correction de stock',
      reason: 'Code PIN propriétaire incorrect', severity: 'danger',
      createdAt: daysAgo(2, 18, 19),
    }),
    mk({
      action: 'login', actor: owner, label: `${owner.name} s’est connecté(e)`,
      createdAt: daysAgo(0, 7, 30),
    }),
  ];
  return entries
    .map((e) => ({ actionLabel: AUDIT_LABELS[e.action] || e.action, ...e }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function emptyAll() {
  const db = getDb();
  const secret = db.meta.secret;
  const blank = defaultDb();
  blank.meta.secret = secret;
  Object.assign(db, blank);
  save({ immediate: true });
}

/* Exécution en ligne de commande */
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  try {
    await initializeStore();
    const args = process.argv.slice(2);
    if (args.includes('--empty')) {
      await backupNow('avant-reset');
      emptyAll();
      await persistStore();
      console.log('🧹 Base vidée. Ouvrez l’application pour créer votre commerce.');
    } else {
      if (args.includes('--reset')) {
        await backupNow('avant-reset');
        emptyAll();
      }
      const ok = seedDemo();
      await persistStore();
      console.log(ok
        ? '✅ Données de démonstration chargées.\n   Propriétaire : Awa / PIN 1234\n   Gérant : Adama / PIN 5555\n   Caissier : Koffi / PIN 1111\n   Magasinier : Fatou / PIN 2222'
        : 'ℹ️  La base contient déjà des utilisateurs, rien n’a été modifié.');
    }
  } catch (error) {
    console.error('Seed GestiStock refusé :', error.message);
    process.exitCode = 1;
  }
}
