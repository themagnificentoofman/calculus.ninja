import {selectionHistoryToken} from '../lib/server/selection-history-token.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServerGames,publicGame} from '../lib/server/game-engine.ts';
import {createGameApi} from '../lib/server/game-api.ts';
import {createReplayApi} from '../lib/server/replay-api.ts';
import {loadReplay} from '../lib/replay/playback.ts';
import {compileReplay,roundAnalysis} from '../lib/replay/engine.ts';
import {OPERATORS} from '../lib/math-answer/grade.mjs';
import {readDraft,writeDraft,clearDraft,entrySafety} from '../lib/math-entry.mjs';
import {freeResponseQuestions} from '../lib/server/free-response-questions.mjs';
import {freeResponseFixture} from './fixtures/free-response.mjs';
import {JointSelectionError} from '../lib/server/joint-selection-error.mjs';
import {recordExposures} from '../lib/bank/exposure.ts';
import {competitiveIdentity,competitiveSelectionHash} from '../lib/server/competitive-lifecycle.ts';
const clone=x=>structuredClone(x);
class MemoryStore {
 docs=new Map();writes=0;retry=0;tail=Promise.resolve();beforeTransaction=null;
 async get(path){return this.docs.has(path)?clone(this.docs.get(path)):null;}async find(){return [];}
 async transaction(fn){const previous=this.tail;let release;this.tail=new Promise(r=>release=r);await previous;try{if(this.beforeTransaction){const f=this.beforeTransaction;this.beforeTransaction=null;await f();}let result,writes;for(let i=0;i<=this.retry;i++){writes=new Map();result=await fn({get:async p=>{assert.equal(writes.size,0,'all reads before writes');return this.get(p);},set:(p,v)=>writes.set(p,clone(v)),delete:p=>writes.set(p,null)});}this.retry=0;for(const[p,v]of writes){if(v===null)this.docs.delete(p);else this.docs.set(p,v);this.writes++;}return result;}finally{release();}}
}
function question(i=0){const contract={version:'answer-contract-1',parserVersion:'bounded-latex-1',graderVersion:'exact-algebra-1',contractId:`fixture_contract_${i}`,contractHash:`fixture_hash_${i}`,domain:'real',branch:'real-principal',allowedOperators:OPERATORS,answer:{kind:'scalar',expected:'1/2'},instructions:'Enter an exact real number.',review:{referenceVerified:true},presentation:{version:'fixture-1',statement:'\\int_0^1 x\\,\\mathrm{d}x',assumptions:['real']}};return {responseFormat:'free-response',problemId:`fixture_problem_${i}`,problemRevision:1,contentHash:`content_${i}`,lineageId:`lineage_${i}`,constructionFamilyId:'fixture_family',familyId:'fixture_family',bankRelease:'fixture_only',latexProblem:contract.presentation.statement,explanation:['\\int_0^1 x\\,\\mathrm{d}x=[x^2/2]_0^1=1/2'],answerInstructions:contract.instructions,answerContractId:contract.contractId,answerContractHash:contract.contractHash,graderVersion:contract.graderVersion,parserVersion:contract.parserVersion,freeResponse:contract,topic:'integration',difficulty:'easy',context:{assumptions:['real'],subtopic:'FTC',techniqueTags:['FTC'],parameters:{}}};}
// Seed the former ticket shape only in isolated history fixtures. Current
// issuance always writes its capability and source binding together.
async function unmarkedTicketFixture(store,id){
 const {mcSkipVersion,issuanceBinding,...old}=await store.get(`questionSets/${id}`);
 assert.equal(mcSkipVersion,1);store.docs.set(`questionSets/${id}`,old);
}
async function setup(count=2,{legacy=false}={}){const store=new MemoryStore();let clock=1000000;const games=createServerGames(store,()=>clock);for(const uid of ['alice','bobby'])await games.profile(uid,{});const set=await games.storeQuestions('alice','test','integration','easy',Array.from({length:count},(_,i)=>question(i)),'none',undefined,undefined,await selectionHistoryToken({}));if(legacy)await unmarkedTicketFixture(store,set.questionSetId);await games.createGame('alice',set.questionSetId,'test',{});return{store,games,id:set.questionSetId,advance:n=>clock+=n,now:()=>clock};}
test('registered record adapter preserves the exact private contract through API issuance, grading and replay',async()=>{
 const f=await freeResponseFixture(),store=new MemoryStore(),games=createServerGames(store,()=>1000000);
 await games.profile('alice',{});
 const questions=await freeResponseQuestions([f.record],f.admissions);
 assert(Object.isFrozen(questions[0].freeResponse.fixtures));
 assert.equal(questions[0].pedagogy.responseFormat,'free-response');
 const api=createGameApi({store,now:()=>1000000,verify:async()=>({sub:'alice'}),select:async()=>{throw Error('No MC substitution');},selectFreeResponse:async()=>({questions,relaxation:'none'}),freeResponseEnabled:true,quota:async()=>true});
 const call=async(resource,body)=>{const response=await api(resource,new Request(`https://test.invalid/api/${resource}`,{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify(body)}));const value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value;};
 const set=await call('questions',{mode:'test',category:'differentiation',difficulty:'easy',count:1,responseFormat:'free-response'});
 const created=await call('games',{action:'create',questionSetId:set.questionSetId,mode:'test',options:{}});
 assert.deepEqual(created.game.questions[0].assumptions,f.record.task.assumptions);
 for(const key of ['expected','freeResponse','fixtures','pedagogy','explanation','options','correctIndex','choiceOrder'])assert(!JSON.stringify(created.game).includes(`"${key}"`),key);
 assert.equal((await store.get(`replayContent/${set.questionSetId}`)).contextMissing,false);
 const answer=await call('games',{action:'fr-submit',gameId:set.questionSetId,index:0,source:'x+x',requestId:'record_adapter_answer'});
 assert.equal(answer.answer.outcome,'correct');assert.equal(answer.game.status,'finished');
 assert.equal((await store.get('users/alice')).xp,10);
 const saved=await store.get(`gameSecrets/${set.questionSetId}`),replay=await store.get(`replayContent/${set.questionSetId}`);
 assert.deepEqual(saved.questions[0].freeResponse,f.record.contract);
 assert.deepEqual(replay.questions[0],saved.questions[0]);
 assert.equal(saved.roundSnapshot.questions[0].bankRelease,questions[0].bankRelease);
 const seen=(await store.get('bankRecent/alice')).exposures[0];
 assert.equal(seen.lineageId,f.record.task.lineageId);assert.equal(seen.familyId,f.record.task.constructionFamilyId);assert.equal(seen.idea,f.record.task.pedagogy.relatedIdeaGroupId);assert.equal(seen.stage,'attempted');
});
test('registered record adapter freezes its input snapshot and rejects unknown or changed contracts',async()=>{
 const f=await freeResponseFixture(),before=clone(f.record),pending=freeResponseQuestions([f.record],f.admissions);
 f.record.task.statement='changed after starting';f.record.contract.answer.expected='999';f.admissions.records={};
 const questions=await pending;
 assert.equal(questions[0].latexProblem,before.task.statement);assert.equal(questions[0].freeResponse.answer.expected,'2x');
 const clean=await freeResponseFixture();
 await assert.rejects(freeResponseQuestions([clean.record]),/Unregistered|Unknown/);
 clean.record.contract.answer.expected='999';await assert.rejects(freeResponseQuestions([clean.record],clean.admissions),/fixtures required/);
 const changed=await freeResponseFixture();changed.record.contract.instructions='Changed but otherwise valid instructions.';
 await assert.rejects(freeResponseQuestions([changed.record],changed.admissions),/contract hash mismatch/);
 await assert.rejects(freeResponseQuestions([]),/size/);await assert.rejects(freeResponseQuestions(Array(21).fill(before)),/size/);
});
test('FR issuance has complete references without fictitious choices; public documents are allowlisted',async()=>{
 const s=await setup(),privateGame=await s.store.get(`gameSecrets/${s.id}`),view=await s.games.act('alice',s.id,'view');assert.equal(privateGame.replayVersion,2);assert.equal(privateGame.roundSnapshot.schemaVersion,3);assert.ok(privateGame.roundSnapshot.questions.every(q=>!('choiceOrder'in q)&&q.answerContractHash));
 assert.equal((await s.store.get(`replayContent/${s.id}`)).contextMissing,false);assert.equal((await s.store.get('bankRecent/alice')).exposures.length,2);
 for(const key of ['expected','freeResponse','fixtures','explanation','correctIndex','options','private'])assert.equal(JSON.stringify(view).includes(`"${key}"`),false,key);
 await assert.rejects(s.games.act('bobby',s.id,'fr-submit',{index:0,source:'1/2',requestId:'outsider_1'}),/belong/);
 await assert.rejects(s.games.act('alice',s.id,'answer',{index:0,selectedOption:0}),/mathematical answer/);
});
test('ungraded retries keep solutions private; graded settlement and XP are once-only across transaction retries',async()=>{
 const s=await setup();const invalid=await s.games.act('alice',s.id,'fr-submit',{index:0,source:'',requestId:'empty_answer'});assert.equal(invalid.verdict.outcome,'invalid');assert.equal(invalid.answer,null);assert.deepEqual(invalid.progress.reviews,{});assert.equal((await s.store.get('users/alice')).xp,0);
 const writes=s.store.writes;assert.equal((await s.games.act('alice',s.id,'fr-submit',{index:0,source:'',requestId:'empty_answer'})).duplicate,true);assert.equal(s.store.writes,writes);
 await assert.rejects(s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'empty_answer'}),/different content/);
 s.store.retry=5;const results=await Promise.all([s.games.act('alice',s.id,'fr-submit',{index:0,source:'2/4',requestId:'good_answer_1'}),s.games.act('alice',s.id,'fr-submit',{index:0,source:'0.5',requestId:'good_answer_2'})]);assert.equal(results.filter(x=>x.duplicate).length,1);assert.equal((await s.store.get('users/alice')).xp,10);assert.equal((await s.store.get('users/alice')).answeredQuestions,0);assert.equal(results[0].progress.reviews[0].canonicalAnswer,'1/2');
 const record=await s.store.get(`gameSecrets/${s.id}`),publicText=JSON.stringify(publicGame(record));for(const key of ['source','interpretation','contractHash','frSubmissions'])assert.equal(publicText.includes(`"${key}"`),false);
 const profile=await s.store.get('users/alice');assert.deepEqual(profile.freeResponseStats,{ungraded:1,finalized:1,graded:1,correct:1});
});
test('profile presence, views, invalid FR input and skip do not create practice days', async () => {
 const s = await setup();
 await s.games.profile('alice', {});
 await s.games.act('alice', s.id, 'view');
 for (const [i, source] of ['', '   ', '1+'].entries()) {
  const result = await s.games.act('alice', s.id, 'fr-submit', {index: 0, source, requestId: 'invalid_activity_' + i});
  assert.equal(result.verdict.outcome, 'invalid');
  assert.equal((await s.store.get('users/alice')).gameplayActivity, undefined);
 }
 await s.games.act('alice', s.id, 'fr-skip', {index: 0, requestId: 'skipped_activity'});
 await assert.rejects(s.games.act('alice', s.id, 'fr-reveal', {index: 1, requestId: 'revealed_activity'}), /Skip and review/);
 await s.games.act('alice', s.id, 'fr-skip', {index: 1, requestId: 'second_skipped_activity'});
 const profile = await s.store.get('users/alice');
 assert.equal(profile.gameplayActivity, undefined);
 assert.equal(profile.xp, 0);
 assert.equal(profile.freeResponseStats.graded, undefined);
});
test('neutral nonblank FR submissions record practice without a grade, and old receipts cannot refresh it', async () => {
 const s = await setup(), firstAt = s.now();
 const unsupported = {index: 0, source: 'z', requestId: 'unsupported_activity'};
 const first = await s.games.act('alice', s.id, 'fr-submit', unsupported);
 assert.equal(first.verdict.outcome, 'unsupported');
 const firstActivity = (await s.store.get('users/alice')).gameplayActivity;
 assert.equal(firstActivity.firstTrackedAt, firstAt);
 assert.equal((await s.store.get(`frSubmissions/alice_${s.id}_${unsupported.requestId}`)).at, firstAt);
 s.advance(86_400_000);
 assert.equal((await s.games.act('alice', s.id, 'fr-submit', unsupported)).duplicate, true);
 assert.deepEqual((await s.store.get('users/alice')).gameplayActivity, firstActivity);
 const indeterminate = await s.games.act('alice', s.id, 'fr-submit', {index: 0, source: '9'.repeat(65), requestId: 'indeterminate_activity'});
 assert.equal(indeterminate.verdict.outcome, 'indeterminate');
 const profile = await s.store.get('users/alice');
 assert.equal(profile.gameplayActivity.practiceDays, 2);
 assert.equal(profile.gameplayActivity.currentStreak, 2);
 assert.equal(profile.gameplayActivity.firstTrackedAt, firstAt);
 assert.equal(profile.freeResponseStats.graded, undefined);
 assert.equal(profile.xp, 0);
 assert.deepEqual(indeterminate.progress.answers, {});
});
test('historical totals are not activity backfill, and unavailable activity records cannot block answer credit', async () => {
 for (const saved of [undefined, null, {version: 2, retainedHistory: ['future-record']}, {version: 1, practiceDays: 99}]) {
  const s = await setup(1), prior = await s.store.get('users/alice');
  const profile = {...prior, answeredQuestions: 18, correctAnswers: 12, xp: 150, topicXp: {integration: 150}};
  if (saved !== undefined) profile.gameplayActivity = saved;
  s.store.docs.set('users/alice', profile);
  await s.games.act('alice', s.id, 'view');
  assert.deepEqual((await s.store.get('users/alice')).gameplayActivity, saved);
  const result = await s.games.act('alice', s.id, 'fr-submit', {index: 0, source: '1/2', requestId: 'continued_activity'});
  const after = await s.store.get('users/alice');
  assert.equal(result.answer.correct, true);
  assert.equal(after.xp, 160);
  assert.equal(after.topicXp.integration, 160);
  if (saved === undefined) {
   assert.equal(after.gameplayActivity.practiceDays, 1);
   assert.equal(after.gameplayActivity.firstTrackedAt, result.answer.acceptedAt);
  } else assert.deepEqual(after.gameplayActivity, saved);
 }
});
test('profile API cannot forge private gameplay activity', async () => {
 const s = await setup(), before = await s.store.get('users/alice');
 const api = createGameApi({store: s.store, now: s.now, verify: async () => ({sub: 'alice'}),
  select: async () => {throw Error('Unexpected selection');}, quota: async () => true});
 const response = await api('profile', new Request('https://test.invalid/api/profile', {method: 'POST',
  headers: {authorization: 'Bearer alice', 'content-type': 'application/json'},
  body: JSON.stringify({patch: {gameplayActivity: {version: 1, practiceDays: 999}}})}));
 assert.equal(response.status, 400);
 assert.deepEqual(await s.store.get('users/alice'), before);
});
test('historical reveal and submit race settles once, records exposure without false wrong answers',async()=>{
 const s=await setup(1,{legacy:true});
 const results=await Promise.all([s.games.act('alice',s.id,'fr-reveal',{index:0,requestId:'reveal_answer'}),s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'racing_answer'})]);
 assert.equal(results.filter(x=>x.duplicate).length,1);
 const game=await s.store.get(`gameSecrets/${s.id}`),a=game.answers.alice[0],p=await s.store.get('users/alice');
 assert(['revealed','graded'].includes(a.finalization));assert.equal(game.status,'finished');assert.equal(p.gamesPlayed,0);assert.equal(p.correctAnswers,0);assert.equal(p.freeResponseStats.finalized,1);assert.equal(p.freeResponseStats.rounds,1);
 if(a.finalization==='revealed'){assert.equal(a.correct,undefined);assert.equal(p.xp,0);assert.equal(p.freeResponseStats.revealed,1);assert.equal(p.freeResponseStats.graded,undefined);}
 else{assert.equal(a.correct,true);assert.equal(p.xp,10);assert.equal(p.freeResponseStats.graded,1);assert.equal(p.freeResponseStats.correct,1);assert.equal(p.freeResponseStats.revealed,undefined);}
 assert.equal((await s.store.get('bankRecent/alice')).exposures[0].stage,'attempted');
 await assert.rejects(s.games.act('alice',s.id,'fr-skip',{index:0,requestId:a.submissionId}),/different content/);
});
// A Firestore document read and a transaction batch read may enumerate the
// same map differently. Keep the array order and all values intact.
const reverseFields = object => Object.fromEntries(Object.entries(object).reverse());
for (const [action, outcome] of [['fr-submit', 'correct'], ['fr-skip', 'skipped'], ['fr-reveal', 'revealed']]) {
 test(action + ' tolerates reordered question fields, including on retry', async () => {
  const {store, games, id} = await setup(1, {legacy: action === 'fr-reveal'});
  const path = 'gameSecrets/' + id;
  const input = {index: 0, requestId: 'order_' + action, source: '1/2'};
  const reorder = async () => {
   const game = await store.get(path);
   const q = game.questions[0];
   q.freeResponse.answer = reverseFields(q.freeResponse.answer);
   game.questions[0] = reverseFields(q);
   store.docs.set(path, game);
  };
  store.beforeTransaction = reorder;
  store.retry = 1;
  const result = await games.act('alice', id, action, input);
  assert.equal(result.answer.outcome, outcome);
  const writes = store.writes;
  store.beforeTransaction = reorder;
  const repeated = await games.act('alice', id, action, input);
  assert.equal(repeated.duplicate, true);
  assert.deepEqual(repeated.answer, result.answer);
  assert.equal(store.writes, writes);
  assert.equal((await store.get('users/alice')).xp, action === 'fr-submit' ? 10 : 0);
 });
}
test('receipt recovery accepts reordered fields and rejects changed question content', async () => {
 const {store, games, id} = await setup();
 const input = {index: 0, requestId: 'recover_order', source: '1/2'};
 const submit = () => games.act('alice', id, 'fr-submit', input);
 const result = await submit();
 const writes = store.writes;
 const game = await store.get('gameSecrets/' + id);
 const question = game.questions[0];
 question.freeResponse = reverseFields(question.freeResponse);
 // Simulate the adapter resolving a lost acknowledgement from a read-only transaction.
 store.transaction = (_, recover) => recover(async path => path === 'gameSecrets/' + id ? clone(game) : store.get(path));
 assert.deepEqual((await submit()).answer, result.answer);
 question.freeResponse.allowedOperators = [...question.freeResponse.allowedOperators].reverse();
 await assert.rejects(submit, /saved question changed/);
 assert.equal(store.writes, writes);
});
test('an altered answer contract blocks all writes even with unchanged identifiers', async () => {
 const {store, games, id} = await setup();
 const writes = store.writes;
 store.beforeTransaction = () => {
  store.docs.get('gameSecrets/' + id).questions[0].freeResponse.answer.expected = '3/4';
 };
 await assert.rejects(games.act('alice', id, 'fr-submit', {index: 0, requestId: 'changed_contract', source: '1/2'}), /saved question changed/);
 assert.equal(store.writes, writes);
});
test('stale snapshot rejects a prepared verdict before any grade or reward is written',async()=>{
 const s=await setup();s.store.beforeTransaction=async()=>{const g=await s.store.get(`gameSecrets/${s.id}`);g.questions[0].latexProblem='changed';s.store.docs.set(`gameSecrets/${s.id}`,g);};await assert.rejects(s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'stale_answer'}),/changed/);assert.equal((await s.store.get('users/alice')).xp,0);
});
test('submission limits apply across rounds, preserve retries, and allow neutral continuation',async()=>{
 const s=await setup(),otherSet=await s.games.storeQuestions('alice','test','integration','easy',[question(7)],'none',undefined,undefined,await selectionHistoryToken(await s.store.get('bankRecent/alice')));await s.games.createGame('alice',otherSet.questionSetId,'test',{});
 for(let i=0;i<12;i++)await s.games.act('alice',s.id,'fr-submit',{index:0,source:'',requestId:`invalid_request_${i}`});
 const writes=s.store.writes;
 await assert.rejects(s.games.act('alice',otherSet.questionSetId,'fr-submit',{index:0,source:'1/2',requestId:'other_round_request'}),e=>e.status===429);
 assert.equal((await s.games.act('alice',s.id,'fr-submit',{index:0,source:'',requestId:'invalid_request_0'})).duplicate,true);assert.equal(s.store.writes,writes);
 s.advance(60001);
 for(let i=12;i<16;i++)await s.games.act('alice',s.id,'fr-submit',{index:0,source:'',requestId:`invalid_request_${i}`});
 await assert.rejects(s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'attempt_seventeen'}),e=>e.status===429);
 const skipped=await s.games.act('alice',s.id,'fr-skip',{index:0,requestId:'neutral_continue'});assert.equal(skipped.answer.finalization,'skipped');assert.equal(skipped.progress.freeResponseSummary.ungradedSubmissions,16);assert.equal(skipped.progress.freeResponseSummary.graded,0);
 assert.equal((await s.store.get('users/alice')).xp,0);assert.equal('frRecentSubmissionAt'in(await s.store.get('users_public/alice')),false);
});
test('version2 replay records actual ungraded/final decisions, remains private and never regrades',async()=>{
 const s=await setup(1);await s.games.act('alice',s.id,'fr-submit',{index:0,source:'z',requestId:'unknown_answer'});await s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'final_answer'});
 const api=createReplayApi({store:s.store,verify:async t=>({sub:t}),now:s.now});const call=async body=>{const response=await api(new Request('https://test.invalid/api/replay',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify(body)}));assert.equal(response.status,200);return response.json();};
 const before=clone([...s.store.docs]),data=await loadReplay(s.id,call);assert.equal(data.manifest.replayVersion,2);assert.ok(data.events.some(e=>e.type==='answer_ungraded'&&e.data.source==='z'));const event=data.events.find(e=>e.type==='answer_finalized');assert.equal(event.schemaVersion,2);assert.equal(event.data.source,'1/2');assert.equal(compileReplay(data).seek(event.at).accepted[0].outcome,'correct');assert.equal(roundAnalysis(data).overall.correct,1);assert.deepEqual([...s.store.docs],before);
});
test('creation kill switch does not change existing FR reader/grader availability',async()=>{
 const s=await setup(),api=createGameApi({store:s.store,verify:async()=>({sub:'alice'}),select:async()=>{throw Error('MC must not substitute');},quota:async()=>true,freeResponseEnabled:false});const response=await api('questions',new Request('https://test.invalid/api/questions',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify({mode:'test',category:'integration',difficulty:'easy',count:20,responseFormat:'free-response'})}));assert.equal(response.status,409);assert.equal((await s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'still_readable'})).answer.correct,true);
});
test('drafts isolate owner, round, revision and contract, and unsafe source stays unrendered',()=>{
 const data=new Map(),storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},scope={uid:'alice',roundId:'round',problemId:'p',problemRevision:1,contentHash:'h',contractHash:'c'};
 writeDraft(storage,scope,{source:'\\unknown{x}',mode:'raw'});assert.equal(readDraft(storage,scope).source,'\\unknown{x}');for(const patch of [{uid:'bobby'},{roundId:'other'},{problemRevision:2},{contractHash:'new'}])assert.equal(readDraft(storage,{...scope,...patch}),null);assert.equal(entrySafety('\\unknown{x}'),null);assert.ok(entrySafety('\\htmlData{onclick=evil}{x}'));assert.equal(entrySafety('\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}'),null);clearDraft(storage,scope);assert.equal(readDraft(storage,scope),null);
});

