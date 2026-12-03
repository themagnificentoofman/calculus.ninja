import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, createHash, sign} from 'node:crypto';
import {canonical} from '../lib/bank/compact-codec.mjs';
import {firestoreStore} from '../lib/server/firestore-admin.ts';
import {emptyUsage, maintenanceMeter} from '../lib/server/maintenance-meter.mjs';
import {
  maintenanceActions, maintenanceMessage, maintenanceOperator, maintenanceRoute, validateMaintenancePlan
} from '../lib/server/maintenance-operator.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const {publicKey, privateKey} = generateKeyPairSync('ed25519');
const encodedKey = publicKey.export({type:'spki', format:'der'}).toString('base64');
const sql = 'SELECT epoch FROM round_authorization_control WHERE id=1';
const target = {siteProjectId:'fixture-site', firestoreProjectId:'fixture-firestore', firestoreDatabaseId:'fixture-db', d1Binding:'DB'};
const funded = () => Object.fromEntries(Object.keys(emptyUsage()).map(key => [key, 10000]));

function fixture() {
  let now = Date.now();
  const limits = {rowsRead: 5, rowsWritten: 3, documentReads: 5, writeAttempts: 3, transactionStarts: 3};
  const plan = {format:'round-maintenance-v1', releaseId:'f'.repeat(64), ...target, startsAt:now-5000, endsAt:now+3600000,
    maxDatabaseBytes: 1000000, maxAddedDatabaseBytes: 1024, cumulativeLimit:funded(), previouslyCharged:emptyUsage(), transition:{source:'fixture'},
    ingressAccounting:{maxRequests:32, perRequest:{...emptyUsage(), documentReads:24, writeAttempts:18, transactionStarts:18}},
    steps:Object.fromEntries(maintenanceActions.map(action => [action,{maxAttempts:2, limits}])),
    d1Statements:{[hash(sql)]:{rowsRead:2, rowsWritten:0}}};
  const docs = new Map();
  let queue = Promise.resolve(), calls = 0, dispatches = 0, loseResult = false;
  function makeStore(onRequest) {
    const record = fields => {dispatches++; onRequest({documentReads:0,writeAttempts:0,transactionStarts:0,...fields});};
    return {
      async get(path) {record({documentReads:1}); return structuredClone(docs.get(path) ?? null);},
      transaction(fn) {
        const pending = queue.then(async () => {
          record({transactionStarts:1});
          const writes = new Map();
          const result = await fn({get:async path => {record({documentReads:1}); return structuredClone(docs.get(path) ?? null);},
            set:(path,value) => writes.set(path,structuredClone(value))});
          record({writeAttempts:writes.size});
          for (const [path, value] of writes) docs.set(path, value);
          return result;
        });
        queue = pending.catch(() => {});
        return pending;
      }
    };
  }
  const env = {plan, planHash:hash(canonical(plan)), target, publicKey:encodedKey, expiresAt:now+3600000,
    makeStore, clock:() => now, db:{prepare:()=>({all:async()=>({success:true,results:[{epoch:1}],meta:{rows_read:1,rows_written:0,size_after:4096}})})},
    async execute({db,store,action}) {
      calls++;
      await db.prepare(sql).all();
      await store.transaction(async tx => {
        const receipt = await tx.get('verifiedChanges/' + action);
        if (!receipt) tx.set('verifiedChanges/' + action,{done:true});
      });
      if (loseResult) {loseResult = false; throw Error('domain acknowledgement lost');}
      return {phase:action,scope:'fixture'};
    }};
  function signed(action, attempt = 1, change = {}) {
    const payload = JSON.stringify({action, attempt});
    const time = String(change.time ?? now);
    const bodyHash = hash(change.signedBody ?? payload);
    const signature = sign(null, Buffer.from(maintenanceMessage(plan.releaseId, change.planHash ?? env.planHash, time, bodyHash)), privateKey).toString('base64');
    return new Request('https://fixture.invalid' + (change.path ?? maintenanceRoute), {method:'POST',
      headers:{'x-bank-time':time, 'x-bank-body-sha256':bodyHash, 'x-bank-signature':signature, ...change.headers}, body:change.body ?? payload});
  }
  return {env,docs,signed,calls:()=>calls,dispatches:()=>dispatches,advance:ms=>{now+=ms;},lose:()=>{loseResult=true;},
    run:(action,attempt,change)=>maintenanceOperator(signed(action,attempt,change),env)};
}

