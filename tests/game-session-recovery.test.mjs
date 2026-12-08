import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { playerView } from '../lib/server/game-engine.ts';
import { reconcileGameSnapshot, rapidQuestionAdvance } from '../lib/game-snapshots.ts';

let outputDir, gameProgress, nextRequest;
const originalFetch = globalThis.fetch;
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const local = new Map();
const listeners = new Map();
const auth = { currentUser: { uid: 'alice', getIdToken: async () => 'synthetic-token' } };
const harness = { auth, listen(key, next) {
  const callbacks = listeners.get(key) || new Set();
  callbacks.add(next); listeners.set(key, callbacks);
  return () => callbacks.delete(next);
} };
before(async () => {
  globalThis.__calculusRecoveryTest = harness;
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {getItem: key => local.get(key) ?? null, setItem: (key, value) => local.set(key, value)}});
  globalThis.fetch = async (url, options) => new Promise((resolve, reject) => {
    assert(nextRequest, 'each transport request must be expected');
    const receive = nextRequest; nextRequest = null;
    receive({ body: JSON.parse(options.body), reply: (body, status = 200) => resolve(Response.json(body, {status})), fail: reject });
  });
  await mkdir('.sites-runtime/tests', { recursive: true });
  outputDir = await mkdtemp(path.resolve('.sites-runtime/tests/game-session-recovery-'));
  const result = await build({ configFile: false, logLevel: 'silent', resolve: { alias: { '@': process.cwd() } },
    plugins: [{ name: 'controlled-game-transport', enforce: 'pre',
      resolveId(id) {
        if (id === '@/firebase' || id.endsWith('/firebase') || id.endsWith('/firebase.ts')) return '\0recovery-auth';
        if (id === 'firebase/firestore') return '\0recovery-firestore';
        if (id === './replay/browser-events') return '\0recovery-replay';
      },
      load(id) {
        if (id === '\0recovery-auth') return 'export const auth=globalThis.__calculusRecoveryTest.auth; export const db={};';
        if (id === '\0recovery-firestore') return 'export const doc=(_, ...parts)=>parts.join("/"); export const onSnapshot=(key,next)=>globalThis.__calculusRecoveryTest.listen(key,next); export const collection=doc, query=()=>{}, where=()=>{};';
        if (id === '\0recovery-replay') return 'export const observeReplay=()=>{};';
      },
    }],
    build: { write: false, minify: true, lib: { entry: 'lib/game-session.ts', formats: ['es'] },
      rolldownOptions: { output: { entryFileNames: 'game-session.mjs' } } },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(value => value.output);
  for (const entry of outputs) await writeFile(path.join(outputDir, entry.fileName), entry.type === 'chunk' ? entry.code : entry.source);
  ({ gameProgress } = await import(pathToFileURL(path.join(outputDir, 'game-session.mjs')).href));
});
after(async () => {
  globalThis.fetch = originalFetch;
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else delete globalThis.localStorage;
  delete globalThis.__calculusRecoveryTest;
  if (outputDir) await rm(outputDir, { recursive: true, force: true });
});

const question = { responseFormat: 'free-response', problemId: 'recovery-fixture', problemRevision: 1,
  contentHash: 'synthetic-content', answerContractId: 'synthetic-contract', answerContractHash: 'synthetic-hash',
  parserVersion: 'bounded-latex-1', graderVersion: 'exact-algebra-1', latexProblem: 'x=1/2',
  answerInstructions: 'Enter an exact number.', topic: 'integration', difficulty: 'easy',
  explanation: ['A saved worked solution.'], freeResponse: { presentation: { assumptions: [] }, answer: { kind: 'scalar', expected: '1/2' } } };
const savedAnswer = { responseFormat: 'free-response', finalization: 'graded', outcome: 'correct', correct: true,
  source: '2/4', interpretation: '\\frac{1}{2}', contractHash: 'synthetic-hash', graderVersion: 'exact-algebra-1',
  submissionId: 'second-tab-answer', feedback: 'Correct.', xp: 10, timeMs: 3000, serverEventId: 'saved-event' };