function mcQuestion(i=0){return {problemId:`mc_fixture_${i}`,problemRevision:1,contentHash:`mc_content_${i}`,lineageId:`mc_lineage_${i}`,familyId:`mc_family_${i}`,constructionFamilyId:`mc_family_${i}`,bankRelease:'fixture_only',choiceOrder:['a','b','c','d'],latexProblem:'1+1',options:['2','3','4','5'],correctIndex:0,explanation:['1+1=2'],topic:'integration',difficulty:'easy',context:{assumptions:['real'],subtopic:'fixture',techniqueTags:['fixture'],parameters:{}}};}

// These isolated game-service fixtures use the existing private-room protocol.
// The catalog-window tests separately exercise the physical D1/Firestore fence.
async function modeSetup(mode,{questions=[question(),mcQuestion()],settings={winCondition:'time_limit',targetScore:2,timeLimit:90,penalties:true},legacy=false,activate=true}={}){
 const store=new MemoryStore();let clock=1000000;const games=createServerGames(store,()=>clock);
 for(const uid of ['alice','bobby','outsider'])await games.profile(uid,{});
 const mix={multipleChoice:questions.filter(q=>q.responseFormat!=='free-response').length,freeResponse:questions.filter(q=>q.responseFormat==='free-response').length,order:'frq-first'};
 const solo=['test','rapid'].includes(mode);
 const options=mode==='test'?{}:mode==='rapid'?{timeLimit:90}:mode==='pvp'?{visibility:'private'}:{visibility:'private',settings};
 const identity=solo?undefined:await competitiveIdentity('alice','mixed-room-operation',{mode,category:'integration',difficulty:'easy',count:questions.length,questionMix:mix,roomOptions:options});
 const set=await games.storeQuestions('alice',mode,'integration','easy',questions,'none',undefined,mix,await selectionHistoryToken({}),true,identity);
 if(legacy){assert(solo,'Historical fixtures here use the former solo ticket shape.');await unmarkedTicketFixture(store,set.questionSetId);}
 await games.createGame('alice',set.questionSetId,mode,options);
 if(!solo&&activate){
  await games.act('bobby',set.questionSetId,'join',{mode,seatOperationId:'guest-visit-operation'});
  if(mode==='multiplayer')await games.act('alice',set.questionSetId,'start');
 }
 return {store,games,id:set.questionSetId,advance:ms=>clock+=ms,now:()=>clock,raw:()=>store.get(`gameSecrets/${set.questionSetId}`)};
}

