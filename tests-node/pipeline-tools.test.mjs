// Offline pipeline script smoke tests for W3-P-N04 (Node-only, zero Chromium required).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('tools/geo/place.mjs --no-preview filters .js files (no EISDIR on src/js/gfx/) and routes all 4 lakes', () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'tools/geo/place.mjs'), '--no-preview'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  for (const name of ['Lake Catherine', 'Lake Hamilton', 'Lake Ouachita', 'DeGray Lake']) {
    assert.match(out, new RegExp(name), `place.mjs reports ${name}`);
  }
  assert.ok(!/NO ROUTE/.test(out), 'every spot has a valid water route');
});

test('tools/make-notes.mjs resolves HSG_WORKSPACE audited trivia bank without retired hs-0136 and supports repo-local fallback', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-notes-'));
  try {
    const outPath = path.join(tmp, 'dock-notes.json');
    const stdout = execFileSync(process.execPath, [path.join(ROOT, 'tools/make-notes.mjs'), '--out', outPath], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.match(stdout, /wrote 29 notes/, 'writes 29 active notes (retired hs-0136 omitted)');
    const data = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.equal(data.notes.length, 29, '29 notes output');
    assert.ok(!data.notes.some((n) => n.id === 'hs-0136'), 'retired hs-0136 absent per CD-WF6-02');
    const n140 = data.notes.find((n) => n.id === 'hs-0140');
    assert.equal(n140 && n140.a, 'Texas-rigged Zoom Speed Craw', 'hs-0140 wording preserved per Decision 97');

    // Repo-local fallback when HSG_WORKSPACE points to an empty directory
    const fbOut = execFileSync(process.execPath, [path.join(ROOT, 'tools/make-notes.mjs'), '--check'], {
      cwd: ROOT,
      env: { ...process.env, HSG_WORKSPACE: tmp },
      encoding: 'utf8',
    });
    assert.match(fbOut, /shared\/data\/trivia-questions\.json/, 'falls back cleanly to shared/data/trivia-questions.json');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('tools/pack-assets.mjs packs GLB models without launching Chromium, checks budgets, and exits 1 on missing sources', () => {
  // 1. --check verifies budgets and model sources
  const checkOut = execFileSync(process.execPath, [path.join(ROOT, 'tools/pack-assets.mjs'), '--check'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.match(checkOut, /ok:/, '--check passes budget and source verification');

  // 2. --only models packs all 6 GLBs into a temp dir without launching Chromium
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-pack-'));
  try {
    const packOut = execFileSync(process.execPath, [path.join(ROOT, 'tools/pack-assets.mjs'), '--only', 'models', '--out-dir', tmp], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.match(packOut, /pack-models\.js/, 'generates pack-models.js');
    const packed = fs.statSync(path.join(tmp, 'pack-models.js')).size;
    assert.ok(packed > 100 * 1024 && packed <= 380 * 1024, `pack-models.js size (${(packed / 1024).toFixed(1)} KB) within <= 380 KB budget`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 3. Missing art.json source exits 1 (art-src/scenes/* is gitignored and absent in worktree)
  let exitCode = 0;
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'tools/pack-assets.mjs'), '--only', 'scenes'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (err) {
    exitCode = err.status || 1;
    assert.match(String(err.stderr || ''), /missing art\.json source/i, 'reports missing art.json source on stderr');
  }
  assert.equal(exitCode, 1, 'exits 1 when any selected art.json source is missing');
});
