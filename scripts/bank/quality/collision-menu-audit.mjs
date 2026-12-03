// Source-bound review of displayed harmonic sticky-particle collision menus.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {add, sub, mul, div, cmp, rat, key, ZERO, ONE} from '../../../lib/math-answer/v2/rational.mjs';
import {auditDisplayedMenus} from './limit-menu-audit.mjs';

const family = 'm4-r9-mo-harmonic-sticky-collision-loss';
const square = value => mul(value,value);

function literal(text) {
  if (/^\+?\d+$/.test(text)) return rat(text);
  const m = /^\\(?:d?frac)\{(\d+)\}\{([1-9]\d*)\}$/.exec(text);
  return m ? rat(m[1],m[2]) : null;
}

export function predictSmallerAddend(choices) {
  if (choices.length !== 4) return null;
  const values = choices.map(c => literal(c.math.trim()));
  if (values.some(x => !x) || new Set(values.map(key)).size !== 4) return null;
  const smaller = new Set();
  for (const [a,x] of values.entries()) for (const [b,y] of values.entries()) {
    if (cmp(x,y) >= 0) continue;
    const total = add(x,y);
    if (values.some((z,i) => i !== a && i !== b && cmp(z,total) === 0)) smaller.add(choices[a].choiceId);
  }
  return smaller.size === 1 ? [...smaller][0] : null;
}

// A cluster follows its mass-weighted affine trajectory in tangent time. At
// contact the physical velocity differences are scaled by sec(t), so each
// event has its own kinetic-energy multiplier (1+tan(t)^2)/2.
export function collisionEnergies(positions, velocities, masses) {
  if (positions.length < 2 || velocities.length !== positions.length || masses.length !== positions.length ||
      positions.some((x,i) => i && x <= positions[i-1]) || masses.some(m => m <= 0n)) throw Error('Invalid particle data');
  let blocks = masses.map((mass,i) => ({mass,initial: mass*positions[i],slope: mass*velocities[i]}));
  const straightEnergy = list => list.reduce((s,g) => add(s,rat(g.slope**2n,g.mass)),ZERO);
  const incomingEnergy = list => list.reduce((s,g) => add(s,rat((g.slope-g.initial)**2n,4n*g.mass)),ZERO);
  const position = (g,time) => add(rat(g.initial,g.mass),mul(time,rat(g.slope,g.mass)));
  let time = ZERO, earlier = ZERO;
  while (blocks.length > 1) {
    let next = null;
    for (let i=1; i<blocks.length; i++) {
      const left=blocks[i-1], right=blocks[i];
      const closing=sub(rat(left.slope,left.mass),rat(right.slope,right.mass));
      if (cmp(closing,ZERO) <= 0) continue;
      const contact=div(sub(rat(right.initial,right.mass),rat(left.initial,left.mass)),closing);
      if (cmp(contact,time) <= 0) throw Error('Unresolved simultaneous collision');
      if (next === null || cmp(contact,next) < 0) next=contact;
    }
    if (next === null || cmp(next,ONE) > 0) break;
    const groups=[];
    for (const block of blocks) {
      const last=groups.at(-1);
      if (last && cmp(position(last[0],next),position(block,next)) === 0) last.push(block);
      else groups.push([block]);
    }
    const merged=groups.map(group => group.reduce((a,b) =>
      ({mass:a.mass+b.mass, initial:a.initial+b.initial, slope:a.slope+b.slope})));
    const drop=mul(div(add(ONE,square(next)),rat(2)),sub(straightEnergy(blocks),straightEnergy(merged)));
    if (cmp(next,ONE) === 0) return {earlier, target:drop, through:add(earlier,drop),
      allIncoming:incomingEnergy(blocks), mergingIncoming:incomingEnergy(groups.filter(g=>g.length>1).flat())};
    earlier=add(earlier,drop);
    blocks=merged;
    time=next;
  }
  return {earlier,target:ZERO,through:earlier,allIncoming:incomingEnergy(blocks),mergingIncoming:ZERO};
}

function parseStatement(statement) {
  const match = /initial positions \}\(([-\d,]+)\)\\textnormal\{, velocities \}\(([-\d,]+)\)\\textnormal\{, and masses \}\(([-\d,]+)\)/.exec(statement);
  if (!match || !statement.includes('\\ddot x=-x') || !statement.includes('t=\\pi/4')) throw Error('Unrecognized oscillator statement');
  return match.slice(1).map(xs => xs.split(',').map(x => BigInt(x)));
}

const labels = new Map([
  ['Measure the cumulative loss strictly before the specified instant.', ['earlier']],
  ['Include kinetic energy dissipated in all earlier cluster mergers.', ['through']],
  // The original note does not specify whether it includes untouched clusters.
  // Check both physically meaningful totals and retain their names in the report.
  ['Discard the kinetic energy retained by outgoing aggregates.', ['allIncoming','mergingIncoming']]
]);

export function auditCollisionMenus(records) {
  const rule = 'smaller-addend-of-displayed-sum-v1';
  const matches = records.filter(r => r.familyId === family), others = records.filter(r => r.familyId !== family);
  const all = auditDisplayedMenus(records,rule,predictSmallerAddend);
  function scoped(rows) {
    const ids = new Set(rows.map(r => r.problemId+'@'+r.problemRevision));
    const predictions = all.predictions.filter(r => ids.has(r.problemId+'@'+r.problemRevision));
    const correct = predictions.filter(r => r.matched).length;
    return {records:rows.length, correct, incorrect:predictions.length-correct, abstentions:rows.length-predictions.length, predictions};
  }
  const physical = matches.map(r => {
    const energy=collisionEnergies(...parseStatement(r.statement));
    const checked=[], unreviewed=[];
    for (const c of r.choices) {
      const quantities=c.choiceId===r.answerChoiceId ? ['target'] : labels.get(c.misconception);
      if (!quantities) {
        unreviewed.push({choiceId:c.choiceId, label:c.misconception ?? null, displayed:c.math, reason:'unrecognized-feedback'});
        continue;
      }
      const value=literal(c.math.trim());
      checked.push({choiceId:c.choiceId, label:c.misconception, displayed:c.math,
        expected:quantities.map(q=>({quantity:q,value:key(energy[q])})), matched:!!value && quantities.some(q=>cmp(value,energy[q])===0)});
    }
    return {problemId:r.problemId,problemRevision:r.problemRevision,contentHash:r.contentHash,checked,unreviewed};
  });
  return {rule, family, matchingFamily:scoped(matches), otherFamilies:scoped(others),physical};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input,output]=process.argv.slice(2);
  if (!input || !output) throw Error('Supply served JSONL and a new report path.');
  const bytes=readFileSync(input);
  const records=bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const report={sourceSHA256:createHash('sha256').update(bytes).digest('hex'),...auditCollisionMenus(records)};
  writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}