async function savedReplay(s,uid='alice'){
 const api=createReplayApi({store:s.store,verify:async()=>({sub:uid}),now:s.now});
 return loadReplay(s.id,async body=>{const response=await api(new Request('https://test.invalid/api/replay',{method:'POST',headers:{authorization:`Bearer ${uid}`,'content-type':'application/json'},body:JSON.stringify(body)}));assert.equal(response.status,200);return response.json();});
}

for(const mode of ['test','rapid','pvp','multiplayer'])test(`${mode}: MC skips settle once without grades, rewards, activity or early timed reviews`,async()=>{
 const s=await modeSetup(mode,{questions:[mcQuestion(0),mcQuestion(1)]});s.advance(3000);
 const initial=await s.raw(),request={index:0,requestId:'first_mc_skip'};
 assert.equal(initial.mcSkipVersion,1);assert.equal(initial.replayVersion,2);
 await assert.rejects(s.games.act('outsider',s.id,'mc-skip',request),e=>e.status===403);
 await assert.rejects(s.games.act('alice',s.id,'mc-skip',{index:1,requestId:'future_mc_skip'}),e=>e.status===409);
 s.store.retry=2;
 const results=await Promise.all([s.games.act('alice',s.id,'mc-skip',request),s.games.act('alice',s.id,'mc-skip',request)]);
 assert.equal(results.filter(r=>r.duplicate).length,1);
 const first=results[0],profile=await s.store.get('users/alice');
 assert.equal(first.answer.finalization,'skipped');assert.equal(first.answer.outcome,'skipped');
 for(const key of ['selectedOption','correct'])assert.equal(Object.hasOwn(first.answer,key),false,key);
 assert.equal(first.answer.requestId,request.requestId);assert.equal(first.answer.acceptedAt,s.now());assert(first.answer.serverEventId);
 assert.equal(first.game.scores.alice,0);assert.equal(first.game.deadline,initial.deadline);
 assert.equal(profile.multipleChoiceSkipped,1);assert.equal(profile.answeredQuestions,0);assert.equal(profile.correctAnswers,0);
 assert.equal(profile.xp,0);assert.deepEqual(profile.topicXp,{});assert.equal(profile.gameplayActivity,undefined);
 assert.equal((await s.store.get('users_public/alice')).multipleChoiceSkipped,undefined);
 assert.equal((await s.store.get('bankRecent/alice')).exposures.find(e=>e.problemId===mcQuestion(0).problemId).stage,'attempted');
 if(mode==='test')assert.equal(first.progress.reviews[0].correctIndex,0);
 else assert.deepEqual(first.progress.reviews,{});
 await assert.rejects(s.games.act('alice',s.id,'mc-skip',{index:1,requestId:request.requestId}),/different content/);
 await assert.rejects(s.games.act('alice',s.id,'answer',{index:0,selectedOption:0,requestId:request.requestId}),/different content/);
 await s.games.act('alice',s.id,'mc-skip',{index:1,requestId:'second_mc_skip'});
 if(['pvp','multiplayer'].includes(mode)){
  assert.deepEqual((await s.games.act('alice',s.id,'view')).progress.reviews,{});
  for(let index=0;index<2;index++)await s.games.act('bobby',s.id,'mc-skip',{index,requestId:`bobby_skip_${index}`});
 }
 const finished=await s.games.act('alice',s.id,'view'),after=await s.store.get('users/alice');
 assert.equal(finished.game.status,'finished');assert.equal(finished.progress.reviews[0].correctIndex,0);
 assert.equal(finished.progress.reviews[1].correctIndex,0);assert.equal(after.multipleChoiceSkipped,2);
 assert.equal(after.gamesPlayed,0);assert.equal(after.ratedGames,0);assert.equal(after.xp,0);assert.equal(after.rating,0);
 for(const receipt of Object.values(finished.game.receipts)){assert.equal(receipt.counted,false);assert.equal(receipt.rated,false);assert.equal(receipt.ratingChange,0);}
 const stored=clone([...s.store.docs]);
 assert.equal((await s.games.act('alice',s.id,'mc-skip',request)).duplicate,true);
 const replay=await savedReplay(s),analysis=roundAnalysis(replay);
 assert.equal(replay.manifest.settings.mcSkipVersion,1);assert.equal(replay.manifest.settings.responseFormat,'multiple-choice');
 assert.equal(replay.manifest.appVersion,'mc-skip-1');assert.match(replay.manifest.rulesVersion,/-mc-skip-1$/);
 assert.equal(replay.events.filter(e=>e.type==='answer_skipped').length,2,'opponent skips remain private in personal replay');
 const event=replay.events.find(e=>e.type==='answer_skipped');
 assert.equal(compileReplay(replay).seek(event.at).accepted[0].finalization,'skipped');
 assert.equal(analysis.overall.attempted,0);assert.equal(analysis.overall.correct,0);assert.equal(analysis.overall.attempted-analysis.overall.correct,0);assert.equal(analysis.overall.skipped,2);
 assert.deepEqual([...s.store.docs],stored,'duplicate and replay never rewrite rewards or historical evidence');
});

