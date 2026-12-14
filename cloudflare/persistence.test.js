import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloudflareStorageLimits,
  createBackup,
  listBackups,
  loadBackup,
  loadState,
  saveState,
} from './persistence.js';

class FakeD1Statement {
  constructor(database, sql, params = []) {
    this.database = database;
    this.sql = sql.replace(/\s+/g, ' ').trim();
    this.params = params;
  }

  bind(...params) {
    return new FakeD1Statement(this.database, this.sql, params);
  }

  async all() {
    return { results: this.database.select(this.sql, this.params) };
  }

  async first() {
    return this.database.select(this.sql, this.params)[0] || null;
  }
}

class FakeD1 {
  constructor() {
    this.state = new Map();
    this.backups = new Map();
    this.backupChunks = new Map();
  }

  prepare(sql) {
    return new FakeD1Statement(this, sql);
  }

  async batch(statements) {
    for (const statement of statements) this.execute(statement.sql, statement.params);
    return [];
  }

  execute(sql, params) {
    if (sql.startsWith('DELETE FROM gestistock_state_chunks')) {
      for (const [key, rows] of this.state) {
        if (rows[0]?.state_key === params[0]) this.state.delete(key);
      }
      return;
    }
    if (sql.startsWith('INSERT INTO gestistock_state_chunks')) {
      const [stateKey, chunkIndex, chunkCount, payload, updatedAt] = params;
      const rows = this.state.get(stateKey) || [];
      rows.push({
        state_key: stateKey,
        chunk_index: chunkIndex,
        chunk_count: chunkCount,
        payload,
        updated_at: updatedAt,
      });
      this.state.set(stateKey, rows);
      return;
    }
    if (sql.startsWith('INSERT INTO gestistock_backups')) {
      const [file, label, size, createdAt] = params;
      if (this.backups.has(file)) throw new Error(`duplicate backup ${file}`);
      this.backups.set(file, { file, label, size, created_at: createdAt });
      return;
    }
    if (sql.startsWith('INSERT INTO gestistock_backup_chunks')) {
      const [file, chunkIndex, chunkCount, payload] = params;
      const rows = this.backupChunks.get(file) || [];
      rows.push({ file, chunk_index: chunkIndex, chunk_count: chunkCount, payload });
      this.backupChunks.set(file, rows);
      return;
    }
    if (sql.startsWith('DELETE FROM gestistock_backup_chunks')) {
      this.backupChunks.delete(params[0]);
      return;
    }
    if (sql.startsWith('DELETE FROM gestistock_backups')) {
      this.backups.delete(params[0]);
      return;
    }
    throw new Error(`Unsupported fake D1 statement: ${sql}`);
  }

  select(sql, params) {
    if (sql.startsWith('SELECT chunk_index, chunk_count, payload FROM gestistock_state_chunks')) {
      return [...(this.state.get(params[0]) || [])]
        .sort((a, b) => a.chunk_index - b.chunk_index);
    }
    if (sql.startsWith('SELECT file FROM gestistock_backups')) {
      return [...this.backups.values()]
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.file.localeCompare(a.file))
        .map(({ file }) => ({ file }));
    }
    if (sql.startsWith('SELECT file, size, created_at AS date FROM gestistock_backups')) {
      const limit = Number(params[0]);
      return [...this.backups.values()]
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.file.localeCompare(a.file))
        .slice(0, limit)
        .map(({ file, size, created_at }) => ({ file, size, date: created_at }));
    }
    if (sql.startsWith('SELECT file, size FROM gestistock_backups')) {
      const row = this.backups.get(params[0]);
      return row ? [{ file: row.file, size: row.size }] : [];
    }
    if (sql.startsWith('SELECT chunk_index, chunk_count, payload FROM gestistock_backup_chunks')) {
      return [...(this.backupChunks.get(params[0]) || [])]
        .sort((a, b) => a.chunk_index - b.chunk_index);
    }
    throw new Error(`Unsupported fake D1 query: ${sql}`);
  }
}

test('D1 state preserves UTF-8 across chunk boundaries', async () => {
  const database = new FakeD1();
  const json = JSON.stringify({ text: '漢'.repeat(100_000) });

  const result = await saveState(database, json, '2026-01-01T00:00:00.000Z');
  const chunks = database.state.get('primary');

  assert.equal(await loadState(database), json);
  assert.equal(result.bytes, new TextEncoder().encode(json).byteLength);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => new TextEncoder().encode(chunk.payload).byteLength <= cloudflareStorageLimits.chunkBytes));
});

test('D1 backups list, restore, and retain only the newest ten', async () => {
  const database = new FakeD1();
  const date = (day) => `2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`;

  for (let day = 1; day <= 12; day += 1) {
    const file = `db-auto-${String(day).padStart(2, '0')}.json`;
    await createBackup(database, {
      file,
      label: 'auto',
      json: JSON.stringify({ day }),
      createdAt: date(day),
    });
  }

  const backups = await listBackups(database, 40);
  assert.equal(backups.length, 10);
  assert.equal(backups[0].file, 'db-auto-12.json');
  assert.equal(backups.at(-1).file, 'db-auto-03.json');
  assert.equal(await loadBackup(database, 'db-auto-02.json'), null);
  assert.equal(await loadBackup(database, 'db-auto-12.json'), JSON.stringify({ day: 12 }));
});

test('D1 rejects oversized documents and unsafe backup names', async () => {
  const database = new FakeD1();
  const tooLarge = 'x'.repeat(cloudflareStorageLimits.maxDocumentBytes + 1);

  await assert.rejects(saveState(database, tooLarge), { code: 'GS_STATE_TOO_LARGE' });
  await assert.rejects(createBackup(database, {
    file: '../unsafe.json', label: 'manual', json: '{}',
  }), /Nom de sauvegarde invalide/);
  assert.equal(database.state.size, 0);
  assert.equal(database.backups.size, 0);
});

test('D1 refuses incomplete state instead of silently returning truncated JSON', async () => {
  const database = new FakeD1();
  database.state.set('primary', [{
    state_key: 'primary', chunk_index: 0, chunk_count: 2, payload: '{"partial":',
  }]);

  await assert.rejects(loadState(database), /incomplet/);
});
