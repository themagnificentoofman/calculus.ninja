import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {sqliteD1} from '../scripts/bank/sqlite-d1.mjs';
import {applyRoundControl,inspectRoundControl} from '../scripts/milestone4/round-control.mjs';
import {maintenanceClockSQL,maintenanceTransition} from '../lib/server/maintenance-transition.mjs';
import {validateRetirement} from '../lib/server/maintenance-retirement.mjs';
import {pausedPreparationControl} from '../lib/server/maintenance-intake.mjs';
import {emptyUsage,maintenanceMeter} from '../lib/server/maintenance-meter.mjs';
import {createHash} from 'node:crypto';

const hash = digit => digit.repeat(64);
const bridge = {releaseId:hash('1'), predecessorPolicyHash:hash('2'),registryHash:hash('3'),controlVersion:2};
const policy = {digest:hash('4'),registryHash:bridge.registryHash};
const catalog = {projectId:'fixture-project',bundleId:hash('5'),release:'fixture-release',freeResponse:{firstImport:true},
  batches:[{}],pages:[{}],tableHashes:[{}],cells:[{}],catalogWriter:{policyHash:bridge.predecessorPolicyHash,incarnation:hash('6')}};
const indexPair={roundIntents:'intent-expiry-index',questionSets:'set-expiry-index'};
const plan = {endsAt:Date.now()+24*60*60_000,siteProjectId:catalog.projectId,releaseId:bridge.releaseId,
  transition:{controlVersion:2,epoch:2,incarnation:catalog.catalogWriter.incarnation,registryHash:bridge.registryHash,
    predecessorPolicyHash:bridge.predecessorPolicyHash,successorPolicyHash:policy.digest,evidenceHash:hash('7'),
    bundleId:catalog.bundleId,finalSequence:4,catalogRelease:catalog.release}};
const event = name => 'roundMaintenanceEvents/'+bridge.releaseId+'-'+name;

async function fixture(t, members = []) {
  const sql = new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  const migrations = new URL('../drizzle/',import.meta.url);
  for (const name of readdirSync(migrations).filter(s=>s.endsWith('.sql')).sort()) {
    if(name.startsWith('0010')) {
      sql.prepare("INSERT INTO cbank_config(key,value) VALUES('active_release',?)").run(catalog.release);
      if (members.length) {
        sql.prepare("INSERT INTO cbank_releases VALUES(?,'{}',?,'published')").run(catalog.release,members.length);
        sql.prepare("INSERT INTO cbank_shared VALUES(1,zeroblob(32),'{}')").run();
        sql.prepare("INSERT INTO cbank_pools VALUES(1,?,'series','easy','*','series-family',?)").run(catalog.release,members.length);
        for (const [index,member] of members.entries()) {
          const ref=index+1;
          sql.prepare("INSERT INTO cbank_problems VALUES(?,?,?,unhex(?),zeroblob(32),1,X'01')").run(ref,member.id,member.revision,member.contentHash);
          sql.prepare("INSERT INTO cbank_publication VALUES(?,'approved',NULL)").run(ref);
          sql.prepare('INSERT INTO cbank_slots VALUES(1,?,?)').run(member.slot,ref);
        }
      }
    }
    sql.exec(readFileSync(new URL(name,migrations),'utf8'));
  }
  sql.prepare('INSERT INTO cbank_delta_ledger(bundle_id,measured_reads,measured_writes,database_bytes,next_sequence,verified,activated,updated_at) VALUES(?,0,0,0,4,1,1,?)')
    .run(catalog.bundleId,new Date().toISOString());
  const metrics={statements:0,rows:0};
  const db=sqliteD1(sql,metrics), docs=new Map(), usage=emptyUsage(), probes=[];
  let loseAfter=null, failBefore=null, tail=Promise.resolve(), meter,indexes={...indexPair};
  const dispatch=(documentReads,writeAttempts,transactionStarts)=>{
    meter?.firestoreDispatch({documentReads,writeAttempts,transactionStarts});
    usage.documentReads+=documentReads;usage.writeAttempts+=writeAttempts;usage.transactionStarts+=transactionStarts;
  };
  const snapshot=key=>structuredClone(docs.get(key)??null);
  const get=async key=>{dispatch(1,0,0);return snapshot(key);};
  const store={get,qualifyIndexes:async(time,expected)=>{
    assert(Number.isSafeInteger(time));
    dispatch(4,0,0); // Two provider index lookups and two explained plans in this fixture.
    if(!indexes) throw Error('Unavailable index');
    return {...indexes};
  },transaction(fn){
    const op=tail.then(async()=>{
      dispatch(0,0,1);
      const writes=new Map();
      const value=await fn({get:async key=>{assert.equal(writes.size,0);return get(key);},set:(key,value)=>writes.set(key,structuredClone(value))});
      if(failBefore && writes.has(failBefore)){failBefore=null;throw Error('Delivery failed before commit');}
      dispatch(0,writes.size,0);
      for(const [key,data] of writes) docs.set(key,data);
      if(loseAfter && writes.has(loseAfter)){loseAfter=null;throw Error('Acknowledgement lost after commit');}
      return value;
    });
    tail=op.catch(()=>{});return op;
  },find:async(collection,filters,limit)=>{
    assert.equal(limit,1);dispatch(1,0,0);
    probes.push({collection,filters:structuredClone(filters)});
    return [...docs].filter(([key,value])=>key.startsWith(collection+'/') && filters.every(([field,op,target])=>
      op==='EQUAL'?value[field]===target:op==='GREATER_THAN' && typeof value[field]===typeof target && value[field]>target))
      .slice(0,limit).map(([id,data])=>({id,data}));
  }};
  const authority={incarnation:catalog.catalogWriter.incarnation,policyHash:bridge.predecessorPolicyHash};
  const off=await applyRoundControl(store,db,{action:'install-disabled',expected:{firestore:null,catalog:null},...authority});
  const on=await applyRoundControl(store,db,{action:'enable',expected:off,...authority},()=>true);
  const execute=maintenanceTransition({catalog,policy,bridge});
  const run=(action,overrides={})=>execute({action,db,store,plan,...overrides});
  const sqlClock=ms=>{
    // Keep the production SQL and integer conversion; advance only this isolated SQLite clock.
    sql.function('unixepoch',{varargs:true},()=>ms/1000);
    assert.equal(sql.prepare(maintenanceClockSQL).get().nowMs,ms);
  };
  const control=()=>sql.prepare('SELECT control_version AS version,enabled,hex(policy_hash) AS policy FROM round_authorization_control').get();
  return {run,db,sql,docs,probes,snapshot,metrics,usage,sqlClock,control,on,store,indexes:value=>{indexes=value;},meterFirestore:value=>{meter=value;},
    inspect:()=>inspectRoundControl(store,db),lose:key=>loseAfter=key,fail:key=>failBefore=key};
}