test('MC skip and graded answer races retain only the winning outcome and its exact counters',async()=>{
 for(const firstAction of ['mc-skip','answer']){
  const s=await modeSetup('test',{questions:[mcQuestion()]});s.store.retry=3;
  const inputs={'mc-skip':{index:0,requestId:'race_skip'},answer:{index:0,selectedOption:1,requestId:'race_wrong'}};
  const secondAction=firstAction==='mc-skip'?'answer':'mc-skip';
  const results=await Promise.all([s.games.act('alice',s.id,firstAction,inputs[firstAction]),s.games.act('alice',s.id,secondAction,inputs[secondAction])]);
  assert.equal(results.filter(r=>r.duplicate).length,1);assert.deepEqual(results[0].answer,results[1].answer);
  const profile=await s.store.get('users/alice');
  assert.equal(profile.multipleChoiceSkipped??0,Number(firstAction==='mc-skip'));
  assert.equal(profile.answeredQuestions,Number(firstAction==='answer'));assert.equal(profile.correctAnswers,0);assert.equal(profile.xp,0);
  assert.equal(profile.gameplayActivity?.practiceDays??0,Number(firstAction==='answer'));
  const replay=await savedReplay(s);assert.equal(replay.events.filter(e=>['answer_skipped','answer_accepted'].includes(e.type)).length,1);
 }
});

test('a skip-only competitor cannot outrank a graded negative score or gain topic rating evidence',async()=>{
 const s=await modeSetup('multiplayer',{questions:[mcQuestion(),mcQuestion(1)]});
 for(let index=0;index<2;index++)await s.games.act('alice',s.id,'mc-skip',{index,requestId:`neutral_alice_${index}`});
 await s.games.act('bobby',s.id,'answer',{index:0,selectedOption:1,requestId:'wrong_bobby_answer'});
 const result=await s.games.act('bobby',s.id,'mc-skip',{index:1,requestId:'neutral_bobby_final'});
 assert.equal(result.game.scores.bobby,-1);assert.equal(result.game.scores.alice,0);
 assert.equal(result.game.receipts.bobby.outcome,'win');assert.equal(result.game.receipts.alice.outcome,'loss');
 assert.equal(result.game.receipts.bobby.rank,1);assert.equal(result.game.receipts.alice.rank,2);
 for(const uid of ['alice','bobby']){
  const receipt=result.game.receipts[uid],profile=await s.store.get(`users/${uid}`);
  assert.equal(receipt.ratingChange,0);assert.equal(receipt.rated,false);assert.deepEqual(receipt.topicChanges,{});assert.equal(profile.rating,0);assert.equal(profile.xp,0);
 }
 assert.equal((await s.store.get('users/alice')).gameplayActivity,undefined);
 assert.equal((await s.store.get('users/bobby')).gameplayActivity.practiceDays,1);
});

test('new mixed Test completion keeps both skips out of correctness and played-game counters',async()=>{
 const s=await modeSetup('test');
 await s.games.act('alice',s.id,'fr-skip',{index:0,requestId:'neutral_fr_final'});
 const result=await s.games.act('alice',s.id,'mc-skip',{index:1,requestId:'neutral_mc_final'}),profile=await s.store.get('users/alice');
 assert.equal(result.game.status,'finished');assert.equal(result.receipt.statisticsKind,'mixed');assert.equal(result.receipt.counted,false);
 assert.equal(profile.gamesPlayed,0);assert.equal(profile.answeredQuestions,0);assert.equal(profile.multipleChoiceSkipped,1);
 assert.equal(profile.freeResponseStats.skipped,1);assert.equal(profile.freeResponseStats.rounds,1);assert.equal(profile.freeResponseStats.graded,undefined);
 assert.equal(profile.gameplayActivity,undefined);assert.equal(profile.xp,0);
});

test('a prior ungraded FR receipt reserves its request ID across a later MC question',async()=>{
 const s=await modeSetup('test'),id='shared_format_reference';
 const neutral={index:0,source:'z',requestId:id};
 await s.games.act('alice',s.id,'fr-submit',neutral);
 await s.games.act('alice',s.id,'fr-skip',{index:0,requestId:'finish_fr_before_mc'});
 const before=clone([...s.store.docs]);
 for(const action of ['mc-skip','answer'])await assert.rejects(s.games.act('alice',s.id,action,{index:1,requestId:id,...(action==='answer'?{selectedOption:0}:{})}),/different content/);
 assert.deepEqual([...s.store.docs],before);
 assert.equal((await s.games.act('alice',s.id,'fr-submit',neutral)).duplicate,true);
 await s.games.act('alice',s.id,'mc-skip',{index:1,requestId:'own_mc_reference'});
 const replay=await savedReplay(s);assert.equal(replay.events.filter(e=>e.requestId===id).length,1);
});

test('new FR rounds reject fresh reveal controls while exact historical revealed receipts remain recoverable',async()=>{
 for(const mode of ['test','rapid','pvp','multiplayer']){
  const s=await modeSetup(mode);s.advance(3000);const before=clone([...s.store.docs]);
  await assert.rejects(s.games.act('alice',s.id,'fr-reveal',{index:0,requestId:'new_reveal_control'}),e=>e.status===409&&e.message.includes(mode==='test'?'Skip and review':'Skip and review later'));
  assert.deepEqual([...s.store.docs],before);
 }
 const old=await setup(1,{legacy:true}),input={index:0,requestId:'historical_reveal'};
 const revealed=await old.games.act('alice',old.id,'fr-reveal',input);
 assert.equal(revealed.answer.finalization,'revealed');assert.equal((await old.store.get('users/alice')).gameplayActivity,undefined);
 const receipt=await old.store.get(`frSubmissions/alice_${old.id}_${input.requestId}`);
 const saved=await old.store.get(`gameSecrets/${old.id}`);saved.mcSkipVersion=1;old.store.docs.set(`gameSecrets/${old.id}`,saved);
 const before=clone([...old.store.docs]);
 const retry=await old.games.act('alice',old.id,'fr-reveal',input);assert.equal(retry.duplicate,true);assert.deepEqual(retry.answer,revealed.answer);
 assert.deepEqual(await old.store.get(`frSubmissions/alice_${old.id}_${input.requestId}`),receipt);
 const replay=await savedReplay(old);assert.equal(roundAnalysis(replay).overall.revealed,1);assert.equal(roundAnalysis(replay).overall.skipped,0);
 assert.deepEqual([...old.store.docs],before);
});

test('previously issued unmarked MC rounds retain their original review gate, graded evidence and replay version',async()=>{
 const s=await modeSetup('rapid',{questions:[mcQuestion(),mcQuestion(1)],legacy:true});s.advance(3000);
 const old=await s.raw();assert.equal(old.mcSkipVersion,undefined);assert.equal(old.replayVersion,1);
 await assert.rejects(s.games.act('alice',s.id,'mc-skip',{index:0,requestId:'unsupported_old_skip'}),/unavailable/);
 const first=await s.games.act('alice',s.id,'answer',{index:0,selectedOption:0,requestId:'original_mc_answer'});
 assert.equal(first.progress.reviews[0].correctIndex,0);
 await s.games.act('alice',s.id,'answer',{index:1,selectedOption:1,requestId:'original_wrong_answer'});
 const profile=await s.store.get('users/alice'),saved=await s.raw();assert.equal(profile.answeredQuestions,2);assert.equal(profile.correctAnswers,1);assert.equal(profile.xp,10);assert.equal(profile.multipleChoiceSkipped,undefined);
 assert.equal(saved.answers.alice[0].selectedOption,0);assert.equal(saved.answers.alice[0].correct,true);
 const replay=await savedReplay(s);assert.equal(replay.manifest.replayVersion,1);assert.equal(replay.manifest.settings.mcSkipVersion,undefined);assert.equal(roundAnalysis(replay).overall.attempted-roundAnalysis(replay).overall.correct,1);
});

