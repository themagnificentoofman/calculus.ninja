// Run from the one authorized operator machine. Keep the journal and key private.
// A committed send reservation survives a crash between dispatch and acknowledgement.
import {DatabaseSync} from 'node:sqlite';
import {openSync, closeSync, readFileSync} from 'node:fs';
import {createHash, createPrivateKey, createPublicKey, sign} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {canonical} from '../../lib/bank/compact-codec.mjs';
import {maintenanceMessage, maintenanceRoute, validateMaintenancePlan} from '../../lib/server/maintenance-operator.mjs';
import {boundedBody} from '../../lib/server/bank-pilot.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const origin = 'https://calculus.ninja';
const allowedModes = ['execute', 'recover', 'probe-invalid', 'probe-stale', 'probe-revoked', 'probe-expired', 'probe-closed'];
const ensure = (condition, message) => { if (!condition) throw Error(message); };

function openJournal(path) {
  // Open an existing database without granting SQLite permission to create a replacement.
  const db = new DatabaseSync(pathToFileURL(resolve(path)) + '?mode=rw');
  db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000');
  return db;
}

export function initializeMaintenanceClient({journalPath, plan, planHash, privateKey}) {
  ensure(hash(canonical(plan)) === planHash, 'Maintenance plan mismatch');
  const keyId = hash(createPublicKey(privateKey).export({type:'spki',format:'der'}));
  closeSync(openSync(journalPath,'wx',0o600));
  const db = openJournal(journalPath);
  try {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE scope (id INTEGER PRIMARY KEY CHECK(id=1), plan_hash TEXT NOT NULL, release_id TEXT NOT NULL, key_id TEXT NOT NULL);
      CREATE TABLE sends (id INTEGER PRIMARY KEY, action TEXT NOT NULL, attempt INTEGER NOT NULL, mode TEXT NOT NULL,
        signed_at INTEGER NOT NULL, state TEXT NOT NULL, status INTEGER, response_json TEXT, disposition TEXT, reconciled_by INTEGER);`);
    db.prepare('INSERT INTO scope VALUES(1,?,?,?)').run(planHash,plan.releaseId,keyId);
    db.exec('COMMIT');
  } finally {db.close();}
}

function reserve(db, options, keyId) {
  const {action, attempt, mode, plan, planHash, clock} = options;
  db.exec('BEGIN IMMEDIATE');
  try {
    const scope = db.prepare('SELECT * FROM scope WHERE id=1').get();
    ensure(scope?.plan_hash===planHash && scope.release_id===plan.releaseId && scope.key_id===keyId, 'Different journal, plan or signing key');
    const last = db.prepare("SELECT *, coalesce(disposition,state) AS effective FROM sends WHERE action=? AND attempt=? AND mode='execute' ORDER BY id DESC LIMIT 1").get(action,attempt);
    const unresolved = db.prepare("SELECT *, coalesce(disposition,state) AS effective FROM sends WHERE mode='execute' AND coalesce(disposition,state) IN ('dispatching','unknown','pending') ORDER BY id DESC LIMIT 1").get();
    let signedAt = clock();
    if (mode==='execute') {
      if (last?.effective==='complete') {
        const source=last.reconciled_by ? db.prepare('SELECT response_json FROM sends WHERE id=?').get(last.reconciled_by) : last;
        db.exec('COMMIT');
        return {cached:JSON.parse(source.response_json)};
      }
      ensure(!db.prepare("SELECT id FROM sends WHERE action='revoke' AND mode='execute' AND coalesce(disposition,state)='complete' LIMIT 1").get(), 'Maintenance authority has been revoked');
      if (unresolved) ensure(unresolved.effective==='pending' &&
        ((unresolved.action===action && unresolved.attempt+1===attempt) || action==='fallback' || action==='revoke'),
        'Recover the previous signed attempt before dispatch');
      if (last) ensure(last.effective==='absent', 'The previous attempt needs its own receipt reconciliation');
      if (attempt>1) {
        const previous = db.prepare("SELECT coalesce(disposition,state) AS state FROM sends WHERE action=? AND attempt=? AND mode='execute' ORDER BY id DESC LIMIT 1").get(action,attempt-1);
        ensure(previous?.state==='pending' || previous?.state==='complete','Previous attempt has no reconciled provider disposition');
      }
    } else if (mode==='recover') {
      ensure(last,'No submitted attempt to recover');
    } else if (mode==='probe-revoked') {
      const revoked = db.prepare("SELECT id FROM sends WHERE action='revoke' AND mode='execute' AND coalesce(disposition,state)='complete' ORDER BY id DESC LIMIT 1").get();
      ensure(revoked && last?.effective==='complete' && last.id<revoked.id && Math.abs(signedAt-last.signed_at)<60000,
        'Revocation probe needs the preceding successful, still-fresh signed operation');
      signedAt=last.signed_at;
    } else if (mode==='probe-expired' || mode==='probe-closed') {
      const expiry=mode==='probe-expired' ? options.expiresAt : plan.endsAt;
      ensure(Number.isSafeInteger(expiry) && (mode!=='probe-expired' || expiry<plan.endsAt) &&
        (mode!=='probe-closed' || options.expiresAt>=plan.endsAt) && last?.effective==='complete' &&
        last.signed_at<expiry && signedAt>=expiry && signedAt-last.signed_at<60000,
        'Expiry probe needs a still-fresh original envelope and verified expiry');
      signedAt=last.signed_at;
    } else {
      const prior = db.prepare("SELECT id FROM sends WHERE mode='execute' AND coalesce(disposition,state)='complete' LIMIT 1").get();
      ensure(prior, 'Authentication probes require an earlier verified request with the installed key');
      if (mode==='probe-stale') signedAt -= 120000;
    }
    const {n} = db.prepare('SELECT COUNT(*) AS n FROM sends').get();
    ensure(n<plan.ingressAccounting.maxRequests,'All network sends in this maintenance window have been reserved');
    const result=db.prepare("INSERT INTO sends(action,attempt,mode,signed_at,state) VALUES(?,?,?,?,'dispatching')").run(action,attempt,mode,signedAt);
    db.exec('COMMIT');
    return {id:Number(result.lastInsertRowid), signedAt, originId:last?.id, previousPending:unresolved?.effective==='pending'?unresolved.id:null};
  } catch(error) {db.exec('ROLLBACK');throw error;}
}

function observed(body, status, options) {
  const {action, attempt, plan, planHash, mode} = options;
  if (mode.startsWith('probe-')) {
    const errors={'probe-invalid':'Invalid maintenance authentication or operation','probe-stale':'Invalid maintenance authentication or operation',
      'probe-revoked':'Maintenance authority revoked','probe-expired':'Maintenance credential expired','probe-closed':'Maintenance window closed'};
    const expected=mode==='probe-expired' || mode==='probe-closed'
      ? {error:errors[mode],releaseId:plan.releaseId,planHash} : {error:errors[mode]};
    ensure(status===403 && canonical(body)===canonical(expected),'Missing mechanism-specific denial');
    return 'denied';
  }
  if (body?.receipt?.releaseId===plan.releaseId && body.receipt.action===action && body.receipt.attempt===attempt &&
      body.receipt.planHash===planHash && status===200) return 'complete';
  if (mode==='recover' && body?.receiptState==='absent' && body.releaseId===plan.releaseId &&
      body.action===action && body.attempt===attempt && status===200) return 'absent';
  if (body?.receiptState==='pending' && status===409) return 'pending';
  if (status===403 && (canonical(body)===canonical({error:'Invalid maintenance authentication or operation'}) ||
    canonical(body)===canonical({error:'Maintenance authority revoked'}))) return 'denied';
  return 'unknown';
}

export async function sendMaintenanceRequest({journalPath,plan,planHash,target,privateKey,action,attempt,mode='execute',expiresAt,clock=Date.now},send=fetch) {
  const checked = await validateMaintenancePlan(plan,planHash,target);
  ensure(Object.hasOwn(checked.steps,action) && Number.isSafeInteger(attempt) && attempt>0 && attempt<=checked.steps[action].maxAttempts &&
    allowedModes.includes(mode), 'Unplanned maintenance send');
  ensure(clock()>=checked.startsAt && (clock()<checked.endsAt || mode==='probe-closed'),'Outside the maintenance window');
  const options={plan:checked,planHash,action,attempt,mode,clock,expiresAt};
  const keyId=hash(createPublicKey(privateKey).export({type:'spki',format:'der'}));
  const db=openJournal(journalPath);
  try {
    const reservation=reserve(db,options,keyId);
    if (reservation.cached) return reservation.cached;
    const body=JSON.stringify({action,attempt}), bodyHash=hash(body), time=String(reservation.signedAt);
    const message=maintenanceMessage(plan.releaseId,planHash,time,bodyHash,mode==='recover');
    const signature=sign(null,Buffer.from(message),privateKey);
    if (mode==='probe-invalid') signature[0]^=1;
    const headers={'content-type':'application/json','x-bank-time':time,'x-bank-body-sha256':bodyHash,
      'x-bank-signature':signature.toString('base64'),...(mode==='recover'?{'x-maintenance-recovery':'receipt'}:{})};
    let result, receivedStatus=null;
    try {
      const response=await send(origin+maintenanceRoute,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(30000)});
      receivedStatus=response.status;
      const bytes=await boundedBody(response,8192);
      const reply=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes));
      const state=observed(reply,response.status,options);
      // Store only the authenticated endpoint's scoped receipt and numerical usage.
      result={releaseId:plan.releaseId,action,attempt,mode,state,status:response.status,
        ...(state==='complete'?{receipt:reply.receipt}:{}),...(reply.journal?{journal:reply.journal}:{})};
    } catch {
      result={releaseId:plan.releaseId,action,attempt,mode,state:'unknown',status:receivedStatus};
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE sends SET state=?,status=?,response_json=? WHERE id=?').run(result.state,result.status,JSON.stringify(result),reservation.id);
      if (mode==='recover' && ['absent','complete','pending'].includes(result.state)) {
        db.prepare("UPDATE sends SET disposition=?,reconciled_by=? WHERE id=? AND coalesce(disposition,state)<>'complete'").run(result.state,reservation.id,reservation.originId);
      }
      if (mode==='execute' && result.state==='complete' && reservation.previousPending) {
        db.prepare("UPDATE sends SET disposition='superseded',reconciled_by=? WHERE id=? AND coalesce(disposition,state)='pending'").run(reservation.id,reservation.previousPending);
      }
      db.exec('COMMIT');
    } catch (error) {db.exec('ROLLBACK');throw error;}
    return result;
  } finally {db.close();}
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command,configPath,action,number,mode] = process.argv.slice(2);
    ensure(['init','send'].includes(command) && configPath,'Usage: maintenance-client.mjs init CONFIG or send CONFIG ACTION ATTEMPT [MODE]');
    const config=JSON.parse(readFileSync(configPath,'utf8'));
    const plan=JSON.parse(readFileSync(config.planPath,'utf8'));
    const options={...config,plan,privateKey:createPrivateKey(readFileSync(config.privateKeyPath))};
    if (command==='init') {
      await validateMaintenancePlan(plan,config.planHash,config.target);
      initializeMaintenanceClient(options);
      console.log('Initialized the single-signer maintenance journal.');
    } else {
      const result=await sendMaintenanceRequest({...options,action,attempt:Number(number),mode});
      console.log(JSON.stringify(result));
      if (!['absent','complete','denied'].includes(result.state)) process.exitCode=1;
    }
  } catch (error) {
    // Provider responses and credential file contents never enter the terminal.
    console.error(error.code==='EEXIST'?'Maintenance journal already exists.':'Maintenance client could not verify or complete this request. Inspect the local journal.');
    process.exitCode=1;
  }
}
