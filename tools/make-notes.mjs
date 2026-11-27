// Builds data/dock-notes.json from the audited trivia bank (repos/hsg-trivia/data/questions.json,
// resolved via HSG_WORKSPACE or repo grandparent, with repo-local fallback to shared/data/trivia-questions.json).
// Run from the repo root: node tools/make-notes.mjs [--check] [--out <file>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : path.join(here, '../data/dock-notes.json');

const workspace = process.env.HSG_WORKSPACE || path.resolve(here, '../../..');
const wsBank = path.join(workspace, 'repos', 'hsg-trivia', 'data', 'questions.json');
const localBank = path.join(here, '../shared/data/trivia-questions.json');
const bankPath = fs.existsSync(wsBank) ? wsBank : localBank;
const bankFrom = bankPath === wsBank ? 'repos/hsg-trivia/data/questions.json' : 'shared/data/trivia-questions.json';
if (!fs.existsSync(bankPath)) { console.error('trivia bank not found:', bankPath); process.exit(1); }
const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));

// hs-0136 retired by Owner Decision 63 (CD-WF6-02); hs-0140 kept verbatim per Owner Decision 97.
const IDS = ['hs-0121', 'hs-0122', 'hs-0123', 'hs-0124', 'hs-0126', 'hs-0127', 'hs-0128', 'hs-0130', 'hs-0131',
  'hs-0132', 'hs-0134', 'hs-0135', 'hs-0137', 'hs-0138', 'hs-0139', 'hs-0140', 'hs-0141', 'hs-0143',
  'hs-0144', 'hs-0159', 'hs-0169', 'hs-0173', 'hs-0174', 'hs-0175', 'hs-0176', 'hs-0177', 'hs-0178', 'hs-0179', 'hs-0170'];
// Record holders and tournament anglers are private people: never shown (town-content §6).
const OVERRIDE = { 'hs-0134': 'It was caught at Greers Ferry Lake on March 12, 1982.' };
const byId = new Map(bank.questions.map((q) => [q.id, q]));
const notes = IDS.map((id) => {
  const q = byId.get(id);
  if (!q) throw new Error('missing ' + id);
  return { id, q: q.question, a: q.answer, text: OVERRIDE[id] || q.explanation, source: q.source, claim: q.confidence === 'claim' };
});
if (checkOnly) {
  console.log(`ok: ${notes.length} notes verified from ${bankFrom}`);
} else {
  fs.writeFileSync(outFile, JSON.stringify({ from: bankFrom, notes }, null, 1));
  console.log(`wrote ${notes.length} notes from ${bankFrom}`);
}