test('unsupported answer versions preserve exact receipts and refuse fresh grades, skips or timeout settlement',async()=>{
 for(const firstAction of ['answer','mc-skip']){
  const s=await modeSetup('rapid',{questions:[mcQuestion(),mcQuestion(1)]});s.advance(3000);
  const input={index:0,requestId:'before_future_version',...(firstAction==='answer'?{selectedOption:1}:{})};
  const accepted=await s.games.act('alice',s.id,firstAction,input);
  const raw=await s.raw();raw.mcSkipVersion=2;s.store.docs.set(`gameSecrets/${s.id}`,raw);
  s.advance(raw.deadline-s.now());const before=clone([...s.store.docs]);
  const retry=await s.games.act('alice',s.id,firstAction,input);assert.equal(retry.duplicate,true);assert.deepEqual(retry.answer,accepted.answer);
  for(const action of ['answer','mc-skip'])await assert.rejects(s.games.act('alice',s.id,action,{index:1,requestId:'future_version_attempt',...(action==='answer'?{selectedOption:0}:{})}),/unavailable answer version/);
  const view=await s.games.act('alice',s.id,'view');assert.equal(view.game.status,'active');assert.deepEqual(view.progress.reviews,{});
  for(const action of ['complete','claim'])await assert.rejects(s.games.act('alice',s.id,action),/unavailable answer version/);
  s.store.find=async()=>[{id:s.id,data:await s.raw()}];await s.games.sync('alice');
  assert.deepEqual([...s.store.docs],before,'no timeout writes, ratings or counter changes under an unknown version');
  const set=await s.games.storeQuestions('alice','test','integration','easy',[mcQuestion(8)]);
  assert.equal((await s.games.createGame('alice',set.questionSetId,'test',{})).game.mcSkipVersion,1);
  assert.deepEqual(await s.raw(),raw,'sync during new creation also preserves the unknown round');
 }
 for(const action of ['answer','mc-skip']){
  const finished=await modeSetup('test',{questions:[mcQuestion()]}),input={index:0,requestId:'finished_version_receipt',...(action==='answer'?{selectedOption:0}:{})};
  const original=await finished.games.act('alice',finished.id,action,input),raw=await finished.raw();assert.equal(raw.status,'finished');
  raw.mcSkipVersion=2;finished.store.docs.set(`gameSecrets/${finished.id}`,raw);const before=clone([...finished.store.docs]);
  const recovered=await finished.games.act('alice',finished.id,action,input);assert.equal(recovered.duplicate,true);assert.deepEqual(recovered.answer,original.answer);assert.deepEqual(recovered.receipt,original.receipt);
  assert.deepEqual((await finished.games.act('alice',finished.id,'claim')).receipt,original.receipt);
  assert.equal((await finished.games.act('alice',finished.id,'view')).game.status,'finished');assert.deepEqual([...finished.store.docs],before);
 }
 const s=await modeSetup('test'),input={index:0,source:'z',requestId:'saved_neutral_receipt'};
 const original=await s.games.act('alice',s.id,'fr-submit',input),raw=await s.raw();raw.mcSkipVersion=2;s.store.docs.set(`gameSecrets/${s.id}`,raw);
 const before=clone([...s.store.docs]);
 assert.deepEqual((await s.games.act('alice',s.id,'fr-submit',input)).verdict,original.verdict);
 for(const action of ['fr-submit','fr-skip','fr-reveal'])await assert.rejects(s.games.act('alice',s.id,action,{index:0,requestId:'new_unknown_attempt',...(action==='fr-submit'?{source:'1/2'}:{})}),/unavailable answer version/);
 assert.deepEqual([...s.store.docs],before);
});

test('unknown present answer versions prevent new competitive admission but preserve existing lobby recovery',async()=>{
 for(const mode of ['pvp','multiplayer']){
  const s=await modeSetup(mode,{questions:[mcQuestion()],activate:false}),raw=await s.raw();raw.mcSkipVersion=2;
  raw.competitiveRoom.selectionHash=await competitiveSelectionHash(raw.questions,raw.roundSnapshot,undefined,raw.questionMix,2);
  s.store.docs.set(`gameSecrets/${s.id}`,raw);const before=clone([...s.store.docs]);
  await assert.rejects(s.games.act('bobby',s.id,'join',{mode,seatOperationId:'future_guest_visit'}),/unavailable answer version/);
  if(mode==='multiplayer')await assert.rejects(s.games.act('alice',s.id,'start'),/unavailable answer version/);
  const recovered=await s.games.act('alice',s.id,'join',{mode,seatOperationId:'mixed-room-operation'});assert.equal(recovered.game.status,'waiting');assert(recovered.lobbyVisitId);
  assert.deepEqual([...s.store.docs],before);
  assert.equal((await s.games.act('alice',s.id,'leave',{seatOperationId:'mixed-room-operation'})).left,true);
  assert.equal((await s.raw()).status,'cancelled');assert.equal((await s.store.get('bankRecent/alice')).reservations.length,0);
  const closed=clone([...s.store.docs]);assert.equal((await s.games.act('alice',s.id,'leave',{seatOperationId:'mixed-room-operation'})).left,true);assert.deepEqual([...s.store.docs],closed);
 }
});

test('MC skip API validates its actor-bound input and cannot forge account totals',async()=>{
 const s=await modeSetup('test',{questions:[mcQuestion()]}),api=createGameApi({store:s.store,now:s.now,verify:async token=>({sub:token}),select:async()=>{throw Error('No selection');},quota:async()=>true});
 const call=async(resource,body,uid='alice')=>api(resource,new Request('https://test.invalid/api/'+resource,{method:'POST',headers:{authorization:'Bearer '+uid,'content-type':'application/json'},body:JSON.stringify(body)}));
 const before=clone([...s.store.docs]);
 for(const body of [{index:0},{index:0,requestId:'x'},{index:-1,requestId:'invalid_index'},{index:0,requestId:'extra_grade',correct:true},{index:0,requestId:'extra_choice',selectedOption:0}])assert.equal((await call('games',{action:'mc-skip',gameId:s.id,...body})).status,400);
 assert.equal((await call('games',{action:'mc-skip',gameId:s.id,index:0,requestId:'wrong_player'},'outsider')).status,403);
 assert.equal((await call('profile',{patch:{multipleChoiceSkipped:999}})).status,400);
 assert.deepEqual([...s.store.docs],before);
 const response=await call('games',{action:'mc-skip',gameId:s.id,index:0,requestId:'valid_mc_skip'});assert.equal(response.status,200);assert.equal((await response.json()).answer.finalization,'skipped');
});

test('late MC skip cannot manufacture a final answer, skipped counter or practice day',async()=>{
 const s=await modeSetup('rapid',{questions:[mcQuestion()]});const raw=await s.raw();s.advance(raw.deadline-s.now());
 const result=await s.games.act('alice',s.id,'mc-skip',{index:0,requestId:'late_mc_skip'}),profile=await s.store.get('users/alice');
 assert.equal(result.game.status,'finished');assert.equal(result.answer,null);assert.deepEqual(result.progress.answers,{});assert.equal(result.receipt.counted,false);
 assert.equal(profile.multipleChoiceSkipped,undefined);assert.equal(profile.gameplayActivity,undefined);assert.equal(profile.xp,0);assert.equal(profile.gamesPlayed,0);
});

test('an accepted incorrect MCQ starts activity; rejection and tomorrow’s duplicate do not', async () => {
 const s = await modeSetup('test', {questions: [mcQuestion(0), mcQuestion(1)]});
 await assert.rejects(s.games.act('alice', s.id, 'answer', {index: 1, selectedOption: 0}), error => error.status === 409);
 assert.equal((await s.store.get('users/alice')).gameplayActivity, undefined);
 const request = {index: 0, selectedOption: 1, requestId: 'wrong_mc_activity'};
 const wrong = await s.games.act('alice', s.id, 'answer', request);
 assert.equal(wrong.answer.correct, false);
 const first = (await s.store.get('users/alice')).gameplayActivity;
 assert.equal(first.firstTrackedAt, wrong.answer.acceptedAt);
 assert.equal(first.practiceDays, 1);
 assert.equal((await s.store.get('users/alice')).xp, 0);
 s.advance(86_400_000);
 assert.equal((await s.games.act('alice', s.id, 'answer', request)).duplicate, true);
 assert.deepEqual((await s.store.get('users/alice')).gameplayActivity, first);
 const next = await s.games.act('alice', s.id, 'answer', {index: 1, selectedOption: 0, requestId: 'next_mc_activity'});
 const after = await s.store.get('users/alice');
 assert.equal(after.gameplayActivity.practiceDays, 2);
 assert.equal(after.gameplayActivity.currentStreak, 2);
 assert.equal(after.gameplayActivity.firstTrackedAt, first.firstTrackedAt);
 assert.equal(after.gameplayActivity.lastPracticeDay, Math.floor(next.answer.acceptedAt / 86_400_000));
});

test('a transaction retry crossing UTC midnight records the successful acceptance time for either format', async () => {
 for (const freeResponse of [false, true]) {
  const s = await modeSetup('test', {questions: [freeResponse ? question() : mcQuestion()]});
  s.advance(86_400_000 - 1 - s.now());
  const transaction = s.store.transaction.bind(s.store);
  s.store.retry = 1;
  s.store.transaction = (callback, ...rest) => transaction(async tx => {
   const result = await callback(tx);
   s.advance(1); // The first callback's writes are discarded by this fixture.
   return result;
  }, ...rest);
  const result = await s.games.act('alice', s.id, freeResponse ? 'fr-submit' : 'answer', {
   index: 0, requestId: 'retry_midnight_answer', ...(freeResponse ? {source: '1/2'} : {selectedOption: 0}),
  });
  const activity = (await s.store.get('users/alice')).gameplayActivity;
  assert.equal(result.answer.acceptedAt, 86_400_000);
  assert.equal(activity.firstTrackedAt, result.answer.acceptedAt);
  assert.equal(activity.lastPracticeDay, 1);
  assert.equal(activity.practiceDays, 1);
  if (freeResponse) assert.equal((await s.store.get(`frSubmissions/alice_${s.id}_retry_midnight_answer`)).at, activity.firstTrackedAt);
 }
});

