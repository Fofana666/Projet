import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let expressAvailable = true;
try { require.resolve('express'); } catch { expressAvailable = false; }
const root = fileURLToPath(new URL('../', import.meta.url));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(base, child, logs) {
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`Serveur arrêté (${child.exitCode}) : ${logs()}`);
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* démarrage */ }
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  throw new Error(`Serveur non prêt : ${logs()}`);
}

const plain = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ');

/* Le document remis au client (reçu caisse, ticket thermique, reçu public
   WhatsApp, facture officielle) doit tout contenir : produit, quantité,
   prix de vente unitaire, remise, HT, TVA avec son taux, total, payé,
   rendu/reste, client et identifiants légaux du vendeur. */
test('documents clients complets : produit, quantité, prix de vente, HT, TVA détaillée et mentions', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-receipt-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      GESTISTOCK_DATA_DIR: dataDir,
      GESTISTOCK_RUNTIME: 'node',
      GESTISTOCK_BILLING: 'off',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 180));
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  await waitForHealth(base, child, () => output);

  async function request(route, { method = 'GET', token = '', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + route, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* HTML */ }
    return { status: res.status, data };
  }

  const setup = await request('/api/setup', {
    method: 'POST',
    body: {
      businessName: 'Boutique Complète', ownerName: 'Awa', pin: '739264', phone: '0700000000',
      ownerPhone: '0700000000', ownerPhoneCountry: 'CI', alertsChannel: 'app',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  /* TVA caisse 18 % + identifiants légaux + facture officielle activée */
  const st = await request('/api/settings', { method: 'PUT', token, body: { taxRate: 18 } });
  assert.equal(st.status, 200, JSON.stringify(st.data));
  const acct = await request('/api/accounting/settings', {
    method: 'PUT', token,
    body: {
      companyTaxId: 'CI-IFU-2026-001', companyRccm: 'CI-ABJ-2026-B-001', vatNumber: 'CI-TVA-18',
      vatEnabled: true, vatRate: 18, vatMode: 'exclu', invoicesEnabled: true,
    },
  });
  assert.equal(acct.status, 200, JSON.stringify(acct.data));

  const client = await request('/api/clients', {
    method: 'POST', token, body: { name: 'Koffi Mensah', phone: '0708091011' },
  });
  assert.equal(client.status, 201, JSON.stringify(client.data));

  const pA = await request('/api/products', {
    method: 'POST', token, body: { name: 'Riz parfumé 5kg', price: 10000, cost: 7000, stock: 20 },
  });
  assert.equal(pA.status, 201, JSON.stringify(pA.data));
  const pB = await request('/api/products', {
    method: 'POST', token, body: { name: 'Huile 1L', price: 5000, cost: 3500, stock: 20 },
  });
  assert.equal(pB.status, 201, JSON.stringify(pB.data));

  const promo = await request('/api/promotions', {
    method: 'POST', token, body: { label: 'Promo été', percent: 10, productId: pA.data.id },
  });
  assert.ok(promo.status < 300, JSON.stringify(promo.data));

  /* Vente : A en promo (9 000 au lieu de 10 000) ×2, B ×1, remise ticket 1 000.
     Sous-total 23 000 − remise 1 000 = HT 22 000 ; TVA 18 % = 3 960 ; total 25 960. */
  const saleRes = await request('/api/sales', {
    method: 'POST', token,
    body: {
      items: [{ productId: pA.data.id, qty: 2 }, { productId: pB.data.id, qty: 1 }],
      discount: 1000, clientId: client.data.id, paymentMethod: 'espèces', paid: 30000,
    },
  });
  assert.equal(saleRes.status, 201, JSON.stringify(saleRes.data));
  const sale = saleRes.data.sale;
  assert.equal(sale.taxRate, 18, 'le taux TVA est figé sur la vente');
  assert.equal(sale.items[0].price, 9000, 'prix de vente promo appliqué');
  assert.equal(sale.items[0].saved, 2000);
  assert.equal(sale.subtotal, 23000);
  assert.equal(sale.total, 25960);
  assert.equal(sale.change, 4040);

  /* ---------- Ticket thermique ---------- */
  const th = await request(`/api/print/thermal/${sale.id}?width=58`, { token });
  assert.equal(th.status, 200, String(th.data).slice(0, 200));
  const thHtml = plain(th.data);
  for (const expected of [
    'IFU/NIF : CI-IFU-2026-001', 'RCCM : CI-ABJ-2026-B-001', 'N° TVA : CI-TVA-18',
    'Koffi Mensah', '0708091011',
    'Riz parfumé 5kg', '2 x 9 000', 'Promotion (Promo été)',
    'Huile 1L', '1 x 5 000',
    'Sous-total 23 000', 'Remise - 1 000', 'Total HT 22 000', 'TVA (18 %) 3 960',
    'TOTAL 25 960', 'Payé (espèces) 30 000', 'Rendu 4 040',
  ]) {
    assert.ok(thHtml.includes(expected), `ticket thermique : « ${expected} » manquant`);
  }

  /* ---------- Reçu public (lien WhatsApp /r/…) ---------- */
  const share = await request(`/api/sales/${sale.id}/share`, { method: 'POST', token, body: {} });
  assert.equal(share.status, 200, JSON.stringify(share.data));
  const pubRes = await fetch(base + share.data.url);
  assert.equal(pubRes.status, 200);
  const pubHtml = plain(await pubRes.text());
  for (const expected of [
    'Prix unit.', '9 000', 'Riz parfumé 5kg', 'Promotion : −2 000',
    'Total HT', '22 000', 'TVA (18 %)', '3 960',
    'Koffi Mensah', '0708091011', 'IFU/NIF : CI-IFU-2026-001',
    'Économies promotions : 2 000',
  ]) {
    assert.ok(pubHtml.includes(expected), `reçu public : « ${expected} » manquant`);
  }

  /* ---------- Facture officielle ---------- */
  const invRes = await request('/api/invoices', { method: 'POST', token, body: { saleId: sale.id } });
  assert.equal(invRes.status, 201, JSON.stringify(invRes.data));
  const invoice = invRes.data.invoice;
  assert.equal(invoice.items[0].promoLabel, 'Promo été', 'la promotion suit la ligne de facture');
  assert.equal(invoice.items[0].saved, 2000);
  const facRes = await fetch(`${base}/facture/${invoice.id}?token=${encodeURIComponent(token)}`);
  assert.equal(facRes.status, 200);
  const facHtml = plain(await facRes.text());
  for (const expected of [
    '9 000', 'Promotion (Promo été)', 'TVA 18 %', 'Mode de paiement', 'espèces',
    'Vendeur', 'Montant payé', 'Rendu', 'IFU / NIF', 'CI-IFU-2026-001',
    'Koffi Mensah', '0708091011',
  ]) {
    assert.ok(facHtml.includes(expected), `facture : « ${expected} » manquant`);
  }

  /* ---------- Facture A4 de la vente (grand format, imprimante classique) ---------- */
  const a4Res = await fetch(`${base}/api/print/invoice/${sale.id}?token=${encodeURIComponent(token)}`);
  assert.equal(a4Res.status, 200);
  const a4Html = plain(await a4Res.text());
  for (const expected of [
    'FACTURE', `N° ${sale.number}`, 'Boutique Complète', 'IFU/NIF : CI-IFU-2026-001',
    'RCCM : CI-ABJ-2026-B-001', 'N° TVA : CI-TVA-18',
    'Koffi Mensah', '0708091011',
    'Riz parfumé 5kg', 'Promotion (Promo été)', '9 000', '18 000', '18 %',
    'Huile 1L', '5 000',
    'Sous-total HT 23 000', 'Remise − 1 000', 'Total HT 22 000', 'TVA (18 %) 3 960',
    'Total TTC 25 960', 'Payé (espèces) 30 000', 'Rendu 4 040',
    'Signature / cachet', 'PAYÉE', 'Mode de paiement',
  ]) {
    assert.ok(a4Html.includes(expected), `facture A4 : « ${expected} » manquant`);
  }
  assert.match(a4Html, /@page\{size:A4/, 'format A4 explicite pour les grandes imprimantes');
  /* Sans session : refusé. Vente inconnue : 404. */
  assert.equal((await fetch(`${base}/api/print/invoice/${sale.id}`)).status, 401);
  assert.equal((await fetch(`${base}/api/print/invoice/introuvable?token=${encodeURIComponent(token)}`)).status, 404);

  /* ---------- Reçu caisse (POS) et détail vente : le code affiche bien le détail ---------- */
  const posSrc = fs.readFileSync(path.join(root, 'public/js/views/pos.js'), 'utf8');
  assert.match(posSrc, /Total HT/);
  assert.match(posSrc, /× \$\{fmt\(it\.price\)\}/, 'le reçu caisse affiche le prix de vente unitaire');
  assert.match(posSrc, /companyTaxId/, 'le reçu caisse affiche les identifiants légaux');
  const salesSrc = fs.readFileSync(path.join(root, 'public/js/views/sales.js'), 'utf8');
  assert.match(salesSrc, /Total HT/);
  /* La facture A4 est l’action principale (plus le ticket thermique imposé) */
  assert.match(posSrc, /\/api\/print\/invoice\//, 'la caisse ouvre la facture A4');
  assert.match(posSrc, /Facture A4/);
  assert.match(salesSrc, /\/api\/print\/invoice\//, 'le détail de vente ouvre la facture A4');
});
