# VPAT Benchmark

A Claude skill that compares your product's accessibility with your competitors', using their
public Accessibility Conformance Reports (ACRs, often called VPATs), and produces a single
interactive HTML report.

The report looks at your results three ways:

- **Business value:** which markets you can credibly bid in, your position against
  competitors, and a value-for-effort chart of improvements.
- **User value:** which groups of disabled people can use your product, and what blocks them.
- **Business risk:** exposure under accessibility laws where you sell (not legal advice).

Tick "Things you could do to improve" and every view updates.

## Status

Version 0.1, for trying out. Not yet included: an automated audit for products without an ACR,
and verified penalty figures (currently marked "Unverified" in the report).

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
  user groups and jurisdictions, as plain JSON.
- `skills/vpat-benchmark/scripts/build-report.mjs`: validates the data and builds the report.
  No dependencies beyond Node.js.
- `skills/vpat-benchmark/templates/report.html`: the report: one self-contained file, light
  and dark themes, print styles, no external requests.

Claude does the judgement work (finding competitors, reading ACRs). Everything that should
give the same answer every time (scoring, rules, the report) is fixed code and data.

## Accessibility of the report

Built to WCAG 2.2 AA: native checkboxes, the WAI-ARIA tabs pattern with arrow keys,
a skip link, visible focus, changes announced to screen readers, every rating shown in text as
well as colour, a table alternative for the chart, reflow at 320 px, and text contrast of at
least 6.6:1 in both themes.
