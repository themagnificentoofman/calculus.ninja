import test from 'node:test';
import assert from 'node:assert/strict';
import {boundedMaintenanceIndexPlan, qualifyMaintenanceIndexes} from '../lib/server/maintenance-indexes.mjs';

import {maintenanceProbePipeline} from '../lib/server/maintenance-probe.mjs';

const ids = {roundIntents:'idx_intent', questionSets:'idx_set'};
const resource = 'projects/fixture-project/databases/fixture-db';
const explain = (id, stages = ['Compute', 'SequentialScan']) => [{
  explainStats: {data: {'@type':'type.googleapis.com/google.protobuf.StringValue',
    value: 'Tree:\n' + stages.map(name => '• ' + name).join('\n') +
      '\n| index: type=CollectionGroupIndex, id=' + id + ', keys=[expiresAt ASC, __key__ ASC]\n| limit: 1\n'}}
}];
function metadata(collection, id) {
  return {state:'READY', apiScope:'ANY_API', queryScope:'COLLECTION', name:resource + '/collectionGroups/' + collection + '/indexes/' + id,
    fields:(collection === 'roundIntents' ? ['state','expiresAt','__name__'] : ['expiresAt']).map(fieldPath => ({fieldPath,order:'ASCENDING'}))};
}
function fixture(revise = value => value) {
  const calls = [], charges = [];
  const verify = qualifyMaintenanceIndexes({projectId:'fixture-project',databaseId:'fixture-db',token:async ()=>'fixture',beforeRequest:cost=>charges.push(cost),
    transport: async (url, options) => {
      const {pathname, search} = new URL(url);
      const body = options.body && JSON.parse(options.body);
      assert.equal(options.redirect,'manual');
      assert.equal(options.headers.Authorization,'Bearer fixture');
      calls.push({pathname,search,body});
      const parts = pathname.split('/');
      let data;
      if (options.method === 'GET') {
        const collection = parts[parts.indexOf('collectionGroups')+1], entry = metadata(collection,ids[collection]);
        data = search ? {indexes:[entry]} : entry;
      } else {
        const pipeline=body.structuredPipeline, collection=pipeline.pipeline.stages[0].args[0].referenceValue.slice(1);
        assert.deepEqual(pipeline.options.explain_options.mapValue.fields,{mode:{stringValue:'explain'},output_format:{stringValue:'text'}});
        assert.deepEqual(pipeline.pipeline,maintenanceProbePipeline(collection,ids[collection],1000).pipeline);
        data = explain(ids[collection]);
      }
      return Response.json(revise(data));
    }});
  return {verify,calls,charges};
}

test('qualify both READY native definitions, recheck the pinned IDs, and charge each dispatch', async()=>{
  const {verify,calls,charges}=fixture();
  assert.deepEqual(await verify(1000),ids);
  assert.deepEqual(await verify(1000,ids),ids);
  assert.equal(calls.length,8);assert.equal(calls.filter(c=>c.search==='?pageSize=32').length,2);
  assert.equal(charges.length,8);
  assert(charges.every(c=>c.documentReads===1 && !c.writeAttempts && !c.transactionStarts));
});

test('absent, unready, out-of-scope and reordered index definitions fail before a data-plane call',async()=>{
  for (const alter of [
    entry => ({...entry,state:'CREATING'}), entry=>({...entry,queryScope:'COLLECTION_GROUP'}),
    entry=>({...entry,apiScope:'DATASTORE_MODE_API'}), entry=>({...entry,fields:entry.fields.toReversed()}),
    entry=>({...entry,name:entry.name.replace('fixture-db','other-db')}),
    entry=>({...entry,name:entry.name.replace('idx_intent','../scope')})
  ]) {
    const {verify,calls}=fixture(data=>({indexes:data.indexes.map(alter)}));
    await assert.rejects(verify(1000));assert.equal(calls.length,1);
  }
  const f=fixture(d=>({...d,name:d.name+'-replacement'}));
  await assert.rejects(f.verify(1000,ids));assert.equal(f.calls.length,1);
});

test('deny unimplemented explain, a scan/fetch after an unfused limit, changed index and result-bearing execution',()=>{
  const id=ids.questionSets;
  assert(!boundedMaintenanceIndexPlan([{executionTime:'2026-12-03T00:00:00Z'}],id));
  for (const stage of ['TableScan','Fetch','Filter','SeekingScan','MajorSort','Unrecognized']){
    assert(!boundedMaintenanceIndexPlan(explain(id,['Compute',stage,'SequentialScan']),id));
  }
  assert(!boundedMaintenanceIndexPlan(explain('other'),id));
  const [row]=explain(id);assert(!boundedMaintenanceIndexPlan([{...row,results:[{}]}],id));
  row.explainStats.data.value=row.explainStats.data.value.replace('limit: 1','limit: 12');
  assert(!boundedMaintenanceIndexPlan([row],id));
});

test('a changed collection, malformed expiry or absent provider ID cannot form a live maintenance query',()=>{
  assert.throws(()=>maintenanceProbePipeline('players','valid',100));assert.throws(()=>maintenanceProbePipeline('roundIntents','',100));
  assert.throws(()=>maintenanceProbePipeline('questionSets','valid',Infinity));
  const fields=maintenanceProbePipeline('questionSets','id',1000).pipeline.stages;
  assert.deepEqual(fields[0].options,{force_index:{stringValue:'id'}});
  assert.deepEqual(fields[1].args[0].functionValue.args[1],{timestampValue:'1970-01-01T00:00:01.000Z'});
});

