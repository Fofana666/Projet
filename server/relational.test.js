import test from 'node:test';
import assert from 'node:assert/strict';
import {
  relationalRows, createRelationalMirror, relationalRequested, relationalStatus, relationalReport,
} from './supabase-relational.js';

const project = 'https://avrjcjdmvwgakfzlfqhq.supabase.co';
const key = 'sb_secret_example_for_tests';

function sampleDb() {
  return {
    meta: { schema: 3, updatedAt: '2026-12-15T10:00:00.000Z' },
    settings: {
      businessName: 'Boutique Awa', currency: 'FCFA', onlinePaymentsEnabled: true, pushEnabled: false,
      dailyReportHour: '20:00', expiryAlertDays: 7,
    },
    stores: [{ id: 'str_1', name: 'Boutique Awa', activity: 'boutique', active: true, createdAt: '2026-10-01T08:00:00.000Z' }],
    users: [{ id: 'usr_1', name: 'Awa', role: 'owner', storeIds: ['str_1'], active: true, createdAt: '2026-10-01T08:00:00.000Z' }],
    categories: [{ id: 'cat_1', storeId: 'str_1', name: 'Alimentation', color: '#f59e0b' }],
    suppliers: [{ id: 'sup_1', name: 'Grossiste Adjamé', phone: '+225 27 20 00 00' }],
    clients: [{ id: 'cli_1', storeId: 'str_1', name: 'Mariam Koné', debt: 1500, points: 12 }],
    products: [
      {
        id: 'prd_1', storeId: 'str_1', name: 'Coca-Cola 1,5 L', sku: 'P0007', barcode: '6000000000822',
        categoryId: 'cat_1', unit: 'bouteille', price: 1200, cost: 900, stock: 42, alertThreshold: 5,
        active: true, createdAt: '2026-10-01T08:00:00.000Z',
        variants: [
          { id: 'var_1', name: 'Bouteille 1,5 L', price: 1200, cost: 900, stock: 30, active: true },
          { id: 'var_2', name: 'Canette 33 cl', price: 500, cost: 350, stock: 12, active: true },
        ],
      },
      { id: 'prd_2', storeId: 'str_1', kind: 'service', name: 'Lavage', price: 1500, cost: 0, stock: 0, active: true },
    ],
    lots: [{
      id: 'lot_1', productId: 'prd_1', storeId: 'str_1', number: 'L-2601', expiresAt: '2026-12-20',
      qty: 12, remainingQty: 10, cost: 900, supplierName: 'Grossiste Adjamé', status: 'active', receivedAt: '2026-12-01T09:00:00.000Z',
    }],
    sales: [
      {
        id: 'sal_1', storeId: 'str_1', number: 'VT-0001', clientName: 'Client comptoir', cashierId: 'usr_1',
        cashierName: 'Awa', paymentMethod: 'en ligne', subtotal: 2400, discount: 0, tax: 0, total: 2400, paid: 2400,
        cancelled: false, createdAt: '2026-12-15T09:30:00.000Z', onlineOrderId: 'pay_1', returnedTotal: 0,
        items: [
          { productId: 'prd_1', variantId: 'var_2', name: 'Coca-Cola 1,5 L', qty: 2, price: 1200, cost: 900, lineTotal: 2400 },
          { productId: 'prd_2', name: 'Lavage', qty: 1, price: 0, cost: 0, lineTotal: 0 },
        ],
      },
    ],
    paymentOrders: [{
      id: 'pay_1', storeId: 'str_1', number: 'CMD-2026-0001', token: 'tok_abc', status: 'paid', provider: 'demo',
      providerRef: 'demo_ref', customerName: 'Client en ligne', customerPhone: '+225 07 11 22 33', currency: 'FCFA',
      total: 2400, reservedQty: 2, saleId: 'sal_1', saleNumber: 'VT-0001',
      createdAt: '2026-12-15T09:25:00.000Z', paidAt: '2026-12-15T09:30:00.000Z',
    }],
    returns: [{
      id: 'ret_1', storeId: 'str_1', number: 'RT-2026-0001', saleId: 'sal_1', saleNumber: 'VT-0001', type: 'retour',
      refundAmount: 1200, refundMethod: 'espèces', reason: 'Article défectueux', createdBy: 'Awa',
      createdAt: '2026-12-15T11:00:00.000Z', items: [{ productId: 'prd_1', qty: 1, restock: true }],
    }],
    replenishments: [{
      id: 'rpl_1', number: 'RA-2026-0001', fromStoreId: 'str_1', toStoreId: 'str_2', status: 'pending',
      priority: 'normale', items: [{ productId: 'prd_1', quantity: 5 }], createdBy: 'Fatou', createdAt: '2026-12-14T10:00:00.000Z',
    }],
    transfers: [{ id: 'trf_1', number: 'TR-2026-0001', fromStoreId: 'str_1', toStoreId: 'str_2', status: 'draft', items: [] }],
    expenses: [{ id: 'exp_1', storeId: 'str_1', label: 'Loyer', category: 'Loyer', amount: 45000, createdBy: 'Awa', createdAt: '2026-12-06T08:00:00.000Z' }],
    movements: [{ id: 'mvt_1', productId: 'prd_1', storeId: 'str_1', type: 'in', qty: 12, reason: 'Lot L-2601', actor: 'Awa', createdAt: '2026-12-01T09:00:00.000Z' }],
    notifications: [{ id: 'ntf_1', storeId: 'str_1', type: 'online_payment', title: 'Paiement en ligne', message: 'CMD-2026-0001 payée', severity: 'success', createdAt: '2026-12-15T09:30:00.000Z' }],
    pushSubscriptions: [{ id: 'psh_1', userId: 'usr_1', endpoint: 'https://push.example/abc', createdAt: '2026-12-15T08:00:00.000Z' }],
    audit: [{ id: 'aud_1', action: 'sale_create', actorName: 'Awa', actorRole: 'owner', storeId: 'str_1', label: 'Vente VT-0001', severity: 'info', createdAt: '2026-12-15T09:30:00.000Z' }],
  };
}

