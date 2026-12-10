import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'vite';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

let outputDir, Home, GameProgressStats, GameResultNotice, ProblemReference, AuthFixture;
before(async () => {
  await mkdir('.sites-runtime/tests', {recursive: true});
  outputDir = await mkdtemp(path.resolve('.sites-runtime/tests/game-progress-ui-'));
  const authPath = path.join(outputDir, 'auth-fixture.tsx');
  await writeFile(authPath, `import {createContext,createElement,useContext} from 'react';
    const Context=createContext({user:null,profile:null,loading:false});
    export const useAuth=()=>useContext(Context);
    export function AuthFixture({value,children}){return createElement(Context.Provider,{value},children);}`);
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: {alias: {'@': process.cwd()}},
    // Render the complete Home and its real child components. Only the auth
    // boundary and network initialization are isolated; no production bypass.
    plugins: [{
      name: 'isolate-home-session',
      enforce: 'pre',
      resolveId(id) {
        if (id === './AuthProvider' || id.endsWith('/components/AuthProvider') || id.endsWith('/components/AuthProvider.tsx')) return authPath;
        if (id === '@/firebase' || id.endsWith('/firebase')) return '\0game-progress-test-firebase';
        if (id === '@/lib/game-session' || id.endsWith('/lib/game-session')) return '\0game-progress-test-transport';
      },
      load(id) {
        if (id === '\0game-progress-test-firebase') return 'export const db={};';
        if (id === '\0game-progress-test-transport') return 'export const gameProgress={}; export function apiRequest(){throw Error("No network during Home rendering");}';
      },
    }],
    build: {
      write: false,
      minify: true,
      lib: {entry: {Home: 'app/page.tsx', GameProgressStats: 'components/GameProgressStats.tsx', GameResultStatus: 'components/GameResultStatus.tsx', ProblemReference: 'components/ProblemReference.tsx', AuthFixture: authPath}, formats: ['es']},
      rolldownOptions: {external: ['react', 'react/jsx-runtime'], output: {entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs'}},
    },
  });
  for (const entry of (Array.isArray(result) ? result : [result]).flatMap(value => value.output)) {
    await writeFile(path.join(outputDir, entry.fileName), entry.type === 'chunk' ? entry.code : entry.source);
  }
  ({default: Home} = await import(pathToFileURL(path.join(outputDir, 'Home.mjs')).href));
  ({GameProgressStats} = await import(pathToFileURL(path.join(outputDir, 'GameProgressStats.mjs')).href));
  ({GameResultNotice} = await import(pathToFileURL(path.join(outputDir, 'GameResultStatus.mjs')).href));
  ({ProblemReference} = await import(pathToFileURL(path.join(outputDir, 'ProblemReference.mjs')).href));
  ({AuthFixture} = await import(pathToFileURL(path.join(outputDir, 'AuthFixture.mjs')).href));
});
after(async () => { if (outputDir) await rm(outputDir, {recursive: true, force: true}); });

const dayMs = 86_400_000;
const today = Math.floor(Date.UTC(2026, 11, 8, 12) / dayMs);
const at = today * dayMs + 12 * 3_600_000;
const activity = {
  version: 1, timeZone: 'UTC', firstTrackedAt: (today - 12) * dayMs,
  lastPracticeDay: today, practiceDays: 10, currentStreak: 3, bestStreak: 7,
};
const profile = {
  uid: 'render-player', displayName: 'Practice Player', rating: 0, gamesPlayed: 20,
  wins: 0, losses: 0, xp: 100, answeredQuestions: 8, correctAnswers: 6,
  freeResponseStats: {graded: 5, correct: 2, finalized: 12, skipped: 4, revealed: 3, ungraded: 9},
};
const render = value => renderToStaticMarkup(createElement(GameProgressStats, {profile: value, now: at}));
const figures = html => [...html.matchAll(/<figure\b[^>]*>[\s\S]*?<\/figure>/g)].map(match => match[0]);
const plain = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function renderHome(auth) {
  return renderToStaticMarkup(createElement(AuthFixture, {value: {loading: false, logout() {}, ...auth}}, createElement(Home)));
}
function progressCard(html) {
  const card = html.match(/<section\b[^>]*><h3\b[^>]*>Game progress<\/h3>[\s\S]*?<\/section>/)?.[0];
  assert(card, 'The composed Home must include the Game progress card');
  return card;
}

