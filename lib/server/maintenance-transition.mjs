// The signed caller chooses a step. Every preimage, receipt and destination
// comes from the exact catalog and policy compiled into this Worker.
import {publicationRetirement,validateRetirement} from './maintenance-retirement.mjs';
import {canonical} from '../bank/compact-codec.mjs';
import {RESERVATION_LIFETIMES} from '../bank/issuance-reservations.mjs';
import {applyRoundControl, inspectRoundControl, replaceDisabledRoundPolicy} from '../../scripts/milestone4/round-control.mjs';
import {historicalActivationControl, matchesPreparationPause, pausedPreparationControl, validPreparationBridge} from './maintenance-intake.mjs';

export const maintenanceLedgerSQL = "SELECT l.verified,l.activated,l.next_sequence,l.halted,l.pending_id,c.value AS release FROM cbank_delta_ledger l JOIN cbank_config c ON c.key='active_release' WHERE l.bundle_id=?";
export const maintenanceClockSQL = "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS nowMs";
const gatePath = 'roundCreation/control';
const equal = (left, right) => canonical(left) === canonical(right);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function requireState(condition) {
  if (!condition) throw Error('Maintenance evidence or control precondition changed');
}

function stateAt(t, offset) {
  const enabled = offset === 0 || offset === 3;
  const firestore = {version: t.controlVersion + offset, enabled};
  return {firestore, catalog: {...firestore, epoch: t.epoch + offset + (t.retirement && offset >= 3 ? 1 : 0), incarnation: t.incarnation,
    policyHash: offset < 2 ? t.predecessorPolicyHash : t.successorPolicyHash}};
}
function gatePlan(action, expected) {
  return {action, expected, incarnation: expected.catalog.incarnation, policyHash: expected.catalog.policyHash};
}

function logicalStore(store, bridge) {
  const read = source => async path => {
    const raw = await source.get(path);
    return path === gatePath ? historicalActivationControl(raw, bridge) : raw;
  };
  return {get: read(store), transaction: callback => store.transaction(tx =>
    callback({get: read(tx), set: (path, value) => tx.set(path, value)}))};
}

