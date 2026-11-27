#!/usr/bin/env node
// Builds the single-file HTML report from a run file.
//
//   node build-report.mjs <run.json> [--out report.html]
//
// The run file describes your product, its evidence and its competitors (see SKILL.md
// for the format). Competitors can be inline objects or {"file": "relative/path.json"}.
// Evidence can be an ACR, an accessibility statement, an automated scan (audit.mjs), a manual
// check (your own product only) and published third-party scores; the report keeps them apart.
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
const audiencePath = path.join(skillDir, 'data/audience.json');
const audience = fs.existsSync(audiencePath) ? readJson(audiencePath) : { jurisdictions: {} };

const run = readJson(runFile);
const errors = [], warnings = [];
const ids = new Set(criteria.criteria.map(c => c.id));
const RATINGS = new Set(['S', 'PS', 'DNS', 'NA', 'NE', 'NF']);
const EDITIONS = new Set(['508', 'EU', 'WCAG', 'INT']);
const RANK = { DNS: 0, PS: 1, S: 2 };
const isDate = s => /^\d{4}-\d{2}(-\d{2})?$/.test(s);

// Evidence layers a vendor can have, strongest claim first. "acr" ratings live at the top level
// (v.ratings) for compatibility with v0.1 files; the others are objects with their own ratings.
// NF ("no issues found") is only meaningful from an automated scan.
const LAYERS = ['acr', 'manual', 'statement', 'automated'];
const layerRatings = (v, layer) => layer === 'acr' ? v.ratings : v[layer]?.ratings;

function checkRatings(ratings, where, allowed) {
  for (const [id, r] of Object.entries(ratings || {})) {
    if (!ids.has(id)) warnings.push(`${where}: unknown criterion "${id}" (ignored)`);
    if (!RATINGS.has(r)) errors.push(`${where}: rating for ${id} is "${r}"; use S, PS, DNS, NA, NE or NF`);
    else if (!allowed.includes(r)) errors.push(`${where}: rating "${r}" for ${id} isn't allowed here; use ${allowed.join(', ')}`);
  }
}

function checkVendor(v, where, isOwn) {
  if (!v || typeof v !== 'object') return errors.push(`${where}: not an object`);
  if (!v.name) errors.push(`${where}: missing "name"`);
  if (v.ratings && typeof v.ratings !== 'object') errors.push(`${where}: "ratings" should be an object`);
  checkRatings(v.ratings, `${where} (ACR)`, ['S', 'PS', 'DNS', 'NA', 'NE']);
  const a = v.acr || {};
  if (a.edition && !EDITIONS.has(a.edition)) errors.push(`${where}: edition "${a.edition}" should be 508, EU, WCAG or INT`);
  if (a.date && !isDate(a.date)) errors.push(`${where}: acr.date "${a.date}" should be YYYY-MM or YYYY-MM-DD`);
  if (a.wcagVersion && !/^2\.[0-2]$/.test(a.wcagVersion)) errors.push(`${where}: acr.wcagVersion "${a.wcagVersion}" should be 2.0, 2.1 or 2.2`);
  const acrCount = Object.keys(v.ratings || {}).length;
  if (acrCount && !isOwn && !a.source) warnings.push(`${where}: no acr.source link; every competitor rating should cite its ACR`);
  if (acrCount && acrCount < 20 && (isOwn ? run.own.source === 'acr' || a.source : true)) warnings.push(`${where}: only ${acrCount} criteria rated in the ACR; check it was read fully`);

  if (v.statement) {
    const st = v.statement;
    if (!st.source) errors.push(`${where}: statement.source (the URL read) is required`);
    checkRatings(st.ratings, `${where} (statement)`, ['PS', 'DNS', 'NA']);
    for (const id of Object.keys(st.ratings || {})) if (!st.notes?.[id]) errors.push(`${where}: statement rating for ${id} needs a note quoting the known issue`);
    if (st.date && !isDate(st.date)) errors.push(`${where}: statement.date "${st.date}" should be YYYY-MM or YYYY-MM-DD`);
    if (st.wcagVersion && !/^2\.[0-2]$/.test(st.wcagVersion)) errors.push(`${where}: statement.wcagVersion "${st.wcagVersion}" should be 2.0, 2.1 or 2.2 (leave it out if none is named)`);
    if (st.contact != null && typeof st.contact !== 'boolean' && typeof st.contact !== 'string') errors.push(`${where}: statement.contact should be true/false or the quoted contact text`);
  }
  if (v.automated) {
    const au = v.automated;
    checkRatings(au.ratings, `${where} (automated)`, ['PS', 'DNS', 'NF']);
    if (!Array.isArray(au.pages)) errors.push(`${where}: automated.pages is missing; use the output of audit.mjs`);
    else if (!au.pages.some(p => !p.blocked && !p.error)) warnings.push(`${where}: automated scan has no pages scanned (all blocked or failed)`);
  }
  if (v.manual) {
    if (!isOwn) errors.push(`${where}: "manual" evidence is only for your own product`);
    checkRatings(v.manual.ratings, `${where} (manual check)`, ['S', 'PS', 'DNS', 'NA']);
  }
  if (v.venueAccess) {
    if (!['per-venue', 'chain', 'brief', 'none'].includes(v.venueAccess.level)) errors.push(`${where}: venueAccess.level should be "per-venue", "chain", "brief" or "none"`);
    if (v.venueAccess.level !== 'none' && !v.venueAccess.source) errors.push(`${where}: venueAccess.source (the URL read) is required`);
  }
  for (const [i, t] of (v.thirdParty || []).entries()) {
    if (!t.name || t.score == null || !t.source) errors.push(`${where}: thirdParty[${i}] needs name, score and source`);
  }
  const anything = LAYERS.some(l => Object.keys(layerRatings(v, l) || {}).length) || (v.thirdParty || []).length;
  if (!anything && !v.statement && !v.automated) warnings.push(`${where}: no evidence at all; consider listing it under "noEvidence" instead`);
}

