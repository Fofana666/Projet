/* ===================================================================
   GestiStock — générateur de la démo publique (GitHub Pages)
   -------------------------------------------------------------------
   Interroge un serveur GestiStock réel et enregistre les réponses de
   l'API dans public/demo/api.json. La page public/demo/ rejoue ensuite
   ces réponses : la démo est donc une application STATIQUE, sans serveur,
   mais avec de vraies données et de vrais écrans.

   Usage :
     GESTISTOCK_URL=http://localhost:3100 node tools/demo-snapshot.mjs
   =================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.GESTISTOCK_URL || 'http://localhost:3100';
const OUT = path.join(ROOT, 'public', 'demo', 'api.json');

/* Comptes de démonstration : nom → code PIN (jamais exposés dans la démo) */
const ACCOUNTS = [
  { key: 'owner', name: 'Awa', pin: '1234', label: 'Propriétaire' },
  { key: 'gerant', name: 'Adama', pin: '5555', label: 'Gérant' },
  { key: 'caissier', name: 'Koffi', pin: '1111', label: 'Caissier' },
  { key: 'magasinier', name: 'Fatou', pin: '2222', label: 'Magasinier' },
];

const login = async (name, pin) => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, pin }),
  });
  const data = await res.json();
  if (!data.token) throw new Error(`Connexion ${name} impossible : ${JSON.stringify(data)}`);
  return data;
};

const get = async (token, endpoint, store) => {
  const headers = { Authorization: `Bearer ${token}` };
  if (store) headers['X-Store-Id'] = store;
  const res = await fetch(BASE + endpoint, { headers });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 200) }; }
  if (res.status !== 200) throw new Error(`${endpoint} → ${res.status} ${text.slice(0, 120)}`);
  return data;
};

/* Toutes les lectures faites par l'application, avec leurs variantes */
const ENDPOINTS = [
  '/api/auth/me',
  '/api/settings',
  '/api/stores',
  '/api/notifications?limit=40',
  '/api/notifications?limit=200',
  '/api/users',
  '/api/stats/dashboard',
  '/api/stats/overview?days=7',
  '/api/stats/overview?days=30',
  '/api/stats/overview?days=1',
  '/api/stats/report?days=7',
  '/api/stats/report?days=30',
  '/api/stats/report?days=1',
  '/api/stats/products?days=7',
  '/api/stats/products?days=30',
  '/api/insights',
  '/api/live/sales',
  '/api/live/health',
  '/api/live/day',
  '/api/sales/mine',
  '/api/sales/by-cashier?days=1',
  '/api/sales/by-cashier?days=7',
  '/api/sales/by-cashier?days=30',
  '/api/sales?limit=60',
  '/api/sales?limit=20',
  '/api/sales?limit=1',
  '/api/sales?limit=200',
  '/api/products',
  '/api/products?active=0',
  '/api/categories',
  '/api/clients',
  '/api/suppliers',
  '/api/purchases',
  '/api/expenses',
  '/api/expenses/summary',
  '/api/accounting/balance?year=YEAR',
  '/api/accounting/entries?year=YEAR&limit=60',
  '/api/invoices',
  '/api/promotions',
  '/api/loyalty',
  '/api/stock-counts',
  '/api/cash-sessions?limit=20',
  '/api/movements?limit=30',
  '/api/backups',
  '/api/audit?limit=40',
  '/api/security/state',
  '/api/security/sessions',
  '/api/ai/overview',
  '/api/alerts/status',
  '/api/currency',
  '/api/lots?limit=500&filter=all',
  '/api/lots?limit=500&filter=active',
  '/api/lots?limit=500&filter=expiring',
  '/api/lots?limit=500&filter=expired',
  '/api/lots?limit=500&filter=disposed',
  '/api/returns',
  '/api/stats/inventory?days=7',
  '/api/stats/inventory?days=30',
  '/api/stats/inventory?days=90',
  '/api/payment-orders?limit=200',
  '/api/payments/providers',
  '/api/payments/reconciliation',
  '/api/replenishments?limit=200',
  '/api/replenishments/suggestions',
  '/api/subscription',
];

const year = new Date().getFullYear();
const out = {
  generatedAt: new Date().toISOString(),
  app: 'GestiStock',
  year,
  accounts: {},
  users: {},   // réponses indexées par rôle
};

for (const acc of ACCOUNTS) {
  const session = await login(acc.name, acc.pin);
  const store = session.store?.id || session.stores?.[0]?.id || '';
  out.accounts[acc.key] = {
    key: acc.key,
    name: session.user.name,
    role: session.user.role,
    stores: session.stores || [],
    store,
    roleLabel: session.user.roleLabel || '',
    settings: session.settings || {},
  };
  const me = await get(session.token, '/api/auth/me', store);
  out.accounts[acc.key].roleLabel = me?.user?.roleLabel || acc.label || session.user.role;
  const dump = {};
  for (const raw of ENDPOINTS) {
    const endpoint = raw.replace('YEAR', year);
    try {
      dump[endpoint] = await get(session.token, endpoint, store);
    } catch (err) {
      console.warn(`  ⚠️  ${acc.name} ${endpoint} : ${err.message}`);
    }
  }
  out.users[acc.key] = dump;
  console.log(`✅ ${acc.name} (${out.accounts[acc.key].roleLabel}) : ${Object.keys(dump).length} réponses`);
}

/* Une commande de paiement en ligne payée en mode démonstration (page /p/:token) :
   la démo montre ainsi une vente « en ligne » et son rapprochement, sans réseau. */
const ownerToken = (await login('Awa', '1234'));
try {
  const ownerStore = ownerToken.store?.id || ownerToken.stores?.[0]?.id || '';
  const products = out.users.owner['/api/products'] || [];
  const product = products.find((p) => p.kind !== 'service' && Number(p.stock || 0) > 0);
  if (product && out.users.owner['/api/settings']?.onlinePaymentsEnabled) {
    const res = await fetch(`${BASE}/api/payment-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken.token}`, 'X-Store-Id': ownerStore },
      body: JSON.stringify({
        items: [{ productId: product.id, qty: 1 }],
        customerName: 'Client en ligne',
        customerPhone: '+225 07 11 22 33',
      }),
    });
    const order = await res.json();
    if (order?.token) {
      await fetch(`${BASE}/api/payment-orders/public/${order.token}/demo-pay`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ outcome: 'paid' }),
      });
      console.log(`💳 Commande en ligne ${order.number} payée (mode démonstration)`);
      const again = {};
      for (const raw of ['/api/payment-orders?limit=200', '/api/payments/reconciliation', '/api/sales?limit=200', '/api/notifications?limit=200']) {
        try { again[raw] = await get(ownerToken.token, raw, ownerStore); } catch { /* ignoré */ }
      }
      Object.assign(out.users.owner, again);
    } else {
      console.warn(`  ⚠️  commande en ligne non créée : ${order?.error || res.status}`);
    }
  }
} catch (err) {
  console.warn(`  ⚠️  paiement de démonstration : ${err.message}`);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
/* Variante importable directement par la démo (aucun fetch : fonctionne sur
   n'importe quel hébergement statique, même à MIME type incertain). */
fs.writeFileSync(
  path.join(path.dirname(OUT), 'api-data.js'),
  `/* Généré par tools/demo-snapshot.mjs — ne pas éditer à la main. */\n`
  + `export const demoData = ${JSON.stringify(out)};\n`,
);
const size = fs.statSync(OUT).size;
console.log(`📦 ${path.relative(ROOT, OUT)} — ${(size / 1024).toFixed(0)} Ko`);