for (const mode of ['test', 'rapid', 'pvp', 'multiplayer']) test(`${mode}: both formats award ordinary topic XP and one day of activity across retries`, async () => {
 const s = await modeSetup(mode);
 s.advance(3000);
 const prior = await s.store.get('users/alice');
 s.store.docs.set('users/alice', {...prior, xp: 7, topicXp: {integration: 3, limits: 4}});
 const request = {index: 0, source: '1/2', requestId: 'topic_xp_fr_answer'};
 s.store.retry = 2;
 const fr = await s.games.act('alice', s.id, 'fr-submit', request);
 let profile = await s.store.get('users/alice');
 assert.equal(profile.xp, 17);
 assert.deepEqual(profile.topicXp, {integration: 13, limits: 4});
 assert.equal(profile.gameplayActivity.firstTrackedAt, fr.answer.acceptedAt);
 assert.equal((await s.games.act('alice', s.id, 'fr-submit', request)).duplicate, true);
 const results = await Promise.all([0, 1].map(() => s.games.act('alice', s.id, 'answer',
  {index: 1, selectedOption: 0, requestId: 'topic_xp_mc_answer'})));
 assert.equal(results.filter(result => result.duplicate).length, 1);
 profile = await s.store.get('users/alice');
 assert.equal(profile.xp, 27);
 assert.deepEqual(profile.topicXp, {integration: 23, limits: 4});
 assert.equal(profile.answeredQuestions, 1);
 assert.equal(profile.freeResponseStats.graded, 1);
 assert.equal(profile.gameplayActivity.practiceDays, 1);
 assert.equal(profile.gameplayActivity.currentStreak, 1);
 assert.equal((await s.store.get('users_public/alice')).gameplayActivity, undefined);
 if (['pvp', 'multiplayer'].includes(mode)) {
  s.advance((await s.raw()).deadline - s.now());
  await s.games.act('bobby', s.id, 'complete');
  assert.equal((await s.store.get('users/bobby')).gameplayActivity, undefined, 'settlement does not credit an inactive competitor');
 }
});

for(const mode of ['pvp','multiplayer'])test(`${mode} preserves one mixed set, per-player attempts, hidden solutions and exact-once settlement`,async()=>{
 const s=await modeSetup(mode);s.advance(3000);
 const initial=await s.raw(),order=initial.questions.map(q=>q.problemId);
 assert.equal(initial.freeResponseModeVersion,1);assert.deepEqual(initial.players,['alice','bobby']);
 for(const uid of initial.players){
  const view=await s.games.act(uid,s.id,'view');assert.deepEqual(view.game.questions.map(q=>q.problemId),order);
  assert.deepEqual(view.progress.reviews,{});assert.equal(view.game.questions[0].freeResponse,undefined);
  assert.equal((await s.store.get(`bankRecent/${uid}`)).reservations.length,2);
 }
 await assert.rejects(s.games.act('outsider',s.id,'fr-submit',{index:0,source:'1/2',requestId:'outsider_request'}),e=>e.status===403);
 await assert.rejects(s.games.act('alice',s.id,'fr-reveal',{index:0,requestId:'early_reveal'}),e=>e.status===409);
 await assert.rejects(s.games.act('alice',s.id,'answer',{index:1,selectedOption:0}),e=>e.status===409);
 const neutral=await s.games.act('alice',s.id,'fr-submit',{index:0,source:'z',requestId:'neutral_answer'});
 assert.equal(neutral.answer,null);assert.equal(neutral.game.scores.alice,0);assert.equal(neutral.progress.freeResponseSummary.ungradedSubmissions,1);
 assert.equal((await s.games.act('bobby',s.id,'view')).progress.freeResponseSummary.ungradedSubmissions,0);
 s.store.retry=3;
 await Promise.all(['alice','bobby'].map(uid=>s.games.act(uid,s.id,'fr-submit',{index:0,source:'1/2',requestId:'shared_request_id'})));
 const first=await s.games.act('alice',s.id,'view');assert.deepEqual(first.progress.reviews,{});
 assert.equal(first.progress.freeResponseSummary.graded,1);assert.equal(first.progress.freeResponseSummary.ungradedSubmissions,1);
 assert.equal((await s.games.act('bobby',s.id,'view')).progress.freeResponseSummary.ungradedSubmissions,0);
 for(const uid of ['alice','bobby']){
  const retries=await Promise.all([0,1].map(()=>s.games.act(uid,s.id,'fr-submit',{index:0,source:'1/2',requestId:'shared_request_id'})));
  assert(retries.every(result=>result.duplicate));assert.equal((await s.store.get(`users/${uid}`)).xp,10);
 }
 const alice=await s.games.act('alice',s.id,'answer',{index:1,selectedOption:0});
 assert.equal(alice.game.status,'active');assert.deepEqual(alice.progress.reviews,{});
 const bob=await s.games.act('bobby',s.id,'answer',{index:1,selectedOption:1});
 assert.equal(bob.game.status,'finished');assert.equal(bob.progress.reviews[0].canonicalAnswer,'1/2');
 const ended=await s.raw();assert.deepEqual(ended.questions.map(q=>q.problemId),order);
 for(const uid of ended.players){
  const profile=await s.store.get(`users/${uid}`);assert.equal(profile.freeResponseStats.rounds,1);assert.equal(profile.freeResponseStats.graded,1);
  assert.equal(profile.answeredQuestions,1);assert.equal(profile.gamesPlayed,1);assert.equal(ended.receipts[uid].statisticsKind,'mixed');assert(profile.rating>=0);
 }
 assert.deepEqual(ended.frAttemptCountsByPlayer,{alice:{0:2},bobby:{0:1}});assert.equal(ended.frAttemptCounts,undefined);
 assert(!JSON.stringify(publicGame(ended)).includes('neutral_answer'));
 const manifest=await s.store.get(`replayManifests/${s.id}`);assert.equal(manifest.settings.freeResponseModeVersion,1);
 const events=[...s.store.docs].filter(([key])=>key.startsWith(`replayServer/${s.id}_`)).flatMap(([,chunk])=>chunk.events);
 assert.equal(events.filter(e=>e.type==='answer_ungraded'&&e.playerId==='alice').length,1);
 assert.equal(events.filter(e=>e.type==='answer_ungraded'&&e.playerId==='bobby').length,0);
 assert.equal(events.filter(e=>e.type==='answer_finalized').length,2);assert.equal(events.filter(e=>e.type==='round_end').length,1);
 const saved=clone([...s.store.docs]);await s.games.act('alice',s.id,'complete');await s.games.act('bobby',s.id,'claim');assert.deepEqual([...s.store.docs],saved);
});

test('Rapid applies the same wrong-answer clock penalty to FRQ and settles a deadline-crossing penalty once',async()=>{
 const s=await modeSetup('rapid');
 await assert.rejects(s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'before_countdown'}),e=>e.status===409);
 assert.equal((await s.store.get('users/alice')).gameplayActivity,undefined);
 s.advance(3000);const initial=await s.raw();
 const neutral=await s.games.act('alice',s.id,'fr-submit',{index:0,source:'z',requestId:'neutral_rapid'});
 assert.equal(neutral.answer,null);assert.equal(neutral.game.deadline,initial.deadline);
 s.advance(88000);
 const wrong=await s.games.act('alice',s.id,'fr-submit',{index:0,source:'1',requestId:'wrong_rapid'});
 assert.equal(wrong.answer.correct,false);assert.equal(wrong.game.deadline,initial.deadline-5000);
 assert.equal(wrong.game.status,'finished');assert.equal(wrong.game.logicalEndAt,s.now());assert.equal(wrong.game.scores.alice,0);
 const saved=clone([...s.store.docs]);const retry=await s.games.act('alice',s.id,'fr-submit',{index:0,source:'1',requestId:'wrong_rapid'});
 assert.equal(retry.duplicate,true);assert.deepEqual([...s.store.docs],saved);
});

test('late FRQ input settles an expired Rapid round without grading, exposure, rewards or a fictitious answer',async()=>{
 const s=await modeSetup('rapid');const initial=await s.raw();s.advance(93000);
 const result=await s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'late_rapid'});
 assert.equal(result.game.status,'finished');assert.equal(result.game.logicalEndAt,initial.deadline);assert.equal(result.answer,null);
 assert.equal((await s.store.get('users/alice')).xp,0);assert.equal((await s.raw()).answers.alice,undefined);
 assert.equal((await s.store.get('users/alice')).gameplayActivity,undefined);
 assert.equal(await s.store.get(`frSubmissions/alice_${s.id}_late_rapid`),null);
 assert((await s.store.get('bankRecent/alice')).exposures.every(e=>e.stage==='issued'));
});

test('new mixed Rapid rounds withhold solutions and reject reveal until the whole timed round finishes',async()=>{
 const s=await modeSetup('rapid');s.advance(3000);
 await assert.rejects(s.games.act('alice',s.id,'fr-reveal',{index:0,requestId:'rapid_early_reveal'}),e=>e.status===409);
 const first=await s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'rapid_saved_answer'});
 assert.equal(first.answer.correct,true);assert.equal(first.game.status,'active');assert.deepEqual(first.progress.reviews,{});
 assert.deepEqual((await s.store.get(`games/${s.id}/reviews/alice`)).reviews,{});
 const done=await s.games.act('alice',s.id,'answer',{index:1,selectedOption:0});assert.equal(done.game.status,'finished');
 assert.equal(done.progress.reviews[0].canonicalAnswer,'1/2');assert.equal(done.progress.reviews[1].correctIndex,0);
});

