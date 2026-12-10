import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { displayVerdict } from '../lib/math-answer/feedback.mjs';
import { initialState } from '../lib/replay/engine.ts';

let outputDir, panel, review, reviewFromGame, mixSummary, lobbyRoom, pendingStart, formatGuide, helpPage, gameHistory, skipControl, storedDetails, recordedPlayer, roundSummary;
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
        QuestionSkipControl: 'components/QuestionSkipControl.tsx',
        ReplayPlayer: 'components/ReplayPlayer.tsx',
        RoundAnswerSummary: 'components/RoundAnswerSummary.tsx',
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
  ({ HistoryBrowser: gameHistory, StoredRoundDetails: storedDetails } = await import(pathToFileURL(path.join(outputDir, 'GameHistory.mjs')).href));
  ({ QuestionSkipControl: skipControl } = await import(pathToFileURL(path.join(outputDir, 'QuestionSkipControl.mjs')).href));
  ({ RecordedPlayer: recordedPlayer } = await import(pathToFileURL(path.join(outputDir, 'ReplayPlayer.mjs')).href));
  ({ RoundAnswerSummary: roundSummary } = await import(pathToFileURL(path.join(outputDir, 'RoundAnswerSummary.mjs')).href));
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

test('FR offers one skip action with the correct review gate and no separate reveal', () => {
  for (const mode of ['test', 'rapid', 'pvp', 'multiplayer']) {
    const html = renderPanel(game(mode, 'active', null));
    assert.match(html, />Submit answer</);
    assert.match(html, mode === 'test' ? />Skip and review</ : />Skip and review later</);
    if (mode !== 'test') assert.match(html, /Skipped questions can be reviewed after the round ends/);
    assert.doesNotMatch(html, />Reveal solution</);
    for (const state of ['finished', 'cancelled']) {
      const buttons = renderPanel(game(mode, state, null)).match(/<button\b[^>]*>/g);
      assert.equal(buttons.length, 2);
      assert(buttons.every(button => button.includes('disabled')));
    }
  }
});

test('the shared MC skip control honors saved capability and disables pending or closed actions', () => {
  for (const mode of ['test', 'rapid', 'pvp', 'multiplayer']) {
    const render = (extra = {}, saved = {}, legacy = false) => {
      const value = {mode, status: 'active', mcSkipVersion: 1, ...saved};
      if (legacy) delete value.mcSkipVersion;
      return renderToStaticMarkup(createElement(skipControl, {game: value, responseFormat: 'multiple-choice', onSkip() {}, ...extra}));
    };
    assert.match(render(), mode === 'test' ? />Skip and review</ : />Skip and review later</);
    assert.equal(render({}, {}, true), '');
    assert.match(render({}, {mcSkipVersion: undefined}), /This round’s answer controls are unavailable/);
    assert.match(render({}, {mcSkipVersion: 2}), /This round’s answer controls are unavailable/);
    assert.doesNotMatch(render({}, {mcSkipVersion: 2}), /<button/);
    assert.match(render({pending: true}), /<button[^>]*disabled=""[^>]*>Saving…<\/button>/);
    for (const status of ['waiting', 'finished', 'cancelled']) assert.match(render({}, {status}), /<button[^>]*disabled=""/);
  }
});

test('an unsupported saved action version disables FR submission while preserving existing review', () => {
  const value = {...game('test', 'active', null), mcSkipVersion: 2};
  const html = renderPanel(value);
  assert.match(html, /This round’s answer controls are unavailable/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Submit answer<\/button>/);
  assert.doesNotMatch(html, />Skip and review</);
  assert.match(renderPanel({...value, answers: {player: {0: answer}}}), /Reference answer/);
});

