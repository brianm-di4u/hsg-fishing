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
    const fbOutPath = path.join(tmp, 'dock-notes-fallback.json');
    const fbOut = execFileSync(process.execPath, [path.join(ROOT, 'tools/make-notes.mjs'), '--out', fbOutPath], {
      cwd: ROOT,
      env: { ...process.env, HSG_WORKSPACE: tmp },
      encoding: 'utf8',
    });
    assert.match(fbOut, /shared\/data\/trivia-questions\.json/, 'falls back cleanly to shared/data/trivia-questions.json');
    const fbData = JSON.parse(fs.readFileSync(fbOutPath, 'utf8'));
    assert.equal(fbData.from, 'shared/data/trivia-questions.json', 'fallback records repo-local bank provenance');

    // Retired hs-0136 must also be absent from the vendored fallback bank itself (Decision 63 / CD-WF6-02)
    const localBank = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/data/trivia-questions.json'), 'utf8'));
    assert.ok(!localBank.questions.some((q) => q.id === 'hs-0136'), 'retired hs-0136 absent from shared/data/trivia-questions.json');

    // Committed data/dock-notes.json matches freshly generated notes from both primary and fallback banks (W1-S1-03 / CD-WF6-02)
    const committed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/dock-notes.json'), 'utf8'));
    assert.ok(['repos/hsg-trivia/data/questions.json', 'shared/data/trivia-questions.json'].includes(data.from), 'valid bank provenance recorded');
    assert.deepEqual(committed.notes, data.notes, 'committed data/dock-notes.json notes match tools/make-notes.mjs audited output');
    assert.deepEqual(committed.notes, fbData.notes, 'committed data/dock-notes.json notes match repo-local fallback output');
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

test('shared/tools/inline.mjs drops whole-line JS and non-license CSS comments while preserving literals and theme-color (W3-S5-03)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<meta name="theme-color" content="#14283A">/, 'built index.html includes theme-color meta tag');

  // Extract inline <style> block and confirm ordinary CSS /* ... */ comments were stripped
  const styleMatch = html.match(/<style>\n([\s\S]*?)\n<\/style>/);
  assert.ok(styleMatch, 'inlined <style> block present');
  const ordinaryCssComments = (styleMatch[1].match(/\/\*(?!\!)[\s\S]*?\*\//g) || []);
  assert.equal(ordinaryCssComments.length, 0, `ordinary CSS comments stripped from index.html (found ${ordinaryCssComments.length})`);

  // Extract main module <script> block and count standalone // comment lines (excluding // ── module headers and GLSL inside template literals)
  const scriptMatch = html.match(/<script>\n"use strict";\n([\s\S]*?)\n<\/script>/);
  assert.ok(scriptMatch, 'bundled module <script> present');
  const body = scriptMatch[1];
  // Blank template literals and strings to ensure we only count real JS standalone // comment lines
  let stripped = '';
  for (let i = 0; i < body.length;) {
    const c = body[i];
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      stripped += q;
      i++;
      while (i < body.length) {
        if (body[i] === '\\') { i += 2; continue; }
        if (body[i] === q) { stripped += q; i++; break; }
        if (body[i] === '\n') stripped += '\n';
        i++;
      }
      continue;
    }
    stripped += c;
    i++;
  }
  const commentLines = stripped.split('\n').filter((line) => /^\s*\/\//.test(line) && !/^\s*\/\/ ── /.test(line));
  assert.equal(commentLines.length, 0, `standalone JS // comment lines stripped from index.html (found ${commentLines.length})`);
});

test('PRD.md locks Target Experience hierarchy, 4 binary-test Pillars, Unified Soul, and inline SVG iconography with zero raw OS emojis in src/ (W1-S1-02)', () => {
  const prd = fs.readFileSync(path.join(ROOT, 'PRD.md'), 'utf8');
  for (const needle of [
    'Primary Target Experience — Mastery of a Challenge / Skill',
    'Secondary Target Experience — Alternate Fantasy',
    'Unified Soul Statement',
    'Earned Water-Reading Mastery',
    'Honest, Tactile Rod Craft',
    'Dam-Chain Tournament Stakes',
    'One Living Ouachita World',
    'Inline SVG iconography contract',
  ]) {
    assert.ok(prd.includes(needle), `PRD.md includes "${needle}"`);
  }
  assert.ok(!/All procedural Canvas; no images\./i.test(prd), 'PRD.md retired stale 2D-only "no images" statement');
  assert.ok(!/## 14\. Out of scope[\s\S]*real-time 3D/i.test(prd), 'PRD.md retired stale "real-time 3D" out-of-scope contradiction');

  // Verify zero raw OS emojis (anchor, padlock, trophy) anywhere in src/
  const rawEmoji = /[\u2693\u{1F512}\u{1F3C6}]/u;
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.(js|css|html)$/.test(ent.name)) {
        const txt = fs.readFileSync(p, 'utf8');
        assert.ok(!rawEmoji.test(txt), `zero raw OS emojis in ${path.relative(ROOT, p)}`);
      }
    }
  };
  walk(path.join(ROOT, 'src'));
});