test('lignes relationnelles : tables typées, clés étrangères et cohérence des montants', () => {
  const rows = relationalRows(sampleDb(), 'primary');
  assert.equal(rows.products.length, 2);
  assert.deepEqual(rows.variants.map((v) => [v.id, v.product_id, v.price, v.stock]), [
    ['var_1', 'prd_1', 1200, 30],
    ['var_2', 'prd_1', 500, 12],
  ]);
  assert.equal(rows.sale_items.length, 2);
  assert.deepEqual(rows.sale_items.map((i) => [i.sale_id, i.line_no, i.variant_id]), [
    ['sal_1', 1, 'var_2'],
    ['sal_1', 2, null],
  ]);
  assert.equal(rows.sale_items[0].line_total, 2400);
  assert.equal(rows.sales[0].payment_method, 'en ligne');
  assert.equal(rows.sales[0].due, 0);
  assert.equal(rows.payment_orders[0].status, 'paid');
  assert.equal(rows.lots[0].expires_at, '2026-12-20');
  assert.equal(rows.lots[0].remaining_qty, 10);
  assert.equal(rows.returns[0].refund_amount, 1200);
  assert.match(rows.returns[0].items, /restock/);
  assert.equal(rows.replenishments[0].from_store_id, 'str_1');
  assert.equal(rows.replenishments[0].to_store_id, 'str_2');
  assert.equal(rows.settings[0].online_payments_enabled, true);
  assert.equal(rows.settings[0].daily_report_hour, '20:00');
  /* Aucune clé secrète ne part dans le miroir : ni hachages, ni jetons de session. */
  const blob = JSON.stringify(rows);
  assert.equal(blob.includes('pinHash'), false);
  assert.equal(blob.includes('tokenHash'), false);
});

