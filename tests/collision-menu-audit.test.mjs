import assert from 'node:assert/strict';
import test from 'node:test';
import {auditCollisionMenus, collisionEnergies, predictSmallerAddend} from '../scripts/bank/quality/collision-menu-audit.mjs';
import {key} from '../lib/math-answer/v2/rational.mjs';

const menu = values => values.map((math,i)=>({math,choiceId:String(i)}));
test('an exact, unique smaller addend predicts independently of the order and can also miss',()=>{
  const choices=menu(['\\frac{1}{3}','5','\\frac{16}{3}','7']);
  assert.equal(predictSmallerAddend(choices),'0');
  assert.equal(predictSmallerAddend(choices.toReversed()),'0');
  for(const values of [['1','2','3','5'],['2','4','8','16'],['0','2','3','7'],['2','3','5','\\frac{4}{2}'],['x','2','3','5']]) {
    assert.equal(predictSmallerAddend(menu(values)),null);
  }
  const sample={problemId:'sample',problemRevision:1,contentHash:'a'.repeat(64),familyId:'other',choices,answerChoiceId:'1'};
  assert.equal(auditCollisionMenus([sample]).otherFamilies.incorrect,1);
  assert.throws(()=>auditCollisionMenus([sample,sample]),/Invalid source/);
});

test('two separate equal-mass collisions distinguish physical loss, scaled slope loss and incoming energy',()=>{
  // The pairs meet at tangent times 1/2 and 1. Each pair reduces the sum of
  // squared slopes by two, so the physical losses are 5/4 and 2.
  const e=collisionEnergies([0n,1n,4n,6n],[2n,0n,2n,0n],[1n,1n,1n,1n]);
  assert.deepEqual(Object.fromEntries(Object.entries(e).map(([k,v])=>[k,key(v)])),
    {earlier:'5/4',target:'2/1',through:'13/4',allIncoming:'81/8',mergingIncoming:'10/1'});
  const statement='initial positions }(0,1,4,6)\\textnormal{, velocities }(2,0,2,0)\\textnormal{, and masses }(1,1,1,1); \\ddot x=-x, t=\\pi/4';
  const choices=menu(['2','4','\\frac{5}{4}','6']);
  const labels=['Correct value.','Include kinetic energy dissipated in all earlier cluster mergers.',
    'Measure the cumulative loss strictly before the specified instant.','Discard the kinetic energy retained by outgoing aggregates.'];
  choices.forEach((c,i)=>c.misconception=labels[i]);
  const sample={problemId:'oscillator',problemRevision:3,contentHash:'d'.repeat(64),familyId:'m4-r9-mo-harmonic-sticky-collision-loss',
    choices,answerChoiceId:'0',statement};
  assert.deepEqual(auditCollisionMenus([sample]).physical[0].checked.map(c=>c.matched),[true,false,true,false]);
  const unrecognized=choices.map((choice,i)=>i===2?{...choice,misconception:'A different physical claim.'}:choice);
  const record=auditCollisionMenus([{...sample,choices:unrecognized}]).physical[0];
  assert.equal(record.checked.length,3);
  assert.deepEqual(record.unreviewed,[{choiceId:'2',label:'A different physical claim.',displayed:'\\frac{5}{4}',reason:'unrecognized-feedback'}]);
  assert.deepEqual(record.checked[2].expected,[{quantity:'allIncoming',value:'81/8'},{quantity:'mergingIncoming',value:'10/1'}]);
  assert.throws(()=>auditCollisionMenus([{...sample,statement:'different clock'}]),/Unrecognized/);
});

test('a three-way simultaneous contact is one event; a later contact contributes nothing at the target',()=>{
  const atOne=collisionEnergies([0n,1n,2n],[2n,1n,0n],[1n,2n,1n]);
  assert.equal(key(atOne.target),'2/1');
  const later=collisionEnergies([0n,3n],[2n,0n],[1n,1n]);
  assert.equal(key(later.through),'0/1');
});
