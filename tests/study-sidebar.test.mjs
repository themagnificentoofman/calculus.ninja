import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let render, studyNavigation;
before(async () => {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        export {StudyReaderLayout} from './components/study/StudyReaderLayout';
        export {studyNavigation} from './lib/study/navigation';
        export {StudyLearnerContext} from './lib/study/learner-context';`,
      resolveDir: process.cwd(),
    },
    bundle: true, write: false, packages: 'external', format: 'cjs', platform: 'node', jsx: 'automatic',
  });
  const compiled = { exports: {} };
  compileFunction(outputFiles[0].text, ['require', 'module', 'exports'])(createRequire(import.meta.url), compiled, compiled.exports);
  const { StudyReaderLayout, StudyLearnerContext } = compiled.exports;
  studyNavigation = compiled.exports.studyNavigation;
  render = (props, marks = {}) => renderToStaticMarkup(
    createElement(StudyLearnerContext.Provider, { value: { state: { marks } } },
      createElement(StudyReaderLayout, props, createElement('main', null, 'Reader')))
  );
});

const tier = { id: 'easy', title: 'Easy', href: '/study/tiers/easy', topics: [{ id: 'limits', title: 'Limits' }] };
function path(id, title, kind, ids) {
  return {
    id, title, kind, href: '/study/paths/' + id,
    steps: ids.map(id => ({ id, title: 'Lesson ' + id, revision: 3, purpose: 'Omitted rationale', href: '/study/lessons/' + id + '?path=' + id })),
  };
}
const paths = [
  path('easy-limits', 'Limits', 'core', ['a', 'b']),
  path('division-bronze', 'Bronze: foundations', 'division', ['b', 'a']),
  path('basics', 'Basics', 'foundation', ['a']),
  path('extra', 'Extra', 'core', ['c']),
];

test('the sidebar preserves pathway order while sharing labels and excluding unlisted pathways', () => {
  const nav = studyNavigation(paths, [tier]);
  assert.deepEqual(nav.lessons.map(item => item.id), ['a', 'b', 'c']);
  assert.deepEqual(nav.sections.map(s => s.title), ['Easy', 'Bronze', 'Foundations', 'Methods and connections']);
  assert.deepEqual(nav.sections.map(s => s.groups[0].steps), [[0, 1], [1, 0], [0], [2]]);
  assert.doesNotMatch(JSON.stringify(nav), /Omitted rationale/);
  assert.deepEqual(studyNavigation([], []).sections, []);
  assert.doesNotMatch(render({ navigation: studyNavigation(paths.slice(1), [tier]), tierHref: tier.href }), /easy-limits/);
});

test('direct links to tiers, paths and lessons open the correct section without a saved search result', () => {
  const navigation = studyNavigation(paths, [tier]);
  for (const [location, href] of [
    [{ tierHref: tier.href }, tier.href],
    [{ pathId: 'division-bronze' }, paths[1].href],
    [{ pathId: 'division-bronze', lessonId: 'b' }, '/study/lessons/b?path=division-bronze'],
    [{ pathId: 'extra', lessonId: 'c' }, '/study/lessons/c?path=extra'],
  ]) {
    const html = render({ navigation, ...location });
    assert.match(html, /href="\/study#syllabus"/);
    assert.ok(html.includes('href="' + href + '" aria-current="page"'));
    assert.equal(html.match(/aria-current="page"/g).length, 1);
    assert.doesNotMatch(html, /result=|\/settings|\/contact/);
    assert.match(html, /<main>Reader<\/main>/);
  }
});

test('a shared lesson uses the active pathway, saved result and current revision of the account mark', () => {
  const html = render({
    navigation: studyNavigation(paths, [tier]), pathId: 'division-bronze', lessonId: 'b',
    syllabus: 'q=limits&kind=exercise', result: 'practice-b-example',
  }, { 'b@2': { value: 'Skipped' }, 'b@3': { value: 'Reading' } });
  assert.match(html, /href="\/study\?q=limits&amp;kind=exercise&amp;result=practice-b-example#practice-b-example"/);
  assert.match(html, /\/study\/lessons\/a\?path=division-bronze&amp;syllabus=q%3Dlimits%26kind%3Dexercise&amp;result=practice-b-example/);
  assert.match(html, />Reading</);
  assert.doesNotMatch(html, />Skipped<|path=easy-limits/);
});
