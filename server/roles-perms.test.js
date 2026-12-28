import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateAccessCode } from '../public/js/roles.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function permsOfServer() {
  const src = read('server/auth.js');
  const block = src.slice(src.indexOf('export const ROLES'));
  const out = {};
  for (const role of ['owner', 'caissier', 'gerant', 'magasinier', 'developer']) {
    const m = block.match(new RegExp(`${role}: \\{[\\s\\S]*?perms:\\s*\\[([^\\]]*)\\]`));
    assert.ok(m, `rôle serveur introuvable : ${role}`);
    out[role] = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  }
  return out;
}

function permsOfClient() {
  const src = read('public/js/roles.js');
  const block = src.slice(src.indexOf('export const ROLE_PERMS'));
  const out = {};
  for (const role of ['owner', 'caissier', 'gerant', 'magasinier', 'developer']) {
    const m = block.match(new RegExp(`${role}: \\[([^\\]]*)\\]`));
    assert.ok(m, `rôle client introuvable : ${role}`);
    out[role] = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  }
  return out;
}

test('matrice des rôles : écran et serveur appliquent exactement les mêmes droits', () => {
  const server = permsOfServer();
  const client = permsOfClient();
  assert.deepEqual(client, server);

  /* Propriétaire : tout, et seul à gérer l’équipe et les codes. */
  assert.ok(server.owner.includes('*'));
  assert.ok(server.owner.includes('users.manage'));

  /* Gérant : caisse + suivi de sa boutique, jamais l’équipe ni la compta. */
  for (const p of ['pos.use', 'sales.create', 'sales.view.own', 'reports.store', 'reports.stock', 'products.view']) {
    assert.ok(server.gerant.includes(p), `gérant devrait avoir ${p}`);
  }
  for (const p of ['users.manage', 'settings.manage', 'reports.view', 'purchases.manage']) {
    assert.ok(!server.gerant.includes(p), `gérant ne devrait pas avoir ${p}`);
  }

  /* Caissier : caisse seulement, aucune gestion de stock ni d’équipe. */
  assert.ok(server.caissier.includes('pos.use') && server.caissier.includes('sales.create'));
  for (const p of ['stock.manage', 'purchases.manage', 'users.manage', 'settings.manage', 'reports.view', 'reports.stock']) {
    assert.ok(!server.caissier.includes(p), `caissier ne devrait pas avoir ${p}`);
  }

  /* Magasinier : stock seulement, aucun accès caisse/ventes. */
  for (const p of ['products.view', 'stock.manage', 'purchases.manage', 'suppliers.manage', 'reports.stock']) {
    assert.ok(server.magasinier.includes(p), `magasinier devrait avoir ${p}`);
  }
  for (const p of ['pos.use', 'sales.create', 'sales.view.own', 'users.manage', 'clients.manage']) {
    assert.ok(!server.magasinier.includes(p), `magasinier ne devrait pas avoir ${p}`);
  }
});

test('générateur de codes d’accès : 6 chiffres, jamais un code faible', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const code = generateAccessCode();
    assert.match(code, /^\d{6}$/);
    assert.ok(!['123456', '654321', '111111', '000000', '123123', '112233'].includes(code), code);
    assert.ok(!/^(\d)\1+$/.test(code), code);
    seen.add(code);
  }
  assert.ok(seen.size > 200, 'les codes générés doivent être variés');
});
