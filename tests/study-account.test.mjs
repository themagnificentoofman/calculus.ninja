import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudyApi, studyIndex } from '../lib/server/study-api.mjs';
import { legacyStudy } from '../lib/study/account.mjs';
import { studyMarkKey } from '../lib/study/marks.mjs';
import { accountDashboard, dayKey, recordModuleVisit, trackStudyMark } from '../lib/study/dashboard.mjs';

const now = new Date(2026, 11, 16, 12),
  date = dayKey(now);
const entries = [
  { kind: 'module', resource: 'algebra@2', id: 'algebra', href: '/study/lessons/algebra' },
  { kind: 'exercise', resource: 'algebra/add@1' },
  { kind: 'reading', resource: 'https://example.org/book' },
];
const visit = {
  action: 'visit',
  id: 'algebra',
  href: '/study/lessons/algebra?path=basics#addition',
  version: 0,
  date,
};
const mark = { action: 'mark', kind: 'module', resource: 'algebra@2', value: 'Complete', version: 0, date };

function fixture() {
  const docs = new Map();
  const store = {
    get: (path) => docs.get(path),
    transaction: async (fn) => {
      const writes = new Map();
      const response = await fn({ get: store.get, set: (path, data) => writes.set(path, data) });
      for (const [path, data] of writes) docs.set(path, data);
      return response;
    },
  };
  const api = createStudyApi({
    store,
    catalog: () => studyIndex(entries),
    clock: () => +now,
    quota: (uid) => uid !== 'limit',
    verify: (token) => {
      if (token === 'bad') throw Error();
      return token;
    },
  });
  async function send(body, token = 'alice', origin = 'https://example.test') {
    const r = await api(
      new Request('https://example.test/api/study', {
        method: 'POST',
        headers: {
          origin,
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })
    );
    assert.match(r.headers.get('cache-control'), /no-store/);
    return { status: r.status, ...(await r.json()) };
  }
  return { send, docs };
}

test('only the verified account can change its own admitted resources', async () => {
  const { send, docs } = fixture();
  assert.equal((await send(mark, 'bad')).status, 401);
  assert.equal((await send(mark, 'alice', 'https://other.test')).status, 403);
  assert.equal((await send(mark, 'limit')).status, 429);
  for (const bad of [
    { uid: 'bobby' },
    { resource: 'algebra@1' },
    { kind: 'reading' },
    { value: 'Solved' },
    { date: '2025-01-01' },
    { version: -1 },
    { value: 'x'.repeat(140000) },
  ])
    assert.equal((await send({ ...mark, ...bad })).status, 400);
  for (const href of [
    'https://other.test/study/lessons/algebra',
    '/study/lessons/other',
    '/study/lessons/algebra?token=test',
  ])
    assert.equal((await send({ ...visit, href })).status, 400);
  assert.equal(docs.size, 0);
  await send({ ...mark, xp: 100 });
  assert.deepEqual([...docs.keys()], ['studyProgress/alice']);
  assert.deepEqual((await send({ action: 'load' }, 'bobby')).state.marks, {});
  assert.equal((await send({ action: 'load' })).state.xp, undefined);
});

test('two clients merge unrelated changes and stale edits cannot overwrite a newer result', async () => {
  const { send } = fixture();
  await send(visit);
  const first = await send(mark);
  const exercise = { ...mark, ...entries[1], value: 'Solved' };
  await send(exercise);
  await send({ ...mark, ...entries[2], value: 'Read' });
  const retry = await send(exercise);
  assert.equal(retry.conflict, true);
  const { state } = await send({ action: 'load' });
  const dashboard = accountDashboard(state, entries, now);
  assert.equal(dashboard.recent.resumeHref, visit.href);
  assert.equal(dashboard.statuses['algebra@2'], 'Complete');
  assert.equal(state.marks[entries[2].resource].value, 'Read');
  const { opened, practiced, solved } = dashboard.days.at(-1);
  assert.deepEqual([opened, practiced, solved], [1, 1, 1]);
  await send({ ...mark, value: 'Not started', version: first.state.revision });
  const stale = await send(mark);
  assert.equal(stale.conflict, true);
  assert.equal(stale.state.marks[mark.resource].value, 'Not started');
  assert.equal((await send({ ...visit, href: entries[0].href })).conflict, true);
});

test('migration is scoped, repeatable, and cannot resurrect cleared marks or invent activity', async () => {
  const { send } = fixture();
  const values = new Map();
  const storage = {
    get length() {
      return values.size;
    },
    key: (i) => [...values.keys()][i],
    getItem: (k) => values.get(k),
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
  for (const uid of ['alice', 'bobby', null]) {
    storage.setItem(studyMarkKey(uid, 'module', mark.resource), 'Complete');
    recordModuleVisit(storage, uid, visit.id, visit.href, now);
    trackStudyMark(storage, uid, 'exercise', entries[1].resource, 'Solving', 'Solved', now);
  }
  const rows = legacyStudy(storage, 'alice');
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.key.includes('/alice/')));
  const body = { action: 'import', items: rows.map((r) => r.item) };
  const first = await send(body);
  assert.deepEqual(first.accepted, [0, 1, 2]);
  assert.deepEqual((await send(body)).state, first.state);
  const dashboard = accountDashboard(first.state, entries, now);
  assert.equal(dashboard.days.at(-1).practiced, 0);
  assert.equal(dashboard.days.at(-1).solved, 1);
  assert.equal(dashboard.recent.resumeHref, visit.href);
  await send({ ...mark, value: 'Not started', version: first.state.revision });
  const result = await send(body);
  assert.equal(result.state.marks[mark.resource].value, 'Not started');
  assert.equal(result.accepted.length, 2);
  assert.deepEqual(
    (await send({ action: 'import', items: [{ kind: 'day', date, activity: { solved: ['unknown'] } }] }))
      .accepted,
    []
  );
});

const host = process.env.FIRESTORE_EMULATOR_HOST;
test(
  'Firestore serializes concurrent Study edits and denies direct access',
  {
    skip: !/^127\.0\.0\.1:\d+$/.test(host ?? ''),
  },
  async () => {
    const { firestoreStore } = await import('../lib/server/firestore-admin.ts');
    const project = 'demo-calculus-rendering';
    const store = firestoreStore(project, '(default)', async () => 'owner', 'http://' + host);
    const uid = 'study-' + crypto.randomUUID();
    const api = createStudyApi({
      store,
      verify: () => uid,
      catalog: () => studyIndex(entries),
      quota: () => true,
      clock: () => +now,
    });
    const call = async (body) => {
      const response = await api(
        new Request('https://example.test/api/study', {
          method: 'POST',
          headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      );
      assert.equal(response.status, 200);
      return response.json();
    };
    await Promise.all([call(mark), call(visit)]);
    const { state } = await call({ action: 'load' });
    assert.equal(state.recent.href, visit.href);
    const version = state.marks[mark.resource].version;
    const changes = await Promise.all(
      ['Reading', 'Skipped'].map((value) => call({ ...mark, value, version }))
    );
    assert.equal(changes.filter((r) => r.conflict).length, 1);
    const url =
      'http://' + host + '/v1/projects/' + project + '/databases/(default)/documents/studyProgress/' + uid;
    assert.equal((await fetch(url)).status, 403);
    assert.equal((await fetch(url, { method: 'DELETE' })).status, 403);
  }
);