test('unavailable, stale, cross-release, oversized, and unexpected requests never reach a provider', async () => {
  const f = fixture();
  for (const extras of [{validateTransition:()=>false},{validateTransition:()=>{throw Error('registry changed');}},{publicKey:''},{expiresAt:1},{target:{...target,firestoreDatabaseId:'other'}},{planHash:'x'}]) {
    assert.equal((await maintenanceOperator(f.signed('inspect'), {...f.env,...extras})).status,404);
  }
  for (const request of [
    f.signed('inspect',1,{time:Date.now()-120000}),f.signed('inspect',1,{planHash:'0'.repeat(64)}),
    f.signed('inspect',1,{headers:{Origin:'https://elsewhere.invalid'}}),f.signed('inspect',1,{path:maintenanceRoute+'?action=enable'}),
    f.signed('inspect',1,{body:'{"action":"enable","attempt":1}'}),f.signed('arbitrary'),f.signed('inspect',3),
    f.signed('inspect',1,{body:'a'.repeat(1024), signedBody:'a'.repeat(1024)})]) {
    assert.equal((await maintenanceOperator(request,f.env)).status,403);
  }
  assert.equal(f.dispatches(),0);
});
test('all permitted steps and ingress accounting must fit the permanent cumulative ceiling', async () => {
  const f = fixture();
  const p = structuredClone(f.env.plan);
  p.previouslyCharged.rowsRead = p.cumulativeLimit.rowsRead - 1;
  await assert.rejects(validateMaintenancePlan(p,hash(canonical(p)),target), /cumulative reservation/);
  p.previouslyCharged.rowsRead = 0;
  p.ingressAccounting.maxRequests = 1;
  await assert.rejects(validateMaintenancePlan(p,hash(canonical(p)),target), /ingress reservation/);
});
test('concurrent duplicate actions spend one domain slot and completed responses recover exact signed work', async () => {
  const f = fixture();
  const results = await Promise.all([f.run('inspect'), f.run('inspect')]);
  assert(results.some(r => r.status === 200));
  assert.equal(f.calls(),1);
  const repeated = await (await f.run('inspect')).json();
  assert(repeated.replayed);
  assert.equal(repeated.receipt.usage.measured.rowsRead,1);
  assert.equal(repeated.receipt.usage.measured.writeAttempts,1);
  assert.deepEqual(f.docs.get('verifiedChanges/inspect'),{done:true});
  assert.equal((await f.run('pause',2)).status,409);
  assert.equal(f.calls(),1);
});
test('ambiguous acknowledgement preserves the reservation and exact domain receipt before the next permitted attempt', async () => {
  const f = fixture();
  assert.equal((await f.run('inspect')).status,200);
  f.lose();
  assert.equal((await f.run('replace')).status,409);
  assert(f.docs.get('verifiedChanges/replace'));
  const journal = f.docs.get('roundMaintenanceRuns/'+f.env.plan.releaseId);
  assert.equal(journal.attempts['replace-1'].status,'uncertain');
  assert.equal(journal.attempts['replace-1'].usage.measured.writeAttempts,1);
  assert.equal((await f.run('replace',2)).status,409);
  assert.equal(f.calls(),2);
  f.advance(60001);
  assert.equal((await f.run('enable')).status,409);
  const result = await f.run('replace',2);
  assert.equal(result.status,200);
  assert.equal((await result.json()).receipt.usage.measured.writeAttempts,0);
  assert.equal(f.calls(),3);
});
test('terminal revocation denies still-valid signatures from a fresh handler before any more domain work', async () => {
  const f=fixture();
  const previouslySigned=f.signed('enable');
  assert.equal((await f.run('revoke')).status,200);
  for (const request of [previouslySigned,f.signed('inspect'),f.signed('revoke')]) {
    assert.equal((await maintenanceOperator(request,{...f.env})).status,403);
  }
  assert.equal(f.calls(),1);
});