test('native preflight reserves both provider pairs before dispatch and preserves success and denied repeats across reopen', async()=>{
  const {indexPreflight}=await import('../scripts/milestone4/maintenance-index-preflight.mjs');
  const {default:firebase}=await import('../firebase-applet-config.json',{with:{type:'json'}});
  const {m4ReleaseBudget}=await import('../lib/server/content-release-budget.mjs');
  const {canonical}=await import('../lib/bank/compact-codec.mjs');
  const {maintenanceActions}=await import('../lib/server/maintenance-operator.mjs');
  const {emptyUsage}=await import('../lib/server/maintenance-meter.mjs');
  const {createHash}=await import('node:crypto'), {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os'), {join}=await import('node:path');
  const temp=mkdtempSync(join(tmpdir(),'index-preflight-'));
  const time=Date.now(), releaseId='a'.repeat(64);
  const plan={format:'round-maintenance-v1',releaseId,siteProjectId:m4ReleaseBudget.projectId,firestoreProjectId:firebase.projectId,
    firestoreDatabaseId:firebase.firestoreDatabaseId,d1Binding:'DB',startsAt:time-1,endsAt:time+60000,maxDatabaseBytes:5000,maxAddedDatabaseBytes:200,
    cumulativeLimit:Object.fromEntries(Object.keys(emptyUsage()).map(k=>[k,1000])),previouslyCharged:{...emptyUsage(),documentReads:8},
    transition:{},d1Statements:{['a'.repeat(64)]:{rowsRead:1,rowsWritten:0}},
    indexPreflight:{maxRuns:2,requestsPerRun:4},ingressAccounting:{maxRequests:8,perRequest:{...emptyUsage(),documentReads:2,writeAttempts:2,transactionStarts:2}},
    steps:Object.fromEntries(maintenanceActions.map(k=>[k,{maxAttempts:1,limits:emptyUsage()}]))};
  const transmissions=[];
  const config={plan,planHash:createHash('sha256').update(canonical(plan)).digest('hex'),journalPath:join(temp,'ledger.sqlite'),
    token:async()=>'local',clock:()=>time,transport:async(url,init)=>{
      const path=new URL(url).pathname;
      transmissions.push(path);
      if (init.method==='POST'){
        const stages=JSON.parse(init.body).structuredPipeline.pipeline.stages;
        return Response.json(explain(stages[0].options.force_index.stringValue));
      }
      const parts=path.split('/'); const collection=parts[parts.indexOf('collectionGroups')+1];
      const id=ids[collection], entry=metadata(collection,id);
      entry.name=path.slice(4).split('/indexes')[0]+'/indexes/'+id;
      if (parts.at(-1)===id) return new Response('',{status:403});
      return Response.json({indexes:[entry]});
    }};
  try {
    await indexPreflight({...config,command:'init'});
    const result=await indexPreflight({...config,command:'run'});assert.deepEqual(result.indexes,ids);
    await assert.rejects(indexPreflight({...config,command:'run'}),/did not qualify/);
    await assert.rejects(indexPreflight({...config,command:'run'}),/exhausted/);
    const history=await indexPreflight({...config,command:'report'});
    assert.deepEqual(history.map(x=>[x.reserved,x.dispatched,x.status]),[[4,4,'qualified'],[4,1,'unqualified']]);
    assert.deepEqual(JSON.parse(history[1].receipt),{reason:'INDEX_ADMIN_HTTP_403'});assert.equal(transmissions.length,5);
    await assert.rejects(indexPreflight({...config,command:'init'}),/EEXIST/);
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('a provider redirect is observed once and denied without forwarding credentials', async()=>{
 let calls=0;const verify=qualifyMaintenanceIndexes({projectId:'fixture',databaseId:'db',token:async()=>'fixture',beforeRequest:()=>{},transport:async(url,options)=>{calls++;assert.equal(options.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://other.invalid'}});}});
 await assert.rejects(verify(100),error=>error.code==='INDEX_ADMIN_HTTP_302');assert.equal(calls,1);
});

test('workerd dispatches the index request once and exposes a redirect without following it', async()=>{
  const {build}=await import('esbuild');
  const {Miniflare,Response:WorkerResponse}=await import('miniflare');
  const {fileURLToPath}=await import('node:url');
  const root=fileURLToPath(new URL('..',import.meta.url));
  const bundle=await build({absWorkingDir:root,bundle:true,write:false,format:'esm',platform:'neutral',
    stdin:{resolveDir:root,contents:`import {qualifyMaintenanceIndexes} from './lib/server/maintenance-indexes.mjs';
      export default {async fetch() {
        try {await qualifyMaintenanceIndexes({projectId:'fixture-project',databaseId:'fixture-db',
          token:async()=>'fixture-token',beforeRequest:()=>{}})(1000);return Response.json({unexpected:true});}
        catch(error){return Response.json({code:error.code});}
      }}`},logLevel:'silent'});
  let dispatched=0;
  const worker=new Miniflare({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-05-15',
    outboundService:async request=>{
      dispatched++;assert.equal(new URL(request.url).hostname,'firestore.googleapis.com');
      assert.equal(request.headers.get('authorization'),'Bearer fixture-token');
      return new WorkerResponse(null,{status:302,headers:{Location:'https://unused.invalid'}});
    }});
  try {
    const reply=await worker.dispatchFetch('http://fixture.invalid/');
    assert.deepEqual(await reply.json(),{code:'INDEX_ADMIN_HTTP_302'});
    assert.equal(dispatched,1);
  } finally {await worker.dispose();}
});
