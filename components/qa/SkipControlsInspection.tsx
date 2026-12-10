'use client';

import {useState} from 'react';
import type {GameSession} from '@/lib/game-progress';
import {QuestionSkipControl} from '../QuestionSkipControl';
import {GameSaveError} from '../GameResultStatus';
import {LastAnswerReview, recordedAnswerReview} from '../LastAnswerReview';

export function SkipControlsInspection() {
  const [mode, setMode] = useState<GameSession['mode']>('test');
  const [format, setFormat] = useState<'multiple-choice' | 'free-response'>('multiple-choice');
  const [state, setState] = useState('Ready');
  const game: GameSession = {
    mode, status: state === 'Round finished' ? 'finished' : 'active', mcSkipVersion: state === 'Earlier round' ? undefined : 1,
    players: ['fixture'], scores: {fixture: 0},
    questions: [{responseFormat: 'multiple-choice', latexProblem: 'x+1=2', options: ['1', '2', '3', '4'],
      correctIndex: 0, explanation: [String.raw`\text{Subtract }1\text{ from each side: }x=1`], topic: 'integration', difficulty: 'easy'}],
    answers: {fixture: {0: {responseFormat: 'multiple-choice', finalization: 'skipped', outcome: 'skipped', xp: 0, timeMs: 1000}}},
  };
  const finalized = ['Skipped', 'Round finished'].includes(state);
  return <section id="skip-controls" className="mx-auto max-w-4xl px-4 py-10">
    <h2 className="text-2xl font-bold">Development skip control inspection</h2>
    <p className="mt-2 text-sm text-zinc-400">Actual shared skip control and a saved multiple-choice review with local fixtures. Clicking changes this preview only; no submission is sent.</p>
    <div className="my-6 flex flex-wrap gap-4">
      <label className="grid gap-2 text-sm">Mode<select value={mode} onChange={event => setMode(event.target.value as GameSession['mode'])} className="min-h-11 rounded-xl border border-zinc-700 bg-zinc-900 px-3">
        <option value="test">Test</option><option value="rapid">Rapid</option><option value="pvp">PvP</option><option value="multiplayer">Multiplayer</option>
      </select></label>
      <label className="grid gap-2 text-sm">Answer format<select value={format} onChange={event => setFormat(event.target.value as typeof format)} className="min-h-11 rounded-xl border border-zinc-700 bg-zinc-900 px-3">
        <option value="multiple-choice">Multiple choice</option><option value="free-response">Free response</option>
      </select></label>
      <label className="grid gap-2 text-sm">Skip state<select value={state} onChange={event => setState(event.target.value)} className="min-h-11 rounded-xl border border-zinc-700 bg-zinc-900 px-3">
        {['Ready', 'Saving', 'Retry after error', 'Skipped', 'Round finished', 'Earlier round'].map(value => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    <div className="max-w-sm rounded-3xl border border-zinc-800 bg-zinc-900/40 p-4 sm:p-6">
      <GameSaveError error={state === 'Retry after error' ? 'The response could not be confirmed. Retry to recover the saved result.' : ''} />
      {!finalized && <QuestionSkipControl game={game} responseFormat={format} pending={state === 'Saving'} onSkip={() => setState('Skipped')} />}
      {state === 'Earlier round' && format === 'multiple-choice' && <p className="text-sm text-zinc-400">This earlier round has no multiple-choice skip control.</p>}
      {finalized && <>
        <p className="mb-4 text-amber-300">Skipped without an incorrect-answer penalty or answer XP.</p>
        {mode === 'test' || game.status === 'finished' ? <LastAnswerReview answer={recordedAnswerReview(game, 'fixture', 0)} />
          : <p className="text-sm text-zinc-300">Your result is saved. Reference answers and solutions are available after the round ends.</p>}
      </>}
    </div>
  </section>;
}
