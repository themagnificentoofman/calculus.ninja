import assert from 'node:assert/strict';
import test from 'node:test';
import {auditVarianceMenus, predictVarianceChoice} from '../scripts/bank/quality/variance-menu-audit.mjs';

const menu = values => values.map((math,i) => ({math,choiceId:String(i)}));

test('recover variance from four exact rational roles independently of option order', () => {
  const choices = menu(['\\frac{9}{4}', '1', '\\frac{3}{2}', '\\frac{13}{4}']);
  assert.equal(predictVarianceChoice(choices),'1');
  assert.equal(predictVarianceChoice(choices.toReversed()),'1');
  const mean = 2n**80n+3n;
  assert.equal(predictVarianceChoice(menu([String(mean),String(mean**2n),String(mean**2n+7n),'7'])),'3');
});

test('abstain on missing or overlapping roles, unsupported values, or equal alternatives', () => {
  for (const values of [
    ['3','9','14','6'], ['2','4','6','2'], ['2','4','6','\\frac{4}{2}'],
    ['1','2','3','4'], ['2','4','13','\\frac{1}{0}'], ['2','4','13','9+0'],
    ['2','4','13','-9'], ['2','4','13'], ['2','4','13','1 3'],
  ]) assert.equal(predictVarianceChoice(menu(values)),null);
});

test('report matches, distractor predictions and abstentions in their reviewed contexts', () => {
  const sample = {problemId:'example',problemRevision:1,contentHash:'1'.repeat(64),
    familyId:'m4-r9-hitting-time-dispersion',choices:menu(['3','9','14','5']),answerChoiceId:'3'};
  const report = auditVarianceMenus([sample,
    {...sample,problemId:'different-moment',familyId:'different-statistic',answerChoiceId:'0'},
    {...sample,problemId:'changed-options',choices:menu(['3','9','14','6'])}]);
  assert.equal(report.matchingFamily.correct,1);
  assert.equal(report.matchingFamily.abstentions,1);
  assert.equal(report.otherFamilies.incorrect,1);
  assert.equal(report.otherFamilies.predictions[0].prediction,'3');
  assert.throws(() => auditVarianceMenus([sample,sample]),/Invalid source/);
  assert.throws(() => auditVarianceMenus([sample,{...sample,familyId:'other'}]),/Invalid source/);
});
