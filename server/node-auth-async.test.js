import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-node-auth-'));
process.env.GESTISTOCK_DATA_DIR = dataDir;
const auth = await import('./auth.js');
const security = await import('./security.js');

after(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('async auth wrappers preserve Node scrypt hashes and verification', async () => {
  const pinHash = await auth.hashPinAsync('693817');
  const passwordHash = await security.hashSecretAsync('StrongLocalPass9!');

  assert.match(pinHash, /^scrypt:/);
  assert.match(passwordHash, /^scrypt:/);
  assert.equal(await auth.verifyPinAsync('693817', pinHash), true);
  assert.equal(await auth.verifyPinAsync('693818', pinHash), false);
  assert.equal(await security.verifySecretAsync('StrongLocalPass9!', passwordHash), true);
  assert.equal(await security.verifySecretAsync('WrongLocalPass9!', passwordHash), false);
});