test('unknown, concurrent, unmetered and over-reservation SQL stops at its real dispatch boundary',async()=>{
  const limits = {...emptyUsage(), rowsRead:2, rowsWritten:1};
  const options={limits, deadline:Date.now()+60000, sqlBounds:{[hash(sql)]:{rowsRead:2,rowsWritten:0}}, maxDatabaseBytes:8192};
  let calls=0, resolve;
  let meter=maintenanceMeter(options);
  const db=meter.database({prepare:()=>({all:()=>{calls++; return new Promise(done=>{resolve=done;});}})});
  await assert.rejects(db.prepare('different SQL').all(), /Unpriced/);
  assert.equal(calls,0);
  const pending=db.prepare(sql).all();
  while (!resolve) await new Promise(done=>setTimeout(done,1));
  await assert.rejects(db.prepare(sql).all(),/reservation/);
  assert.equal(calls,1);
  resolve({success:true,meta:{rows_read:1,rows_written:0,size_after:4096},results:[]});
  await pending;
  assert(meter.report().halted);
  for (const meta of [undefined,{rows_read:3,rows_written:0,size_after:4096},{rows_read:1,rows_written:0,size_after:16384}]) {
    meter=maintenanceMeter(options);
    const limited=meter.database({prepare:()=>({all:async()=>({success:true,meta,results:[]})})});
    await assert.rejects(limited.prepare(sql).all());
    assert.equal(meter.report().outstanding,1);
    assert(meter.report().halted);
    await assert.rejects(limited.prepare(sql).all(), /closed/);
  }
});

test('Enterprise transport counts internal retries and refuses further commits before dispatch', async () => {
  const previous=globalThis.fetch;
  let begins=0,commits=0;
  globalThis.fetch=async (url) => {
    assert(url.startsWith('http://maintenance.invalid/v1/projects/demo-fixture/databases/(default)/documents'));
    if (url.endsWith(':beginTransaction')) return Response.json({transaction:String(++begins)});
    if (url.endsWith(':batchGet')) return Response.json([{missing:'fixture'}]);
    if (url.endsWith(':commit')) {
      commits++;
      return Response.json({}, {status:commits===1?409:200});
    }
    assert(url.endsWith(':rollback')); return Response.json({});
  };
  try {
    const meter=maintenanceMeter({limits:{...emptyUsage(),documentReads:2,writeAttempts:1,transactionStarts:2},
      deadline:Date.now()+60000,sqlBounds:{},maxDatabaseBytes:0});
    const store=firestoreStore('demo-fixture','(default)',async()=> 'fixture','http://maintenance.invalid',meter.firestoreDispatch);
    await assert.rejects(store.transaction(async tx=>{await tx.get('controls/one');tx.set('controls/one',{version:1});}), /reservation/);
    assert.equal(commits,1);assert.equal(begins,2);
    assert.deepEqual(meter.report().measured,{...emptyUsage(),documentReads:2,writeAttempts:1,transactionStarts:2});
    await assert.rejects(store.find('users',[],1),/Unpriced maintenance query/);
  } finally {globalThis.fetch=previous;}
});