test('the composed signed-in Home replaces only the specialized FR card with two accessible rings', () => {
  const html = renderHome({user: {uid: profile.uid}, profile});
  const card = progressCard(html);
  const [mc, fr] = figures(card);
  assert.equal(figures(card).length, 2);
  for (const [figure, title] of [[mc, 'Multiple choice'], [fr, 'Free response']]) {
    const id = figure.match(/aria-labelledby="([^"]+)"/)?.[1];
    assert(id);
    assert(figure.includes(`<figcaption id="${id}"`));
    assert.match(plain(figure), new RegExp(title));
    assert.match(figure, /<svg[^>]*aria-hidden="true"/);
    assert.match(plain(figure), /Correct \d+ Incorrect \d+/);
  }
  assert.match(plain(mc), /8 questions 75% graded accuracy Correct 6 Incorrect 2 Skipped 0/);
  assert.match(plain(fr), /12 questions 40% graded accuracy Correct 2 Incorrect 3 Skipped 7/);
  assert.match(card, /Rings include skipped questions. Graded accuracy excludes skips and ungraded submissions/);
  assert.doesNotMatch(card, /Completed rounds|Revealed|Topic progress|quests|achievements|correctness streak/i);
  assert.doesNotMatch(html, /Free-response practice/);
  assert.match(html, /Topic progress/);
  assert.match(html, /Round history/);
  for (const mode of ['test', 'rapid', 'pvp', 'multiplayer']) assert(html.includes(`href="/play/${mode}"`));
});

test('signed-out Home retains its welcome and auth fixtures stay scoped to each rendered tree', () => {
  const signedOut = renderHome({user: null, profile: null});
  assert.match(signedOut, /Sign in to play/);
  assert.doesNotMatch(signedOut, /Game progress/);
  const otherProfile = {...profile, uid: 'another-player', answeredQuestions: 4, correctAnswers: 1};
  assert.match(plain(figures(progressCard(renderHome({user: {uid: otherProfile.uid}, profile: otherProfile})))[0]), /4 questions 25% graded accuracy/);
  assert.match(plain(figures(progressCard(renderHome({user: {uid: profile.uid}, profile})))[0]), /8 questions 75% graded accuracy/);
});

test('empty denominators keep neutral tracks and never claim zero percent accuracy', () => {
  const html = render({answeredQuestions: 0, correctAnswers: 0});
  assert.equal((html.match(/No graded answers yet/g) ?? []).length, 2);
  assert.equal((html.match(/<circle\b/g) ?? []).length, 2);
  assert.doesNotMatch(html, /\d+% graded accuracy/);
  assert.match(plain(html), /Practice days — Current streak — Best streak —/);
  assert.match(html, /Day tracking starts with your next recorded answer attempt/);
  assert.match(html, /Earlier practice days are not included/);
});

test('sparse FR counters distinguish all-incorrect answers from neutral-only activity', () => {
  const allIncorrect = figures(render({...profile, freeResponseStats: {graded: 3}}))[1];
  assert.match(plain(allIncorrect), /3 questions 0% graded accuracy Correct 0 Incorrect 3 Skipped 0/);
  const neutralOnly = figures(render({...profile, freeResponseStats: {skipped: 3, revealed: 2, ungraded: 4}}))[1];
  assert.match(plain(neutralOnly), /5 questions No graded answers yet/);
  assert.doesNotMatch(neutralOnly, /% graded accuracy/);
});