test('pause and trusted clock survive lost acknowledgements, concurrent retries and an early disable',async t=>{
  const f=await fixture(t),baseline=f.control(),start=Date.now();
  f.lose(event('paused'));
  await assert.rejects(f.run('pause'),/lost after commit/);
  const paused=f.snapshot(event('paused'));
  assert.deepEqual(f.snapshot('roundCreation/control'),pausedPreparationControl(bridge));
  const writes=f.usage.writeAttempts;
  assert.deepEqual(await Promise.all([f.run('pause'),f.run('pause')]),[{intake:'paused'},{intake:'paused'}]);
  assert.equal(f.usage.writeAttempts,writes);
  f.lose(event('clock'));await assert.rejects(f.run('start-drain'),/lost after commit/);
  const first=f.snapshot(event('clock'));
  assert(first.startedAt>=start-5 && first.startedAt<=Date.now()+5);
  f.sqlClock(first.startedAt+5000);
  const clock=await f.run('start-drain');
  assert.deepEqual(clock,{startedAt:first.startedAt,minimumEnd:first.startedAt+30*60_000});
  f.sqlClock(clock.minimumEnd-1);
  await assert.rejects(f.run('disable'));
  assert.deepEqual(f.probes,[]);
  assert.deepEqual(f.control(),baseline);
  assert.deepEqual(f.snapshot(event('paused')),paused);
  assert.equal(f.snapshot(event('drained')),null);
});