test('competitive FRQ skip is neutral and a final FRQ reaches the configured target with one settlement',async()=>{
 const s=await modeSetup('multiplayer',{settings:{winCondition:'first_to_n',targetScore:1,timeLimit:90,penalties:true}});
 const skipped=await s.games.act('alice',s.id,'fr-skip',{index:0,requestId:'neutral_skip'});
 assert.equal(skipped.answer.correct,undefined);assert.equal(skipped.game.scores.alice,0);assert.deepEqual(skipped.progress.reviews,{});
 const done=await s.games.act('bobby',s.id,'fr-submit',{index:0,source:'1/2',requestId:'target_answer'});
 assert.equal(done.game.status,'finished');assert.equal(done.game.endReason,'target_reached');assert.equal(done.game.scores.bobby,1);
 const alice=await s.store.get('users/alice');assert.equal(alice.freeResponseStats.graded,undefined);assert.equal(alice.freeResponseStats.skipped,1);assert.equal(alice.answeredQuestions,0);
});

test('a new competitive FRQ round requires its saved mode policy, and one player cannot consume another retry allowance',async()=>{
 const s=await modeSetup('pvp');s.advance(3000);
 for(let i=0;i<16;i++){
  if(i===12)s.advance(60001);
  await s.games.act('alice',s.id,'fr-submit',{index:0,source:'z',requestId:`invalid_player_${i}`});
 }
 await assert.rejects(s.games.act('alice',s.id,'fr-submit',{index:0,source:'1/2',requestId:'limited_alice'}),e=>e.status===429);
 const other=await s.games.act('bobby',s.id,'fr-submit',{index:0,source:'1/2',requestId:'unlimited_bobby'});assert.equal(other.answer.correct,true);
 const game=await s.raw();delete game.freeResponseModeVersion;s.store.docs.set(`gameSecrets/${s.id}`,game);
 const writes=s.store.writes;await assert.rejects(s.games.act('alice',s.id,'fr-skip',{index:0,requestId:'unbound_mode'}),e=>e.status===409);assert.equal(s.store.writes,writes);
});
test('mixed rounds preserve configuration and settle separate stats for either last-question format',async()=>{
 for(const order of ['mcq-first','frq-first']){
  const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
  const mix={multipleChoice:1,freeResponse:1,order},qs=order==='mcq-first'?[mcQuestion(),question()]:[question(),mcQuestion()];
  const set=await games.storeQuestions('alice','test','integration','easy',qs,'none',undefined,mix,await selectionHistoryToken({}));await games.createGame('alice',set.questionSetId,'test',{});
  const view=await games.act('alice',set.questionSetId,'view');assert.equal(view.game.responseFormat,'mixed');assert.deepEqual(view.game.questionMix,mix);assert.equal(view.progress.freeResponseSummary.total,1);
  for(let i=0;i<2;i++){
   const isFr=qs[i].responseFormat==='free-response';
   await assert.rejects(games.act('alice',set.questionSetId,isFr?'answer':'fr-submit',isFr?{index:i,selectedOption:0}:{index:i,source:'1/2',requestId:`wrong_type_${i}`}),isFr?/mathematical answer/:/answer cannot be submitted for the saved question/);
   store.retry=2;
   const input=isFr?{index:i,source:'1/2',requestId:`mixed_answer_${i}`}:{index:i,selectedOption:0,requestId:`mixed_answer_${i}`};
   const result=await games.act('alice',set.questionSetId,isFr?'fr-submit':'answer',input);assert.equal(result.answer.correct,true);
   assert.equal((await games.act('alice',set.questionSetId,isFr?'fr-submit':'answer',input)).duplicate,true);
  }
  const profile=await store.get('users/alice'),game=await store.get(`gameSecrets/${set.questionSetId}`);
  assert.equal(profile.xp,20);assert.equal(profile.answeredQuestions,1);assert.equal(profile.correctAnswers,1);assert.equal(profile.gamesPlayed,1);assert.equal(profile.freeResponseStats.graded,1);assert.equal(profile.freeResponseStats.correct,1);assert.equal(profile.freeResponseStats.rounds,1);
  assert.equal(game.status,'finished');assert.equal(game.replayVersion,2);assert.equal(game.receipts.alice.statisticsKind,'mixed');assert.equal(game.receipts.alice.ratingChange,0);
  const replay=await store.get(`replayContent/${set.questionSetId}`);assert.deepEqual(replay.questions.map(q=>q.problemId),qs.map(q=>q.problemId));assert.deepEqual((await store.get(`replayManifests/${set.questionSetId}`)).settings.questionMix,mix);
  assert.equal((await games.act('alice',set.questionSetId,'view')).progress.freeResponseSummary.total,1);
  const replayApi=createReplayApi({store,verify:async()=>({sub:'alice'}),now:()=>1000000});
  const data=await loadReplay(set.questionSetId,async body=>{const response=await replayApi(new Request('https://test.invalid/api/replay',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify(body)}));assert.equal(response.status,200);return response.json();});
  assert.equal(roundAnalysis(data).formats.length,2);assert(roundAnalysis(data).formats.every(f=>f.attempted===1&&f.correct===1));
 }
});
test('mixed completion with a skipped FRQ keeps it outside both accuracy denominators',async()=>{
 const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
 const set=await games.storeQuestions('alice','test','integration','easy',[mcQuestion(),question()],'none',undefined,{multipleChoice:1,freeResponse:1,order:'mcq-first'},await selectionHistoryToken({}));await games.createGame('alice',set.questionSetId,'test',{});
 await games.act('alice',set.questionSetId,'answer',{index:0,selectedOption:0});
 const result=await games.act('alice',set.questionSetId,'fr-skip',{index:1,requestId:'mixed_skip'});assert.equal(result.progress.freeResponseSummary.graded,0);assert.equal(result.progress.freeResponseSummary.skipped,1);assert.equal(result.progress.freeResponseSummary.total,1);
 const profile=await store.get('users/alice');assert.equal(profile.correctAnswers,1);assert.equal(profile.answeredQuestions,1);assert.equal(profile.freeResponseStats.graded,undefined);assert.equal(profile.freeResponseStats.rounds,1);assert.equal(profile.gamesPlayed,1);
});
test('configured API validates mix, persists requested order and requires joint selection without fallback',async()=>{
 const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});let jointCalls=0,mcCalls=0,frCalls=0;
 const deps={store,verify:async()=>({sub:'alice'}),quota:async()=>true,now:()=>1000000,freeResponseEnabled:true,
  select:async()=>{mcCalls++;return{questions:[mcQuestion()],relaxation:'none'};},selectFreeResponse:async()=>{frCalls++;return{questions:[question()],relaxation:'none'};},
  selectMixed:async()=>{jointCalls++;return{questions:[question(),mcQuestion()],relaxation:'none'};}};
 const call=async(mix,extra={},override={})=>createGameApi({...deps,...override})('questions',new Request('https://test.invalid/api/questions',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify({mode:'test',category:'integration',difficulty:'easy',count:mix.multipleChoice+mix.freeResponse,questionMix:mix,...extra})}));
 for(const order of ['mcq-first','frq-first','uniform']){
  const mix={multipleChoice:1,freeResponse:1,order},response=await call(mix);assert.equal(response.status,200);
  const set=await store.get(`questionSets/${(await response.json()).questionSetId}`);assert.deepEqual(set.questionMix,mix);assert.equal(set.questions.filter(q=>q.responseFormat==='free-response').length,1);
  if(order!=='uniform')assert.equal(set.questions[0].responseFormat==='free-response',order==='frq-first');
 }
 assert.equal(jointCalls,3);assert.equal(mcCalls,0);assert.equal(frCalls,0);
 const mix={multipleChoice:1,freeResponse:1,order:'uniform'};
 for(const extra of [{count:3},{mode:'rapid',questionMix:{...mix,freeResponse:-1}},{responseFormat:'free-response'}])assert.equal((await call(mix,extra)).status,400);
 assert.equal((await call(mix,{}, {selectMixed:undefined})).status,409);assert.equal((await call(mix,{}, {freeResponseEnabled:false})).status,409);assert.equal(jointCalls,3);
 assert.equal((await call({multipleChoice:1,freeResponse:0,order:'uniform'})).status,200);assert.equal(mcCalls,1);
 assert.equal((await call({multipleChoice:0,freeResponse:1,order:'frq-first'})).status,200);assert.equal(frCalls,1);
 const duplicate={...mcQuestion(),lineageId:question().lineageId};
 const rejected=await call(mix,{}, {selectMixed:async()=>({questions:[question(),duplicate],relaxation:'none'})});
 assert.equal(rejected.status,409);
 assert.deepEqual(await rejected.json(),{code:'INSUFFICIENT_CONTENT',error:'There are too few different problems for this question mix. Try another mix.'});
});

test('joint catalog changes and insufficient capacity have distinct public errors without persistence',async()=>{
 const store=new MemoryStore();
 const body={mode:'test',category:'integration',difficulty:'easy',count:2,questionMix:{multipleChoice:1,freeResponse:1,order:'uniform'}};
 for(const [code,publicCode]of [['joint-catalog-changed','CONTENT_CHANGED'],['joint-insufficient-capacity','INSUFFICIENT_CONTENT']]){
  const api=createGameApi({store,verify:async()=>({sub:'alice'}),select:async()=>{throw Error('No substitution');},selectMixed:async()=>{throw new JointSelectionError(code);},freeResponseEnabled:true,quota:async()=>true});
  const result=await api('questions',new Request('https://test.invalid/api/questions',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify(body)}));
  assert.equal(result.status,409);assert.deepEqual(await result.json(),{error:new JointSelectionError(code).message,code:publicCode});assert.equal(store.writes,0);
 }
});

