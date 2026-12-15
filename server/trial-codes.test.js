import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  EDITOR_KEY_MIN_LENGTH, MAX_TRIAL_GRANT_DAYS, TRIAL_CODE_PREFIX, TRIAL_CODE_TTL_DAYS,
  editorKey, editorKeyConfigured, issueEditorToken, issueTrialGrantCode, normalizeTrialDays,
  readEditorToken, verifyEditorKey, verifyTrialGrantCode,
} from './trial-codes.js';

const ENV = { GESTISTOCK_EDITOR_KEY: 'cle-concepteur-de-test-1234567890' };
const DAY = 86400000;
const NOW = Date.parse('2026-06-01T09:00:00.000Z');

test('la clé concepteur n’est reconnue que si elle est définie et assez longue', () => {
  assert.equal(editorKey({}), '');
  assert.equal(editorKeyConfigured({}), false);
  assert.equal(editorKey({ GESTISTOCK_EDITOR_KEY: 'trop-courte' }), '');
  assert.equal(editorKeyConfigured({ GESTISTOCK_EDITOR_KEY: 'trop-courte' }), false);
  assert.equal(editorKey(ENV), ENV.GESTISTOCK_EDITOR_KEY);
  assert.equal(editorKeyConfigured(ENV), true);
  assert.ok(EDITOR_KEY_MIN_LENGTH >= 16);
  assert.equal(verifyEditorKey('cle-concepteur-de-test-1234567890', ENV), true);
  assert.equal(verifyEditorKey('cle-concepteur-de-test-1234567891', ENV), false);
  assert.equal(verifyEditorKey('', ENV), false);
  assert.equal(verifyEditorKey('cle-concepteur-de-test-1234567890', {}), false);
});

test('un code d’essai porte la durée libre choisie et se vérifie avec la clé concepteur', () => {
  const { code, grant } = issueTrialGrantCode({ days: 45, label: '  Boutique Awa  ', now: NOW, env: ENV });
  assert.ok(code.startsWith(TRIAL_CODE_PREFIX));
  assert.equal(grant.days, 45);
  assert.equal(grant.label, 'Boutique Awa');
  assert.equal(grant.issuedAt, new Date(NOW).toISOString());
  assert.equal(grant.expiresAt, new Date(NOW + TRIAL_CODE_TTL_DAYS * DAY).toISOString());
  const verified = verifyTrialGrantCode(code, { now: NOW + DAY, env: ENV });
  assert.equal(verified.id, grant.id);
  assert.equal(verified.days, 45);
  assert.equal(verified.label, 'Boutique Awa');
  assert.equal(verified.expiresAt, grant.expiresAt);
  /* Durée libre : chaque octroi peut avoir une durée différente */
  const other = issueTrialGrantCode({ days: 3, now: NOW, env: ENV });
  assert.equal(verifyTrialGrantCode(other.code, { now: NOW, env: ENV }).days, 3);
  assert.equal(verifyTrialGrantCode(issueTrialGrantCode({ days: 365, now: NOW, env: ENV }).code, { now: NOW, env: ENV }).days, 365);
  assert.equal(verifyTrialGrantCode(issueTrialGrantCode({ days: MAX_TRIAL_GRANT_DAYS, now: NOW, env: ENV }).code, { now: NOW, env: ENV }).days, MAX_TRIAL_GRANT_DAYS);
  /* Sans libellé, le champ reste vide */
  assert.equal(verifyTrialGrantCode(issueTrialGrantCode({ days: 7, now: NOW, env: ENV }).code, { now: NOW, env: ENV }).label, '');
});