test('bounded drain probes distinguish live intent and timestamped question-set expiries at the boundary',async t=>{
  const f=await fixture(t);await f.run('pause');
  const {minimumEnd}=await f.run('start-drain');
  f.sqlClock(minimumEnd);
  const original=f.control();
  f.docs.set('roundIntents/old',{state:'PREPARED',expiresAt:minimumEnd+1});
  await assert.rejects(f.run('disable'));
  f.docs.set('roundIntents/old',{state:'PREPARED',expiresAt:minimumEnd});
  f.docs.set('questionSets/old',{expiresAt:new Date(minimumEnd+1)});
  await assert.rejects(f.run('disable'));
  assert.equal(f.snapshot(event('drained')),null);assert.deepEqual(f.control(),original);
  f.docs.set('questionSets/old',{expiresAt:new Date(minimumEnd)});
  f.docs.set('roundIntents/past',{state:'CANCELLED',expiresAt:minimumEnd+15_000});
  const off=await f.run('disable');assert.deepEqual(off.firestore,{version:3,enabled:false});
  assert.deepEqual(f.probes.at(-2).filters,[['state','EQUAL','PREPARED'],['expiresAt','GREATER_THAN',minimumEnd]]);
  assert.deepEqual(f.probes.at(-1).filters,[['expiresAt','GREATER_THAN',new Date(minimumEnd)]]);
  const writeCount=f.usage.writeAttempts,probeCount=f.probes.length;
  assert.deepEqual(await f.run('disable'),off);
  assert.equal(f.usage.writeAttempts,writeCount);assert.equal(f.probes.length,probeCount);
  assert.equal(f.snapshot('roundIntents/old').expiresAt,minimumEnd);
});

test('a completed drain can resume after each lost receipt and cannot reopen after fallback',async t=>{
  const f=await fixture(t);await f.run('pause');
  const clock=await f.run('start-drain');f.sqlClock(clock.minimumEnd+100);
  for(const [action,version] of [['disable',3],['replace',4],['enable',5],['fallback',6]]){
    f.lose('roundCreationChanges/v'+version);
    await assert.rejects(f.run(action),/lost after commit/);
    const receipt=f.snapshot('roundCreationChanges/v'+version);
    const resumed=await f.run(action);
    assert.equal(resumed.catalog.version,version);
    assert.deepEqual(f.snapshot('roundCreationChanges/v'+version),receipt);
    assert.deepEqual(await f.run(action),resumed);
  }
  await assert.rejects(f.run('enable'));
  assert.deepEqual((await f.inspect()).firestore,{version:6,enabled:false});
});

test('a partial successor enable can be permanently closed without an initial successful Firestore enable',async t=>{
  const f=await fixture(t);await f.run('pause');
  const clock=await f.run('start-drain');f.sqlClock(clock.minimumEnd+100);
  await f.run('disable');await f.run('replace');
  f.fail('roundCreationChanges/v5');
  await assert.rejects(f.run('enable'),/before commit/);
  assert.deepEqual(f.snapshot('roundCreation/control'),{version:4,enabled:false});
  assert.equal(f.control().enabled,1);
  const closed=await f.run('fallback');
  assert.deepEqual(closed.firestore,{version:6,enabled:false});
  assert.equal(f.snapshot('roundCreationChanges/v5'),null);
  assert.deepEqual(await f.run('fallback'),closed);
  await assert.rejects(f.run('enable'));
});

test('ledger, stored predecessor, receipt and transition evidence changes fail before opening',async t=>{
  const f=await fixture(t);
  for (const [field,bad,original] of [['halted','unreconciled',null],['pending_id','one',null],['verified',0,1],['activated',0,1],['next_sequence',3,4]]){
    const set=f.sql.prepare('UPDATE cbank_delta_ledger SET '+field+'=?');
    set.run(bad);await assert.rejects(f.run('pause'));set.run(original);
  }
  for (const [field,bad] of [['bundleId',hash('a')],['registryHash',hash('b')],['successorPolicyHash',hash('c')],['incarnation',hash('d')]]){
    await assert.rejects(f.run('pause',{plan:{...plan,transition:{...plan.transition,[field]:bad}}}));
  }
  const old=f.snapshot('roundCreationChanges/v2');f.docs.delete('roundCreationChanges/v2');
  await assert.rejects(f.run('pause'));assert.deepEqual(f.snapshot('roundCreation/control'),f.on.firestore);
  f.docs.set('roundCreationChanges/v2',old);await f.run('pause');
  await assert.rejects(f.run('start-drain',{plan:{...plan,transition:{...plan.transition,evidenceHash:hash('f')}}}));
  f.docs.set('roundCreation/control',{...pausedPreparationControl(bridge),extra:true});
  await assert.rejects(f.run('start-drain'));assert.equal(f.snapshot(event('clock')),null);
});

