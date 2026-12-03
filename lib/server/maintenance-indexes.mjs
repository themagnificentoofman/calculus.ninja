// Only the indexed expiry predicates that can certify this prepare drain are accepted.
import {boundedBody} from './bank-pilot.mjs';
import {maintenanceIndexId as validId, maintenanceProbePipeline} from './maintenance-probe.mjs';

const fields = Object.freeze({roundIntents: ['state', 'expiresAt'], questionSets: ['expiresAt']});
const requireIndex = (ok, code = 'INVALID_INDEX_INPUT') => {
  if (!ok) throw Object.assign(Error('Maintenance index qualification unavailable'), {code});
};
const plannerOptions = {explain_options: {mapValue: {fields: {
  mode: {stringValue: 'explain'}, output_format: {stringValue: 'text'}
}}}};


function usableId(entry, prefix, collection) {
  const indexId = entry?.name?.startsWith(prefix) ? entry.name.slice(prefix.length) : null;
  if (!validId(indexId) || entry.state !== 'READY' || entry.queryScope !== 'COLLECTION' ||
      (entry.apiScope ?? 'ANY_API') !== 'ANY_API' || entry.multikey || !Array.isArray(entry.fields)) return null;
  const ordered = entry.fields.map(field => field.order === 'ASCENDING' ? field.fieldPath : '');
  if (ordered.at(-1) === '__name__') ordered.pop();
  return ordered.join('/') === fields[collection].join('/') ? indexId : null;
}

// An unknown planner representation or stage fails closed. Requiring the limit at
// the leaf excludes plans that filter, fetch or sort an unbounded input before taking one.
export function boundedMaintenanceIndexPlan(rows, id) {
  if (!validId(id) || !Array.isArray(rows) || !rows.length ||
      rows.some(row => !row || (row.results !== undefined && (!Array.isArray(row.results) || row.results.length)))) return false;
  const explain = rows.filter(row => row.explainStats);
  if (explain.length !== 1 || explain[0] !== rows.at(-1)) return false;
  const data = explain[0].explainStats.data;
  if (data?.['@type'] !== 'type.googleapis.com/google.protobuf.StringValue' || typeof data.value !== 'string') return false;
  const output = data.value;
  const nodes = [...output.matchAll(/•\s*([A-Za-z0-9_]+)/g)].map(match => match[1]);
  if (nodes.at(-1) !== 'SequentialScan' || nodes.filter(node => node === 'SequentialScan').length !== 1 ||
      !nodes.every(node => ['Compute', 'Limit', 'SequentialScan'].includes(node))) return false;
  const leaf = output.slice(output.lastIndexOf('•'));
  const index = leaf.match(/\bindex:\s*type=[\w-]+,\s*id=([\w-]+),\s*keys=\[/);
  return index?.[1] === id && /\blimit:\s*1[ \t]*(?:\r?\n|$)/i.test(leaf) &&
    !/\b(?:filter|predicate|residual):/i.test(leaf);
}

export function qualifyMaintenanceIndexes({projectId, databaseId, token, beforeRequest, transport = fetch}) {
  requireIndex(validId(projectId) && validId(databaseId) && typeof token === 'function' && typeof beforeRequest === 'function');
  const resource = 'projects/' + projectId + '/databases/' + databaseId;
  const root = 'https://firestore.googleapis.com/v1/' + resource;
  async function request(url, body) {
    const access = await token();
    beforeRequest({documentReads: 1, writeAttempts: 0, transactionStarts: 0});
    const result = await transport(url, {
      method: body ? 'POST' : 'GET', headers: {Authorization: 'Bearer ' + access, 'Content-Type': 'application/json'},
      ...(body ? {body: JSON.stringify(body)} : {}), redirect: 'manual', signal: AbortSignal.timeout(10000)
    });
    requireIndex(result.ok, (body ? 'PLANNER_HTTP_' : 'INDEX_ADMIN_HTTP_') + result.status);
    const bytes = await boundedBody(result, 65536);
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  }
  return async (time, expected) => {
    const ids = {};
    for (const collection of Object.keys(fields)) {
      const suffix = '/collectionGroups/' + collection + '/indexes';
      const prefix = resource + suffix + '/';
      let id;
      if (expected !== undefined) {
        requireIndex(validId(expected?.[collection]));
        id = usableId(await request(root + suffix + '/' + expected[collection]), prefix, collection);
        requireIndex(id === expected[collection], 'PINNED_INDEX_CHANGED_' + collection);
      } else {
        const list = await request(root + suffix + '?pageSize=32');
        requireIndex(list && (list.indexes === undefined || Array.isArray(list.indexes) && list.indexes.length <= 32), 'INVALID_INDEX_LIST_' + collection);
        id = (list.indexes ?? []).map(index => usableId(index, prefix, collection)).filter(Boolean).sort()[0];
        requireIndex(id, 'MISSING_READY_INDEX_' + collection);
      }
      const pipeline = maintenanceProbePipeline(collection, id, time);
      const plan = await request(root + '/documents:executePipeline', {structuredPipeline: {...pipeline, options: plannerOptions}});
      requireIndex(boundedMaintenanceIndexPlan(plan, id), 'UNQUALIFIED_PLANNER_' + collection);
      ids[collection] = id;
    }
    return ids;
  };
}