test('Enterprise maintenance drain verifies numeric and timestamp expiry with a one-boolean projection', {
  skip:process.env.M4_CONTROL_LOCAL_SERVICES!=='1'
}, async()=>{
  const host=process.env.FIRESTORE_EMULATOR_HOST;
  assert.match(host,/^127\.0\.0\.1:\d+$/);
  const args=['demo-calculus-rendering','(default)',async()=> 'owner','http://'+host];
  const seed=firestoreStore(...args);
  const now=Date.now();
  const meter=maintenanceMeter({limits:{...emptyUsage(),documentReads:6},deadline:now+60000,sqlBounds:{},maxDatabaseBytes:0});
  // Emulator accepts forced-index names without implementing planner/catalog verification.
  // This test qualifies only transport and finite predicate semantics.
  const direct=firestoreStore(...args,meter.firestoreDispatch);
  await assert.rejects(direct.find('questionSets',[['expiresAt','GREATER_THAN',new Date(now)]],1),/index qualification/);
  const store=firestoreStore(...args,meter.firestoreDispatch,{roundIntents:'local_intents',questionSets:'local_sets'});
  await seed.transaction(async tx=>{
    tx.set('roundIntents/operatorDrainFixture',{state:'PREPARED',expiresAt:now+1000,privateFixture:'omit'});
    tx.set('questionSets/operatorDrainFixture',{expiresAt:new Date(now+1000),privateFixture:'omit'});
  });
  const intents=t=>store.find('roundIntents',[['state','EQUAL','PREPARED'],['expiresAt','GREATER_THAN',t]],1);
  const sets=t=>store.find('questionSets',[['expiresAt','GREATER_THAN',new Date(t)]],1);
  for (const lookup of [intents,sets]) {
    assert.deepEqual(await lookup(now),[{id:'',data:{present:true}}]);
    assert.deepEqual(await lookup(now+1000),[]);
  }
  assert.equal(meter.report().measured.documentReads,4);
});

test('the shared journal counts saved-receipt requests and locks domain work after a measured budget overrun', async()=>{
  const f=fixture();
  f.env.db={prepare:()=>({all:async()=>({success:true,results:[],meta:{rows_read:9,rows_written:0,size_after:4096}})})};
  assert.equal((await f.run('inspect')).status,409);
  const path='roundMaintenanceRuns/'+f.env.plan.releaseId;
  const journal=f.docs.get(path);
  assert(journal.budgetExceeded);
  assert.equal(journal.attempts['inspect-1'].usage.measured.rowsRead,9);
  assert.equal(journal.attempts['inspect-1'].usage.attempted.rowsRead,9);
  f.advance(60001);
  assert.equal((await f.run('inspect',2)).status,409);
  assert.equal(f.calls(),1);
  const g=fixture();
  g.env.plan.ingressAccounting.maxRequests=16;
  g.env.planHash=hash(canonical(g.env.plan));
  for(let i=0;i<16;i++) assert.equal((await g.run('inspect')).status,200);
  assert.equal((await g.run('pause')).status,409);
  assert.equal(g.calls(),1);
  assert.equal(g.docs.get('roundMaintenanceRuns/'+g.env.plan.releaseId).requests,16);
});