test('a full attempted-history buffer still serializes concurrent FR issuance',async()=>{
 const store=new MemoryStore(),now=1000000;
 const history=recordExposures({},'previous',Array.from({length:512},(_,i)=>({problemId:`previous-${i}`,familyId:'old-family',lineageId:`previous-${i}`})),'attempted',now);
 store.docs.set('bankRecent/alice',history);
 const games=createServerGames(store,()=>now),token=await selectionHistoryToken(history);
 const results=await Promise.allSettled([0,1].map(()=>games.storeQuestions('alice','test','integration','easy',[question()],'none',undefined,undefined,token)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.status===409).length,1);
 const saved=await store.get('bankRecent/alice');assert.deepEqual(saved.exposures,history.exposures);assert.equal(saved.issuanceGeneration,1);assert.notEqual(await selectionHistoryToken(saved),token);
 const displayed=recordExposures(saved,'previous',[{problemId:'previous-0',familyId:'old-family'}],'displayed',now+1);assert.equal(displayed.issuanceGeneration,1);
 for(const generation of [-1,1.5,Number.MAX_SAFE_INTEGER+1])await assert.rejects(selectionHistoryToken({...saved,issuanceGeneration:generation}),/issuance generation/);
});

test('concurrent FR and mixed selections cannot both commit against stale account history',async()=>{
 for(const mixed of [false,true]){
  const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
  const qs=mixed?[mcQuestion(),question()]:[question()];let arrivals=0,release;const barrier=new Promise(r=>release=r);
  const select=async()=>{if(++arrivals===2)release();await barrier;return{questions:qs,relaxation:'none'};};
  const api=createGameApi({store,now:()=>1000000,verify:async()=>({sub:'alice'}),select:async()=>{throw Error('No MC substitution');},selectFreeResponse:select,selectMixed:select,freeResponseEnabled:true,quota:async()=>true});
  const body={mode:'test',category:'integration',difficulty:'easy',count:qs.length,...(mixed?{questionMix:{multipleChoice:1,freeResponse:1,order:'mcq-first'}}:{responseFormat:'free-response'})};
  const call=()=>api('questions',new Request('https://test.invalid/api/questions',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify(body)}));
  const results=await Promise.all([call(),call()]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const rejected=await results.find(r=>r.status===409).json();assert.match(rejected.error,/history changed/);assert(!rejected.code,'A history conflict is not an insufficient-content claim');
  assert.equal([...store.docs.keys()].filter(k=>k.startsWith('questionSets/')).length,1);
  assert.equal((await store.get('bankRecent/alice')).exposures.length,qs.length);
 }
});
test('FR issuance requires a matching history token and rejects transaction-time history changes before writes',async()=>{
 const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
 const before=store.writes;
 await assert.rejects(games.storeQuestions('alice','test','integration','easy',[question()]),/history changed/);
 assert.equal(store.writes,before);
 const token=await selectionHistoryToken({});store.beforeTransaction=()=>store.docs.set('bankRecent/alice',{problems:['just-seen'],families:[]});
 await assert.rejects(games.storeQuestions('alice','test','integration','easy',[question()],'none',undefined,undefined,token),/history changed/);
 assert.equal(store.writes,before);assert.equal([...store.docs.keys()].filter(k=>k.startsWith('questionSets/')).length,0);
 const current=await selectionHistoryToken(await store.get('bankRecent/alice'));
 assert.match((await games.storeQuestions('alice','test','integration','easy',[question()],'none',undefined,undefined,current)).questionSetId,/^[a-f0-9]+$/);
});

test('FR issuance owns immutable selector history, input and returned snapshots',async()=>{
 const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
 store.docs.set('bankRecent/alice',{problems:['previous-task'],families:[]});
 const q=question(),mix={multipleChoice:0,freeResponse:1,order:'uniform'};
 const select=async(input,recent)=>{
  assert(Object.isFrozen(input));assert(Object.isFrozen(recent.problems));
  assert.throws(()=>recent.problems.length=0,TypeError);
  store.beforeTransaction=()=>{q.latexProblem='CHANGED-AFTER-VALIDATION';q.freeResponse.answer.expected='999';};
  return{questions:[q],relaxation:'none'};
 };
 const api=createGameApi({store,now:()=>1000000,verify:async()=>({sub:'alice'}),select:async()=>{throw Error('No MC substitution');},selectFreeResponse:select,freeResponseEnabled:true,quota:async()=>true});
 const res=await api('questions',new Request('https://test.invalid/api/questions',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify({mode:'test',category:'integration',difficulty:'easy',count:1,questionMix:mix})}));
 assert.equal(res.status,200);const set=await store.get('questionSets/'+(await res.json()).questionSetId);
 assert.equal(set.questions[0].latexProblem,question().latexProblem);assert.equal(set.questions[0].freeResponse.answer.expected,'1/2');assert.deepEqual(set.questionMix,mix);
 assert.match(set.issuanceBinding,/^[a-f0-9]{64}$/);
});
test('direct FR issuance detaches inputs before asynchronous work and recovers an acknowledged-late commit',async()=>{
 const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
 const original=store.transaction.bind(store);let calls=0;
 store.transaction=async fn=>{const first=await original(fn);calls++;await original(fn);return first;};
 const q=question(),token=await selectionHistoryToken({});
 const pending=games.storeQuestions('alice','test','integration','easy',[q],'none',undefined,undefined,token);
 q.latexProblem='MUTATED';q.freeResponse.answer.expected='999';
 const {questionSetId}=await pending;const set=await store.get('questionSets/'+questionSetId);
 assert.equal(set.questions[0].latexProblem,question().latexProblem);assert.equal(set.questions[0].freeResponse.answer.expected,'1/2');
 assert.equal(calls,1);assert.equal([...store.docs.keys()].filter(k=>k.startsWith('questionSets/')).length,1);assert.equal((await store.get('bankRecent/alice')).exposures.length,1);
});
test('new snapshots retain the actual FR or joint policy without relabeling historical MC defaults',async()=>{
 for(const policy of [undefined,'free-response-capped-v1','joint-capped-v1','joint-capped-v2','joint-capped-v3']){
  const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
  const diagnostics=policy?{policy,candidateCount:1,statements:3,payloadsDecoded:1,catalogFamilies:1,reservedRounds:1}:undefined;
  const set=await games.storeQuestions('alice','test','integration','easy',[question()],'none',diagnostics,undefined,await selectionHistoryToken({}));
  const saved=await store.get('questionSets/'+set.questionSetId);assert.equal(saved.roundSnapshot.selectionPolicy,policy??'unrecorded-v1');assert.equal(saved.roundSnapshot.schemaVersion,3);
 }
 const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});const mc=await games.storeQuestions('alice','test','integration','easy',[mcQuestion()]);assert.equal((await store.get('questionSets/'+mc.questionSetId)).roundSnapshot.selectionPolicy,'family-uniform-v1');
});

test('saved checker versions govern new attempts and exact receipt recovery without regrading replay history',async()=>{
 for(const version of [1,2]){
  const store=new MemoryStore(),games=createServerGames(store,()=>1000000);await games.profile('alice',{});
  const q=question();q.parserVersion=q.freeResponse.parserVersion=`bounded-latex-${version}`;q.graderVersion=q.freeResponse.graderVersion=`exact-algebra-${version}`;
  if(version===2)q.freeResponse.allowedOperators=[...OPERATORS,'root'];
  const set=await games.storeQuestions('alice','test','integration','easy',[q],'none',undefined,undefined,await selectionHistoryToken({}));await games.createGame('alice',set.questionSetId,'test',{});
  const input={index:0,source:String.raw`\sqrt[3]{1/8}`,requestId:`version_${version}_attempt`};
  const first=await games.act('alice',set.questionSetId,'fr-submit',input),receipt=await store.get(`frSubmissions/alice_${set.questionSetId}_${input.requestId}`);
  assert.equal(first.verdict.outcome,version===1?'invalid':'correct');
  assert.equal(first.verdict.version,`exact-algebra-${version}`);
  const duplicate=await games.act('alice',set.questionSetId,'fr-submit',input);assert.equal(duplicate.duplicate,true);assert.deepEqual(duplicate.verdict,receipt.outcome);
  assert.deepEqual(await store.get(`frSubmissions/alice_${set.questionSetId}_${input.requestId}`),receipt);
  assert.equal((await store.get('users/alice')).xp,version===1?0:10);
  if(version===1){
   const next=await games.act('alice',set.questionSetId,'fr-submit',{...input,requestId:'version_1_new_attempt'});assert.equal(next.verdict.outcome,'invalid');
   await games.act('alice',set.questionSetId,'fr-skip',{index:0,requestId:'version_1_skip'});
  }
  const privateGame=await store.get(`gameSecrets/${set.questionSetId}`),content=await store.get(`replayContent/${set.questionSetId}`);
  assert.deepEqual(content.questions[0].freeResponse,privateGame.questions[0].freeResponse);
  assert.equal(content.questions[0].graderVersion,`exact-algebra-${version}`);
  const replayApi=createReplayApi({store,now:()=>1000000,verify:async()=>({sub:'alice'})});
  const replay=await loadReplay(set.questionSetId,async body=>{const response=await replayApi(new Request('https://test.invalid/api/replay',{method:'POST',headers:{authorization:'Bearer alice','content-type':'application/json'},body:JSON.stringify(body)}));assert.equal(response.status,200);return response.json();});
  const outcomes=replay.events.filter(e=>e.type==='answer_ungraded'||e.type==='answer_finalized');
  assert(outcomes.length>0);assert.equal(replay.content.questions[0].graderVersion,`exact-algebra-${version}`);
  assert.equal((await store.get('users/alice')).xp,version===1?0:10);
 }
});
