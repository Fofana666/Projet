import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const blueprint = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');

function field(text, key, indentation) {
  const pattern = new RegExp(`^ {${indentation}}${key}: ([^#\\n]+?)[ \\t]*(?:#.*)?$`, 'm');
  return text.match(pattern)?.[1].trim();
}

function block(text, key, indentation) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `${' '.repeat(indentation)}${key}:`);
  assert.notEqual(start, -1, `Bloc ${key} manquant`);
  let end = start + 1;
  for (; end < lines.length; end++) {
    const line = lines[end];
    if (line.trim() && !line.trim().startsWith('#') && line.search(/\S/) <= indentation) break;
  }
  return lines.slice(start + 1, end).join('\n');
}

function runStore(dataDir, source) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: root,
    env: { ...process.env, GESTISTOCK_DATA_DIR: dataDir },
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('Render Blueprint uses a paid plan and a disk matching the data directory', () => {
  assert.match(blueprint, /^  - type: web$/m);
  assert.equal(field(blueprint, 'plan', 4), 'starter');
  assert.equal(field(blueprint, 'branch', 4), 'main');
  assert.equal(field(blueprint, 'autoDeploy', 4), 'true');
  assert.equal(field(blueprint, 'healthCheckPath', 4), '/api/health');

  const disk = block(blueprint, 'disk', 4);
  assert.equal(field(disk, 'name', 6), 'gestistock-data');
  assert.equal(field(disk, 'mountPath', 6), '/var/data');
  assert.equal(field(disk, 'sizeGB', 6), '1');

  const env = block(blueprint, 'envVars', 4);
  assert.match(env, /^      - key: NODE_VERSION\n        value: (?:'20'|"20")[ \t]*$/m);
  assert.match(env, /^      - key: GESTISTOCK_DATA_DIR\n        value: \/var\/data[ \t]*$/m);
  assert.equal(field(disk, 'mountPath', 6), env.match(/^      - key: GESTISTOCK_DATA_DIR\n        value: (\S+)/m)?.[1]);
});

test('Node data and backups survive a new process only when the same volume is reused', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gestistock-render-test-'));
  const data = path.join(temp, 'volume');
  try {
    runStore(data, `
      import fs from 'node:fs';
      import path from 'node:path';
      import assert from 'node:assert/strict';
      import { getDb, save, backupNow } from './server/store.js';
      getDb().settings.businessName = 'restart-test';
      save();
      await new Promise(resolve => setTimeout(resolve, 350));
      assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.GESTISTOCK_DATA_DIR, 'db.json'), 'utf8')).settings.businessName, 'restart-test');
      assert.ok(backupNow('restart-test'));
    `);

    runStore(data, `
      import assert from 'node:assert/strict';
      import { getDb, save, listBackups, restoreBackup } from './server/store.js';
      assert.equal(getDb().settings.businessName, 'restart-test');
      const backups = listBackups();
      assert.equal(backups.length, 1);
      getDb().settings.businessName = 'changed';
      save({ immediate: true });
      restoreBackup(backups[0].file);
      assert.equal(getDb().settings.businessName, 'restart-test');
    `);

    runStore(path.join(temp, 'empty-volume'), `
      import assert from 'node:assert/strict';
      import { getDb, listBackups } from './server/store.js';
      assert.notEqual(getDb().settings.businessName, 'restart-test');
      assert.deepEqual(listBackups(), []);
    `);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