test('the actual pause and drain operations stay within a cumulative fixture reservation including duplicate retries',async t=>{
  const f=await fixture(t);
  const statements=new Map(),price={};
  // The first dry run records the exact SQL required. Rehearsal metadata below
  // counts SQLite results and changed rows. Provider billing requires D1 measurements.
  const adapter=(scope,recording)=>({prepare(query){
    const id=createHash('sha256').update(query).digest('hex');
    const sqlStatement=(args=[])=>({bind:(...values)=>sqlStatement(values),all:async()=>{
      const before=scope.sql.prepare('SELECT total_changes() AS n').get().n;
      const result=await scope.db.prepare(query).bind(...args).all();
      const written=scope.sql.prepare('SELECT total_changes() AS n').get().n-before;
      if(recording){
        const prior=statements.get(id)??{rowsRead:0,rowsWritten:0};
        statements.set(id,{rowsRead:Math.max(prior.rowsRead,result.results.length),rowsWritten:Math.max(prior.rowsWritten,written)});
      }
      return {...result,meta:{rows_read:result.results.length,rows_written:written,size_after:scope.sql.prepare('SELECT page_size * page_count AS n FROM pragma_page_size,pragma_page_count').get().n}};
    }});
    return sqlStatement();
  }});
  async function cycle(scope,db) {
    const run=action=>scope.run(action,{db});
    await run('inspect');await run('pause');await run('pause');
    const clock=await run('start-drain');await run('start-drain');
    scope.sqlClock(clock.minimumEnd+100);
    for(const action of ['disable','replace','enable','fallback']) {await run(action);await run(action);}
  }
  await cycle(f,adapter(f,true));
  for(const [id,bound] of statements) price[id]=bound;
  const second=await fixture(t),start={...second.usage};
  const meter=maintenanceMeter({limits:Object.fromEntries(Object.keys(emptyUsage()).map(k=>[k,2000])),
    sqlBounds:price,maxDatabaseBytes:20_000_000,deadline:Date.now()+60_000});
  second.meterFirestore(meter);
  await cycle(second,meter.database(adapter(second,false)));
  const report=meter.report();
  assert.deepEqual(report.attempted,report.measured);
  assert.equal(report.outstanding,0); assert.equal(report.halted,false);
  assert(report.peakDatabaseBytes>0);
  assert(report.measured.rowsRead>0);assert.equal(report.measured.rowsWritten,4);
  for(const field of ['documentReads','writeAttempts','transactionStarts']){
    assert.equal(report.measured[field],second.usage[field]-start[field]);
    assert(report.measured[field]>0);
  }
  const exhausted=await fixture(t);
  const closed=maintenanceMeter({limits:{...emptyUsage(),rowsRead:100,documentReads:100,transactionStarts:10,writeAttempts:1},
    sqlBounds:price,maxDatabaseBytes:20_000_000,deadline:Date.now()+60_000});
  exhausted.meterFirestore(closed);
  await assert.rejects(exhausted.run('pause',{db:closed.database(adapter(exhausted,false))}),/reservation exhausted/);
  assert.equal(closed.report().halted,true);
  assert.deepEqual(exhausted.snapshot('roundCreation/control'),exhausted.on.firestore);
  assert.equal(exhausted.snapshot(event('paused')),null);
});

test('both drain indexes must qualify before pausing and remain pinned through the final existence probes',async t=>{
  const f=await fixture(t);
  f.indexes(null);
  await assert.rejects(f.run('pause'),/Unavailable index/);
  const now=f.sql.prepare(maintenanceClockSQL).get().nowMs;
  f.sqlClock(now);
  f.indexes(indexPair);
  await assert.rejects(f.run('pause',{plan:{...plan,endsAt:now+30*60_000}}));
  assert.deepEqual(f.snapshot('roundCreation/control'),f.on.firestore);
  await f.run('pause');
  assert.deepEqual(f.snapshot(event('paused')).indexes,indexPair);
  const clock=await f.run('start-drain');f.sqlClock(clock.minimumEnd);
  for(const changed of [{...indexPair,questionSets:'new-index'},null]){
    f.indexes(changed);
    await assert.rejects(f.run('disable'));
    assert.equal(f.snapshot(event('drained')),null);
    assert.equal(f.probes.length,0);
    assert.deepEqual(f.snapshot('roundCreation/control'),pausedPreparationControl(bridge));
  }
  f.indexes(indexPair);
  assert.equal((await f.run('disable')).catalog.enabled,false);
});


