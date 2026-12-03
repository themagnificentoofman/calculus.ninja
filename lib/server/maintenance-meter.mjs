// The signed maintenance plan prices each exact SQL statement from its rehearsal.
// Firestore accounting runs at transport dispatch, including internal retries.
import {digest} from './bank-pilot.mjs';

export const resourceUnits = Object.freeze([
  'rowsRead', 'rowsWritten', 'documentReads', 'writeAttempts', 'transactionStarts'
]);
export const emptyUsage = () => Object.fromEntries(resourceUnits.map(unit => [unit, 0]));
export const natural = value => Number.isSafeInteger(value) && value >= 0;
export const usageValid = value => value && Object.keys(value).length === resourceUnits.length &&
  resourceUnits.every(unit => natural(value[unit]));

export function maintenanceMeter({limits, sqlBounds, maxDatabaseBytes, deadline, clock = Date.now}) {
  if (!usageValid(limits) || !natural(maxDatabaseBytes) || !natural(deadline)) throw Error('Invalid maintenance limits');
  const attempted = emptyUsage();
  const measured = emptyUsage();
  let peakDatabaseBytes = 0;
  let firstDatabaseBytes = null;
  let halted = false;
  let exceededBound = false;
  let observedSize = false;
  let outstanding = 0;

  function charge(units) {
    if (halted || clock() >= deadline) throw Error('Maintenance operation closed');
    for (const [key, amount] of Object.entries(units)) {
      if (!Object.hasOwn(attempted, key) || !natural(amount) || amount > limits[key] - attempted[key]) {
        halted = true;
        throw Error('Maintenance reservation exhausted');
      }
    }
    for (const [key, amount] of Object.entries(units)) attempted[key] += amount;
  }
  function firestoreDispatch({documentReads, writeAttempts, transactionStarts}) {
    const counts = {documentReads, writeAttempts, transactionStarts};
    charge(counts);
    for (const [key, amount] of Object.entries(counts)) measured[key] += amount;
  }
  function database(binding) {
    const session = binding.withSession ? binding.withSession('first-primary') : binding;
    const statements = new WeakMap();
    async function execute(handles, batched) {
      if (!handles.length || handles.length > 8) throw Error('Invalid maintenance batch');
      const preparations = await Promise.all(handles.map(async handle => {
        const entry = statements.get(handle);
        if (!entry) throw Error('Unknown maintenance statement');
        const key = await digest(new TextEncoder().encode(entry.sql));
        if (!Object.hasOwn(sqlBounds, key)) throw Error('Unpriced maintenance SQL');
        const bound = sqlBounds[key];
        let prepared = session.prepare(entry.sql);
        if (entry.args.length) prepared = prepared.bind(...entry.args);
        return {bound,prepared};
      }));
      const budget = {rowsRead:0,rowsWritten:0};
      for (const {bound} of preparations) {
        budget.rowsRead += bound.rowsRead;
        budget.rowsWritten += bound.rowsWritten;
      }
      if (budget.rowsWritten && !observedSize) throw Error('Inspect D1 storage before writing');
      charge(budget);
      outstanding++;
      try {
        const results = batched
          ? await session.batch(preparations.map(entry => entry.prepared))
          : [await preparations[0].prepared.all()];
        if (!Array.isArray(results) || results.length !== preparations.length ||
            results.some(r => !r?.success || !natural(r.meta?.rows_read) || !natural(r.meta?.rows_written) || !natural(r.meta?.size_after))) {
          throw Error('Missing D1 completion measurements');
        }
        for (const [index,result] of results.entries()) {
          const {rows_read,rows_written,size_after} = result.meta;
          const {rowsRead,rowsWritten} = preparations[index].bound;
          measured.rowsRead += rows_read;
          measured.rowsWritten += rows_written;
          firstDatabaseBytes ??= size_after;
          peakDatabaseBytes = Math.max(peakDatabaseBytes,size_after);
          observedSize = true;
          attempted.rowsRead += rows_read - rowsRead;
          attempted.rowsWritten += rows_written - rowsWritten;
          if (rows_read > rowsRead || rows_written > rowsWritten || size_after > maxDatabaseBytes) exceededBound = true;
        }
        if (exceededBound) throw Error('D1 usage exceeded its qualified bound');
        outstanding--;
        return results;
      } catch (error) {
        // An incomplete response may follow a committed atomic batch.
        halted = true;
        throw error;
      }
    }
    function statement(sql,args) {
      const handle = {
        bind: (...values) => statement(sql,values),
        all: async () => (await execute([handle],false))[0]
      };
      statements.set(handle,{sql,args});
      return handle;
    }
    return {prepare: sql => statement(sql,[]),batch: handles => execute(handles,true)};
  }
  function report() {
    return {attempted: {...attempted}, measured: {...measured}, firstDatabaseBytes, peakDatabaseBytes, outstanding, halted, exceededBound};
  }
  return {database, firestoreDispatch, report};
}