test('operator client reserves every network send on disk, reconciles missing and lost receipts and probes the original revoked signature', async t=>{
  const {initializeMaintenanceClient,sendMaintenanceRequest}=await import('../scripts/milestone4/maintenance-client.mjs');
  const {mkdtempSync,rmSync,readFileSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {DatabaseSync}=await import('node:sqlite');
  const directory=mkdtempSync(join(tmpdir(),'maintenance-journal-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const journalPath=join(directory,'sends.sqlite');
  const f=fixture();
  const options={journalPath,plan:f.env.plan,planHash:f.env.planHash,target,privateKey,clock:f.env.clock};
  initializeMaintenanceClient(options);
  assert.throws(()=>initializeMaintenanceClient(options),/exist/i);
  let network=0,dropBefore=false,dropAfter=false,original,revoked;
  const send=async(url,init)=>{
    network++;
    assert.equal(url,'https://calculus.ninja'+maintenanceRoute);
    assert.equal(init.redirect,'error');
    const db=new DatabaseSync(journalPath,{readOnly:true});
    try {assert.equal(db.prepare('SELECT count(*) n FROM sends').get().n,network);}
    finally{db.close();}
    if(dropBefore){dropBefore=false;throw Error('connection failed');}
    const header=init.headers['x-bank-signature'];
    if (init.body==='{"action":"pause","attempt":1}' && !init.headers['x-maintenance-recovery']) {
      if (!original) original=header;else revoked=header;
    }
    const result=await maintenanceOperator(new Request(url,init),f.env);
    if(dropAfter){dropAfter=false;throw Error('lost response');}
    return result;
  };
  const run=(action,mode='execute',attempt=1)=>sendMaintenanceRequest({...options,action,attempt,mode},send);
  dropBefore=true;
  assert.equal((await run('inspect')).state,'unknown');
  await assert.rejects(run('pause'),/Recover/);
  const lookup=await run('inspect','recover');
  assert.equal(lookup.state,'absent');assert.equal(f.calls(),0);
  assert.equal((await run('inspect')).state,'complete');assert.equal(f.calls(),1);
  dropAfter=true;
  assert.equal((await run('pause')).state,'unknown');assert.equal(f.calls(),2);
  await assert.rejects(run('pause'),/Recover/);
  assert.equal((await run('pause','recover')).state,'complete');
  const count=network;
  assert.equal((await run('pause')).state,'complete');assert.equal(network,count);
  assert.equal((await run('revoke')).state,'complete');
  assert.equal((await run('pause','probe-revoked')).state,'denied');
  assert.equal(revoked,original);
  assert.equal((await run('pause','probe-invalid')).state,'denied');
  assert.equal((await run('pause','probe-stale')).state,'denied');
  await assert.rejects(run('enable'),/revoked/);
  assert(!readFileSync(journalPath).includes(Buffer.from(original)));
  while(network<options.plan.ingressAccounting.maxRequests) await run('pause','probe-revoked');
  await assert.rejects(run('pause','probe-revoked'),/All network sends/);
  await assert.rejects(sendMaintenanceRequest({...options,journalPath:join(directory,'missing'),action:'inspect',attempt:1},send));
  assert.equal(network,options.plan.ingressAccounting.maxRequests);
});

test('revoked, stale, invalid, credential-expired and window-closed evidence require the exact mechanism and a working destination', async t=>{
  const {initializeMaintenanceClient,sendMaintenanceRequest}=await import('../scripts/milestone4/maintenance-client.mjs');
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  for (const mode of ['probe-expired','probe-closed']) {
    const f=fixture();
    const end=f.env.clock()+20000;
    if(mode==='probe-expired') f.env.expiresAt=end;
    else f.env.plan.endsAt=end;
    f.env.planHash=hash(canonical(f.env.plan));
    const directory=mkdtempSync(join(tmpdir(),'maintenance-expiry-'));
    t.after(()=>rmSync(directory,{recursive:true,force:true}));
    const options={journalPath:join(directory,'sends.sqlite'),plan:f.env.plan,planHash:f.env.planHash,target,
      privateKey,clock:f.env.clock,expiresAt:f.env.expiresAt,action:'inspect',attempt:1};
    initializeMaintenanceClient(options);
    const send=(url,init)=>maintenanceOperator(new Request(url,init),f.env);
    const first=await sendMaintenanceRequest(options,send); assert.equal(first.state,'complete');
    for(const [probe,body,status] of [
      ['probe-stale',{error:'Unavailable'},404],['probe-invalid',{error:'Maintenance authority revoked'},403],
      ['probe-stale',{error:'Invalid maintenance authentication or operation',unexpected:1},403]]) {
      assert.equal((await sendMaintenanceRequest({...options,mode:probe},async()=>Response.json(body,{status}))).state,'unknown');
    }
    await sendMaintenanceRequest({...options,action:'revoke'},send);
    for(const body of [{error:'Unavailable'},{error:'Invalid maintenance authentication or operation'}]) {
      assert.equal((await sendMaintenanceRequest({...options,mode:'probe-revoked'},async()=>Response.json(body,{status:body.error==='Unavailable'?404:403}))).state,'unknown');
    }
    const reads=f.dispatches();
    f.advance(20001);
    assert.equal((await sendMaintenanceRequest({...options,mode},send)).state,'denied');
    assert.equal((await sendMaintenanceRequest({...options,mode},async()=>Response.json({error:'Unavailable'},{status:404}))).state,'unknown');
    assert.equal(f.dispatches(),reads);
  }
});

test('empty and malformed Enterprise progress cannot certify an empty prepare drain', async()=>{
  const original=globalThis.fetch;
  const store=firestoreStore('demo-fixture','(default)',async()=> 'fixture','http://maintenance.invalid',()=>{},
    {roundIntents:'local_intents',questionSets:'local_sets'});
  const find=()=>store.find('questionSets',[['expiresAt','GREATER_THAN',new Date(1000)]],1);
  try {
    for(const bad of [[],[{}],[{results:[]}],[{error:'transport failed'}],[{executionTime:'yesterday'}],
      [{results:[{fields:{present:{booleanValue:true},extra:{integerValue:'2'}}}]}]]) {
      globalThis.fetch=async()=>Response.json(bad);
      await assert.rejects(find());
    }
    globalThis.fetch=async()=>Response.json([{executionTime:new Date(1000).toISOString()}]);
    assert.deepEqual(await find(),[]);
  } finally {globalThis.fetch=original;}
});

test('D1 growth uses the original durable inspection after restart and denies writes when a read finds drift', async()=>{
  const f=fixture(), path='roundMaintenanceRuns/'+f.env.plan.releaseId;
  assert.equal((await f.run('pause')).status,409);
  assert.equal(f.calls(),0);
  assert.equal((await f.run('inspect')).status,200);
  assert.equal(f.docs.get(path).databaseBaselineBytes,4096);
  const restarted={...f.env,db:{prepare:()=>({all:async()=>({success:true,results:[],meta:{rows_read:1,rows_written:0,size_after:5121}})})}};
  const reply=await maintenanceOperator(f.signed('pause'),restarted);
  assert.equal(reply.status,409);
  assert.equal(f.docs.get(path).databaseBaselineBytes,4096);
  assert.equal(f.docs.get(path).budgetExceeded,true);
  assert.equal(f.docs.get('verifiedChanges/pause'),undefined);
});

test('retirement recovery reserves read-only limits and retains the entire uncertain first allowance',async()=>{
  const f=fixture(),p=f.env.plan,step=p.steps.replace;
  p.transition.retirement={members:[{}]};
  step.reconciliationLimits={...step.limits,rowsWritten:0};
  f.env.planHash=hash(canonical(p));
  await validateMaintenancePlan(p,f.env.planHash,target);
  const first=await maintenanceOperator(f.signed('inspect'),f.env);assert.equal(first.status,200);
  f.lose();
  assert.equal((await maintenanceOperator(f.signed('replace',1),f.env)).status,409);
  f.advance(61000);
  const recovered=await maintenanceOperator(f.signed('replace',2),f.env);
  assert.equal(recovered.status,200);
  const r=await recovered.json();
  assert.equal(r.receipt.chargedAtReservation.rowsWritten,p.steps.inspect.limits.rowsWritten+step.limits.rowsWritten);
  for (const [action,units] of [['replace',{...step.reconciliationLimits,rowsWritten:1}],['enable',step.reconciliationLimits]]) {
    const bad=structuredClone(p);
    bad.steps[action].reconciliationLimits=units;
    await assert.rejects(validateMaintenancePlan(bad,hash(canonical(bad)),target),/reconciliation/);
  }
});
