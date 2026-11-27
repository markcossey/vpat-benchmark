# VPAT Benchmark

A Claude skill that compares your product's accessibility with your competitors' and produces a
single interactive HTML report. It uses the best public evidence it can find for each vendor:
Accessibility Conformance Reports (ACRs, often called VPATs), accessibility statements,
published index scores, and an automated axe-core scan of the same pages on every site. It works
for B2B and SaaS products, for consumer sites such as retailers that rarely publish an ACR, and
for public bodies such as councils, which are judged against the public sector regulations.

The report opens with the question it answers, what it's for, how confident it is and what it
doesn't cover, then three short answers: where you stand, who is affected and what to do first.
The tabs go into detail:

- **How we compare:** markets you can credibly bid in (if you sell to organisations), the market
  map or accessibility maturity, and like-for-like rankings by ACR, automated scan or index score.
- **Who it affects:** which groups of disabled people can use your product, how competitors
  compare for each group, and sourced population figures.
- **Legal risk:** exposure under the laws that apply to you where you sell (not legal advice).
- **Criterion by criterion** and **Evidence and method:** every rating and where it came from.

Tick a fix under "Plan your fixes" and every view updates. Each fix shows what the evidence found
on your own site.

## Status

Version 0.3, for trying out.

- New in 0.3: a purpose-led opening (headline question, confidence, three answers), fixes tied to
  findings on your site, consumer and public-body scoring (statement quality, contact route,
  independent testing, access information for premises), laws filtered by who you serve, sourced
  audience figures, scans at desktop and phone size including the start of the main journey, and
  scan rankings that only compare the same page types.
- New in 0.2: accessibility statements, published index scores, an automated scan
  (`scripts/audit.mjs`) and a manual check for your own product, each kept separate in the
  report, with rankings only between like-for-like evidence. Consumer products can skip
  procurement markets.
- Not yet included: verified penalty figures (currently marked "Unverified" in the report).
- The scan respects sites that refuse automated access: it records them as blocked and doesn't
  work around them. Large retailers often block it, so expect gaps.

## Try it

1. See the example: open `skills/vpat-benchmark/examples/example-report.html` (made-up data).
2. Run it: in Claude Code, ask "benchmark our accessibility against competitors" or run
   `/vpat-benchmark`, then follow the prompts.

To build a report from a run file yourself:

```bash
node skills/vpat-benchmark/scripts/build-report.mjs path/to/run.json
```

## How it's built

- `skills/vpat-benchmark/SKILL.md`: the workflow Claude follows.
- `skills/vpat-benchmark/data/`: WCAG criteria, improvement actions, market readiness rules,
  user groups, jurisdictions and population figures (checked at source), as plain JSON.
- `skills/vpat-benchmark/scripts/build-report.mjs`: validates the data and builds the report.
  No dependencies beyond Node.js.
- `skills/vpat-benchmark/scripts/audit.mjs`: the automated scan (axe-core in headless
  Chromium via Playwright). `node audit.mjs --setup` installs them into
  `~/.vpat-benchmark/tools`, outside this repo.
- `skills/vpat-benchmark/templates/report.html`: the report: one self-contained file, light
  and dark themes, print styles, no external requests.

Claude does the judgement work (finding competitors, reading ACRs and statements). Everything that should
give the same answer every time (scoring, rules, the report) is fixed code and data.

## Accessibility of the report

Built to WCAG 2.2 AA: native checkboxes, the WAI-ARIA tabs pattern with arrow keys,
a skip link, visible focus, changes announced to screen readers, every rating shown in text as
well as colour, a table alternative for the chart, reflow at 320 px, and text contrast of at
least 6.6:1 in both themes.
