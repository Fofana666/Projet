const STATE_KEY = 'primary';
const CHUNK_BYTES = 256 * 1024;
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const BACKUP_RETENTION = 10;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeChunks(value) {
  const bytes = encoder.encode(String(value));
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    const error = new Error(`L’état GestiStock dépasse la limite Cloudflare configurée (${MAX_DOCUMENT_BYTES} octets).`);
    error.code = 'GS_STATE_TOO_LARGE';
    throw error;
  }

  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    chunks.push(decoder.decode(bytes.subarray(offset, Math.min(offset + CHUNK_BYTES, bytes.length)), {
      stream: offset + CHUNK_BYTES < bytes.length,
    }));
  }
  if (!chunks.length) chunks.push('');
  return { chunks, size: bytes.byteLength };
}

function assertD1(database) {
  if (!database || typeof database.prepare !== 'function' || typeof database.batch !== 'function') {
    throw new TypeError('Liaison D1 invalide : prepare() et batch() sont requis.');
  }
}

function assertCompleteChunks(rows, expectedCount, label) {
  if (!Array.isArray(rows) || rows.length !== expectedCount) {
    throw new Error(`${label} incomplet dans D1 : ${rows?.length || 0}/${expectedCount} morceaux.`);
  }
  const sorted = [...rows].sort((a, b) => Number(a.chunk_index) - Number(b.chunk_index));
  for (let index = 0; index < sorted.length; index += 1) {
    if (Number(sorted[index].chunk_index) !== index
      || Number(sorted[index].chunk_count) !== expectedCount) {
      throw new Error(`${label} corrompu dans D1 (index de morceau invalide).`);
    }
  }
  return sorted.map((row) => String(row.payload ?? '')).join('');
}

async function runBatch(database, statements) {
  if (statements.length) await database.batch(statements);
}

export async function loadState(database) {
  assertD1(database);
  const { results = [] } = await database.prepare(
    `SELECT chunk_index, chunk_count, payload
     FROM gestistock_state_chunks
     WHERE state_key = ?
     ORDER BY chunk_index`,
  ).bind(STATE_KEY).all();
  if (!results.length) return null;

  const count = Number(results[0].chunk_count);
  if (!Number.isInteger(count) || count < 1 || count > Math.ceil(MAX_DOCUMENT_BYTES / CHUNK_BYTES)) {
    throw new Error('Nombre de morceaux invalide dans la base D1 GestiStock.');
  }
  const json = assertCompleteChunks(results, count, 'État principal');
  if (encoder.encode(json).byteLength > MAX_DOCUMENT_BYTES) {
    throw new Error('L’état principal GestiStock dépasse la limite configurée.');
  }
  return json;
}

export async function saveState(database, json, updatedAt = new Date().toISOString()) {
  assertD1(database);
  const { chunks } = encodeChunks(json);
  const statements = [database.prepare(
    'DELETE FROM gestistock_state_chunks WHERE state_key = ?',
  ).bind(STATE_KEY)];

  chunks.forEach((payload, chunkIndex) => {
    statements.push(database.prepare(
      `INSERT INTO gestistock_state_chunks
        (state_key, chunk_index, chunk_count, payload, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(STATE_KEY, chunkIndex, chunks.length, payload, updatedAt));
  });

  await runBatch(database, statements);
  return { chunks: chunks.length, bytes: encoder.encode(String(json)).byteLength };
}

export async function createBackup(database, { file, label = 'manuel', json, createdAt = new Date().toISOString() }) {
  assertD1(database);
  const safeFile = String(file || '');
  if (!/^db-[a-z0-9_-]+\.json$/i.test(safeFile)) {
    throw new TypeError('Nom de sauvegarde invalide.');
  }
  const { chunks, size } = encodeChunks(json);
  const statements = [database.prepare(
    `INSERT INTO gestistock_backups (file, label, size, created_at)
     VALUES (?, ?, ?, ?)`,
  ).bind(safeFile, String(label).slice(0, 40), size, createdAt)];

  chunks.forEach((payload, chunkIndex) => {
    statements.push(database.prepare(
      `INSERT INTO gestistock_backup_chunks
        (file, chunk_index, chunk_count, payload)
       VALUES (?, ?, ?, ?)`,
    ).bind(safeFile, chunkIndex, chunks.length, payload));
  });
  await runBatch(database, statements);

  const { results = [] } = await database.prepare(
    `SELECT file FROM gestistock_backups
     ORDER BY created_at DESC, file DESC`,
  ).all();
  const expired = results.slice(BACKUP_RETENTION);
  if (expired.length) {
    const cleanup = [];
    for (const row of expired) {
      cleanup.push(database.prepare(
        'DELETE FROM gestistock_backup_chunks WHERE file = ?',
      ).bind(row.file));
      cleanup.push(database.prepare(
        'DELETE FROM gestistock_backups WHERE file = ?',
      ).bind(row.file));
    }
    await runBatch(database, cleanup);
  }

  return { file: safeFile, size, date: createdAt };
}

export async function listBackups(database, limit = BACKUP_RETENTION) {
  assertD1(database);
  const boundedLimit = Math.max(1, Math.min(Number(limit) || BACKUP_RETENTION, 40));
  const { results = [] } = await database.prepare(
    `SELECT file, size, created_at AS date
     FROM gestistock_backups
     ORDER BY created_at DESC, file DESC
     LIMIT ?`,
  ).bind(boundedLimit).all();
  return results.map((row) => ({
    file: String(row.file),
    size: Number(row.size) || 0,
    date: String(row.date),
  }));
}

export async function loadBackup(database, file) {
  assertD1(database);
  const safeFile = String(file || '');
  if (!/^db-[a-z0-9_-]+\.json$/i.test(safeFile)) return null;

  const metadata = await database.prepare(
    'SELECT file, size FROM gestistock_backups WHERE file = ?',
  ).bind(safeFile).first();
  if (!metadata) return null;

  const { results = [] } = await database.prepare(
    `SELECT chunk_index, chunk_count, payload
     FROM gestistock_backup_chunks
     WHERE file = ?
     ORDER BY chunk_index`,
  ).bind(safeFile).all();
  if (!results.length) throw new Error(`Sauvegarde ${safeFile} vide ou corrompue.`);

  const count = Number(results[0].chunk_count);
  if (!Number.isInteger(count) || count < 1 || count > Math.ceil(MAX_DOCUMENT_BYTES / CHUNK_BYTES)) {
    throw new Error(`Nombre de morceaux invalide dans la sauvegarde ${safeFile}.`);
  }
  const json = assertCompleteChunks(results, count, `Sauvegarde ${safeFile}`);
  if (encoder.encode(json).byteLength !== Number(metadata.size)) {
    throw new Error(`Taille invalide dans la sauvegarde ${safeFile}.`);
  }
  return json;
}

export const cloudflareStorageLimits = Object.freeze({
  chunkBytes: CHUNK_BYTES,
  maxDocumentBytes: MAX_DOCUMENT_BYTES,
  backupRetention: BACKUP_RETENTION,
});