export function validateMaintenanceTransition(plan, {policy, catalog, bridge}) {
  const t = plan.transition;
  requireState(validPreparationBridge(bridge) && bridge.releaseId === plan.releaseId &&
    t.controlVersion === bridge.controlVersion && t.predecessorPolicyHash === bridge.predecessorPolicyHash &&
    t.registryHash === bridge.registryHash && t.registryHash === policy.registryHash &&
    t.successorPolicyHash === policy.digest && hash(policy.digest) && t.predecessorPolicyHash !== policy.digest &&
    hash(t.evidenceHash) && hash(t.bundleId) && hash(t.incarnation) &&
    catalog.projectId === plan.siteProjectId && catalog.bundleId === t.bundleId &&
    catalog.catalogWriter?.policyHash === t.predecessorPolicyHash && catalog.catalogWriter.incarnation === t.incarnation &&
    catalog.freeResponse?.firstImport === true && catalog.release === t.catalogRelease &&
    t.finalSequence === catalog.batches.length + catalog.pages.length + catalog.tableHashes.length + catalog.cells.length &&
    Number.isSafeInteger(t.epoch + 5) && t.epoch > 1 && Number.isSafeInteger(t.controlVersion + 4) && t.controlVersion > 1);
  if (t.retirement !== undefined) validateRetirement(t.retirement,plan.steps?.replace?.limits?.rowsWritten);
  return t;
}
export function maintenanceTransition({policy, catalog, bridge}) {
  return async ({action, attempt = 1, db, store, plan, authorityExpiresAt = plan.endsAt}) => {
    const t = validateMaintenanceTransition(plan, {policy, catalog, bridge});
    const old = stateAt(t, 0), off = stateAt(t, 1), replaced = stateAt(t, 2), enabled = stateAt(t, 3);
    const retirement = t.retirement && await publicationRetirement(plan, replaced.catalog);
    const held = retirement ? {...replaced,catalog:{...replaced.catalog,epoch:replaced.catalog.epoch+1}} : replaced;
    const prior = stateAt(t, -1);
    const mapped = logicalStore(store, bridge);
    const event = name => 'roundMaintenanceEvents/' + plan.releaseId + '-' + name;
    const marker = pausedPreparationControl(bridge);
    const stamp = {releaseId: plan.releaseId, evidenceHash: t.evidenceHash};
    const oldReceipt = 'roundCreationChanges/v' + t.controlVersion;
    const expectedEnable = gatePlan('enable', prior);
    async function settled() {
      const {results} = await db.prepare(maintenanceLedgerSQL).bind(t.bundleId).all();
      const row = results[0];
      return results.length === 1 && row.verified === 1 && row.activated === 1 && row.halted === null &&
        row.pending_id === null && row.release === t.catalogRelease && row.next_sequence === t.finalSequence;
    }
    async function nowMs() {
      const {results} = await db.prepare(maintenanceClockSQL).all();
      const time = results[0]?.nowMs;
      requireState(results.length === 1 && Number.isSafeInteger(time) && time > 0);
      return time;
    }
    function pausedReceipt(receipt) {
      const ids = receipt?.indexes;
      requireState(ids && ['roundIntents','questionSets'].every(key => typeof ids[key] === 'string' &&
        /^[A-Za-z0-9_-]{1,150}$/.test(ids[key])) && Object.keys(ids).length === 2 &&
        equal(receipt, {...stamp, indexes: ids}));
      return ids;
    }
    async function pauseProof(tx) {
      const [raw, receipt] = await Promise.all([tx.get(gatePath), tx.get(event('paused'))]);
      requireState(matchesPreparationPause(raw, bridge));
      return pausedReceipt(receipt);
    }
    async function drainProof() {
      const clock = await store.get(event('clock'));
      requireState(clock && equal(clock, {...stamp, startedAt: clock.startedAt}) && Number.isSafeInteger(clock.startedAt) && clock.startedAt > 0);
      return {...stamp, startedAt: clock.startedAt, minimumEnd: clock.startedAt + RESERVATION_LIFETIMES.prepared};
    }
    async function qualifiedDrain() {
      const proof = await drainProof();
      return equal(await store.get(event('drained')), proof) && await settled();
    }
    if (action === 'revoke') return {authority: 'revoked'};
    if (action === 'inspect') {
      const raw = await store.get(gatePath);
      const {catalog: control} = await inspectRoundControl(mapped, db);
      return {control, firestoreVersion: raw?.version ?? null, enabled: raw?.enabled ?? null,
        paused: matchesPreparationPause(raw, bridge), settled: await settled(), indexes: await store.qualifyIndexes(await nowMs())};
    }
    if (action === 'pause') {
      requireState(await settled() && equal(await inspectRoundControl(mapped, db), old));
      const savedPause = await store.get(event('paused'));
      const priorIndexes = savedPause === null ? undefined : pausedReceipt(savedPause);
      const time = await nowMs();
      if (savedPause === null) requireState(time + RESERVATION_LIFETIMES.prepared < Math.min(authorityExpiresAt, plan.endsAt));
      const indexes = await store.qualifyIndexes(time, priorIndexes);
      const pause = {...stamp, indexes};
      pausedReceipt(pause);
      if (priorIndexes) requireState(equal(priorIndexes, indexes));
      await store.transaction(async tx => {
        const [raw, receipt, enable] = await Promise.all([tx.get(gatePath), tx.get(event('paused')), tx.get(oldReceipt)]);
        requireState(equal(enable, expectedEnable));
        if (receipt !== null) {
          requireState(matchesPreparationPause(raw, bridge) && equal(receipt, pause));
          return;
        }
        requireState(equal(raw, old.firestore));
        tx.set(gatePath, marker);
        tx.set(event('paused'), pause);
      });
      return {intake: 'paused'};
    }
    if (action === 'start-drain') {
      // Sample the authoritative clock after observing the committed fence.
      await pauseProof(store);
      const time = await nowMs();
      const startedAt = await store.transaction(async tx => {
        await pauseProof(tx);
        const saved = await tx.get(event('clock'));
        if (saved !== null) {
          requireState(equal(saved, {...stamp, startedAt: saved.startedAt}) && Number.isSafeInteger(saved.startedAt) &&
            saved.startedAt > 0 && saved.startedAt <= time);
          return saved.startedAt;
        }
        tx.set(event('clock'), {...stamp, startedAt: time});
        return time;
      });
      return {startedAt, minimumEnd: startedAt + RESERVATION_LIFETIMES.prepared};
    }
    if (action === 'disable') {
      const proof = await drainProof();
      const existing = await store.get(event('drained'));
      if (existing === null) {
        const pinned = await pauseProof(store);
        const time = await nowMs();
        requireState(time >= proof.minimumEnd && equal(await store.qualifyIndexes(time, pinned), pinned));
        const pending = await store.find('roundIntents', [['state','EQUAL','PREPARED'],['expiresAt','GREATER_THAN',time]], 1);
        const sets = await store.find('questionSets', [['expiresAt','GREATER_THAN',new Date(time)]], 1);
        requireState(pending.length === 0 && sets.length === 0);
        await store.transaction(async tx => {
          await pauseProof(tx);
          const saved = await tx.get(event('drained'));
          requireState(saved === null || equal(saved, proof));
          if (saved === null) tx.set(event('drained'), proof);
        });
      } else requireState(equal(existing, proof));
      const raw = await store.get(gatePath);
      const current = await inspectRoundControl(mapped, db);
      requireState((matchesPreparationPause(raw, bridge) || equal(raw, off.firestore)) &&
        (equal(current.catalog, old.catalog) || equal(current.catalog, off.catalog)) && await settled());
      return applyRoundControl(mapped, db, gatePlan('disable', old));
    }
    if (action === 'replace') {
      const replacement = {action:'replace-disabled-policy', expected: off, policyHash:t.successorPolicyHash, evidenceHash:t.evidenceHash};
      if (retirement && await retirement.recorded(db)) {
        requireState(equal(await inspectRoundControl(store,db),held) &&
          equal(await store.get('roundCreationChanges/v' + held.firestore.version),replacement) && await qualifiedDrain());
        return held;
      }
      // A second attempt may check the permanent committed receipt after a lost
      // response. An uncertain prior full reservation remains charged.
      requireState(!(attempt === 2 && plan.steps?.replace?.reconciliationLimits));
      const result = await replaceDisabledRoundPolicy(store, db, replacement, async (checked, target) =>
        equal(checked, replacement) && equal(target, replaced.catalog) &&
        equal(await store.get('roundCreationChanges/v' + off.firestore.version), gatePlan('disable', old)) && await qualifiedDrain());
      if (!retirement) return result;
      await retirement.apply(db);
      return held;
    }
    if (action === 'enable') {
      const replacement = {action:'replace-disabled-policy', expected:off, policyHash:t.successorPolicyHash, evidenceHash:t.evidenceHash};
      return applyRoundControl(store, db, gatePlan('enable', held), async target =>
        equal(target, enabled.catalog) && (!retirement || await retirement.recorded(db)) && equal(await store.get('roundCreationChanges/v' + replaced.firestore.version), replacement) &&
        await qualifiedDrain());
    }
    requireState(action === 'fallback');
    // An interrupted enable can leave D1 one version ahead of Firestore.
    // Preserve that exact preimage in the permanent disable receipt for retries.
    const current = await inspectRoundControl(store, db);
    const target = stateAt(t, 4);
    const receipt = await store.get('roundCreationChanges/v' + target.firestore.version);
    const full = gatePlan('disable', enabled);
    const partial = gatePlan('disable', {firestore:replaced.firestore, catalog:enabled.catalog});
    const from = receipt ?? (equal(current.firestore, replaced.firestore) ? partial : full);
    requireState((equal(from, partial) || equal(from, full)) &&
      (equal(current.catalog, enabled.catalog) || equal(current.catalog, target.catalog)));
    return applyRoundControl(store, db, from);
  };
}