test('miroir : ordre des écritures, profil de schéma et comptage', async () => {
  const calls = [];
  const mirror = createRelationalMirror({
    url: project, key, instanceId: 'primary',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options.method, headers: options.headers, body: options.body });
      return new Response(null, { status: 204 });
    },
  });
  const result = await mirror.mirror(sampleDb());
  assert.equal(result.instanceId, 'primary');
  assert.equal(result.tables, 21, '20 tables relationnelles + les réglages');
  assert.equal(result.rows, 23);

  const tenant = calls.find((c) => c.url.includes('/rest/v1/tenants'));
  assert.equal(tenant.method, 'POST');
  assert.equal(tenant.headers['Content-Profile'], 'gestistock');
  assert.deepEqual(JSON.parse(tenant.body), [{ instance_id: 'primary', name: 'Boutique Awa' }]);

  const firstDelete = calls.findIndex((c) => c.method === 'DELETE');
  const lastDelete = calls.map((c) => c.method).lastIndexOf('DELETE');
  const deletes = calls.slice(firstDelete, lastDelete + 1).map((c) => new URL(c.url).pathname.split('/').pop());
  assert.equal(deletes[0], 'sale_items', 'les lignes de vente sont supprimées avant les ventes');
  assert.ok(deletes.indexOf('sales') < deletes.indexOf('products'));
  assert.ok(deletes.indexOf('products') < deletes.indexOf('categories'));

  const inserts = calls.filter((c) => c.method === 'POST' && !c.url.includes('/rpc/'));
  const insertOrder = inserts.map((c) => new URL(c.url).pathname.split('/').pop());
  assert.ok(insertOrder.indexOf('stores') < insertOrder.indexOf('products'));
  assert.ok(insertOrder.indexOf('products') < insertOrder.indexOf('variants'));
  assert.ok(insertOrder.indexOf('variants') < insertOrder.indexOf('lots'));
  assert.ok(insertOrder.indexOf('sales') < insertOrder.indexOf('sale_items'));
  const itemsInsert = inserts.find((c) => c.url.includes('/rest/v1/sale_items?'));
  assert.equal(itemsInsert.headers['Content-Profile'], 'gestistock');
  assert.match(itemsInsert.url, /on_conflict=instance_id,id/);
  const pushes = inserts.find((c) => c.url.includes('/rest/v1/push_subscriptions?'));
  const pushRows = JSON.parse(pushes.body);
  assert.deepEqual(Object.keys(pushRows[0]), ['instance_id', 'id', 'user_id', 'store_id', 'endpoint', 'created_at', 'updated_at']);
});

test('miroir : erreur réseau ou HTTP signalée sans bloquer', async () => {
  const mirrorHttp = createRelationalMirror({
    url: project, key, instanceId: 'primary',
    fetchImpl: async () => new Response('{"message":"relation does not exist"}', { status: 404 }),
  });
  await assert.rejects(mirrorHttp.mirror(sampleDb()), (error) => error.code === 'GS_RELATIONAL_HTTP' && error.status === 503);

  const mirrorDown = createRelationalMirror({
    url: project, key, instanceId: 'primary',
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  await assert.rejects(mirrorDown.health(), (error) => error.code === 'GS_RELATIONAL_NETWORK');

  const mirrorSlow = createRelationalMirror({
    url: project, key, instanceId: 'primary', timeoutMs: 10,
    fetchImpl: async (url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }),
  });
  await assert.rejects(mirrorSlow.health(), (error) => error.code === 'GS_RELATIONAL_TIMEOUT');
});

test('activation et rapport de lecture', async () => {
  assert.equal(relationalRequested({}), false);
  assert.equal(relationalRequested({ GESTISTOCK_STORAGE: 'file', SUPABASE_URL: project, SUPABASE_SERVICE_ROLE_KEY: key }), false);
  assert.equal(relationalRequested({ SUPABASE_URL: project, SUPABASE_SERVICE_ROLE_KEY: key }), true);
  assert.equal(relationalRequested({ SUPABASE_URL: project, SUPABASE_SERVICE_ROLE_KEY: key, GESTISTOCK_RELATIONAL: '0' }), false);
  assert.equal(relationalStatus().enabled, false);

  const counts = { stores: 1, products: 2, sales: 3, payment_orders: 1, lots: 1, returns: 1, replenishments: 1, push_subscriptions: 1 };
  const report = await relationalReport({
    url: project, key, instanceId: 'primary',
    fetchImpl: async (url, options) => {
      assert.equal(options.headers['Accept-Profile'], 'gestistock');
      const table = new URL(url).pathname.split('/').pop();
      return new Response(JSON.stringify(Array.from({ length: counts[table] || 0 }, (_, i) => ({ id: `${table}_${i}` }))), { status: 200 });
    },
  });
  assert.equal(report.instanceId, 'primary');
  assert.deepEqual(report.counts, {
    stores: 1, products: 2, sales: 3, paymentOrders: 1, lots: 1, returns: 1, replenishments: 1, pushSubscriptions: 1,
  });
});