function wire(sequence, { mode = 'pvp', status = 'active', finalized = false, attempts = 0, uid = 'alice' } = {}) {
  const game = { mode, status, players: ['alice', 'bob'], scores: { alice: Number(finalized), bob: 0 },
    questions: [question], answers: { alice: finalized ? { 0: savedAnswer } : {}, bob: {} },
    responseFormat: 'free-response', freeResponseModeVersion: 1, replayVersion: 2, replaySequence: sequence,
    frAttemptCountsByPlayer: { alice: { 0: attempts }, bob: {} }, deadline: finalized ? 9000 : 14000 };
  return playerView(game, uid);
}
const emit = (key, data) => {
  for (const next of listeners.get(key) || []) next({ exists: () => true, data: () => data, metadata: { fromCache: false } });
};
function deliver(id, value, uid = 'alice', progressFirst = false) {
  const game = () => emit(`games/${id}`, value.game), progress = () => emit(`games/${id}/reviews/${uid}`, value.progress);
  if (progressFirst) { progress(); game(); } else { game(); progress(); }
}
async function request(start) {
  const received = new Promise(resolve => { nextRequest = resolve; });
  const pending = start();
  return { ...(await received), pending };
}
const submit = id => gameProgress.submitFreeResponse(id, 'alice', 0, 'fr-submit', 'z');
const neutral = value => ({ ...value, verdict: { outcome: 'unsupported', feedback: 'Try another form.', interpretation: 'z' }, answer: null, duplicate: false });

test('delayed neutral FR responses cannot replace a newer finished snapshot in any newly supported mode', async () => {
  for (const mode of ['rapid', 'pvp', 'multiplayer']) {
    const id = `delayed-${mode}`, views = [];
    const stop = gameProgress.watchGame(id, 'alice', value => views.push(value), assert.fail);
    deliver(id, wire(3, { mode }));
    const waiting = await request(() => submit(id));
    const finished = wire(9, { mode, status: 'finished', finalized: true, attempts: 2 });
    deliver(id, finished, 'alice', mode === 'multiplayer');
    assert.equal(views.at(-1).status, 'finished');
    waiting.reply(neutral(wire(4, { mode, attempts: 1 })));
    const result = await waiting.pending;
    assert.equal(result.game.status, 'finished');
    assert.equal(result.game.replaySequence, 9);
    assert.equal(result.game.scores.alice, 1);
    assert.equal(result.game.deadline, 9000);
    assert.deepEqual(result.game.answers.alice[0], savedAnswer);
    assert.equal(result.game.questions[0].canonicalAnswer, '1/2');
    assert.equal(result.answer, null, 'the earlier request receipt is not rewritten');
    assert.equal(result.verdict.outcome, 'unsupported');
    assert.equal(gameProgress.reconcileGame(id, 'alice', result.game).answers.alice[0].correct, true);
    stop();
  }
});

test('older listeners cannot undo an API result and differently sequenced streams do not form a mixed view', async () => {
  const id = 'delayed-listener', views = [];
  const stop = gameProgress.watchGame(id, 'alice', value => views.push(value), assert.fail);
  deliver(id, wire(3));
  const waiting = await request(() => submit(id));
  const finalized = wire(8, { status: 'finished', finalized: true, attempts: 1 });
  waiting.reply({ ...finalized, answer: savedAnswer, verdict: savedAnswer, duplicate: false });
  await waiting.pending;
  emit(`games/${id}`, wire(4, { attempts: 1 }).game);
  assert.equal(views.length, 1, 'the sequence-3 progress is not paired with sequence-4 game');
  emit(`games/${id}/reviews/alice`, wire(4, { attempts: 1 }).progress);
  assert.equal(views.at(-1).status, 'finished');
  assert.equal(views.at(-1).replaySequence, 8);
  deliver(id, finalized, 'alice', true);
  deliver(id, wire(4, { attempts: 1 }));
  assert.equal(views.at(-1).replaySequence, 8);
  stop();
});

test('out-of-order neutral responses preserve the latest retry summary even when answer counts are equal', async () => {
  const id = 'neutral-order';
  const first = await request(() => submit(id));
  const second = await request(() => submit(id));
  second.reply(neutral(wire(5, { attempts: 2 })));
  assert.equal((await second.pending).game.freeResponseSummary.ungradedSubmissions, 2);
  first.reply(neutral(wire(4, { attempts: 1 })));
  const delayed = await first.pending;
  assert.equal(delayed.game.freeResponseSummary.ungradedSubmissions, 2);
  assert.equal(delayed.game.replaySequence, 5);
  assert.deepEqual(delayed.game.answers.alice, {});
});

test('cached private answers stay scoped to the account and round', async () => {
  const id = 'account-isolation';
  const first = await request(() => submit(id));
  first.reply({ ...wire(8, { status: 'finished', finalized: true, attempts: 1 }), answer: savedAnswer });
  await first.pending;
  auth.currentUser = { uid: 'bob', getIdToken: async () => 'synthetic-bob-token' };
  const views = [], stop = gameProgress.watchGame(id, 'bob', value => views.push(value), assert.fail);
  deliver(id, wire(8, { status: 'finished', finalized: true, attempts: 1, uid: 'bob' }), 'bob');
  assert.equal(views.at(-1).answers.alice[0].source, undefined);
  assert.deepEqual(views.at(-1).answers.bob, {});
  assert.equal(views.at(-1).questions[0].canonicalAnswer, undefined);
  stop();
  auth.currentUser = { uid: 'alice', getIdToken: async () => 'synthetic-token' };
  const another = await request(() => gameProgress.getGame('different-round', 'alice'));
  another.reply(wire(1));
  assert.deepEqual((await another.pending).answers.alice, {});
});

