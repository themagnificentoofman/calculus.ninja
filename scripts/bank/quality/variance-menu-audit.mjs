// Offline check for a menu that supplies the moments needed to calculate its own variance.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {auditDisplayedMenus} from './limit-menu-audit.mjs';

const family = 'm4-r9-hitting-time-dispersion';

function nonnegativeRational(math) {
  const text = math.trim();
  if (/^\+?\d+$/.test(text)) return [BigInt(text), 1n];
  const match = /^\+?\\(?:d?frac)\{(\d+)\}\{(\d+)\}$/.exec(text);
  if (!match || BigInt(match[2]) === 0n) return null;
  return [BigInt(match[1]), BigInt(match[2])];
}

function equal([a,b], [c,d]) {
  return a*d === c*b;
}

export function predictVarianceChoice(choices) {
  if (choices.length !== 4) return null;
  const values = choices.map(c => nonnegativeRational(c.math));
  if (values.some(v => !v) || values.some((v,i) => values.slice(i+1).some(w => equal(v,w)))) return null;

  const predictions = new Set();
  for (const [meanIndex,[a,b]] of values.entries()) {
    const squareIndex = values.findIndex(value => equal(value,[a*a,b*b]));
    if (squareIndex < 0 || meanIndex === squareIndex) continue;
    const remaining = [0,1,2,3].filter(i => i !== meanIndex && i !== squareIndex);
    for (const varianceIndex of remaining) {
      const secondIndex = remaining.find(i => i !== varianceIndex);
      const [m,n] = values[secondIndex];
      const [s,t] = values[squareIndex];
      if (equal([m*t-s*n,n*t],values[varianceIndex])) predictions.add(choices[varianceIndex].choiceId);
    }
  }
  return predictions.size === 1 ? [...predictions][0] : null;
}

export function auditVarianceMenus(records) {
  const rule = 'mean-square-and-second-moment-v1';
  // The same four numbers can ask for a mean in another construction.
  // Retain those predictions and misses separately when screening a composed candidate.
  const result = auditDisplayedMenus(records,rule,predictVarianceChoice);
  function counts(matching) {
    const total = records.filter(row => (row.familyId === family) === matching).length;
    const predictions = result.predictions.filter(row => (row.familyId === family) === matching);
    const correct = predictions.filter(row => row.matched).length;
    return {rule, records:total, applicable:predictions.length, correct,
      incorrect:predictions.length-correct, abstentions:total-predictions.length, predictions};
  }
  return {family, matchingFamily:counts(true), otherFamilies:counts(false)};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input,output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Supply a served JSONL input and a new report path.');
  const bytes = readFileSync(input);
  const records = bytes.toString('utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const report = {...auditVarianceMenus(records),sourceSHA256:createHash('sha256').update(bytes).digest('hex')};
  writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}
