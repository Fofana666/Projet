import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseInvoiceText, parseMoneyFr, tailCandidates, normalizeArticleName, findProductByName,
} from '../public/js/invoice-ocr.js';

test('extraction des articles, du client et des totaux depuis un texte OCR', () => {
  const text = [
    'FACTURE N° FAC-2026-045',
    'Date : 12/05/2026',
    'Client : Kouassi Marie',
    'Abidjan, Cocody',
    'Téléphone : 07 08 09 10 11',
    'Désignation Qté Prix unitaire Total',
    'Riz parfumé 5 kg 2 25 000 50 000',
    'Huile végétale 1L 3 x 1 500 4 500',
    'Livraison 1 5 000 5 000',
    'Sous-total HT 59 500',
    'TVA 18% 10 710',
    'Total TTC 70 210',
  ].join('\n');

  const parsed = parseInvoiceText(text);
  assert.equal(parsed.clientName, 'Kouassi Marie');
  assert.equal(parsed.clientAddress, 'Abidjan, Cocody');
  assert.equal(parsed.clientPhone, '07 08 09 10 11');
  assert.equal(parsed.invoiceNumber, 'FAC-2026-045');
  assert.equal(parsed.date, '12/05/2026');
  assert.equal(parsed.dateISO, '2026-05-12');
  assert.deepEqual(parsed.items, [
    { name: 'Riz parfumé 5 kg', qty: 2, price: 25000, lineTotal: 50000 },
    { name: 'Huile végétale 1L', qty: 3, price: 1500, lineTotal: 4500 },
    { name: 'Livraison', qty: 1, price: 5000, lineTotal: 5000 },
  ]);
  assert.equal(parsed.totals.subtotalHt, 59500);
  assert.equal(parsed.totals.vatRate, 18);
  assert.equal(parsed.totals.vatAmount, 10710);
  assert.equal(parsed.totals.totalTtc, 70210);
});

test('désignation et chiffres sur des lignes séparées (OCR de photo)', () => {
  const parsed = parseInvoiceText([
    'Kit solaire complet',
    '2 450 000 900 000',
    'Panneau solaire 550W',
    'longue finition',
    '1 320 000 320 000',
    'Groupe électrogène',
    '3 180 000',
  ].join('\n'));
  assert.deepEqual(parsed.items, [
    { name: 'Kit solaire complet', qty: 2, price: 450000, lineTotal: 900000 },
    { name: 'Panneau solaire 550W longue finition', qty: 1, price: 320000, lineTotal: 320000 },
    { name: 'Groupe électrogène', qty: 3, price: 60000, lineTotal: 180000 },
  ]);
});

test('montants français et taxes additionnelles lues', () => {
  assert.equal(parseMoneyFr('25 000'), 25000);
  assert.equal(parseMoneyFr('1.234,56'), 1235);
  assert.equal(parseMoneyFr('450 000'), 450000);
  assert.equal(parseMoneyFr(''), NaN);

  const best = tailCandidates('2 450 000 900 000').candidates[0];
  assert.deepEqual(
    { kind: best.kind, qty: best.qty, unit: best.unit, total: best.total },
    { kind: 'A', qty: 2, unit: 450000, total: 900000 },
  );

  const parsed = parseInvoiceText('Article A 1 120 000\nTaxe locale 2% 2 000\nTotal TTC 122 000');
  assert.deepEqual(parsed.items, [{ name: 'Article A', qty: 1, price: 120000, lineTotal: 120000 }]);
  assert.deepEqual(parsed.totals.otherTaxes, [{ name: 'Taxe locale', rate: 2, amount: 2000 }]);
  assert.equal(parsed.totals.totalTtc, 122000);
});

test('bornes réelles de l’OCR : « 3x1 » collé et adresse du client hors articles', () => {
  const parsed = parseInvoiceText([
    'Client : Kouassi Marie',
    'Abidjan, Cocody',
    'Riz 5kg 2 25000 50000',
    'Huile végétale 1L 3x1 500 4 500',
  ].join('\n'));
  assert.deepEqual(parsed.items, [
    { name: 'Riz 5kg', qty: 2, price: 25000, lineTotal: 50000 },
    { name: 'Huile végétale 1L', qty: 3, price: 1500, lineTotal: 4500 },
  ]);
});

test('rapprochement des articles lus avec le catalogue du stock', () => {
  assert.equal(normalizeArticleName('Riz Parfumé 5kg'), 'riz parfume 5 kg');
  assert.equal(normalizeArticleName('  Panneau 550W '), 'panneau 550 w');

  const catalogue = [
    { id: 'p1', name: 'Riz parfumé 5 kg', active: true },
    { id: 'p2', name: 'Huile végétale 1 L', active: true },
    { id: 'p3', name: 'Savon de Marseille', active: true },
    { id: 'p4', name: 'Ancien produit', active: false },
  ];
  assert.equal(findProductByName('Riz parfumé 5kg', catalogue)?.product.id, 'p1');
  assert.equal(findProductByName('huile vegetale IL', catalogue)?.product.id, 'p2');
  assert.equal(findProductByName('Kit solaire complet', catalogue), null);
  assert.equal(findProductByName('Ancien produit', catalogue), null);
  assert.equal(findProductByName('', catalogue), null);
});

test('texte vide ou illisible : aucun article inventé', () => {
  assert.deepEqual(parseInvoiceText('').items, []);
  assert.deepEqual(parseInvoiceText('Merci de votre visite\nPage 1').items, []);
});