test('la durée d’octroi est bornée et les codes invalides, modifiés, expirés ou d’un autre éditeur sont refusés', () => {
  for (const value of [0, -1, 1.5, '14j', '', null, undefined, MAX_TRIAL_GRANT_DAYS + 1]) {
    assert.throws(() => normalizeTrialDays(value), (err) => err.status === 400, `durée ${value}`);
  }
  assert.equal(normalizeTrialDays('30'), 30);
  assert.throws(() => issueTrialGrantCode({ days: 30, env: {} }), (err) => err.status === 403);
  assert.throws(() => verifyTrialGrantCode('gse_x.y', { env: {} }), (err) => err.status === 403);
  const { code } = issueTrialGrantCode({ days: 10, now: NOW, env: ENV });
  const [head, signature] = [code.slice(0, code.lastIndexOf('.')), code.slice(code.lastIndexOf('.') + 1)];
  const flipped = signature.slice(0, -1) + (signature.at(-1) === 'A' ? 'B' : 'A');
  assert.throws(() => verifyTrialGrantCode(`${head}.${flipped}`, { now: NOW, env: ENV }),
    (err) => err.status === 400 && /modifié/.test(err.message));
  assert.throws(() => verifyTrialGrantCode('pas-un-code', { now: NOW, env: ENV }), (err) => err.status === 400);
  assert.throws(() => verifyTrialGrantCode('', { now: NOW, env: ENV }), (err) => err.status === 400);
  /* Un code signé avec une autre clé éditeur ne passe pas */
  const foreign = issueTrialGrantCode({ days: 10, now: NOW, env: { GESTISTOCK_EDITOR_KEY: 'une-autre-cle-editeur-1234567890' } });
  assert.throws(() => verifyTrialGrantCode(foreign.code, { now: NOW, env: ENV }), (err) => err.status === 400);
  /* Code expiré : refusé avec un message qui invite à en demander un autre */
  assert.throws(() => verifyTrialGrantCode(code, { now: NOW + TRIAL_CODE_TTL_DAYS * DAY + 1, env: ENV }),
    (err) => err.status === 400 && /expiré/.test(err.message));
  /* Les espaces saisis autour du code (copier-coller) sont tolérés */
  assert.equal(verifyTrialGrantCode(`  ${code}  `, { now: NOW, env: ENV }).days, 10);
  /* Le libellé est nettoyé et borné */
  const longLabel = issueTrialGrantCode({ days: 5, label: `A${'b'.repeat(200)}\n\t fin`, now: NOW, env: ENV });
  const clean = verifyTrialGrantCode(longLabel.code, { now: NOW, env: ENV });
  assert.ok(clean.label.length <= 60);
  assert.equal(/[\u0000-\u001f]/.test(clean.label), false);
});

test('la session concepteur est un jeton court signé, distinct des jetons utilisateurs', () => {
  const { token, expiresAt } = issueEditorToken({ now: NOW, env: ENV });
  assert.ok(token.includes('.'));
  const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
  assert.deepEqual(Object.keys(payload).sort(), ['exp', 'k']);
  assert.equal(payload.k, 'editor');
  assert.equal(readEditorToken(token, { now: NOW, env: ENV }).mode, 'editor');
  assert.equal(readEditorToken(token, { now: NOW, env: ENV }).expiresAt, expiresAt);
  assert.equal(readEditorToken(token, { now: Date.parse(expiresAt) + 1, env: ENV }), null, 'session expirée');
  assert.equal(readEditorToken(`${token.split('.')[0]}.fausse`, { now: NOW, env: ENV }), null);
  assert.equal(readEditorToken(token, { now: NOW, env: { GESTISTOCK_EDITOR_KEY: 'une-autre-cle-editeur-1234567890' } }), null);
  assert.equal(readEditorToken('', { now: NOW, env: ENV }), null);
  assert.equal(readEditorToken(token, { now: NOW, env: {} }), null);
});

test('la commande npm run trial:code émet un code hors navigateur avec la clé du serveur', () => {
  const script = fileURLToPath(new URL('./trial-codes.js', import.meta.url));
  const output = execFileSync(process.execPath, [script, '--days', '21', '--label', 'Essai terrain'], {
    env: { ...process.env, GESTISTOCK_EDITOR_KEY: ENV.GESTISTOCK_EDITOR_KEY }, encoding: 'utf8',
  });
  assert.match(output, /21 jour\(s\)/);
  assert.match(output, /Essai terrain/);
  const code = output.trim().split('\n').pop().trim();
  const verified = verifyTrialGrantCode(code, { now: Date.now(), env: ENV });
  assert.equal(verified.days, 21);
  assert.equal(verified.label, 'Essai terrain');
  assert.throws(() => execFileSync(process.execPath, [script, '--days', '0'], {
    env: { ...process.env, GESTISTOCK_EDITOR_KEY: ENV.GESTISTOCK_EDITOR_KEY }, encoding: 'utf8', stdio: 'pipe',
  }), /Durée invalide/);
  assert.throws(() => execFileSync(process.execPath, [script, '--days', '10'], {
    env: { ...process.env, GESTISTOCK_EDITOR_KEY: '' }, encoding: 'utf8', stdio: 'pipe',
  }), /GESTISTOCK_EDITOR_KEY/);
});
