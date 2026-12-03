// The planner and the metered presence read must send the same indexed query.
export const maintenanceIndexId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(id);

export function maintenanceProbePipeline(collection, indexId, time) {
  if (!(['roundIntents','questionSets'].includes(collection) && maintenanceIndexId(indexId) && Number.isSafeInteger(time) && time >= 0)) throw Error('Invalid maintenance expiry query');
  const expiry = collection === 'roundIntents' ? {integerValue: String(time)} : {timestampValue: new Date(time).toISOString()};
  const expires = {functionValue: {name: 'greater_than', args: [{fieldReferenceValue: 'expiresAt'}, expiry]}};
  const prepared = {functionValue: {name: 'equal', args: [{fieldReferenceValue: 'state'}, {stringValue: 'PREPARED'}]}};
  const predicate = collection === 'roundIntents' ? {functionValue: {name: 'and', args: [prepared, expires]}} : expires;
  return {pipeline: {stages: [
    {name: 'collection', args: [{referenceValue: '/' + collection}], options: {force_index: {stringValue: indexId}}},
    {name: 'where', args: [predicate]},
    {name: 'limit', args: [{integerValue: '1'}]},
    {name: 'select', args: [{mapValue: {fields: {present: {booleanValue: true}}}}]}
  ]}};
}