test('repeated same-sequence listeners preserve an authenticated solution clarification', async () => {
  const id = 'clarified-review', views = [];
  const state = { mode: 'test', status: 'finished', players: ['alice'], scores: { alice: 1 }, replaySequence: 7,
    questions: [{ latexProblem: 'x=1', options: ['1', '2'], correctIndex: 0, topic: 'integration', difficulty: 'easy', explanation: ['Original solution.'] }],
    answers: { alice: { 0: { selectedOption: 0, correct: true, xp: 10, timeMs: 1000 } } } };
  const old = playerView(state, 'alice'), clarified = structuredClone(old);
  clarified.progress.reviews[0] = { ...clarified.progress.reviews[0], solutionReviewVersion: 'worked-solutions-v1', explanation: ['Saved clarification.'] };
  const waiting = await request(() => gameProgress.getGame(id, 'alice'));
  waiting.reply(clarified); await waiting.pending;
  const stop = gameProgress.watchGame(id, 'alice', value => views.push(value), assert.fail);
  deliver(id, old); deliver(id, old);
  assert.deepEqual(views.at(-1).questions[0].explanation, ['Saved clarification.']);
  stop();
});

test('sequence exposure copies saved metadata and historical snapshots retain monotonic answers without invented sequence', () => {
  const saved = wire(12);
  assert.equal(saved.game.replaySequence, 12);
  assert.equal(saved.progress.replaySequence, 12);
  const historical = wire(undefined, { status: 'finished', finalized: true });
  assert.equal(Object.hasOwn(historical.game, 'replaySequence'), false);
  assert.equal(Object.hasOwn(historical.progress, 'replaySequence'), false);
  assert.equal(reconcileGameSnapshot(historical.game, wire(undefined).game), historical.game);
  const active = wire(undefined, { finalized: true }).game;
  assert.equal(reconcileGameSnapshot(active, wire(undefined).game), active);
});

const skippedChoice = {responseFormat: 'multiple-choice', finalization: 'skipped', outcome: 'skipped', xp: 0, timeMs: 1000,
  serverEventId: 'mc-skip-event', requestId: 'saved-skip', acceptedAt: 1000};
function choiceWire(sequence, {mode = 'test', status = 'active', skipped = true, completed = false, mcSkipVersion = 1} = {}) {
  const choice = {responseFormat: 'multiple-choice', latexProblem: 'x=1', options: ['1', '2', '3', '4'], correctIndex: 0,
    explanation: ['A saved choice solution.'], topic: 'integration', difficulty: 'easy'};
  return playerView({mode, status, mcSkipVersion, players: ['alice', 'bob'], scores: {alice: Number(completed), bob: 0},
    questions: [choice, choice], replayVersion: 2, replaySequence: sequence,
    answers: {alice: {...(skipped ? {0: skippedChoice} : {}), ...(completed ? {1: {selectedOption: 0, correct: true, xp: 10, timeMs: 2000}} : {})}, bob: {}},
  }, 'alice');
}

test('an uncertain MC skip retries the same action and identity without inventing a choice or grade', async () => {
  const id = 'mc-skip-lost-response';
  const first = await request(() => gameProgress.skipMultipleChoice(id, 'alice', 0));
  assert.equal(first.body.action, 'mc-skip');
  assert.equal(first.body.index, 0);
  assert.equal(Object.hasOwn(first.body, 'selectedOption'), false);
  first.fail(new Error('Synthetic lost response'));
  await assert.rejects(first.pending);
  const retry = await request(() => gameProgress.skipMultipleChoice(id, 'alice', 0));
  assert.deepEqual(retry.body, first.body);
  retry.reply({...choiceWire(4), answer: skippedChoice, duplicate: true});
  const saved = await retry.pending;
  assert.equal(saved.duplicate, true);
  assert.equal(saved.game.answers.alice[0].finalization, 'skipped');
  assert.equal(Object.hasOwn(saved.game.answers.alice[0], 'correct'), false);
  assert.equal(Object.hasOwn(saved.game.answers.alice[0], 'selectedOption'), false);
  assert.deepEqual(saved.game.questions[0].explanation, ['A saved choice solution.']);
});