test('retirement binds exact source slots, survives a lost acknowledgement and stays in force through fallback', async t => {
  const members = [1,2,3].map(n=>({id:'cn_'+String(n).padStart(20,'0'),revision:1,
    contentHash:hash(String(n)),poolId:1,slot:n-1}));
  const f=await fixture(t,members);
  const retirement={reviewHash:hash('a'),members:members.slice(0,2)};
  const bound={...plan,steps:{replace:{limits:{rowsWritten:6},reconciliationLimits:emptyUsage()}},transition:{...plan.transition,retirement}};
  const run=(action,overrides={})=>f.run(action,{plan:bound,...overrides});
  await run('pause');
  const clock=await run('start-drain');
  f.sqlClock(clock.minimumEnd+1);
  await run('disable');
  const states=()=>f.sql.prepare('SELECT state FROM cbank_publication ORDER BY problem_ref').all().map(r=>r.state);
  const payloads=()=>f.sql.prepare('SELECT hex(payload_gzip) AS p,hex(content_hash) AS h FROM cbank_problems ORDER BY problem_ref').all();
  const originals=payloads();
  const bad={...retirement,members:[members[0],{...members[1],contentHash:hash('c')}]};
  await assert.rejects(run('replace',{plan:{...bound,transition:{...bound.transition,retirement:bad}}}));
  assert.deepEqual(states(),['approved','approved','approved']);
  await assert.rejects(run('enable'));
  await assert.rejects(run('replace',{attempt:2}));
  assert.deepEqual(states(),['approved','approved','approved']);
  const saved=f.db.batch;
  let calls=0;
  const batch=async handles=>{
    calls++;
    f.sql.exec('BEGIN');
    try { const results=await saved(handles);f.sql.exec('COMMIT');return results; }
    catch(error){f.sql.exec('ROLLBACK');throw error;}
  };
  const lost={...f.db,batch:async h=>{await batch(h);throw Error('lost batch response');}};
  await assert.rejects(run('replace',{db:lost}),/lost batch response/);
  const held=await run('replace',{attempt:2});
  assert.deepEqual(held,await run('replace',{attempt:2}));
  assert.equal(calls,1);
  assert.equal(held.catalog.epoch,plan.transition.epoch+3);
  assert.deepEqual(states(),['retired','retired','approved']);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM round_catalog_mutations').get().n,1);
  await assert.rejects(run('enable',{plan:{...bound,transition:{...bound.transition,retirement:{...retirement,reviewHash:hash('b')}}}}));
  assert.equal((await run('enable')).catalog.epoch,plan.transition.epoch+4);
  assert.equal((await run('fallback')).catalog.epoch,plan.transition.epoch+5);
  assert.deepEqual(states(),['retired','retired','approved']);
  assert.deepEqual(payloads(),originals);
  await assert.rejects(run('enable'));
});

test('D1 reserves all batch statements before dispatch and keeps the reservation when a response is incomplete',async()=>{
  const key=s=>createHash('sha256').update(s).digest('hex');
  const sqlBounds={[key('read')]:{rowsRead:1,rowsWritten:0},[key('write')]:{rowsRead:1,rowsWritten:1}};
  let captured=0;
  const result=(reads,writes)=>({success:true,meta:{rows_read:reads,rows_written:writes,size_after:100}});
  const binding={prepare(s){return {all:async()=>result(1,Number(s==='write'))};},
    async batch(){captured++;return [result(1,1)];}};
  const meter=maintenanceMeter({limits:{...emptyUsage(),rowsRead:8,rowsWritten:2},sqlBounds,maxDatabaseBytes:110,deadline:Date.now()+10000});
  const db=meter.database(binding);
  await assert.rejects(db.batch([db.prepare('write')]),/Inspect D1/);
  await db.prepare('read').all();
  await assert.rejects(db.batch([db.prepare('write'),db.prepare('unpriced')]),/Unpriced/);
  assert.equal(captured,0);
  await assert.rejects(db.batch([db.prepare('write'),db.prepare('write')]),/Missing D1/);
  const r=meter.report();assert.equal(captured,1);assert.equal(r.attempted.rowsWritten,2);
  assert.equal(r.measured.rowsWritten,0);assert.equal(r.outstanding,1);assert(r.halted);
  await assert.rejects(db.prepare('read').all(),/closed/);
});


test('the signed retirement inventory bounds exact identities and refuses duplicate members',()=>{
  const members=Array.from({length:33},(_,i)=>({id:'cn_'+String(i).padStart(20,'0'),revision:1,
    contentHash:createHash('sha256').update(String(i)).digest('hex'),poolId:1,slot:i}));
  assert.doesNotThrow(()=>validateRetirement({reviewHash:hash('a'),members:members.slice(0,26)},30));
  for (const bad of [members,members.slice(0,27),[],[members[0],members[0]],[{...members[0],poolId:0}]]) {
    assert.throws(()=>validateRetirement({reviewHash:hash('a'),members:bad},30));
  }
});
