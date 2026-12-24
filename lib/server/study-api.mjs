import { readBoundedJson } from './questions-policy.mjs';
import { emptyStudy, pickVisit } from '../study/account.mjs';
import { studyStatuses } from '../study/marks.mjs';

const reply = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const invalid = () => reply({ error: 'Invalid study update.' }, 400);
const dateAt = (ms) => new Date(ms).toISOString().slice(0, 10);
const day = 86400000;

export function studyIndex(entries) {
  return {
    modules: new Set(entries.filter((e) => e.kind === 'module').map((e) => e.id)),
    kinds: new Map(entries.map((e) => [e.resource, e.kind])),
  };
}

function validVisit(index, item) {
  if (!index.modules.has(item.id) || typeof item.href !== 'string' || item.href.length > 8192) return false;
  try {
    return pickVisit(item).href === item.href;
  } catch {
    return false;
  }
}

function validMark(index, item) {
  return (
    typeof item.resource === 'string' &&
    index.kinds.get(item.resource) === item.kind &&
    Object.hasOwn(studyStatuses, item.kind) &&
    studyStatuses[item.kind].includes(item.value)
  );
}

// Store a resource once. The calendar can span 53 weeks of daily repeats.
function add(state, date, event, resource) {
  let id = state.resources.indexOf(resource);
  if (id < 0) id = state.resources.push(resource) - 1;
  const events = (state.days[date] ??= {});
  const ids = (events[event] ??= []);
  if (!ids.includes(id)) ids.push(id);
}

function mergeLegacy(index, state, item, oldest, tomorrow) {
  if (!item || typeof item !== 'object') return false;
  if (item.kind === 'recent') {
    if (!validVisit(index, item)) return false;
    if (!state.recent) {
      state.recent = pickVisit(item);
      state.visitVersion = state.revision + 1;
    }
    return state.recent.href === item.href;
  }
  if (item.kind === 'day') {
    const { date, activity } = item;
    if (
      typeof date !== 'string' ||
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      dateAt(Date.parse(date)) !== date ||
      date < oldest ||
      date > tomorrow ||
      !activity ||
      Array.isArray(activity) ||
      typeof activity !== 'object'
    )
      return false;
    for (const [event, items] of Object.entries(activity)) {
      if (
        !Array.isArray(items) ||
        !items.every((id) =>
          event === 'opened'
            ? index.modules.has(id)
            : event === 'practiced'
              ? index.kinds.get(id) === 'module'
              : event === 'solved' && index.kinds.get(id) === 'exercise'
        )
      )
        return false;
    }
    for (const [event, items] of Object.entries(activity))
      for (const id of items) add(state, date, event, id);
    return true;
  }
  if (!validMark(index, item)) return false;
  // An explicit reset also wins over an older device's saved mark.
  state.marks[item.resource] ??= { value: item.value, version: state.revision + 1 };
  return state.marks[item.resource].value === item.value;
}

function decode(doc) {
  if (!doc) return emptyStudy();
  const state = JSON.parse(doc.snapshot);
  if (!Number.isSafeInteger(state.revision) || !state.marks || !state.days || !Array.isArray(state.resources))
    throw Error('Unreadable study record');
  return state;
}

export function createStudyApi({ verify, store, quota, catalog, clock = Date.now }) {
  return async (request) => {
    if (request.method !== 'POST') return reply({}, 405);
    const origin = request.headers.get('origin');
    if (
      (origin && origin !== new URL(request.url).origin) ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    )
      return reply({}, 403);
    const token = /^Bearer (\S{1,8192})$/.exec(request.headers.get('authorization') || '')?.[1];
    if (!token) return reply({}, 401);
    let uid;
    try {
      uid = await verify(token);
    } catch {
      return reply({}, 401);
    }
    if (typeof uid !== 'string' || !/^[A-Za-z0-9_-]{5,128}$/.test(uid)) return reply({}, 401);
    let body;
    try {
      body = await readBoundedJson(request, 131072);
    } catch {
      return invalid();
    }
    if (!body || typeof body !== 'object' || Object.hasOwn(body, 'uid')) return invalid();
    const path = 'studyProgress/' + uid;
    try {
      if (!(await quota(uid))) return reply({}, 429);
      if (body.action === 'load') return reply({ state: decode(await store.get(path)) });
      const index = await catalog();
      const now = clock(),
        tomorrow = dateAt(now + day),
        oldest = dateAt(now - 372 * day);
      if (body.action === 'import') {
        if (!Array.isArray(body.items) || !body.items.length || body.items.length > 128) return invalid();
      } else {
        if (
          ![dateAt(now - day), dateAt(now), tomorrow].includes(body.date) ||
          !Number.isSafeInteger(body.version) ||
          body.version < 0
        )
          return invalid();
        if (
          body.action === 'mark'
            ? !validMark(index, body)
            : body.action !== 'visit' || !validVisit(index, body)
        )
          return invalid();
      }
      return await store.transaction(async (tx) => {
        const doc = await tx.get(path),
          state = decode(doc);
        const accepted = [];
        if (body.action === 'import') {
          body.items.forEach((item, i) => {
            if (mergeLegacy(index, state, item, oldest, tomorrow)) accepted.push(i);
          });
        } else if (body.action === 'visit') {
          if ((state.visitVersion ?? 0) !== body.version) return reply({ state, conflict: true });
          if (state.recent?.href !== body.href) {
            state.recent = pickVisit(body);
            state.visitVersion = state.revision + 1;
          }
          add(state, body.date, 'opened', body.id);
        } else {
          const { resource, kind, value, date } = body;
          const old = state.marks[resource];
          if ((old?.version ?? 0) !== body.version) return reply({ state, conflict: true });
          if ((old?.value ?? studyStatuses[kind][0]) !== value) {
            state.marks[resource] = { value, version: state.revision + 1 };
            if (kind === 'module' && ['Practicing', 'Complete'].includes(value))
              add(state, date, 'practiced', resource);
            if (kind === 'exercise' && value === 'Solved') add(state, date, 'solved', resource);
          }
        }
        for (const date in state.days) if (date < oldest) delete state.days[date];
        if (JSON.stringify(state) !== (doc?.snapshot ?? JSON.stringify(emptyStudy()))) {
          state.revision++;
          const snapshot = JSON.stringify(state);
          if (new TextEncoder().encode(snapshot).length > 950000) throw Error('Study record too large');
          tx.set(path, { snapshot });
        }
        return reply({ state, accepted });
      });
    } catch {
      return reply({ error: 'Study progress is unavailable.' }, 503);
    }
  };
}
