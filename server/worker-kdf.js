const FORMAT = 'pbkdf2-sha256-v1';
const ITERATIONS = 5_000;
const KEY_LENGTH_BITS = 256;
const SALT_LENGTH_BYTES = 16;
const MAX_SECRET_LENGTH = 1024;
const encoder = new TextEncoder();

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  if (typeof hex !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function derive(secret, pepper, purpose, salt) {
  const password = encoder.encode(`${purpose}\u0000${pepper}\u0000${secret}`);
  const key = await globalThis.crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  const bits = await globalThis.crypto.subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt,
    iterations: ITERATIONS,
  }, key, KEY_LENGTH_BITS);
  return new Uint8Array(bits);
}

function fixedTimeEqual(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

function validate(secret, pepper, purpose) {
  if (!pepper || typeof pepper !== 'string') {
    throw new TypeError('Le secret de dérivation Cloudflare est absent.');
  }
  if (String(secret).length > MAX_SECRET_LENGTH) {
    const error = new RangeError('Le code ou mot de passe est trop long.');
    error.status = 400;
    throw error;
  }
  if (!purpose || typeof purpose !== 'string') {
    throw new TypeError('Le contexte de hachage est invalide.');
  }
}

/**
 * Hachage asynchrone pour les requêtes Worker : PBKDF2-SHA-256 avec sel
 * aléatoire et un pepper stocké séparément de D1 dans l'état du Durable Object.
 */
export async function hashWorkerSecret(secret, pepper, purpose = 'secret') {
  const value = String(secret);
  validate(value, pepper, purpose);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_LENGTH_BYTES));
  const derived = await derive(value, pepper, purpose, salt);
  return `${FORMAT}:${ITERATIONS}:${toHex(salt)}:${toHex(derived)}`;
}

export async function verifyWorkerSecret(secret, stored, pepper, purpose = 'secret') {
  try {
    validate(String(secret), pepper, purpose);
    const [format, iterations, saltHex, hashHex, extra] = String(stored || '').split(':');
    if (extra !== undefined || format !== FORMAT || Number(iterations) !== ITERATIONS) return false;
    const salt = fromHex(saltHex);
    const expected = fromHex(hashHex);
    if (!salt || salt.length !== SALT_LENGTH_BYTES || !expected || expected.length !== KEY_LENGTH_BITS / 8) return false;
    const actual = await derive(String(secret), pepper, purpose, salt);
    return fixedTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function hashWorkerToken(secret, pepper, purpose = 'token') {
  const value = String(secret);
  validate(value, pepper, purpose);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(SALT_LENGTH_BYTES));
  const saltHex = toHex(salt);
  const key = await globalThis.crypto.subtle.importKey(
    'raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const message = encoder.encode(`${purpose}\u0000${saltHex}\u0000${value}`);
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, message);
  return `hmac-sha256-v1:${saltHex}:${toHex(new Uint8Array(signature))}`;
}

export async function verifyWorkerToken(secret, stored, pepper, purpose = 'token') {
  try {
    const value = String(secret);
    validate(value, pepper, purpose);
    const [format, saltHex, hashHex, extra] = String(stored || '').split(':');
    if (extra !== undefined || format !== 'hmac-sha256-v1') return false;
    const salt = fromHex(saltHex);
    const expected = fromHex(hashHex);
    if (!salt || salt.length !== SALT_LENGTH_BYTES || !expected || expected.length !== KEY_LENGTH_BITS / 8) return false;
    const key = await globalThis.crypto.subtle.importKey(
      'raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
    );
    const message = encoder.encode(`${purpose}\u0000${saltHex}\u0000${value}`);
    const actual = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, message));
    return fixedTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

export const workerKdfParameters = Object.freeze({
  format: FORMAT,
  iterations: ITERATIONS,
  saltLengthBytes: SALT_LENGTH_BYTES,
  keyLengthBits: KEY_LENGTH_BITS,
  maxSecretLength: MAX_SECRET_LENGTH,
});
