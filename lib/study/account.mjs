import { studyMarkKey, studyMarkPrefix, studyStatuses } from './marks.mjs';
import { studySignInReturn } from './practice-link.mjs';
import { dashboardBase } from './dashboard.mjs';

// A resource includes its revision, or the canonical URL for a reading.
export const emptyStudy = () => ({ revision: 0, marks: {}, recent: null, days: {}, resources: [] });

export function legacyStudy(storage, uid) {
  if (!uid) return [];
  const rows = [];
  const prefix = dashboardBase(uid) + '/';
  const marks = studyMarkPrefix(uid);
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix) && !key?.startsWith(marks)) continue;
    try {
      const raw = storage.getItem(key);
      if (!raw || raw.length > 32768) continue;
      let item;
      if (key.startsWith(marks)) {
        const [kind, id] = key.slice(marks.length).split('/');
        const resource = decodeURIComponent(id);
        if (key !== studyMarkKey(uid, kind, resource) || !studyStatuses[kind]?.includes(raw)) continue;
        item = { kind, resource, value: raw };
      } else if (key === prefix + 'recent') item = { kind: 'recent', ...pickVisit(JSON.parse(raw)) };
      else if (key.startsWith(prefix + 'day/'))
        item = { kind: 'day', date: key.slice(prefix.length + 4), activity: JSON.parse(raw) };
      else continue;
      rows.push({ key, raw, item });
    } catch {
      /* Leave unreadable data untouched. */
    }
  }
  return rows;
}

export function pickVisit({ id, href }) {
  const safe = studySignInReturn(href);
  if (!safe) throw Error('Invalid Study link');
  const url = new URL(safe, 'https://study.invalid');
  if (url.origin !== 'https://study.invalid' || url.pathname !== '/study/lessons/' + id)
    throw Error('Invalid lesson');
  return { id, href: url.pathname + url.search + url.hash };
}

// Leave room for the request envelope and separate rows in a single pass.
export function* legacyBatches(rows) {
  const encoder = new TextEncoder();
  let batch = [],
    size = 0;
  for (const row of rows) {
    const bytes = encoder.encode(JSON.stringify(row.item)).length + 1;
    if (bytes > 120000) continue;
    if (batch.length === 128 || size + bytes > 120000) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(row);
    size += bytes;
  }
  if (batch.length) yield batch;
}
