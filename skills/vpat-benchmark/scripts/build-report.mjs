#!/usr/bin/env node
// Builds the single-file HTML report from a run file.
//
//   node build-report.mjs <run.json> [--out report.html]
//
// The run file describes your product, its ratings and its competitors (see SKILL.md
// for the format). Competitors can be inline objects or {"file": "relative/path.json"}.
// Exits with an error if the data is invalid, so a broken report is never written.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.resolve(here, '..');
const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));

const args = process.argv.slice(2);
const runPath = args.find(a => !a.startsWith('--'));
if (!runPath) {
  console.error('Usage: node build-report.mjs <run.json> [--out report.html]');
  process.exit(2);
}
const outIdx = args.indexOf('--out');
const runFile = path.resolve(runPath);
const runDir = path.dirname(runFile);
const outFile = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : path.join(runDir, 'report.html');

const criteria = readJson(path.join(skillDir, 'data/criteria.json'));
const actions = readJson(path.join(skillDir, 'data/actions.json'));
const markets = readJson(path.join(skillDir, 'data/markets.json'));
const groups = readJson(path.join(skillDir, 'data/user-groups.json'));
const jurisdictions = readJson(path.join(skillDir, 'data/jurisdictions.json'));

const run = readJson(runFile);
const errors = [], warnings = [];
const ids = new Set(criteria.criteria.map(c => c.id));
const RATINGS = new Set(['S', 'PS', 'DNS', 'NA', 'NE']);
const EDITIONS = new Set(['508', 'EU', 'WCAG', 'INT']);
const isDate = s => /^\d{4}-\d{2}(-\d{2})?$/.test(s);

function checkVendor(v, where) {
  if (!v || typeof v !== 'object') return errors.push(`${where}: not an object`);
  if (!v.name) errors.push(`${where}: missing "name"`);
  if (!v.ratings || typeof v.ratings !== 'object') errors.push(`${where}: missing "ratings"`);
  for (const [id, r] of Object.entries(v.ratings || {})) {
    if (!ids.has(id)) warnings.push(`${where}: unknown criterion "${id}" (ignored)`);
    if (!RATINGS.has(r)) errors.push(`${where}: rating for ${id} is "${r}"; use S, PS, DNS, NA or NE`);
  }
  const a = v.acr || {};
  if (a.edition && !EDITIONS.has(a.edition)) errors.push(`${where}: edition "${a.edition}" should be 508, EU, WCAG or INT`);
  if (a.date && !isDate(a.date)) errors.push(`${where}: acr.date "${a.date}" should be YYYY-MM or YYYY-MM-DD`);
  if (a.wcagVersion && !/^2\.[0-2]$/.test(a.wcagVersion)) errors.push(`${where}: acr.wcagVersion "${a.wcagVersion}" should be 2.0, 2.1 or 2.2`);
  if (where !== 'own' && !a.source) warnings.push(`${where}: no acr.source link; every competitor rating should cite its ACR`);
  const assessed = Object.keys(v.ratings || {}).length;
  if (assessed && assessed < 20) warnings.push(`${where}: only ${assessed} criteria rated; check the ACR was read fully`);
}

if (!run.product?.name) errors.push('product.name is required');
if (!run.own) errors.push('"own" (your product\'s ratings) is required');
else {
  if (!['acr', 'estimate', 'self'].includes(run.own.source)) errors.push('own.source should be "acr", "estimate" or "self"');
  checkVendor({ name: run.product?.name, ...run.own }, 'own');
}

// Resolve competitor files relative to the run file.
run.competitors = (run.competitors || []).map((c, i) => {
  if (c && c.file) {
    const p = path.resolve(runDir, c.file);
    if (!fs.existsSync(p)) { errors.push(`competitors[${i}]: file not found: ${c.file}`); return null; }
    return readJson(p);
  }
  return c;
}).filter(Boolean);
run.competitors.forEach((c, i) => checkVendor(c, `competitor "${c.name || i}"`));

const marketIds = new Set(markets.markets.map(m => m.id));
for (const m of run.markets || []) if (!marketIds.has(m)) errors.push(`unknown market "${m}"; choose from ${[...marketIds].join(', ')}`);
const jIds = new Set(jurisdictions.jurisdictions.map(j => j.id));
for (const j of run.jurisdictions || []) if (!jIds.has(j)) errors.push(`unknown jurisdiction "${j}"; choose from ${[...jIds].join(', ')}`);

for (const w of warnings) console.warn('warning:', w);
if (errors.length) {
  for (const e of errors) console.error('error:', e);
  console.error(`\n${errors.length} error(s); report not written.`);
  process.exit(1);
}

const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const data = {
  today,
  run,
  criteria: criteria.criteria,
  actions: actions.actions,
  markets: markets.markets,
  groups: groups.groups,
  groupsSource: groups.source,
  jurisdictions: jurisdictions.jurisdictions,
};
// Escape "<" so the data can never close the script tag early.
const json = JSON.stringify(data).replace(/</g, '\\u003c');
const template = fs.readFileSync(path.join(skillDir, 'templates/report.html'), 'utf8');
if (!template.includes('/*__DATA__*/')) { console.error('error: template is missing the data placeholder'); process.exit(1); }
fs.writeFileSync(outFile, template.replace('/*__DATA__*/', () => json));
console.log(`Report written: ${outFile}`);
console.log(`  ${run.competitors.length} competitors, ${(run.noAcr || []).length} without a public ACR, ${Object.keys(run.own.ratings).length} of your criteria rated`);
