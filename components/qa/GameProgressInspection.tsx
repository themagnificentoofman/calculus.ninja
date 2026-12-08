'use client';

import {useState, type ComponentProps} from 'react';
import {GameProgressStats} from '../GameProgressStats';

type ProgressProfile = ComponentProps<typeof GameProgressStats>['profile'];
const now = Date.UTC(2026, 11, 7, 18);
const day = Math.floor(now / 86_400_000);
const active: ProgressProfile = {
  answeredQuestions: 24,
  correctAnswers: 18,
  multipleChoiceSkipped: 6,
  freeResponseStats: {graded: 10, correct: 7, ungraded: 4, skipped: 2, revealed: 1},
  gameplayActivity: {version: 1, timeZone: 'UTC', firstTrackedAt: now - 50 * 86_400_000,
    lastPracticeDay: day, practiceDays: 16, currentStreak: 3, bestStreak: 6},
};
const fixtures: Record<string, ProgressProfile> = {
  'Recorded answers': active,
  'No graded answers': {answeredQuestions: 0, correctAnswers: 0},
  'Only skipped questions': {answeredQuestions: 0, correctAnswers: 0, multipleChoiceSkipped: 4,
    freeResponseStats: {skipped: 3, revealed: 1, ungraded: 2}},
  'Earlier answers without day history': {answeredQuestions: 24, correctAnswers: 18, freeResponseStats: {graded: 2, correct: 2}},
  'Expired streak': {...active, gameplayActivity: {...active.gameplayActivity!, lastPracticeDay: day - 3}},
  'Long totals': {...active, answeredQuestions: 1_234_567, correctAnswers: 1_000_000, multipleChoiceSkipped: 0,
    freeResponseStats: {graded: 987_654, correct: 800_000}},
  'Unavailable profile': null,
};

export function GameProgressInspection() {
  const [fixture, setFixture] = useState('Recorded answers');
  const [width, setWidth] = useState(384);
  return <section className="mx-auto max-w-4xl px-4 py-10">
    <h1 className="text-2xl font-bold">Development gameplay progress inspection</h1>
    <p className="mt-2 text-sm text-zinc-400">Actual home card with local fixture data. No profile writes, answers or XP. This page returns 404 in production.</p>
    <div className="my-6 flex flex-wrap gap-4">
      <label className="flex flex-col gap-2 text-sm">Progress fixture
        <select className="min-h-11 rounded-xl border border-zinc-700 bg-zinc-900 px-3" value={fixture} onChange={event => setFixture(event.target.value)}>
          {Object.keys(fixtures).map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-2 text-sm">Card width
        <select className="min-h-11 rounded-xl border border-zinc-700 bg-zinc-900 px-3" value={width} onChange={event => setWidth(Number(event.target.value))}>
          <option value={384}>Sidebar · 384 px</option>
          <option value={320}>Narrow · 320 px</option>
          <option value={720}>Wide · 720 px</option>
        </select>
      </label>
    </div>
    <div style={{width, maxWidth: '100%'}}><GameProgressStats profile={fixtures[fixture]} now={now}/></div>
  </section>;
}
