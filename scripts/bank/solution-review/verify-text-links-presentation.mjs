import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

export const TEXT_LINK_AMENDMENT = 'docs/bank/problem-quality/presentation-text-links-amendment.json';
const priorPath = 'docs/bank/problem-quality/presentation-m4-amendment.json';
const baselinePath = 'docs/bank/problem-quality/text-links-2026-12-07/baseline-globals.css';
const stylesheetPath = 'app/globals.css';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = path => JSON.parse(readFileSync(path));

// This is one reviewed successor, not a general permission to replace CSS.
// Reconstructing from the frozen predecessor preserves every other byte,
// including all math, solution, Study and keyboard-focus declarations.
const linkRules = `
/* One unlayered owner overrides legacy link utilities and typography defaults.
   Explicit control groups keep button, card and primary-navigation colors. */
a[href],
button[data-link-style="text"] {
  text-decoration-line: none;
}

a[href]:not([data-link-style="control"], [data-link-style="control"] *, [role="button"]),
button[data-link-style="text"] {
  color: var(--text-link-color);
  text-underline-offset: 0.2em;
}

@media (hover: hover) and (pointer: fine) {
  a[href]:not([data-link-style="control"], [data-link-style="control"] *, [role="button"]):hover,
  button[data-link-style="text"]:hover {
    text-decoration-line: underline;
  }
}

/* Touch browsers can retain :hover after a tap. Only the held press underlines
   there; keyboard focus continues to use the shared visible outline below. */
a[href]:not([data-link-style="control"], [data-link-style="control"] *, [role="button"]):active,
button[data-link-style="text"]:active {
  text-decoration-line: underline;
}
`;

export function textLinkStylesheet(baseline) {
  let result = baseline;
  for (const [anchor, addition] of [
    ['  --accent-color: #10b981;\n', '  --text-link-color: #047857;\n'],
    ['  --text-secondary: #a1a1aa;\n', '  --text-link-color: #34d399;\n'],
    ['body {\n  background-color: var(--bg-color);\n  color: var(--text-primary);\n}\n', linkRules],
  ]) {
    assert.equal(result.split(anchor).length, 2, 'Text-link predecessor anchor changed');
    result = result.replace(anchor, anchor + addition);
  }
  return result;
}

export function reviewedTextLinkPresentation(priorOverrides) {
  const amendment = json(TEXT_LINK_AMENDMENT);
  assert.equal(amendment.version, 'text-link-presentation-amendment-v1');
  assert.equal(amendment.priorManifest, priorPath);
  assert.equal(hash(readFileSync(priorPath)), amendment.priorSHA256, 'Text-link presentation predecessor changed');
  const prior = json(priorPath);
  assert.deepEqual(priorOverrides, prior.overrides, 'Text links amend only the verified M4 presentation');
  assert.deepEqual(Object.keys(amendment.overrides), [stylesheetPath]);
  assert.equal(amendment.baseline.path, baselinePath);
  assert.equal(amendment.baseline.commit, '23b5fcac88ce2e8e9e03b3698ea41ff255cfaf05');
  const baseline = readFileSync(baselinePath, 'utf8');
  const change = amendment.overrides[stylesheetPath];
  assert.equal(hash(baseline), amendment.baseline.sha256, 'Frozen text-link stylesheet changed');
  assert.equal(amendment.baseline.sha256, prior.overrides[stylesheetPath].sha256);
  assert.equal(change.priorSha256, amendment.baseline.sha256, 'Text-link presentation lineage changed');
  assert.equal(typeof change.reviewedChange, 'string');
  assert(change.reviewedChange.length > 0);
  const evidence = [
    'scripts/bank/solution-review/public-source-presentation.mjs',
    'scripts/bank/solution-review/verify-m4-presentation.mjs',
    'scripts/bank/solution-review/verify-text-links-presentation.mjs',
    'tests/text-link-presentation.test.mjs',
    'tests/text-links.test.mjs',
  ];
  assert.deepEqual(Object.keys(amendment.evidence).sort(), evidence.sort());
  for (const [file, expected] of Object.entries(amendment.evidence))
    assert.equal(hash(readFileSync(file)), expected, 'Text-link presentation evidence changed: ' + file);
  const current = readFileSync(stylesheetPath, 'utf8');
  assert.equal(hash(current), change.sha256, 'Unreviewed text-link stylesheet');
  assert.equal(current, textLinkStylesheet(baseline), 'Stylesheet changes exceed the reviewed text-link additions');
  // The caller still checks the original historical edge. The immediate M4
  // predecessor was checked above; compose only the new stylesheet digest.
  return {...priorOverrides, [stylesheetPath]: {...priorOverrides[stylesheetPath], sha256: change.sha256,
    reviewedChange: priorOverrides[stylesheetPath].reviewedChange + ' ' + change.reviewedChange}};
}
