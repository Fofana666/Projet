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

const plain = (html) => html.replace(/[\s\u00a0\u202f\u2009]+/g, ' ');

test('facture imprimable avec section TVA Côte d’Ivoire (18 %)', {
  skip: expressAvailable ? false : 'npm install requis pour le test HTTP Express',
}, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-invoice-'));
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
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* HTML */ }
    return { status: res.status, headers: res.headers, data, text };
  }

  const setup = await request('/api/setup', {
    method: 'POST',
    body: {
      businessName: 'Commerce Abidjan',
      ownerName: 'Awa',
      pin: '739264',
      phone: '0700000000',
      ownerPhone: '0700000000',
      ownerPhoneCountry: 'CI',
      alertsChannel: 'app',
      currency: 'FCFA',
    },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  const token = setup.data.token;

  /* Installation ivoirienne fraîche : TVA 18 % active, prix TTC par défaut. */
  const defaultCompany = await request('/api/invoices', { token });
  assert.equal(defaultCompany.status, 200, JSON.stringify(defaultCompany.data));
  assert.equal(defaultCompany.data.company.vatEnabled, true);
  assert.equal(defaultCompany.data.company.vatRate, 18);
  assert.equal(defaultCompany.data.company.vatMode, 'inclus');

  const settings = await request('/api/accounting/settings', {
    method: 'PUT',
    token,
    body: {
      companyTaxId: 'CI-1234567 X',
      companyRccm: 'CI-ABJ-2020-B-123',
      vatNumber: 'CI TVA 18',
      vatEnabled: true,
      vatRate: 18,
      vatMode: 'exclu',
      invoicesEnabled: true,
    },
  });
  assert.equal(settings.status, 200, JSON.stringify(settings.data));

  const created = await request('/api/invoices', {
    method: 'POST',
    token,
    body: {
      clientName: 'Client Test',
      items: [{ name: 'Prestation', qty: 1, price: 100000 }],
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const invoice = created.data.invoice;
  assert.equal(invoice.subtotal, 100000);
  assert.equal(invoice.vat, 18000);
  assert.equal(invoice.total, 118000);
  assert.equal(invoice.vatRate, 18);
  assert.equal(invoice.vatMode, 'exclu');
  assert.equal(invoice.vatApplicable, true);
  assert.equal(invoice.ht, 100000);
  assert.equal(invoice.taxTotal, 18000);
  assert.equal(invoice.pricesIncludeTax, false);
  assert.deepEqual(invoice.taxes, [{ name: 'TVA', kind: 'vat', rate: 18, amount: 18000 }]);

  /* Sans session : la page facture ne doit pas être publique. */
  const anonymous = await fetch(`${base}/facture/${invoice.id}`);
  assert.equal(anonymous.status, 401);

  /* Avec le jeton dans l’URL (ouverture dans un nouvel onglet depuis l’app) */
  const page = await fetch(`${base}/facture/${invoice.id}?token=${encodeURIComponent(token)}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') || '', /text\/html/);
  const html = plain(await page.text());
  assert.match(html, /FACTURE/);
  assert.match(html, new RegExp(escRegExp(invoice.number)));
  assert.match(html, /Taxes — Côte d’Ivoire/);
  assert.match(html, /TVA 18 % \(ajoutée\)/);
  assert.match(html, /Total des taxes ajoutées/);
  assert.match(html, /Total HT/);
  assert.match(html, /100 000 FCFA/);
  assert.match(html, /18 000 FCFA/);
  assert.match(html, /Total TTC/);
  assert.match(html, /118 000 FCFA/);
  assert.match(html, /CI-1234567 X/);
  assert.match(html, /CI-ABJ-2020-B-123/);
  assert.match(html, /Direction Générale des Impôts \(DGI\)/);

  assert.equal((await request('/facture/introuvable', { token })).status, 404);

  /* Mode TTC : la TVA est incluse, le HT est extrait du total. */
  const inclusSettings = await request('/api/accounting/settings', {
    method: 'PUT',
    token,
    body: { vatEnabled: true, vatRate: 18, vatMode: 'inclus' },
  });
  assert.equal(inclusSettings.status, 200, JSON.stringify(inclusSettings.data));
  const createdInclus = await request('/api/invoices', {
    method: 'POST',
    token,
    body: {
      clientName: 'Client TTC',
      items: [{ name: 'Prestation TTC', qty: 1, price: 118000 }],
    },
  });
  assert.equal(createdInclus.status, 201, JSON.stringify(createdInclus.data));
  assert.equal(createdInclus.data.invoice.vat, 18000);
  assert.equal(createdInclus.data.invoice.total, 118000);
  assert.equal(createdInclus.data.invoice.ht, 100000);
  assert.equal(createdInclus.data.invoice.taxTotal, 18000);
  assert.equal(createdInclus.data.invoice.pricesIncludeTax, true);
  const pageInclus = await fetch(`${base}/facture/${createdInclus.data.invoice.id}?token=${encodeURIComponent(token)}`);
  assert.equal(pageInclus.status, 200);
  const htmlInclus = plain(await pageInclus.text());
  assert.match(htmlInclus, /TVA 18 % \(incluse\)/);
  assert.match(htmlInclus, /Toutes taxes comprises/);
  assert.match(htmlInclus, /Prix unitaire TTC/);
  assert.match(htmlInclus, /100 000 FCFA/);
  assert.match(htmlInclus, /118 000 FCFA/);

  /* TVA 18 % + taxe additionnelle de 2 %, toutes comprises dans un prix TTC
     de 120 000 (HT 100 000 + TVA 18 000 + taxe locale 2 000), facture issue
     d'une capture (source conservée). */
  const multiSettings = await request('/api/accounting/settings', {
    method: 'PUT',
    token,
    body: {
      vatEnabled: true, vatRate: 18, vatMode: 'inclus',
      additionalTaxes: [{ name: 'Taxe locale', rate: 2 }],
    },
  });
  assert.equal(multiSettings.status, 200, JSON.stringify(multiSettings.data));
  const createdMulti = await request('/api/invoices', {
    method: 'POST',
    token,
    body: {
      clientName: 'Client Capture',
      clientPhone: '0708091011',
      items: [{ name: 'Kit solaire', qty: 1, price: 120000 }],
      source: 'capture',
      sourceRef: 'FAC-SRC-9',
      sourceDate: '12/05/2026',
    },
  });
  assert.equal(createdMulti.status, 201, JSON.stringify(createdMulti.data));
  const multi = createdMulti.data.invoice;
  assert.equal(multi.ht, 100000);
  assert.equal(multi.vat, 18000);
  assert.equal(multi.taxTotal, 20000);
  assert.equal(multi.total, 120000);
  assert.equal(multi.source, 'capture');
  assert.equal(multi.sourceRef, 'FAC-SRC-9');
  assert.equal(multi.clientPhone, '0708091011');
  assert.deepEqual(multi.taxes, [
    { name: 'TVA', kind: 'vat', rate: 18, amount: 18000 },
    { name: 'Taxe locale', kind: 'other', rate: 2, amount: 2000 },
  ]);
  const pageMulti = await fetch(`${base}/facture/${multi.id}?token=${encodeURIComponent(token)}`);
  assert.equal(pageMulti.status, 200);
  const htmlMulti = plain(await pageMulti.text());
  assert.match(htmlMulti, /TVA 18 % \(incluse\)/);
  assert.match(htmlMulti, /Taxe locale 2 % \(incluse\)/);
  assert.match(htmlMulti, /Total des taxes comprises dans le prix/);
  assert.match(htmlMulti, /20 000 FCFA/);
  assert.match(htmlMulti, /120 000 FCFA/);

  /* Choix par facture : même avec le réglage global TTC, cette facture-ci
     est émise hors taxes (les taxes s'ajoutent au HT). */
  const createdOverride = await request('/api/invoices', {
    method: 'POST',
    token,
    body: {
      clientName: 'Client HT',
      vatMode: 'exclu',
      items: [{ name: 'Prestation HT', qty: 1, price: 100000 }],
    },
  });
  assert.equal(createdOverride.status, 201, JSON.stringify(createdOverride.data));
  assert.equal(createdOverride.data.invoice.vatMode, 'exclu');
  assert.equal(createdOverride.data.invoice.ht, 100000);
  assert.equal(createdOverride.data.invoice.taxTotal, 20000);
  assert.equal(createdOverride.data.invoice.total, 120000);
  assert.equal(createdOverride.data.invoice.source, 'manual');
});

function escRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
