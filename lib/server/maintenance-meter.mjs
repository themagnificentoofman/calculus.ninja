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
    return {
      prepare(sql) {
        return statement([]);
        function statement(args) {
          return {
            bind: (...values) => statement(values),
            async all() {
              const key = await digest(new TextEncoder().encode(sql));
              if (!Object.hasOwn(sqlBounds, key)) throw Error('Unpriced maintenance SQL');
              const {rowsRead, rowsWritten} = sqlBounds[key];
              if (rowsWritten && !observedSize) throw Error('Inspect D1 storage before writing');
              charge({rowsRead, rowsWritten});
              outstanding++;
              try {
                let prepared = session.prepare(sql);
                if (args.length) prepared = prepared.bind(...args);
                const result = await prepared.all();
                const meta = result?.meta;
                if (!result.success || !natural(meta?.rows_read) || !natural(meta?.rows_written) || !natural(meta?.size_after)) {
                  throw Error('Missing D1 completion measurements');
                }
                measured.rowsRead += meta.rows_read;
                measured.rowsWritten += meta.rows_written;
                firstDatabaseBytes ??= meta.size_after;
                peakDatabaseBytes = Math.max(peakDatabaseBytes, meta.size_after);
                observedSize = true;
                attempted.rowsRead += meta.rows_read - rowsRead;
                attempted.rowsWritten += meta.rows_written - rowsWritten;
                if (meta.rows_read > rowsRead || meta.rows_written > rowsWritten || meta.size_after > maxDatabaseBytes) {
                  exceededBound = true;
                  throw Error('D1 usage exceeded its qualified bound');
                }
                outstanding--;
                return result;
              } catch (error) {
                // This operation may have committed. Keep its entire reservation.
                halted = true;
                throw error;
              }
            }
          };
        }
      }
    };
  }
  function report() {
    return {attempted: {...attempted}, measured: {...measured}, firstDatabaseBytes, peakDatabaseBytes, outstanding, halted, exceededBound};
  }
  return {database, firestoreDispatch, report};
}
