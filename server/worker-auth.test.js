import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const pepper = '7c74b8cd9b419ca1238c75f86e4fa6078c5c9c5c2b9e8d90d6d90c9167d095a2';

// Set the Worker runtime before loading server modules; this file runs in its
// own node:test worker process and never writes to the local JSON database.
globalThis.__GESTISTOCK_CLOUDFLARE_RUNTIME = {
  mode: 'cloudflare',
  initialState: null,
  authPepper: pepper,
  schedulePersist: () => Promise.resolve(),
};

const auth = await import('./auth.js');
const security = await import('./security.js');

test('async Worker auth creates and verifies PBKDF2 hashes', async () => {
  const pinHash = await auth.hashPinAsync('693817');
  const passwordHash = await security.hashSecretAsync('StrongLocalPass9!');

  assert.match(pinHash, /^pbkdf2-sha256-v1:/);
  assert.match(passwordHash, /^pbkdf2-sha256-v1:/);
  assert.equal(await auth.verifyPinAsync('693817', pinHash), true);
  assert.equal(await auth.verifyPinAsync('693818', pinHash), false);
  assert.equal(await security.verifySecretAsync('StrongLocalPass9!', passwordHash), true);
  assert.equal(await security.verifySecretAsync('WrongLocalPass9!', passwordHash), false);
});

test('async Worker auth still verifies existing scrypt records', async () => {
  const pinSalt = crypto.randomBytes(16).toString('hex');
  const pinHash = crypto.scryptSync('693817', pinSalt, 32).toString('hex');
  const passwordSalt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync('StrongLocalPass9!', passwordSalt, 64).toString('hex');

  assert.equal(await auth.verifyPinAsync('693817', `scrypt:${pinSalt}:${pinHash}`), true);
  assert.equal(await auth.verifyPinAsync('wrong', `scrypt:${pinSalt}:${pinHash}`), false);
  assert.equal(await security.verifySecretAsync('StrongLocalPass9!', `scrypt:${passwordSalt}:${passwordHash}`), true);
  assert.equal(await security.verifySecretAsync('wrong', `scrypt:${passwordSalt}:${passwordHash}`), false);
});