// Combine the layers into one rating per criterion. An ACR or manual check gives the claimed
// rating; a documented failure (statement or automated scan) outranks a claim of support, and is
// recorded as a conflict. "No issues found" only fills a gap.
function combine(v) {
  const out = {}, conflicts = [];
  const base = { ...(v.ratings || {}), ...(v.manual?.ratings || {}) };
  const failures = {};
  for (const layer of ['statement', 'automated']) for (const [id, r] of Object.entries(v[layer]?.ratings || {})) {
    if (r in RANK && (!(id in failures) || RANK[r] < RANK[failures[id].r])) failures[id] = { r, layer };
  }
  for (const id of new Set([...Object.keys(base), ...Object.keys(failures)])) {
    const b = base[id], f = failures[id];
    if (f && (!(b in RANK) || RANK[f.r] < RANK[b])) {
      if (b in RANK) conflicts.push({ criterion: id, claimed: b, found: f.r, layer: f.layer });
      out[id] = b === 'NA' ? 'NA' : f.r;
    } else out[id] = b ?? f?.r;
  }
  for (const [id, r] of Object.entries(v.automated?.ratings || {})) if (r === 'NF' && !(id in out)) out[id] = 'NF';
  const layers = {};
  for (const l of LAYERS) { const r = layerRatings(v, l); if (r && Object.keys(r).length) layers[l] = r; }
  return { ...v, acrRatings: v.ratings || {}, ratings: out, layers, conflicts };
}

if (!run.product?.name) errors.push('product.name is required');
if (!run.own) errors.push('"own" (your product\'s ratings) is required');
else {
  if (run.own.source && !['acr', 'estimate', 'self', 'evidence'].includes(run.own.source)) errors.push('own.source should be "acr", "self", "estimate" or "evidence"');
  checkVendor({ name: run.product?.name, ...run.own }, 'own', true);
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
run.competitors.forEach((c, i) => checkVendor(c, `competitor "${c.name || i}"`, false));

const marketIds = new Set(markets.markets.map(m => m.id));
for (const m of run.markets || []) if (!marketIds.has(m)) errors.push(`unknown market "${m}"; choose from ${[...marketIds].join(', ')}`);
const jIds = new Set(jurisdictions.jurisdictions.map(j => j.id));
for (const j of run.jurisdictions || []) if (!jIds.has(j)) errors.push(`unknown jurisdiction "${j}"; choose from ${[...jIds].join(', ')}`);
if (run.audience && !['business', 'consumer', 'both', 'public'].includes(run.audience)) errors.push('audience should be "business", "consumer", "both" or "public"');
if (run.purpose && !['fix-first', 'investment', 'tender', 'leadership'].includes(run.purpose)) errors.push('purpose should be "fix-first", "investment", "tender" or "leadership"');
if (run.summary && (typeof run.summary !== 'object' || Object.keys(run.summary).some(k => !['stand', 'affected', 'first'].includes(k)))) errors.push('summary should be an object with any of "stand", "affected" and "first" (one or two sentences each)');
for (const [i, f] of (run.audienceFigures || []).entries()) if (!f.value || !f.label || !f.source || !f.publisher || !f.year) errors.push(`audienceFigures[${i}] needs value, label, year, publisher and source`);
if (run.notCovered && !Array.isArray(run.notCovered)) errors.push('notCovered should be a list of short phrases, e.g. ["the member app"]');

for (const w of warnings) console.warn('warning:', w);
if (errors.length) {
  for (const e of errors) console.error('error:', e);
  console.error(`\n${errors.length} error(s); report not written.`);
  process.exit(1);
}

// Normalise: combined ratings, layers kept for the report's evidence views. A v0.1 self-assessment
// (own.source "self" with top-level ratings) is a manual check, not an ACR.
if (run.own.source === 'self' && run.own.ratings && !run.own.manual) { run.own.manual = { ratings: run.own.ratings, by: 'Self-assessment' }; delete run.own.ratings; }
run.own = combine({ name: run.product.name, ...run.own });
if (!run.own.source) run.own.source = run.own.layers.acr ? 'acr' : run.own.layers.manual ? 'self' : 'evidence';
run.competitors = run.competitors.map(combine);
run.noEvidence = [...(run.noAcr || []), ...(run.noEvidence || [])];
delete run.noAcr;
for (const v of [run.own, ...run.competitors]) for (const c of v.conflicts) console.warn(`note: ${v.name}: ${c.criterion} claimed ${c.claimed} but the ${c.layer} evidence shows ${c.found}`);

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
  audience: audience.jurisdictions,
};
// Escape "<" so the data can never close the script tag early.
const json = JSON.stringify(data).replace(/</g, '\\u003c');
const template = fs.readFileSync(path.join(skillDir, 'templates/report.html'), 'utf8');
if (!template.includes('/*__DATA__*/')) { console.error('error: template is missing the data placeholder'); process.exit(1); }
fs.writeFileSync(outFile, template.replace('/*__DATA__*/', () => json));
console.log(`Report written: ${outFile}`);
const kinds = v => Object.keys(v.layers).concat((v.thirdParty || []).length ? ['third-party'] : []).join(', ') || 'none';
console.log(`  ${run.competitors.length} competitors, ${run.noEvidence.length} with no usable evidence, ${Object.keys(run.own.ratings).length} of your criteria rated`);
for (const v of [run.own, ...run.competitors]) console.log(`  ${v.name}: ${kinds(v)}`);
