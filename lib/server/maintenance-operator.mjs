import {canonical} from '../bank/compact-codec.mjs';
import {boundedBody, digest} from './bank-pilot.mjs';
import {boundedJsonSnapshot} from './bounded-json-snapshot.mjs';
import {emptyUsage, maintenanceMeter, natural, resourceUnits, usageValid} from './maintenance-meter.mjs';

export const maintenanceRoute = '/api/maintenance/control';
export const maintenanceActions = Object.freeze(['inspect', 'pause', 'start-drain', 'disable', 'replace', 'enable', 'fallback', 'revoke']);
const sha256 = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const encoder = new TextEncoder();
const textHash = value => digest(encoder.encode(value));
const snapshot = (value, maxBytes) => boundedJsonSnapshot(value, {maxBytes});
const response = (body, status = 200) => Response.json(body, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
const requireValue = (condition, message) => { if (!condition) throw Error(message); };

export function maintenanceMessage(releaseId, planHash, time, bodyHash, receiptOnly = false) {
  return ['calculus-ninja-round-maintenance-v1', releaseId, planHash, 'POST', maintenanceRoute, time, bodyHash, ...(receiptOnly ? ['receipt-only'] : [])].join('\n');
}

export async function validateMaintenancePlan(input, expectedHash, target) {
  const plan = snapshot(input, 32000);
  requireValue(sha256(expectedHash) && await textHash(canonical(plan)) === expectedHash, 'Maintenance plan has changed');
  requireValue(plan.format === 'round-maintenance-v1' && sha256(plan.releaseId) && plan.d1Binding === 'DB' &&
    ['siteProjectId', 'firestoreProjectId', 'firestoreDatabaseId', 'd1Binding'].every(field =>
      typeof target?.[field] === 'string' && target[field].length > 0 && target[field] === plan[field]), 'Wrong maintenance destination');
  requireValue(natural(plan.startsAt) && natural(plan.endsAt) && plan.endsAt > plan.startsAt &&
    natural(plan.maxDatabaseBytes) && plan.maxDatabaseBytes > 0 && natural(plan.maxAddedDatabaseBytes) && plan.maxAddedDatabaseBytes <= plan.maxDatabaseBytes && plan.transition && typeof plan.transition === 'object', 'Invalid maintenance window');
  const {previouslyCharged, cumulativeLimit, ingressAccounting, steps, d1Statements} = plan;
  const maxRequests = ingressAccounting?.maxRequests;
  requireValue(usageValid(previouslyCharged) && usageValid(cumulativeLimit) && usageValid(ingressAccounting?.perRequest) &&
    natural(maxRequests) && maxRequests > 0 &&
    ['documentReads','writeAttempts','transactionStarts'].every(unit => ingressAccounting.perRequest[unit] >= 2) && steps && Object.keys(steps).length === maintenanceActions.length &&
    d1Statements && Object.keys(d1Statements).length > 0, 'Incomplete maintenance budget');
  for (const [key, bound] of Object.entries(d1Statements)) {
    requireValue(sha256(key) && Object.keys(bound).length === 2 && natural(bound.rowsRead) && natural(bound.rowsWritten), 'Invalid SQL bound');
  }
  const total = {...previouslyCharged};
  function reserve(count, limits) {
    for (const unit of resourceUnits) {
      total[unit] += count * limits[unit];
      requireValue(natural(total[unit]) && total[unit] <= cumulativeLimit[unit], 'Insufficient cumulative reservation');
    }
  }
  reserve(maxRequests, ingressAccounting.perRequest);
  let requests = 0;
  for (const action of maintenanceActions) {
    const step = steps[action];
    requireValue(step && natural(step.maxAttempts) && step.maxAttempts <= 32 && usageValid(step.limits), 'Invalid maintenance step');
    requests += step.maxAttempts;
    if (step.reconciliationLimits !== undefined) {
      requireValue(action === 'replace' && step.maxAttempts === 2 && plan.transition.retirement &&
        usageValid(step.reconciliationLimits) && step.reconciliationLimits.rowsWritten === 0, 'Invalid retirement reconciliation limits');
      reserve(1,step.limits);
      reserve(1,step.reconciliationLimits);
    } else reserve(step.maxAttempts, step.limits);
  }
  requireValue(requests <= maxRequests, 'Insufficient ingress reservation');
  return plan;
}

async function authenticate(request, plan, planHash, publicKey, expiresAt, clock) {
  const url = new URL(request.url);
  requireValue(request.method === 'POST' && url.pathname === maintenanceRoute && !url.search && !request.headers.has('origin'), 'Forbidden');
  const time = request.headers.get('x-bank-time') || '';
  const hash = request.headers.get('x-bank-body-sha256') || '';
  const signature = request.headers.get('x-bank-signature') || '';
  requireValue(/^\d{13}$/.test(time) && Math.abs(clock()-Number(time)) <= 60000 &&
    sha256(hash) && /^[A-Za-z0-9+/]{86}==$/.test(signature), 'Forbidden');
  const recovery = request.headers.get('x-maintenance-recovery');
  requireValue(recovery === null || recovery === 'receipt', 'Invalid recovery mode');
  const receiptOnly = recovery === 'receipt';
  const bytes = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
  const key = await crypto.subtle.importKey('spki', bytes(publicKey), 'Ed25519', false, ['verify']);
  requireValue(await crypto.subtle.verify('Ed25519', key, bytes(signature), encoder.encode(maintenanceMessage(plan.releaseId, planHash, time, hash, receiptOnly))), 'Forbidden');
  const body = await boundedBody(request, 128);
  requireValue(await digest(body) === hash && clock() < expiresAt && Math.abs(clock()-Number(time)) <= 60000, 'Expired or changed operation');
  const text = new TextDecoder('utf8', {fatal: true}).decode(body);
  const {action, attempt} = JSON.parse(text);
  requireValue(maintenanceActions.includes(action) && natural(attempt) && attempt > 0 &&
    attempt <= plan.steps[action].maxAttempts && text === JSON.stringify({action, attempt}), 'Invalid operation');
  return {action, attempt, receiptOnly};
}

function attemptLimits(plan,action,attempt) {
  const step=plan.steps[action];
  return attempt===2 && step.reconciliationLimits ? step.reconciliationLimits : step.limits;
}

function advance(ledger, planHash, action, attempt, now, deadline, plan, receiptOnly) {
  requireValue(ledger === null || ledger.planHash === planHash, 'Conflicting release plan');
  const state = ledger ?? {planHash, attempts: {}, active: null, revoked: false, requests: 0, databaseBaselineBytes: null, charged: {...plan.previouslyCharged}};
  requireValue((state.databaseBaselineBytes === null || natural(state.databaseBaselineBytes) && state.databaseBaselineBytes > 0 && state.databaseBaselineBytes <= plan.maxDatabaseBytes) && usageValid(state.charged) && natural(state.requests) && typeof state.revoked === 'boolean' && state.attempts && typeof state.attempts === 'object' &&
    !Array.isArray(state.attempts) && (state.active === null || Object.hasOwn(state.attempts, state.active)), 'Invalid maintenance journal');
  if (state.revoked) return {forbidden: true};
  if (state.budgetExceeded || state.requests >= plan.ingressAccounting.maxRequests) return {overBudget: true};
  function charge(allowance) {
    for (const unit of resourceUnits) {
      requireValue(allowance[unit] <= plan.cumulativeLimit[unit] - state.charged[unit], 'Maintenance ledger exhausted');
      state.charged[unit] += allowance[unit];
    }
  }
  state.requests++;
  charge(plan.ingressAccounting.perRequest);
  const key = action + '-' + attempt;
  const saved = state.attempts[key];
  if (receiptOnly && !saved) return {absent: true, state};
  if (saved) {
    requireValue(saved.action === action && ['complete', 'reserved', 'uncertain'].includes(saved.status), 'Invalid saved attempt');
    if (saved.status !== 'complete') return {pending: true, state};
    requireValue(saved.receipt?.planHash === planHash && saved.receipt.action === action && saved.receipt.attempt === attempt, 'Invalid completion receipt');
    return {receipt: saved.receipt, state};
  }
  if (attempt !== 1 && !Object.hasOwn(state.attempts, action + '-' + (attempt - 1))) return {pending: true, state};
  if (state.active) {
    // Fixed action/preimage checks in the transition perform durable reconciliation.
    // A crashed worker cannot authorize a different policy from a partial write.
    const prior = state.attempts[state.active];
    requireValue(['reserved', 'uncertain'].includes(prior.status) && natural(prior.until) && maintenanceActions.includes(prior.action), 'Invalid reservation');
    if (now <= prior.until || (prior.action !== action && action !== 'fallback' && action !== 'revoke')) return {pending: true, state};
  }
  // A signed inspection records the original physical D1 size before the first mutation.
  if (state.databaseBaselineBytes === null && !['inspect', 'revoke'].includes(action)) return {pending: true, state};
  charge(attemptLimits(plan,action,attempt));
  state.attempts[key] = {action, status: 'reserved', until: deadline};
  state.active = key;
  return {state, key};
}

export async function maintenanceOperator(request, {plan: rawPlan, planHash, publicKey, expiresAt, target, db, makeStore, execute, validateTransition, clock = Date.now}) {
  let plan, expiry;
  try {
    requireValue(publicKey && db && typeof makeStore === 'function' && typeof execute === 'function', 'Unavailable');
    plan = await validateMaintenancePlan(rawPlan, planHash, target);
    if (validateTransition) requireValue(await validateTransition(plan) !== false, 'Invalid transition');
    expiry = Math.min(Number(expiresAt), plan.endsAt);
    requireValue(natural(expiry) && clock() >= plan.startsAt, 'Unavailable');
  } catch { return response({error: 'Unavailable'}, 404); }
  if (clock() >= expiry) {
    // A still-fresh envelope issued before expiry can prove which fence closed.
    // Missing configuration and unauthenticated probes keep the generic 404.
    try {
      const issued = Number(request.headers.get('x-bank-time'));
      requireValue(issued >= plan.startsAt && issued < expiry, 'Outside the original window');
      await authenticate(request, plan, planHash, publicKey, Number.MAX_SAFE_INTEGER, clock);
      const error = Number(expiresAt) < plan.endsAt ? 'Maintenance credential expired' : 'Maintenance window closed';
      return response({error, releaseId: plan.releaseId, planHash}, 403);
    } catch { return response({error: 'Unavailable'}, 404); }
  }
  let action, attempt, receiptOnly;
  try { ({action, attempt, receiptOnly} = await authenticate(request, plan, planHash, publicKey, expiry, clock)); }
  catch { return response({error: 'Invalid maintenance authentication or operation'}, 403); }

  const deadline = Math.min(expiry, clock() + 60000);
  const makeMeter = (limits, until, maxDatabaseBytes = plan.maxDatabaseBytes) => maintenanceMeter({limits, deadline: until, clock, maxDatabaseBytes, sqlBounds: plan.d1Statements});
  const journalMeter = makeMeter(plan.ingressAccounting.perRequest, expiry);
  const journal = makeStore(journalMeter.firestoreDispatch);
  const path = 'roundMaintenanceRuns/' + plan.releaseId;
  let claim, meter;
  try {
    claim = await journal.transaction(async tx => {
      const result = advance(await tx.get(path), planHash, action, attempt, clock(), deadline, plan, receiptOnly);
      if (result.state) tx.set(path, result.state);
      return result;
    });
    if (claim.forbidden) return response({error: 'Maintenance authority revoked'}, 403);
    if (claim.overBudget) return response({error: 'Reconcile the maintenance request and provider budgets'}, 409);
    if (claim.absent) return response({releaseId: plan.releaseId, action, attempt, receiptState: 'absent', journal: journalMeter.report()});
    if (claim.pending) return response({error: 'Reconcile the reserved operation', receiptState: 'pending'}, 409);
    if (claim.receipt) return response({receipt: claim.receipt, replayed: true, charged: claim.state.charged, journal: journalMeter.report()});

    const baseline = claim.state.databaseBaselineBytes;
    const allowedBytes = baseline === null ? plan.maxDatabaseBytes : baseline + Math.min(plan.maxAddedDatabaseBytes, plan.maxDatabaseBytes - baseline);
    meter = makeMeter(attemptLimits(plan,action,attempt), deadline, allowedBytes);
    const scopes = await execute({action, attempt, db: meter.database(db), store: makeStore(meter.firestoreDispatch), plan, authorityExpiresAt: expiry});
    const usage = meter.report();
    requireValue(!usage.halted && !usage.outstanding, 'Incomplete provider accounting');
    if (action === 'inspect') requireValue(natural(usage.firstDatabaseBytes) && usage.firstDatabaseBytes > 0, 'Missing inspection size');
    const databaseBaselineBytes = baseline ?? (action === 'inspect' ? usage.firstDatabaseBytes : null);
    const receipt = snapshot({releaseId: plan.releaseId, planHash, action, attempt, result: scopes, usage, databaseBaselineBytes, chargedAtReservation: claim.state.charged}, 2048);
    await journal.transaction(async tx => {
      const state = await tx.get(path);
      requireValue(state?.planHash === planHash, 'Wrong journal');
      const saved = state.attempts[claim.key];
      if (saved?.status === 'complete') {
        requireValue(canonical(saved.receipt) === canonical(receipt), 'Conflicting completion receipt');
        return;
      }
      requireValue(!state.revoked && state.active === claim.key && saved?.status === 'reserved', 'Operation superseded');
      requireValue(state.databaseBaselineBytes === baseline, 'Storage baseline changed');
      state.databaseBaselineBytes = databaseBaselineBytes;
      state.attempts[claim.key] = {action, status: 'complete', receipt};
      state.active = null;
      if (action === 'revoke') state.revoked = true;
      tx.set(path, state);
    });
    return response({receipt, replayed: false, charged: claim.state.charged, journal: journalMeter.report()});
  } catch {
    // Settlement itself may have committed. Never overwrite a completed receipt
    // and never return an unused reservation to the cumulative allowance.
    if (meter && claim?.key) {
      try {
        await journal.transaction(async tx => {
          const state = await tx.get(path);
          const reserved = state?.attempts?.[claim.key];
          if (state?.planHash !== planHash || state.active !== claim.key || reserved?.status !== 'reserved') return;
          const usage = meter.report();
          if (usage.exceededBound) state.budgetExceeded = true;
          state.attempts[claim.key] = {...reserved, status: 'uncertain', usage};
          tx.set(path, state);
        });
      } catch { /* The durable initial reservation still covers this attempt. */ }
    }
    return response({error: 'Reconcile the saved maintenance reservation and provider receipts', journal: journalMeter.report()}, 409);
  }
}
