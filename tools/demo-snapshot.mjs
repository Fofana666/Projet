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
  { key: 'owner', name: 'Awa', pin: '1234' },
  { key: 'gerant', name: 'Adama', pin: '5555' },
  { key: 'caissier', name: 'Koffi', pin: '1111' },
  { key: 'magasinier', name: 'Fatou', pin: '2222' },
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
  '/api/ai/overview',
  '/api/alerts/status',
  '/api/currency',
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
    roleLabel: session.user.roleLabel || '',
    stores: session.stores || [],
    store,
    settings: session.settings || {},
  };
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
  console.log(`✅ ${acc.name} (${acc.role}) : ${Object.keys(dump).length} réponses`);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
const size = fs.statSync(OUT).size;
console.log(`📦 ${path.relative(ROOT, OUT)} — ${(size / 1024).toFixed(0)} Ko`);
