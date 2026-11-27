#!/usr/bin/env node
// Automated accessibility audit with axe-core in a real browser (Playwright, Chromium).
//
//   node audit.mjs --setup
//   node audit.mjs --name "Tesco" [--vendor vendors/tesco.json] [--out audits/tesco.json] [--mobile]
//                  home=https://… search=https://… product=https://…
//
// --mobile also scans every page at phone size (390 × 844, touch). Each page result records its
// "viewport" ("desktop" or "mobile"); a criterion counts as failing on a page if it fails at either size.
//
// Each page is given as label=url (or a bare url). The result is an "automated" evidence block
// (see SKILL.md). With --vendor it is also written into that vendor file as its "automated" field.
//
// What it can and can't say: axe-core finds failures it can detect with certainty. A criterion it
// found no failures for is recorded as "NF" (no issues found), never "Supports", because automated
// checks cover only part of each criterion and many criteria not at all.
//
// It doesn't disguise itself or get around bot protection: a page that is blocked is recorded as
// blocked, not retried another way (no visible browser, no changed user agent, no challenge solving).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.resolve(here, '..');
const toolsDir = process.env.VPAT_BENCHMARK_TOOLS || path.join(os.homedir(), '.vpat-benchmark', 'tools');

const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

if (flag('--setup')) {
  fs.mkdirSync(toolsDir, { recursive: true });
  if (!fs.existsSync(path.join(toolsDir, 'package.json'))) fs.writeFileSync(path.join(toolsDir, 'package.json'), '{"private":true}\n');
  execSync('npm install --silent playwright axe-core', { cwd: toolsDir, stdio: 'inherit' });
  execSync('npx playwright install chromium', { cwd: toolsDir, stdio: 'inherit' });
  console.log(`Audit tools installed in ${toolsDir}`);
  process.exit(0);
}

const req = createRequire(path.join(toolsDir, 'package.json'));
let chromium, axeSource, axeVersion;
try {
  ({ chromium } = req('playwright'));
  axeSource = fs.readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');
  axeVersion = req('axe-core/package.json').version;
} catch {
  console.error(`error: audit tools not installed. Run: node ${path.join(here, 'audit.mjs')} --setup`);
  process.exit(2);
}

const valued = new Set(['--name', '--vendor', '--out', '--wait']);
const pages = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1])).map((a, i) => {
  const m = a.match(/^([\w-]+)=(https?:\/\/.+)$/);
  return m ? { label: m[1], url: m[2] } : { label: `page-${i + 1}`, url: a };
});
const name = opt('--name');
if (!name || !pages.length || pages.some(p => !/^https?:\/\//.test(p.url))) {
  console.error('Usage: node audit.mjs --name "<vendor>" [--vendor file.json] [--out file.json] label=https://… …');
  process.exit(2);
}

const criteria = JSON.parse(fs.readFileSync(path.join(skillDir, 'data/criteria.json'), 'utf8')).criteria;
const known = new Set(criteria.map(c => c.id));
// axe tags look like "wcag143" or "wcag1410": principle, guideline, then the criterion number.
const tagToCriterion = t => { const m = t.match(/^wcag(\d)(\d)(\d{1,2})$/); return m ? `${m[1]}.${m[2]}.${m[3]}` : null; };
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const BLOCK_SIGNS = /access denied|pardon our interruption|just a moment|attention required|are you a robot|are you not a robot|not a robot\?|unusual traffic|request blocked|captcha|bot detection|forbidden/i;

const now = new Date();
const today = now.toISOString().slice(0, 10);
const browser = await chromium.launch({ headless: true });
const VIEWPORTS = { desktop: { viewport: { width: 1280, height: 900 } }, mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } };
const sizes = flag('--mobile') ? ['desktop', 'mobile'] : ['desktop'];
const contexts = Object.fromEntries(await Promise.all(sizes.map(async k => [k, await browser.newContext({ ...VIEWPORTS[k], locale: 'en-GB' })])));
const results = [];

