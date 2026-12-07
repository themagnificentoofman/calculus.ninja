import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { displayVerdict } from '../lib/math-answer/feedback.mjs';

let outputDir, panel, review, reviewFromGame, mixSummary, lobbyRoom, pendingStart, formatGuide, helpPage, gameHistory;
before(async () => {
  await mkdir('.sites-runtime/tests', { recursive: true });
  outputDir = await mkdtemp(path.resolve('.sites-runtime/tests/frq-mode-ui-'));
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@': process.cwd() } },
    // Server-render the real mode panel. Only network transport and the lazy
    // interactive editor are replaced; their behavior has separate tests.
    plugins: [{
      name: 'isolate-frq-panel-transport',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === '@/lib/game-session' || id.endsWith('/lib/game-session')) return '\0frq-test-transport';
        if (id === './MathAnswerEditor' && importer?.endsWith('/components/FreeResponseRound.tsx')) return '\0frq-test-editor';
        if (id === '@/firebase' || id.endsWith('/firebase')) return '\0frq-test-firebase';
        if (id === './AuthProvider' || id.endsWith('/components/AuthProvider') || id.endsWith('/components/AuthProvider.tsx')) return '\0frq-test-auth';
        if (id === '@/lib/lobby-catalog' || id.endsWith('/lib/lobby-catalog')) return '\0frq-test-lobbies';
        if (id === '@/lib/round-start-browser' || id.endsWith('/lib/round-start-browser')) return '\0frq-test-pending';
      },
      load(id) {
        if (id === '\0frq-test-transport') return 'export const gameProgress = {}; export const apiRequest = () => { throw Error("No transport during rendering"); };';
        if (id === '\0frq-test-editor') return 'export default function Editor() { return null; }';
        if (id === '\0frq-test-firebase') return 'export const db = {};';
        if (id === '\0frq-test-auth') return 'export const useAuth = () => ({user: null});';
        if (id === '\0frq-test-lobbies') return 'export const watchPublicLobbies = () => { throw Error("No subscriptions during rendering"); };';
        if (id === '\0frq-test-pending') return 'export const pendingRoundStart = {};';
      },
    }],
    build: {
      write: false,
      minify: true,
      lib: { entry: {
        FreeResponseRound: 'components/FreeResponseRound.tsx',
        LastAnswerReview: 'components/LastAnswerReview.tsx',
        RoundQuestionConfig: 'components/RoundQuestionConfig.tsx',
        PublicLobbyCatalog: 'components/PublicLobbyCatalog.tsx',
        PendingRoundStart: 'components/PendingRoundStart.tsx',
        AnswerFormattingGuide: 'components/AnswerFormattingGuide.tsx',
        HelpPage: 'app/help/page.tsx',
        GameHistory: 'components/GameHistory.tsx',
      }, formats: ['es'] },
      rolldownOptions: { external: ['react', 'react/jsx-runtime'], output: { entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(value => value.output);
  for (const entry of outputs) await writeFile(path.join(outputDir, entry.fileName), entry.type === 'chunk' ? entry.code : entry.source);
  ({ FreeResponseQuestionPanel: panel } = await import(pathToFileURL(path.join(outputDir, 'FreeResponseRound.mjs')).href));
  ({ LastAnswerReview: review, recordedAnswerReview: reviewFromGame } = await import(pathToFileURL(path.join(outputDir, 'LastAnswerReview.mjs')).href));
  ({ QuestionMixSummary: mixSummary } = await import(pathToFileURL(path.join(outputDir, 'RoundQuestionConfig.mjs')).href));
  ({ PublicLobbyRoom: lobbyRoom } = await import(pathToFileURL(path.join(outputDir, 'PublicLobbyCatalog.mjs')).href));
  ({ PendingRoundStart: pendingStart } = await import(pathToFileURL(path.join(outputDir, 'PendingRoundStart.mjs')).href));
  ({ AnswerFormattingGuide: formatGuide } = await import(pathToFileURL(path.join(outputDir, 'AnswerFormattingGuide.mjs')).href));
  ({ default: helpPage } = await import(pathToFileURL(path.join(outputDir, 'HelpPage.mjs')).href));
  ({ HistoryBrowser: gameHistory } = await import(pathToFileURL(path.join(outputDir, 'GameHistory.mjs')).href));
});
after(async () => { if (outputDir) await rm(outputDir, { recursive: true, force: true }); });

const question = {
  responseFormat: 'free-response', problemId: 'synthetic-render-check', problemRevision: 1,
  contentHash: 'a'.repeat(64), answerContractHash: 'b'.repeat(64),
  latexProblem: 'x=1', answerInstructions: 'Enter an exact number.', assumptions: [],
  canonicalAnswer: '\\frac{1}{2}', explanation: ['A private worked solution.'],
  topic: 'integration', difficulty: 'easy',
};
const answer = { responseFormat: 'free-response', finalization: 'graded', outcome: 'correct', correct: true,
  source: '2/4', interpretation: '\\frac{1}{2}', feedback: '', xp: 1, timeMs: 1000 };
function game(mode, status = 'active', saved = answer) {
  return { mode, status, players: ['player'], scores: { player: 1 }, questions: [question],
    freeResponseModeVersion: mode === 'test' ? undefined : 1,
    answers: { player: saved ? { 0: saved } : {} } };
}
function renderPanel(value, extra = {}) {
  return renderToStaticMarkup(createElement(panel, { game: value, id: 'synthetic-round', uid: 'player', index: 0,
    onResult() {}, onNext() {}, onFinish() {}, ...extra }));
}

test('active competitive FR answers never show reference answers or worked solutions', () => {
  // Include private fields deliberately: the UI must honor its own review gate
  // even while a stale view from another round is being reconciled.
  for (const mode of ['pvp', 'multiplayer']) {
    const html = renderPanel(game(mode));
    assert.match(html, /Your result is saved/);
    assert.doesNotMatch(html, /A private worked solution/);
    assert.doesNotMatch(html, /<h2[^>]*>Reference answer/);
    assert.doesNotMatch(html, />Reveal solution</);
    assert.match(html, /View round status/);
  }
});

test('Test review stays immediate and competitive review appears after the round finishes', () => {
  for (const value of [game('test'), game('pvp', 'finished'), game('multiplayer', 'finished'), game('rapid', 'finished')]) {
    const html = renderPanel(value);
    assert.match(html, /Reference answer/);
    assert.match(html, /A private worked solution/);
  }
});

test('only Test offers an immediate reveal and closed rounds disable submission controls', () => {
  assert.match(renderPanel(game('test', 'active', null)), />Reveal solution</);
  for (const mode of ['rapid', 'pvp', 'multiplayer']) {
    const html = renderPanel(game(mode, 'active', null));
    assert.match(html, />Submit answer</);
    assert.match(html, />Skip question</);
    assert.doesNotMatch(html, />Reveal solution</);
    for (const state of ['finished', 'cancelled']) {
      const buttons = renderPanel(game(mode, state, null)).match(/<button\b[^>]*>/g);
      assert.equal(buttons.length, 2);
      assert(buttons.every(button => button.includes('disabled')));
    }
  }
});

test('unavailable grading guidance never offers a competitive or timed reveal', () => {
  const unavailable = { outcome: 'unsupported', feedback: 'This answer contract is not supported.' };
  for (const context of ['competitive', 'timed']) {
    const copy = displayVerdict(unavailable, { context });
    assert.match(copy.feedback, /skip it without a wrong-answer penalty/);
    assert.doesNotMatch(copy.feedback, /reveal/);
  }
  assert.match(displayVerdict(unavailable).feedback, /reveal the solution/);
});

test('finished FR review uses the saved verdict and preserves neutral finalization', () => {
  for (const saved of [answer, { ...answer, finalization: 'skipped', outcome: 'skipped', correct: undefined, source: '', interpretation: '' }]) {
    const value = game('pvp', 'finished', saved);
    const html = renderToStaticMarkup(createElement(review, { answer: reviewFromGame(value, 'player', 0) }));
    assert.match(html, /Review last answer/);
    assert.match(html, /Reference answer/);
    assert.match(html, /A private worked solution/);
    assert.match(html, saved.outcome === 'correct' ? /Your answer · Correct/ : /Your answer · Skipped/);
    assert.doesNotMatch(html, /Your answer · Incorrect/);
  }
});

test('a finished choice answer retains its saved verdict before its review has synced', () => {
  const choice = { responseFormat: 'multiple-choice', latexProblem: 'x=1', options: ['1', '2'], correctIndex: -1, explanation: [] };
  const value = { ...game('pvp', 'finished'), questions: [choice], answers: { player: { 0: { selectedOption: 0, correct: true } } } };
  const html = renderToStaticMarkup(createElement(review, { answer: reviewFromGame(value, 'player', 0) }));
  assert.match(html, /Your answer · Correct/);
  assert.doesNotMatch(html, /Incorrect|undefined/);
});

test('waiting-room settings report the exact counts and shared order', () => {
  const html = renderToStaticMarkup(createElement(mixSummary, { value: { multipleChoice: 2, freeResponse: 3, order: 'uniform' } }));
  assert.match(html, /2 multiple choice · 3 free response/);
  assert.match(html, /Uniformly shuffled/);
});


test('public PvP cards disclose the saved counts and order before the join action', () => {
  const room = { ...game('pvp', 'waiting', null), id: 'synthetic-room', category: 'all', difficulty: 'easy', questionCount: 5,
    responseFormat: 'mixed', questionMix: { multipleChoice: 2, freeResponse: 3, order: 'frq-first' } };
  const html = renderToStaticMarkup(createElement(lobbyRoom, { room, mode: 'pvp', uid: 'guest', joining: null, onJoin() {} }));
  assert.match(html, /Mixed Topics/);
  assert.match(html, /2 multiple choice · 3 free response/);
  assert.match(html, /FRQs first/);
  assert.match(html, /Reference answers and solutions open after the match ends/);
  assert(html.indexOf('2 multiple choice') < html.indexOf('>Join</button>'));
});

test('pending recovery shows its original mix and identifies earlier single-format FR starts', () => {
  for (const request of [
    { category: 'all', difficulty: 'easy', count: 5, questionMix: { multipleChoice: 2, freeResponse: 3, order: 'uniform' } },
    { category: 'all', difficulty: 'easy', count: 5, responseFormat: 'free-response' },
  ]) {
    const html = renderToStaticMarkup(createElement(pendingStart, { state: { pending: { request, issued: false }, loading: false, resume() {}, cancel() {} } }));
    assert.match(html, /Mixed Topics/);
    if (request.questionMix) {
      assert.match(html, /2 multiple choice · 3 free response/);
      assert.match(html, /Uniformly shuffled/);
    } else {
      assert.match(html, /5 free response/);
      assert.doesNotMatch(html, /5 multiple choice|MCQs first|FRQs first/);
    }
  }
});

test('the live Help and formatting guide explain the mode-specific solution and rating rules', () => {
  const guide = renderToStaticMarkup(createElement(formatGuide));
  assert.match(guide, /In Test, Skip and review and Reveal solution end your attempt/);
  assert.match(guide, /In Rapid, PvP and Multiplayer, Skip question ends your attempt without opening the solution/);
  assert.match(guide, /after the entire round ends/);
  const help = renderToStaticMarkup(createElement(helpPage));
  assert.match(help, /In Rapid, PvP and Multiplayer rounds containing free-response questions/);
  assert.match(help, /Free-response and multiple-choice answers follow the same competitive scoring and rating rules/);
  assert.match(help, /accuracy statistics stay separate/);
});

test('history distinguishes the no-filter All topics option from a Mixed Topics round', () => {
  const html = renderToStaticMarkup(createElement(gameHistory, { uid: 'player' }));
  assert.match(html, /value="all"[^>]*>All topics</);
  assert.match(html, /value="mixed"[^>]*>Mixed Topics</);
});