test('delayed MC skip responses cannot replace later answers or reopen finished rounds', async () => {
  for (const mode of ['test', 'rapid', 'pvp', 'multiplayer']) {
    const id = 'mc-skip-delayed-' + mode, views = [];
    const stop = gameProgress.watchGame(id, 'alice', view => views.push(view), assert.fail);
    deliver(id, choiceWire(2, {mode, skipped: false}));
    const waiting = await request(() => gameProgress.skipMultipleChoice(id, 'alice', 0));
    const latest = choiceWire(8, {mode, status: 'finished', completed: true});
    deliver(id, latest, 'alice', mode === 'multiplayer');
    waiting.reply({...choiceWire(4, {mode}), answer: skippedChoice, duplicate: false});
    const result = await waiting.pending;
    assert.equal(result.game.status, 'finished');
    assert.equal(result.game.replaySequence, 8);
    assert.equal(result.game.answers.alice[0].finalization, 'skipped');
    assert.equal(result.game.answers.alice[1].correct, true);
    assert.equal(result.game.scores.alice, 1);
    deliver(id, choiceWire(3, {mode, skipped: false}));
    assert.equal(views.at(-1).status, 'finished');
    assert.deepEqual(views.at(-1).answers.alice[0], skippedChoice);
    stop();
  }
});

test('a denied skip retains its pending identity and a newer accepted answer remains the saved outcome', async () => {
  const id = 'mc-skip-denied';
  const denied = await request(() => gameProgress.skipMultipleChoice(id, 'alice', 0));
  denied.reply({error: 'Skipping is unavailable for this round.'}, 409);
  await assert.rejects(denied.pending);
  const retry = await request(() => gameProgress.skipMultipleChoice(id, 'alice', 0));
  assert.equal(retry.body.requestId, denied.body.requestId);
  const graded = {selectedOption: 0, correct: true, xp: 10, timeMs: 500};
  const concurrent = choiceWire(5, {skipped: false});
  concurrent.progress.answers = {0: graded};
  concurrent.game.scores.alice = 1;
  retry.reply({...concurrent, answer: graded, duplicate: true});
  const result = await retry.pending;
  assert.equal(result.game.answers.alice[0].correct, true);
  assert.equal(result.game.answers.alice[0].finalization, undefined);
});

test('a skip received during asynchronous browser-view restoration supersedes its earlier selected option', async () => {
  for (const mode of ['test', 'pvp', 'multiplayer']) {
    const id = 'restore-skip-' + mode;
    let release, finishRestore;
    const captured = new Promise(resolve => { release = resolve; });
    const restored = new Promise(resolve => { finishRestore = resolve; });
    let restoring = false;
    const stop = gameProgress.watchGame(id, 'alice', async first => {
      if (restoring) return;
      restoring = true;
      const localView = await captured;
      // This is the same cache boundary used after capturedView resolves in
      // the pages; the earlier callback must not restore its old answer map.
      const latest = gameProgress.reconcileGame(id, 'alice', first);
      finishRestore({latest, localView});
    }, assert.fail);
    deliver(id, choiceWire(1, {mode, skipped: false}));
    deliver(id, choiceWire(3, {mode}));
    release({index: 0, selectedOption: 2});
    const {latest, localView} = await restored;
    assert.equal(localView.selectedOption, 2);
    assert.equal(latest.replaySequence, 3);
    assert.equal(latest.answers.alice[0].finalization, 'skipped');
    assert.equal(latest.answers.alice[0].selectedOption, undefined);
    assert.equal(latest.answers.alice[0].correct, undefined);
    stop();
  }
});

test('Rapid advances a peer-finalized question once without disrupting an in-flight local answer or an unsubmitted choice', async () => {
  const id = 'rapid-peer-skip', views = [];
  const stop = gameProgress.watchGame(id, 'alice', view => views.push(view), assert.fail);
  deliver(id, choiceWire(1, {mode: 'rapid', skipped: false}));
  assert.equal(rapidQuestionAdvance(views.at(-1), 'alice', 0, false), null);
  deliver(id, choiceWire(3, {mode: 'rapid'}));
  assert.equal(rapidQuestionAdvance(views.at(-1), 'alice', 0, true), null, 'a pending local request owns its response');
  assert.equal(rapidQuestionAdvance(views.at(-1), 'alice', 0, false), 1);
  assert.equal(rapidQuestionAdvance(views.at(-1), 'alice', 1, false), null, 'the next unanswered question keeps its local selection');
  assert.equal(rapidQuestionAdvance({...views.at(-1), mode: 'test'}, 'alice', 0, false), null, 'Test retains its review step');
  assert.equal(rapidQuestionAdvance({...views.at(-1), status: 'finished'}, 'alice', 0, false), null, 'finished-round UI takes precedence');
  const fr = {...views.at(-1), answers: {alice: {0: {...savedAnswer, finalization: 'skipped', correct: undefined, outcome: 'skipped'}}}};
  assert.equal(rapidQuestionAdvance(fr, 'alice', 0, false), 1, 'the same advancement applies to saved free responses');
  stop();
});