for (const p of sizes.flatMap(vp => pages.map(pg => ({ ...pg, vp })))) {
  const page = await contexts[p.vp].newPage();
  const r = { label: p.label, url: p.url, viewport: p.vp };
  try {
    const resp = await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    r.status = resp ? resp.status() : null;
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(Number(opt('--wait') || 2500));
    r.finalUrl = page.url();
    r.title = (await page.title()).slice(0, 200);
    const bodyText = (await page.evaluate(() => document.body ? document.body.innerText.slice(0, 2000) : '')) || '';
    const elementCount = await page.evaluate(() => document.querySelectorAll('body *').length);
    const looksLikeCheck = BLOCK_SIGNS.test(r.title) || (elementCount < 80 && (BLOCK_SIGNS.test(bodyText) || !r.title.trim()));
    if ([401, 403, 429, 503].includes(r.status) || looksLikeCheck) {
      r.blocked = true;
      r.note = `Not scanned: the site refused automated access (${r.status && r.status >= 400 ? 'HTTP ' + r.status : 'bot check page'}${r.title ? `, "${r.title}"` : ''})`;
    } else if (r.status && r.status >= 400) {
      r.error = `HTTP ${r.status}: page not found or not available; check the URL`;
    } else {
      // Evaluated rather than added as a <script> tag, so a page's Content Security Policy doesn't
      // stop the checker loading. This only affects our own copy of the page, not the site's defences.
      await page.evaluate(axeSource);
      const out = await page.evaluate(async tags => {
        const res = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
        const slim = x => ({ rule: x.id, impact: x.impact, tags: x.tags, help: x.help, nodes: x.nodes.length, sample: x.nodes.slice(0, 2).map(n => n.target.join(' ')) });
        return { violations: res.violations.map(slim), passes: res.passes.map(x => ({ rule: x.id, tags: x.tags })), incomplete: res.incomplete.map(x => ({ rule: x.id, tags: x.tags })) };
      }, WCAG_TAGS);
      r.violations = out.violations;
      r.passes = out.passes;
      r.incomplete = out.incomplete.length;
    }
  } catch (e) {
    // A bot check that reloads itself can interrupt reading the page; its status still says why.
    if ([401, 403, 429, 503].includes(r.status)) { r.blocked = true; r.note = `Not scanned: the site refused automated access (HTTP ${r.status})`; }
    else r.error = String(e.message || e).split('\n')[0];
  }
  await page.close();
  results.push(r);
  const summary = r.blocked ? 'BLOCKED' : r.error ? 'ERROR ' + r.error : `${r.violations.length} rules failed`;
  console.log(`${(p.label + (sizes.length > 1 ? ' ' + p.vp : '')).padEnd(20)} ${summary}  ${p.url}`);
}
await browser.close();

// Turn rule results into criterion ratings.
const scanned = results.filter(r => r.violations);
const pageCount = new Set(scanned.map(r => r.label)).size;
const fails = new Map(), passed = new Set();
for (const r of scanned) {
  for (const v of r.violations) for (const t of v.tags) {
    const id = tagToCriterion(t);
    if (!id || !known.has(id)) continue;
    const f = fails.get(id) || { pages: new Set(), rules: new Map(), severe: false };
    f.pages.add(r.label);
    f.rules.set(v.rule, (f.rules.get(v.rule) || 0) + v.nodes);
    if (v.impact === 'serious' || v.impact === 'critical') f.severe = true;
    fails.set(id, f);
  }
  for (const pz of r.passes) for (const t of pz.tags) { const id = tagToCriterion(t); if (id && known.has(id)) passed.add(id); }
}
const ratings = {}, notes = {};
for (const [id, f] of fails) {
  // An automated failure means "Partially supports" unless it is widespread: on every page scanned
  // (at least 3 pages), serious or critical, and on 10 or more elements in all. Then "Does not support".
  const elements = [...f.rules.values()].reduce((a, b) => a + b, 0);
  ratings[id] = pageCount >= 3 && f.pages.size === pageCount && f.severe && elements >= 10 ? 'DNS' : 'PS';
  notes[id] = `${[...f.rules].map(([rule, n]) => `${rule} (${n} element${n === 1 ? '' : 's'})`).join(', ')} on ${f.pages.size} of ${pageCount} pages${sizes.length > 1 ? ' (desktop and phone combined)' : ''}`;
}
for (const id of passed) if (!ratings[id]) ratings[id] = 'NF';

const evidence = {
  type: 'automated',
  tool: `axe-core ${axeVersion}`,
  browser: `Chromium (Playwright, headless), ${sizes.map(k => k === 'mobile' ? '390 × 844 phone' : '1280 × 900 desktop').join(' and ')}`,
  viewports: sizes,
  date: today,
  retrieved: today,
  scope: `${pageCount} of ${pages.length} pages scanned${sizes.length > 1 ? ' at desktop and phone size' : ''}: ${pages.map(r => r.label).join(', ')}`,
  pages: results.map(r => ({
    label: r.label, viewport: r.viewport, url: r.url, status: r.status ?? null, title: r.title, blocked: !!r.blocked, error: r.error, note: r.note,
    violations: (r.violations || []).map(({ rule, impact, help, nodes, sample, tags }) => ({ rule, impact, help, nodes, sample, criteria: tags.map(tagToCriterion).filter(Boolean) })),
  })),
  ratings,
  notes,
};

const outFile = opt('--out');
if (outFile) { fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true }); fs.writeFileSync(outFile, JSON.stringify(evidence, null, 2) + '\n'); }
const vendorFile = opt('--vendor');
if (vendorFile) {
  const v = fs.existsSync(vendorFile) ? JSON.parse(fs.readFileSync(vendorFile, 'utf8')) : { name };
  v.name ||= name;
  v.automated = evidence;
  fs.mkdirSync(path.dirname(path.resolve(vendorFile)), { recursive: true });
  fs.writeFileSync(vendorFile, JSON.stringify(v, null, 2) + '\n');
}
const counts = Object.values(ratings).reduce((m, r) => ((m[r] = (m[r] || 0) + 1), m), {});
console.log(`\n${name}: ${pageCount}/${pages.length} pages scanned${sizes.length > 1 ? ' (desktop and phone)' : ''} · ${counts.DNS || 0} DNS, ${counts.PS || 0} PS, ${counts.NF || 0} no issues found`);
if (scanned.length < results.length) console.log('Some pages were not scanned; see "pages" in the output for why.');
if (!outFile && !vendorFile) console.log(JSON.stringify(evidence, null, 2));
