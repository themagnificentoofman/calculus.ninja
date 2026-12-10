import test from 'node:test';
import assert from 'node:assert/strict';
import {recordGameplayActivity, currentGameplayStreak, isGameplayActivity} from '../lib/gameplay-activity.ts';

test('practice days use UTC boundaries, retain first activity and expire only the displayed current streak', () => {
  const profile = {}, firstAt = Date.parse('2026-12-08T23:59:59.999Z');
  recordGameplayActivity(profile, firstAt);
  const first = Object.freeze(profile.gameplayActivity);
  assert.equal(first.timeZone, 'UTC');
  assert.equal(first.practiceDays, 1);
  assert.equal(first.firstTrackedAt, firstAt);
  recordGameplayActivity(profile, firstAt - 86_400_000);
  recordGameplayActivity(profile, firstAt);
  assert.equal(profile.gameplayActivity, first, 'older or same-day observations preserve the saved record');

  // The local date is still December 8 at this explicit offset, but UTC has
  // entered December 9. Day attribution must not depend on the host timezone.
  recordGameplayActivity(profile, Date.parse('2026-12-08T18:00:00-06:00'));
  assert.equal(profile.gameplayActivity.practiceDays, 2);
  assert.equal(profile.gameplayActivity.currentStreak, 2);
  assert.equal(profile.gameplayActivity.bestStreak, 2);
  assert.equal(profile.gameplayActivity.firstTrackedAt, firstAt);
  assert.equal(currentGameplayStreak(profile.gameplayActivity, Date.parse('2026-12-10T23:59:59.999Z')), 2);
  const beforeGap = structuredClone(profile.gameplayActivity);
  assert.equal(currentGameplayStreak(profile.gameplayActivity, Date.parse('2026-12-11T00:00:00Z')), 0);
  assert.deepEqual(profile.gameplayActivity, beforeGap, 'opening the dashboard never resets saved history');
  recordGameplayActivity(profile, Date.parse('2026-12-11T01:00:00Z'));
  assert.equal(profile.gameplayActivity.practiceDays, 3);
  assert.equal(profile.gameplayActivity.currentStreak, 1);
  assert.equal(profile.gameplayActivity.bestStreak, 2);
  assert.equal(profile.gameplayActivity.firstTrackedAt, firstAt);
  assert.equal(currentGameplayStreak(profile.gameplayActivity, firstAt), 0, 'a clock before saved activity cannot extend it');
});

test('UTC day counting remains consecutive across daylight saving transitions', () => {
  const profile = {};
  recordGameplayActivity(profile, Date.parse('2026-03-08T23:30:00Z'));
  recordGameplayActivity(profile, Date.parse('2026-03-09T00:30:00Z'));
  assert.equal(profile.gameplayActivity.practiceDays, 2);
  assert.equal(profile.gameplayActivity.currentStreak, 2);
});

test('unavailable aggregate versions and malformed history remain unchanged', () => {
  const fresh = {};
  recordGameplayActivity(fresh, Date.parse('2026-12-08T12:00:00Z'));
  for (const saved of [null, undefined, {}, {...fresh.gameplayActivity, version: 2, futureHistory: ['retained']},
    {...fresh.gameplayActivity, timeZone: 'America/Chicago'}, {...fresh.gameplayActivity, practiceDays: 9},
    {...fresh.gameplayActivity, firstTrackedAt: NaN}]) {
    const profile = {gameplayActivity: saved};
    assert.equal(isGameplayActivity(saved), false);
    recordGameplayActivity(profile, Date.parse('2026-12-09T12:00:00Z'));
    assert.equal(profile.gameplayActivity, saved);
  }
  for (const at of [-1, NaN, Infinity, 0.5, 8_640_000_000_000_001]) {
    const profile = {};
    assert.throws(() => recordGameplayActivity(profile, at), /activity time/);
    assert.deepEqual(profile, {});
  }
});

test('aggregate consistency matches independently enumerated daily histories', () => {
  const firstTrackedAt = Date.parse('2026-12-08T12:00:00Z'), firstDay = Math.floor(firstTrackedAt / 86_400_000);
  for (let span = 1; span <= 8; span++) {
    const possible = new Set();
    // Enumerate actual calendars; both ends are observed practice days. Runs
    // come directly from the bit string, independently of the validator.
    for (let mask = 0; mask < 2 ** span; mask++) {
      const days = mask.toString(2).padStart(span, '0');
      if (!days.startsWith('1') || !days.endsWith('1')) continue;
      const runs = [...days.matchAll(/1+/g)].map(match => match[0].length);
      possible.add([runs.reduce((a, b) => a + b, 0), runs.at(-1), Math.max(...runs)].join(','));
    }
    for (let practiceDays = 1; practiceDays <= span; practiceDays++) {
      for (let currentStreak = 1; currentStreak <= practiceDays; currentStreak++) {
        for (let bestStreak = currentStreak; bestStreak <= practiceDays; bestStreak++) {
          const key = [practiceDays, currentStreak, bestStreak].join(',');
          const activity = {version: 1, timeZone: 'UTC', firstTrackedAt, lastPracticeDay: firstDay + span - 1,
            practiceDays, currentStreak, bestStreak};
          assert.equal(isGameplayActivity(activity), possible.has(key), `span ${span}; totals ${key}`);
        }
      }
    }
  }
});
