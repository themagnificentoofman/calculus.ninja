// An emergency retirement changes publication only. Every target includes an
// immutable revision and the exact source slot verified in the private plan.
import {canonical} from '../bank/compact-codec.mjs';
import {digest} from './bank-pilot.mjs';
import {boundedJsonSnapshot} from './bounded-json-snapshot.mjs';

const encoder = new TextEncoder();
const sha = value => digest(encoder.encode(canonical(value)));
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
function check(value) {
  if (!value) throw Error('Publication retirement evidence changed');
}
export function validateRetirement(input, writeLimit) {
  // The signed plan validates its complete JSON envelope at this same limit.
  // A successful first replace writes every publication, two writer gates,
  // one permanent mutation receipt and one separate policy control.
  const retirement = boundedJsonSnapshot(input,{maxBytes:32000});
  check(retirement && hex(retirement.reviewHash) && Array.isArray(retirement.members) &&
    retirement.members.length > 0 && positive(writeLimit) && retirement.members.length <= writeLimit - 4);
  const ids = new Set();
  for (const member of retirement.members) {
    check(/^cn_[0-9a-f]{20}$/.test(member.id) && positive(member.revision) && hex(member.contentHash) &&
      positive(member.poolId) && Number.isSafeInteger(member.slot) && member.slot >= 0 && !ids.has(member.id));
    ids.add(member.id);
  }
}

// The outer JSON scan is limited by validateRetirement. Every disk lookup
// starts at an exact pool slot or a primary key, including payload identity.
const members = `SELECT b.problem_ref FROM json_each(?) j
 CROSS JOIN cbank_slots s ON s.pool_id=json_extract(j.value,'$.poolId') AND s.slot=json_extract(j.value,'$.slot')
 CROSS JOIN cbank_pools p ON p.pool_id=s.pool_id AND p.release_id=? AND p.tag='*'
 CROSS JOIN cbank_releases r ON r.release_id=p.release_id AND r.state='published'
 CROSS JOIN cbank_config c ON c.key='active_release' AND c.value=r.release_id
 CROSS JOIN cbank_problems b ON b.problem_ref=s.problem_ref
  AND b.problem_id=json_extract(j.value,'$.id') AND b.revision=json_extract(j.value,'$.revision')
  AND b.content_hash=unhex(json_extract(j.value,'$.contentHash'))
 CROSS JOIN cbank_publication u ON u.problem_ref=b.problem_ref`;
const approved = members + " WHERE u.state='approved' AND u.retirement_reason IS NULL";
const retired = members + " WHERE u.state='retired' AND u.retirement_reason=?";
const control = 'id=1 AND incarnation=unhex(?) AND policy_hash=unhex(?) AND control_version=? AND epoch=? AND enabled=0 AND writing=0 AND writer_id IS NULL AND gc_active=0';
const receipt = 'SELECT lower(hex(mutation_hash)) AS hash,lower(hex(incarnation)) AS incarnation,before_epoch AS beforeEpoch,after_epoch AS afterEpoch FROM round_catalog_mutations WHERE mutation_id=unhex(?)';
const assertSql = condition => 'INSERT INTO round_authorization_assert SELECT 0 WHERE NOT (' + condition + ')';

export async function publicationRetirement(plan, catalog) {
  const t = plan.transition;
  validateRetirement(t.retirement,plan.steps?.replace?.limits?.rowsWritten);
  const identity = {protocol:'maintenance-publication-retirement-v1',releaseId:plan.releaseId,release:t.catalogRelease,
    incarnation:t.incarnation,policyHash:t.successorPolicyHash,controlVersion:catalog.version,epoch:catalog.epoch};
  const id = await sha(identity), hash = await sha({identity,retirement:t.retirement});
  const expected = {hash,incarnation:t.incarnation,beforeEpoch:catalog.epoch,afterEpoch:catalog.epoch+1};
  const reason = 'Withheld from fresh selection after content review ' + t.retirement.reviewHash;
  const targets = [JSON.stringify(t.retirement.members),t.catalogRelease], count = t.retirement.members.length;
  const gate = [t.incarnation,t.successorPolicyHash,catalog.version,catalog.epoch];
  const after = [...gate.slice(0,-1),catalog.epoch+1];
  async function recorded(db) {
    const result = await db.prepare(receipt).bind(id).all();
    if (!result.results.length) return false;
    check(result.results.length === 1 && canonical(result.results[0]) === canonical(expected));
    const rows = await db.prepare('SELECT COUNT(*) AS n FROM (' + retired + ')').bind(...targets,reason).all();
    check(rows.results[0]?.n === count);
    return true;
  }
  return {
    recorded,
    async apply(db) {
      if (await recorded(db)) return;
      // The same primary D1 transaction takes the closed writer envelope,
      // verifies every target, records the receipt and advances the epoch.
      const writer = 'id=1 AND writing=1 AND writer_id=unhex(?) AND enabled=0 AND gc_active=0';
      await db.batch([
        db.prepare(assertSql('EXISTS(SELECT 1 FROM round_authorization_control WHERE '+control+') AND (SELECT COUNT(*) FROM ('+approved+'))=?')).bind(...gate,...targets,count),
        db.prepare('UPDATE round_authorization_control SET writing=1,writer_id=unhex(?) WHERE '+control).bind(id,...gate),
        db.prepare("UPDATE cbank_publication SET state='retired',retirement_reason=? WHERE problem_ref IN ("+approved+')').bind(reason,...targets),
        db.prepare('INSERT INTO round_catalog_mutations(mutation_id,mutation_hash,incarnation,before_epoch,after_epoch) VALUES(unhex(?),unhex(?),unhex(?),?,?)').bind(id,hash,t.incarnation,catalog.epoch,catalog.epoch+1),
        db.prepare('UPDATE round_authorization_control SET writing=0,writer_id=NULL,epoch=epoch+1 WHERE '+writer).bind(id),
        db.prepare(assertSql('EXISTS(SELECT 1 FROM round_authorization_control WHERE '+control+') AND (SELECT COUNT(*) FROM ('+retired+'))=?')).bind(...after,...targets,reason,count)
      ]);
      check(await recorded(db));
    }
  };
}
