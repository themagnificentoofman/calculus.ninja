import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {renderMath} from '../lib/render-math.mjs';
import {TEXT_LINK_AMENDMENT, reviewedTextLinkPresentation, textLinkStylesheet} from '../scripts/bank/solution-review/verify-text-links-presentation.mjs';

const json = file => JSON.parse(readFileSync(file));
const hash = value => createHash('sha256').update(value).digest('hex');
const amendment = json(TEXT_LINK_AMENDMENT);
const prior = json(amendment.priorManifest);
const gateUrl = pathToFileURL(path.resolve('scripts/bank/solution-review/public-source-presentation.mjs')).href;

function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'ninja-text-link-presentation-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const files = new Set([
    TEXT_LINK_AMENDMENT, amendment.priorManifest, amendment.baseline.path, prior.priorManifest,
    ...Object.keys(amendment.evidence), ...Object.keys(prior.overrides),
    'scripts/bank/solution-review/compare-m4.mjs',
    'lib/server/solution-reviews/p-series-classification.json',
    'lib/server/solution-reviews/tangent-intercepts.json',
    'lib/server/free-response-admissions.json', 'lib/server/solution-reviews/fr-menus.json',
    'lib/server/study-admissions.json', 'scripts/bank/quality/fr-menu-lineage.json',
    'scripts/bank/quality/fr-menu-archive.json', 'scripts/bank/quality/fr-menu-reviews.json.gz',
    'lib/bank/reviewed-technique-tags.json', 'lib/server/study-practice-activation.json',
    'scripts/bank/quality/fr-menu-bindings.json',
  ]);
  for (const file of files) {
    const destination = path.join(directory, file);
    mkdirSync(path.dirname(destination), {recursive: true});
    copyFileSync(file, destination);
  }
  return {
    read: file => readFileSync(path.join(directory, file), 'utf8'),
    write: (file, value) => writeFileSync(path.join(directory, file), value),
    edit: (file, mutate) => {
      const value = json(path.join(directory, file));
      mutate(value);
      writeFileSync(path.join(directory, file), JSON.stringify(value));
    },
    run: (environment = {}) => spawnSync(process.execPath, ['--input-type=module', '--eval',
      `import {checkSourcePresentation} from ${JSON.stringify(gateUrl)}; checkSourcePresentation();`], {
      cwd: directory, encoding: 'utf8', env: {...process.env, CALCULUS_MC_MENU_EVIDENCE: '', ...environment},
    }),
  };
}

test('the exact text-link successor preserves its immediate and historical CSS predecessors', t => {
  const before = structuredClone(prior.overrides);
  const result = reviewedTextLinkPresentation(prior.overrides);
  assert.deepEqual(prior.overrides, before);
  assert.deepEqual(Object.keys(result), Object.keys(before));
  assert.equal(result['app/globals.css'].priorSha256, before['app/globals.css'].priorSha256);
  assert.equal(amendment.overrides['app/globals.css'].priorSha256, before['app/globals.css'].sha256);
  assert.equal(result['app/globals.css'].sha256, hash(readFileSync('app/globals.css')));
  for (const file of Object.keys(before).filter(file => file !== 'app/globals.css')) assert.deepEqual(result[file], before[file]);
  const checked = fixture(t).run();
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /Verified inactive public presentation/);
});

test('exact reconstruction keeps protected formula CSS and rendered mathematical underlines intact', () => {
  const baseline = readFileSync(amendment.baseline.path, 'utf8');
  const current = readFileSync('app/globals.css', 'utf8');
  assert.equal(textLinkStylesheet(baseline), current);
  const protectedStart = '/* Reserve space for fraction descenders';
  assert(baseline.includes(protectedStart));
  assert.equal(current.slice(current.indexOf(protectedStart)), baseline.slice(baseline.indexOf(protectedStart)));
  const sources = [String.raw`x^{\underline{n}}`, String.raw`\underline{x+y}=\frac{a_{12}}{b^{12}}`,
    String.raw`\begin{pmatrix}1&2\\3&4\end{pmatrix}`,
    String.raw`f(x)=\begin{cases}x^2&x<0\\\frac{1}{1+x}&x\geq0\end{cases}`];
  for (const source of sources) {
    const html = renderMath(source, true);
    assert.match(html, /class="katex-display"/);
    assert.doesNotMatch(html, /<(?:a|button)\b/i, 'the link-only selectors cannot match formula markup');
    if (source.includes('\\underline')) assert.match(html, /underline-line/);
  }
});

test('changed source, predecessors and evidence remain denied, even with a replacement CSS hash', t => {
  const cases = [
    ['unreviewed bytes', f => f.write('app/globals.css', f.read('app/globals.css') + '\n'), /Unreviewed text-link stylesheet/],
    ['mathematical style replacement', f => {
      const css = f.read('app/globals.css') + '\n.katex .underline-line { display: none; }\n';
      f.write('app/globals.css', css);
      f.edit(TEXT_LINK_AMENDMENT, value => value.overrides['app/globals.css'].sha256 = hash(css));
    }, /exceed the reviewed text-link additions/],
    ['frozen baseline', f => f.write(amendment.baseline.path, f.read(amendment.baseline.path) + '\n'), /Frozen text-link stylesheet changed/],
    ['historical manifest', f => f.write(amendment.priorManifest, f.read(amendment.priorManifest) + '\n'), /Text-link presentation predecessor changed/],
    ['immediate lineage', f => f.edit(TEXT_LINK_AMENDMENT, value => value.overrides['app/globals.css'].priorSha256 = '0'.repeat(64)), /Text-link presentation lineage changed/],
    ['review evidence', f => f.write('tests/text-links.test.mjs', f.read('tests/text-links.test.mjs') + '\n'), /Text-link presentation evidence changed/],
  ];
  for (const [label, mutate, expected] of cases) {
    const f = fixture(t); mutate(f);
    const result = f.run();
    assert.notEqual(result.status, 0, label);
    assert.match(result.stderr, expected, label);
  }
});

test('positive registries or private evidence require the full M4 gate before the CSS successor', t => {
  const registries = [
    ['lib/server/solution-reviews/tangent-intercepts.json', null],
    ['lib/server/free-response-admissions.json', 'records'],
    ['lib/server/solution-reviews/fr-menus.json', null],
    ['lib/server/study-admissions.json', 'documents'],
  ];
  for (const entry of [...registries, null]) {
    const f = fixture(t);
    if (entry) f.edit(entry[0], value => { (entry[1] ? value[entry[1]] : value).unreviewed = {}; });
    // Invalid successor source must not hide the missing private historical
    // dossier or cause positive data to take the inactive public path.
    f.write('app/globals.css', 'unreviewed source');
    const result = f.run(entry ? {} : {CALCULUS_MC_MENU_EVIDENCE: 'missing-private-evidence.gz'});
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /presentation-m4-history\.json/);
    assert.doesNotMatch(result.stdout, /Verified inactive public presentation/);
  }
});
