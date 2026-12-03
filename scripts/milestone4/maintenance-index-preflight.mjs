// Run with the operator's existing gcloud session. The access token stays in memory.
import {execFileSync} from 'node:child_process';
import {openSync, closeSync, readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import firebase from '../../firebase-applet-config.json' with {type:'json'};
import {m4ReleaseBudget} from '../../lib/server/content-release-budget.mjs';
import {qualifyMaintenanceIndexes} from '../../lib/server/maintenance-indexes.mjs';
import {validateMaintenancePlan} from '../../lib/server/maintenance-operator.mjs';

const target = {siteProjectId:m4ReleaseBudget.projectId,firestoreProjectId:firebase.projectId,
  firestoreDatabaseId:firebase.firestoreDatabaseId,d1Binding:'DB'};
const check = (ok, message) => {if (!ok) throw Error(message);};
const openJournal = path => new DatabaseSync(pathToFileURL(resolve(path))+'?mode=rw');

export async function indexPreflight({command, plan, planHash, journalPath, token, transport, clock=Date.now}) {
  await validateMaintenancePlan(plan, planHash, target);
  const budget = plan.indexPreflight;
  check(budget?.maxRuns===2 && budget.requestsPerRun===4 && plan.previouslyCharged.documentReads >= 8, 'Unfunded index preflight');
  check(['init','run','report'].includes(command), 'Invalid preflight command');
  if (command==='init') closeSync(openSync(journalPath,'wx',0o600));
  const db=openJournal(journalPath);
  try {
    db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000');
    if (command==='init') {
      db.exec('BEGIN IMMEDIATE; CREATE TABLE scope(plan TEXT NOT NULL,release_id TEXT NOT NULL); CREATE TABLE runs(id INTEGER PRIMARY KEY, at_ms INTEGER NOT NULL, reserved INTEGER NOT NULL, dispatched INTEGER NOT NULL, status TEXT NOT NULL, receipt TEXT)');
      db.prepare('INSERT INTO scope VALUES(?,?)').run(planHash,plan.releaseId);
      db.exec('COMMIT');
      return {initialized:true,releaseId:plan.releaseId};
    }
    const scope=db.prepare('SELECT * FROM scope').get();
    check(scope?.plan===planHash && scope.release_id===plan.releaseId,'Different preflight journal');
    if (command==='report') return db.prepare('SELECT id,at_ms,reserved,dispatched,status,receipt FROM runs ORDER BY id').all();
    const now=clock();
    check(now>=plan.startsAt && now<plan.endsAt,'Preflight outside authorized window');
    db.exec('BEGIN IMMEDIATE');
    const count=db.prepare('SELECT COUNT(*) AS total FROM runs').get().total;
    check(count<budget.maxRuns,'Preflight reservation exhausted');
    const prior=db.prepare("SELECT receipt FROM runs WHERE status='qualified' ORDER BY id DESC LIMIT 1").get();
    const run=Number(db.prepare("INSERT INTO runs(at_ms,reserved,dispatched,status) VALUES(?,?,0,'reserved')").run(now,budget.requestsPerRun).lastInsertRowid);
    db.exec('COMMIT');
    let sendCount=0;
    const beforeRequest = usage => {
      check(clock()<plan.endsAt && sendCount<budget.requestsPerRun && usage.documentReads===1 && !usage.writeAttempts && !usage.transactionStarts,'Preflight dispatch limit');
      const updated=db.prepare('UPDATE runs SET dispatched=dispatched+1 WHERE id=? AND dispatched=? AND dispatched<reserved').run(run,sendCount);
      check(updated.changes===1,'Missing preflight reservation');sendCount++;
    };
    try {
      const verify=qualifyMaintenanceIndexes({projectId:target.firestoreProjectId,databaseId:target.firestoreDatabaseId,token,beforeRequest,transport});
      const indexes=await verify(now,prior ? JSON.parse(prior.receipt).indexes : undefined);
      const receipt={releaseId:plan.releaseId,planHash,project:target.firestoreProjectId,database:target.firestoreDatabaseId,
        qualifiedAt:new Date(now).toISOString(),indexes,dispatched:sendCount,reserved:budget.requestsPerRun};
      db.prepare("UPDATE runs SET status='qualified', receipt=? WHERE id=?").run(JSON.stringify(receipt),run);
      return receipt;
    } catch (error) {
      const reason = /^(?:(?:PLANNER|INDEX_ADMIN)_HTTP_[1-5][0-9]{2}|(?:PINNED_INDEX_CHANGED|INVALID_INDEX_LIST|MISSING_READY_INDEX|UNQUALIFIED_PLANNER)_(?:roundIntents|questionSets))$/.test(error.code) ? error.code : 'PREFLIGHT_UNAVAILABLE';
      db.prepare("UPDATE runs SET status='unqualified', receipt=? WHERE id=?").run(JSON.stringify({reason}),run);
      throw Error('Preflight did not qualify both named indexes. Inspect the durable request counts.');
    }
  } finally {db.close();}
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command,configPath]=process.argv.slice(2);
    const config=JSON.parse(readFileSync(configPath,'utf8'));
    const plan=JSON.parse(readFileSync(config.planPath,'utf8'));
    let access;
    const token=async()=>access??=execFileSync('gcloud',['auth','print-access-token','--quiet'],{
      encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:15000,maxBuffer:32768
    }).trim();
    const result=await indexPreflight({...config,command,plan,token});
    console.log(JSON.stringify(result));
  } catch {
    console.error('Index preflight could not complete. Check the named target, existing gcloud session and local preflight journal.');
    process.exitCode=1;
  }
}