test('skipped segments change finalized totals without lowering graded accuracy or altering legacy reveals', () => {
  const source = {...profile, multipleChoiceSkipped: 2};
  const before = structuredClone(source);
  const [mc, fr] = figures(render(source));
  assert.match(plain(mc), /10 questions 75% graded accuracy Correct 6 Incorrect 2 Skipped 2/);
  assert.match(mc, /stroke-emerald-400" stroke-dasharray="60 40"/);
  assert.match(mc, /stroke-amber-400" stroke-dasharray="20 80"/);
  assert.match(plain(fr), /12 questions 40% graded accuracy Correct 2 Incorrect 3 Skipped 7/);
  assert.deepEqual(source, before);
  const onlySkipped = figures(render({answeredQuestions: 0, correctAnswers: 0, multipleChoiceSkipped: 3,
    freeResponseStats: {skipped: 2, revealed: 1, ungraded: 9}}));
  for (const figure of onlySkipped) {
    assert.match(plain(figure), /3 questions No graded answers yet Correct 0 Incorrect 0 Skipped 3/);
    assert.match(figure, /stroke-amber-400" stroke-dasharray="100 0"/);
    assert.doesNotMatch(figure, /% graded accuracy/);
  }
});

test('long totals keep whole center labels and preserve exact counts beyond the ring width', () => {
  const million = figures(render({...profile, answeredQuestions: 1_234_567, correctAnswers: 1_000_000}))[0];
  assert.match(million, /<span class="[^"]*whitespace-nowrap[^"]*text-base">1,234,567<\/span>/);
  assert.doesNotMatch(million, />1\.2M</);
  const maximum = figures(render({...profile, answeredQuestions: Number.MAX_SAFE_INTEGER, correctAnswers: Number.MAX_SAFE_INTEGER - 1}))[0];
  assert.match(maximum.replace(/<[^>]*>/g, ''), /9,007,199,254,740,991 questions/);
  assert.match(maximum, /<wbr\s*\/>/);
  assert.match(maximum, /justify-center px-4" aria-hidden="true"/);
  assert.doesNotMatch(maximum, /Statistics unavailable/);
});

test('missing or malformed answer counters stay unavailable instead of becoming plausible totals', () => {
  for (const patch of [
    {answeredQuestions: undefined, correctAnswers: undefined},
    {answeredQuestions: 2, correctAnswers: 3},
    {answeredQuestions: -1}, {answeredQuestions: 2.5},
    {answeredQuestions: Number.MAX_SAFE_INTEGER + 1}, {correctAnswers: NaN},
    {multipleChoiceSkipped: -1}, {multipleChoiceSkipped: 0.5},
    {answeredQuestions: Number.MAX_SAFE_INTEGER, multipleChoiceSkipped: 1},
  ]) {
    const [mc, fr] = figures(render({...profile, ...patch}));
    assert.match(mc, /Statistics unavailable/);
    assert.doesNotMatch(mc, /% graded accuracy/);
    assert.match(fr, /40% graded accuracy/);
  }
  for (const stats of [null, [], {graded: 2, correct: 3}, {graded: -1}, {graded: '2'}, {graded: 2, correct: 0.5}, {correct: 1}, {skipped: -1}, {revealed: 0.5}, {skipped: Number.MAX_SAFE_INTEGER, revealed: 1}]) {
    const [mc, fr] = figures(render({...profile, freeResponseStats: stats}));
    assert.match(mc, /75% graded accuracy/);
    assert.match(fr, /Statistics unavailable/);
    assert.doesNotMatch(fr, /% graded accuracy/);
  }
  const unavailable = render(null);
  assert.equal((unavailable.match(/Statistics unavailable/g) ?? []).length, 2);
  assert.match(unavailable, /Practice statistics unavailable/);
  assert.doesNotMatch(unavailable, /Day tracking starts|No graded answers yet/);
});

test('legacy profiles retain recorded accuracy without inventing earlier gameplay days', () => {
  const legacy = {...profile, gamesPlayed: 100, createdAt: '2020-01-01', lastActive: at};
  const html = progressCard(renderHome({user: {uid: legacy.uid}, profile: legacy}));
  assert.match(html, /75% graded accuracy/);
  assert.match(html, /40% graded accuracy/);
  assert.match(plain(html), /Practice days — Current streak — Best streak —/);
  assert.match(html, /Earlier practice days are not included/);
});

test('practice streaks are measured in days and expire without changing saved history', () => {
  const before = structuredClone(activity);
  for (const [lastPracticeDay, current] of [[today, 3], [today - 1, 3], [today - 2, 0]]) {
    const html = render({...profile, gameplayActivity: {...activity, lastPracticeDay}});
    assert.match(plain(html), new RegExp(`Practice days 10 Current streak ${current} days Best streak 7 days`));
    assert.match(html, /saved gameplay answer attempts/);
    assert.match(html, /Days use UTC/);
    assert.match(plain(html), /Day tracking since Nov 26, 2026 \(UTC\)/);
    assert.doesNotMatch(html, /Day tracking starts|statistics unavailable/);
  }
  assert.deepEqual(activity, before);
});

test('malformed activity stays visibly unknown while valid answer statistics remain available', () => {
  for (const saved of [null, {...activity, version: 2}, {...activity, lastPracticeDay: '2026-12-08'}, {...activity, bestStreak: 11}]) {
    const html = render({...profile, gameplayActivity: saved});
    assert.match(plain(html), /Practice days — Current streak — Best streak —/);
    assert.match(html, /Practice statistics unavailable/);
    assert.doesNotMatch(html, /Day tracking starts/);
    assert.match(html, /75% graded accuracy/);
    assert.match(html, /40% graded accuracy/);
  }
});


test('the round result uses the saved rating for every format and preserves a neutral finish', () => {
  const renderReceipt = receipt => plain(renderToStaticMarkup(createElement(GameResultNotice, {gameId: 'round', receipt, error: '', retry() {}})));
  for (const statisticsKind of ['mixed', 'free-response', undefined]) {
    for (const ratingChange of [12, -3]) {
      const receipt = {statisticsKind, rated: true, counted: true, ratingChange, newRating: 107};
      assert.match(renderReceipt(receipt), ratingChange > 0 ? /Rating \+12\.0 \(107 total\)/ : /Rating -3\.0 \(107 total\)/);
    }
    const neutral = renderReceipt({statisticsKind, rated: false, counted: false, ratingChange: 0, newRating: 107});
    assert.match(neutral, /Rating unchanged/);
    assert.doesNotMatch(neutral, /No answers submitted|statistics unchanged/i);
  }
  assert.match(renderReceipt({legacy: true}), /Historical result/);
  assert.match(renderReceipt(null), /Saving result/);
});

test('copying a problem ID and retrying a result use the shared text-action style', () => {
  const id = renderToStaticMarkup(createElement(ProblemReference, {problemId: 'sample', problemRevision: 2}));
  const retry = renderToStaticMarkup(createElement(GameResultNotice, {gameId: 'round', receipt: null, error: 'Please retry.', retry() {}}));
  for (const [html, label] of [[id, 'Copy problem ID: sample@2'], [retry, 'Retry save']]) {
    const button = html.match(/<button\b[^>]*>[^<]*<\/button>/)?.[0];
    assert.ok(button?.includes(label));
    assert.match(button, /data-link-style="text"/);
    assert.doesNotMatch(button, /\bunderline\b/);
  }
});
