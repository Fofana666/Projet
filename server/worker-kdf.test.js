import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashWorkerSecret,
  hashWorkerToken,
  verifyWorkerSecret,
  verifyWorkerToken,
  workerKdfParameters,
} from './worker-kdf.js';

const pepper = 'a4b8c05f9dbb28c07bc0a9230b610eee7d8bc82f6eb15a449f914632fb3a779b';

test('Worker KDF verifies the correct value and rejects wrong secrets/peppers', async () => {
  const hash = await hashWorkerSecret('693817', pepper, 'pin');
  assert.equal(hash.split(':')[0], workerKdfParameters.format);
  assert.equal(await verifyWorkerSecret('693817', hash, pepper, 'pin'), true);
  assert.equal(await verifyWorkerSecret('693818', hash, pepper, 'pin'), false);
  assert.equal(await verifyWorkerSecret('693817', hash, `${pepper}x`, 'pin'), false);
  assert.equal(await verifyWorkerSecret('693817', hash, pepper, 'password'), false);
});

test('Worker token hashes are peppered, salted, and separated by purpose', async () => {
  const hash = await hashWorkerToken('12345678', pepper, 'backup-code');
  assert.equal(await verifyWorkerToken('12345678', hash, pepper, 'backup-code'), true);
  assert.equal(await verifyWorkerToken('12345679', hash, pepper, 'backup-code'), false);
  assert.equal(await verifyWorkerToken('12345678', hash, pepper, 'another-purpose'), false);
});

test('Worker KDF uses a fresh salt and rejects malformed hashes or missing peppers', async () => {
  const first = await hashWorkerSecret('StrongPass9!', pepper, 'secret');
  const second = await hashWorkerSecret('StrongPass9!', pepper, 'secret');
  assert.notEqual(first, second);
  assert.equal(await verifyWorkerSecret('StrongPass9!', 'scrypt:bad:value', pepper, 'secret'), false);
  assert.equal(await verifyWorkerSecret('StrongPass9!', first.replace(':5000:', ':999999999:'), pepper, 'secret'), false);
  await assert.rejects(hashWorkerSecret('1234', '', 'pin'), /secret de dérivation/);
  await assert.rejects(hashWorkerSecret('x'.repeat(workerKdfParameters.maxSecretLength + 1), pepper, 'pin'), /trop long/);
});
