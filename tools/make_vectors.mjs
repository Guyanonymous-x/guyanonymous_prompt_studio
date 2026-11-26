// Builds tests/vectors.json from tests/cases.json by running the app's own engine.
// Usage (from the repo root):  node tools/make_vectors.mjs
// The engine block is cut out of guyanonymous_prompt_studio.html (between the
// "CORE ENGINE" banner and the "UI" banner) and run in node:vm. No npm packages.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = join(root, 'guyanonymous_prompt_studio.html');
const casesPath = join(root, 'tests', 'cases.json');
const outPath = join(root, 'tests', 'vectors.json');

function die(msg) { console.error('make_vectors: ' + msg); process.exit(1); }

const html = readFileSync(htmlPath, 'utf8');
const coreAt = html.indexOf('CORE ENGINE (no DOM)');
if (coreAt < 0) die('CORE ENGINE banner not found in the HTML');
const start = html.indexOf('*/', coreAt);
if (start < 0) die('end of the CORE ENGINE banner comment not found');
const uiAt = html.indexOf('// ==== UI ====', start);
if (uiAt < 0) die('UI banner ("// ==== UI ====") not found after the CORE ENGINE banner');
const end = html.lastIndexOf('/*', uiAt);
if (end <= start) die('UI banner comment not found');
const block = html.slice(start + 2, end);
if (block.length < 5000) die(`engine block is suspiciously small (${block.length} chars)`);

const exportNames = ['opts', 'S', 'makeEntry', 'rebuildAliases', 'evaluate', 'flat', 'finalize', 'newIssues', 'parse'];
const ctx = vm.createContext({ console });
vm.runInContext(`'use strict';\n${block}\nglobalThis.__engine = { ${exportNames.join(', ')} };`, ctx, { filename: 'engine-block.js' });
const E = ctx.__engine;
for (const n of exportNames) if (E[n] == null) die(`engine block does not define ${n}`);

const DEFAULT_OPTS = { onePara: true, tidy: false, inline: false, comments: true, subfolders: true, vars: true, weights: false };
const cases = JSON.parse(readFileSync(casesPath, 'utf8'));
if (!Array.isArray(cases) || !cases.length) die('tests/cases.json is empty');

const ids = new Set(), out = [];
let total = 0;
for (const c of cases) {
  if (!c.id || ids.has(c.id)) die(`case id missing or repeated: ${c.id}`);
  ids.add(c.id);
  if (!Array.isArray(c.seeds) || c.seeds.length < 20) die(`case ${c.id}: needs at least 20 seeds`);
  const o = Object.assign({}, DEFAULT_OPTS, c.opts || {});
  for (const k of Object.keys(o)) if (!(k in DEFAULT_OPTS)) die(`case ${c.id}: unknown option ${k}`);
  Object.assign(E.opts, o);
  // Index exactly like installIndex(): key = path without .txt, lower case; subfolders off skips nested paths.
  E.S.index.clear();
  for (const [path, text] of Object.entries(c.files || {})) {
    if (!o.subfolders && path.includes('/')) continue;
    const key = path.replace(/\.txt$/i, '').toLowerCase();
    E.S.index.set(key, E.makeEntry(key, path, null, text));
  }
  E.rebuildAliases();
  const expected = [];
  for (const seed of c.seeds) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) die(`case ${c.id}: bad seed ${seed}`);
    const tree = await E.evaluate(c.template, seed, new Map(), E.newIssues());
    expected.push({ seed, text: E.finalize(E.flat(tree)) });
    total++;
  }
  out.push({ id: c.id, files: c.files || {}, template: c.template, opts: o, results: expected });
}

const meta = {
  generated_by: 'tools/make_vectors.mjs',
  source: 'guyanonymous_prompt_studio.html',
  title: (/<title>([^<]*)<\/title>/.exec(html) || [, ''])[1],
  generated_at: new Date().toISOString(),
  cases: out.length, results: total
};
writeFileSync(outPath, JSON.stringify({ meta, cases: out }, null, 1) + '\n', 'utf8');
console.log(`make_vectors: wrote ${out.length} cases, ${total} results to tests/vectors.json`);
