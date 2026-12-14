import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('GitHub Pages root redirects to the static demo and keeps relative assets', () => {
  const landing = read('index.html');
  assert.match(landing, /location\.replace\('\.\/public\/demo\/'\)/);
  assert.match(landing, /href="\.\/public\/demo\/"/);
  assert.equal(fs.existsSync(path.join(root, '.nojekyll')), true);

  const demo = read('public/demo/index.html');
  const assets = [...demo.matchAll(/(?:href|src)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((target) => !target.startsWith('http'));
  assert.ok(assets.includes('./demo.js'));
  assert.ok(assets.includes('../styles.css'));
  for (const asset of assets) {
    assert.equal(fs.existsSync(path.resolve(root, 'public/demo', asset)), true, asset);
  }
});

test('public documentation includes the GitHub Pages link', () => {
  const url = 'https://fofana666.github.io/Projet/';
  assert.equal(read('README.md').includes(url), true);
  assert.equal(read('DEMO.md').includes(url), true);
});