test('unavailable grading guidance offers the shared skip action in every live mode', () => {
  const unavailable = { outcome: 'unsupported', feedback: 'This answer contract is not supported.' };
  for (const context of ['practice', 'competitive', 'timed']) {
    const copy = displayVerdict(unavailable, { context });
    assert.match(copy.feedback, /skip it without a wrong-answer penalty/);
    assert.doesNotMatch(copy.feedback, /reveal/);
  }
  assert.equal(displayVerdict(unavailable).feedback, displayVerdict(unavailable, { context: 'practice' }).feedback);
  assert.doesNotMatch(displayVerdict(unavailable, { context: 'replay' }).feedback, /skip|reveal/i);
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

test('saved MC skips have a neutral review with no invented selection or incorrect grade', () => {
  const choice = {responseFormat: 'multiple-choice', latexProblem: 'x=1', options: ['1', '2'], correctIndex: 0, explanation: ['The answer is one.']};
  const skipped = {responseFormat: 'multiple-choice', finalization: 'skipped', outcome: 'skipped', xp: 0, timeMs: 1000};
  const value = {...game('test', 'finished'), questions: [choice], answers: {player: {0: skipped}}};
  const html = renderToStaticMarkup(createElement(review, {answer: reviewFromGame(value, 'player', 0)}));
  assert.match(html, /text-amber-300">Your answer · Skipped/);
  assert.match(html, /Correct answer/);
  assert.doesNotMatch(html, /Your answer · Incorrect|undefined|NaN/);
});

test('round history counts MC and FR skips separately and preserves historical revealed outcomes', () => {
  const skipped = {responseFormat: 'multiple-choice', finalization: 'skipped', outcome: 'skipped', xp: 0, timeMs: 1};
  const value = {...game('test', 'finished'), id: 'stored-mixed', responseFormat: 'mixed', answers: {player: {
    0: skipped, 1: {...answer, finalization: 'skipped', correct: undefined},
    2: {...answer, finalization: 'revealed', correct: undefined}, 3: {selectedOption: 0, correct: true, xp: 10, timeMs: 2},
  }}};
  const html = renderToStaticMarkup(createElement(storedDetails, {game: value, uid: 'player'}));
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.match(text, /FRQ graded accuracy: No graded answers · Skipped: 1 · Revealed: 1/);
  assert.match(text, /MCQ graded accuracy: 1\/1 · Skipped: 1/);
});

test('completion summaries show correct, incorrect and skipped for each format with historical reveal detail only when present', () => {
  const mc = {responseFormat: 'multiple-choice', options: ['1', '2'], correctIndex: 0};
  const mcSkip = {responseFormat: 'multiple-choice', finalization: 'skipped', outcome: 'skipped', xp: 0, timeMs: 1};
  const value = {...game('test', 'finished'), mcSkipVersion: 1, questions: [mc, mc, mc, question, question, question],
    answers: {player: {0: {selectedOption: 0, correct: true}, 1: {selectedOption: 1, correct: false}, 2: mcSkip,
      3: answer, 4: {...answer, correct: false, outcome: 'incorrect'}, 5: {...answer, correct: undefined, finalization: 'skipped', outcome: 'skipped'}}},
  };
  const render = saved => renderToStaticMarkup(createElement(roundSummary, {game: saved, uid: 'player'}));
  const html = render(value), text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.equal((text.match(/Correct 1 Incorrect 1 Skipped 1/g) ?? []).length, 2);
  assert.equal((text.match(/50% graded accuracy/g) ?? []).length, 2);
  assert.doesNotMatch(html, /Revealed|33%/);
  const historical = structuredClone(value);
  delete historical.mcSkipVersion;
  historical.answers.player[5] = {...historical.answers.player[5], finalization: 'revealed', outcome: 'revealed'};
  assert.match(render(historical).replace(/<[^>]*>/g, ' '), /Revealed: 1/);
});

test('recorded playback labels a saved MC skip and exposes its real skip marker', () => {
  const choice = {responseFormat: 'multiple-choice', latexProblem: 'x=1', options: ['1', '2'], correctIndex: 0, explanation: ['The answer is one.'], topic: 'integration', difficulty: 'easy'};
  const event = (source, sequence, type, data, extra = {}) => ({schemaVersion: 2, roundId: 'skip-replay', playerId: 'player', source,
    sequence, type, eventId: `${source}-${sequence}`, at: 1000, receivedAt: 1000, data, ...extra});
  const data = {playerId: 'player', status: 'Available', gaps: [],
    manifest: {mode: 'test', createdAt: 1000, logicalEndAt: 1000, status: 'finished', questionCount: 1, replayVersion: 2, settings: {}, endReason: 'all_answered',
      roundId: 'skip-replay', participants: ['player'], appVersion: 'synthetic', rulesVersion: 'synthetic', bankReleases: [],
      startTime: 1000, deadline: null, settledAt: 1000, sequence: 1, chunkCount: 1, scores: {player: 0}, progress: {player: 1}, receipts: {}},
    content: {questions: [choice], initial: initialState(1000), contextMissing: false},
    events: [event('server', 1, 'answer_skipped', {index: 0, responseFormat: 'multiple-choice', finalization: 'skipped', outcome: 'skipped', xp: 0}),
      event('client', 1, 'question_displayed', {questionIndex: 0}),
      event('client', 2, 'feedback_displayed', {questionIndex: 0}, {serverEventId: 'server-1'})],
  };
  const html = renderToStaticMarkup(createElement(recordedPlayer, {data, refresh() {}}));
  assert.match(html, /Question skipped Q1/);
  assert.match(html, /Recorded feedback · Question 1<\/h2><p class="text-sm text-amber-300">Skipped<\/p>/);
  assert.doesNotMatch(html, />Incorrect<|undefined|NaN/);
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
  assert.match(guide, /In Test, Skip and review ends your attempt and opens the worked solution/);
  assert.match(guide, /In Rapid, PvP and Multiplayer, Skip and review later advances without opening the solution/);
  assert.match(guide, /after the entire round ends/);
  const help = renderToStaticMarkup(createElement(helpPage));
  assert.match(help, /In Rapid, PvP and Multiplayer, Skip and review later advances without opening the solution/);
  assert.match(help, /Free-response and multiple-choice answers follow the same competitive scoring and rating rules/);
  assert.match(help, /accuracy statistics stay separate/);
});

test('history distinguishes the no-filter All topics option from a Mixed Topics round', () => {
  const html = renderToStaticMarkup(createElement(gameHistory, { uid: 'player' }));
  assert.match(html, /value="all"[^>]*>All topics</);
  assert.match(html, /value="mixed"[^>]*>Mixed Topics</);
});


test('round history distinguishes a recorded empty answer map from missing player evidence', () => {
  const show = answers => renderToStaticMarkup(createElement(storedDetails, {
    game: {id: 'round', players: ['player'], responseFormat: 'mixed', answers}, uid: 'player',
  })).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  const empty = show({player: {}});
  assert.match(empty, /Recorded answers: 0/);
  assert.match(empty, /MCQ graded accuracy: No graded answers/);
  assert.match(empty, /FRQ graded accuracy: No graded answers/);
  for (const unavailable of [undefined, {}, {other: {}}, {player: []}, {player: {0: null}}]) {
    const html = show(unavailable);
    assert.match(html, /Recorded answers: Not recorded/);
    assert.doesNotMatch(html, /No graded answers|Skipped: 0|Revealed: 0/);
  }
});

test('a missing historical format keeps its MC meaning but a future format stays unidentified', () => {
  const history = (roundFormat, answerFormat) => renderToStaticMarkup(createElement(storedDetails, {game: {
    id: 'round', ...(roundFormat === undefined ? {} : {responseFormat: roundFormat}), players: ['player'],
    answers: {player: {0: {...(answerFormat === undefined ? {} : {responseFormat: answerFormat}), correct: true, xp: 10}}},
  }, uid: 'player'})).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  assert.match(history(undefined, undefined), /MCQ graded accuracy: 1\/1/);
  for (const [roundFormat, answerFormat] of [['future-format', 'future-format'], ['mixed', 'future-format'], ['mixed', null]]) {
    const html = history(roundFormat, answerFormat);
    assert.match(html, /Accuracy by answer format is unavailable/);
    assert.match(html, /Recorded answers: 1/);
    assert.doesNotMatch(html, /MCQ graded accuracy|FRQ graded accuracy/);
  }
});
