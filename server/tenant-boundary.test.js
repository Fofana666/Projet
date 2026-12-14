import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createTenantBoundary } from './tenant-boundary.js';

function dataApp(expectedTenantId, database) {
  const app = express();
  app.use(express.json());
  app.use('/api', createTenantBoundary({
    expectedTenantId,
    requireTenantId: 'true',
    getDb: () => database,
  }));
  app.get('/api/records', (req, res) => {
    res.json({ tenantId: req.tenantId, records: database.records });
  });
  app.post('/api/records', (req, res) => {
    database.records.push({ tenantId: req.tenantId, value: req.body.value });
    res.status(201).json({ ok: true });
  });
  return app;
}

test('strict tenant boundary allows its own API access and blocks cross-tenant reads and writes', async () => {
  const database = {
    meta: { tenantId: 'company_a' },
    records: [{ tenantId: 'company_a', value: 'private record' }],
  };
  const companyA = dataApp('company_a', database).listen(0, '127.0.0.1');
  const companyB = dataApp('company_b', database).listen(0, '127.0.0.1');
  await Promise.all([once(companyA, 'listening'), once(companyB, 'listening')]);

  try {
    const ownUrl = `http://127.0.0.1:${companyA.address().port}/api/records`;
    const crossUrl = `http://127.0.0.1:${companyB.address().port}/api/records`;

    const ownRead = await fetch(ownUrl);
    assert.equal(ownRead.status, 200);
    assert.deepEqual(await ownRead.json(), {
      tenantId: 'company_a',
      records: [{ tenantId: 'company_a', value: 'private record' }],
    });

    const crossRead = await fetch(crossUrl);
    assert.equal(crossRead.status, 503);
    assert.doesNotMatch(await crossRead.text(), /private record/);

    const crossWrite = await fetch(crossUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: 'attempted overwrite' }),
    });
    assert.equal(crossWrite.status, 503);
    assert.deepEqual(database.records, [{ tenantId: 'company_a', value: 'private record' }]);
  } finally {
    await Promise.all([
      new Promise((resolve) => companyA.close(resolve)),
      new Promise((resolve) => companyB.close(resolve)),
    ]);
  }
});

test('strict tenant boundary fails closed when the tenant id is missing or the id is invalid', async () => {
  const database = { meta: { tenantId: 'company_a' }, records: [] };
  const app = express();
  app.use('/api/missing', createTenantBoundary({
    expectedTenantId: '', requireTenantId: 'true', getDb: () => database,
  }));
  app.use('/api/invalid', createTenantBoundary({
    expectedTenantId: 'not a tenant', requireTenantId: 'true', getDb: () => database,
  }));
  app.get('/api/:route', (req, res) => res.json({ reached: true }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/api/missing`)).status, 503);
    assert.equal((await fetch(`${base}/api/invalid`)).status, 503);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
