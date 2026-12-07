'use client';

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { GameSession } from '@/lib/game-progress';
import { answerSubmissionError } from '@/lib/api-request.mjs';
import { displayVerdict } from '@/lib/math-answer/feedback.mjs';
import { gameProgress } from '@/lib/game-session';
import { ProblemStatement } from './ProblemStatement';
import { SolutionSteps } from './SolutionSteps';
import { ContentAttribution } from './ContentAttribution';
import { MathDisplay } from './MathDisplay';
import { ProblemReference } from './ProblemReference';
import { QuestionAssumptions } from './QuestionAssumptions';

const Editor = lazy(() => import('./MathAnswerEditor'));

interface FreeResponsePanelProps {
  game: GameSession;
  id: string;
  uid: string;
  index: number;
  onResult: (game: GameSession, finalized: boolean) => void;
  onNext: () => void;
  onFinish: () => void;
  onPendingChange?: (pending: boolean) => void;
  disabled?: boolean;
}

/** Shared answer entry; the containing mode owns its clock and advancement. */
export function FreeResponseQuestionPanel({
  game, id, uid, index, onResult, onNext, onFinish, onPendingChange, disabled = false,
}: FreeResponsePanelProps) {
  const question = game.questions?.[index];
  const savedAnswer = game.answers?.[uid]?.[index];
  const answer = savedAnswer?.responseFormat === 'free-response' ? savedAnswer : undefined;
  const [source, setSource] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ outcome: string; feedback: string; interpretation: string } | null>(null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const pendingCallback = useRef(onPendingChange);
  pendingCallback.current = onPendingChange;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (busy.current) pendingCallback.current?.(false);
    };
  }, []);
  if (question?.responseFormat !== 'free-response') return null;

  // A competitive result is private to its player. Worked answers wait for the
  // shared round to end, including when this player has finished first.
  const practice = game.mode === 'test';
  const canReview = practice || game.status === 'finished';
  const context = practice ? 'practice' : game.mode === 'rapid' ? 'timed' : 'competitive';
  const submit = async (action: 'fr-submit' | 'fr-skip' | 'fr-reveal') => {
    if (busy.current || answer || disabled || game.status !== 'active') return;
    busy.current = true;
    setPending(true);
    onPendingChange?.(true);
    setError('');
    setFeedback(null);
    try {
      const result = await gameProgress.submitFreeResponse(id, uid, index, action, source);
      if (!mounted.current) return;
      // Another tab may have finalized this answer while its earlier neutral
      // response was in flight. Feedback belongs to this mounted question.
      const latest = gameProgress.reconcileGame(id, uid, result.game);
      const finalized = !!latest.answers?.[uid]?.[index];
      setFeedback(finalized ? null : result.verdict || null);
      onResult(latest, finalized);
    } catch (failure) {
      if (mounted.current) setError(answerSubmissionError(failure));
    } finally {
      busy.current = false;
      if (mounted.current) {
        setPending(false);
        onPendingChange?.(false);
      }
    }
  };
  const shown = answer || feedback;
  const shownCopy = displayVerdict(shown, { context });
  const canonical = (question as typeof question & { canonicalAnswer?: string }).canonicalAnswer;
  const lastQuestion = index + 1 >= (game.questions?.length || 0);
  const closed = disabled || game.status !== 'active';

  return <>
    <section className="mb-5 min-w-0 rounded-3xl border border-zinc-800 bg-zinc-900/80 p-5 sm:p-8">
      <ProblemStatement math={question.latexProblem} legacy={question.legacy} />
      <QuestionAssumptions assumptions={question.assumptions} />
      <ContentAttribution credit={question.contentNotice} />
    </section>
    <Suspense fallback={<p role="status">Loading the answer editor…</p>}>
      <Editor
        key={`${uid}:${id}:${index}:${question.answerContractHash}`}
        scope={{ uid, roundId: id, problemId: question.problemId!, problemRevision: question.problemRevision!, contentHash: question.contentHash!, contractHash: question.answerContractHash }}
        instructions={question.answerInstructions}
        finalized={!!answer}
        disabled={pending || closed}
        onChange={setSource}
      />
    </Suspense>
    <p className="my-3 text-sm text-zinc-400"><a className="text-emerald-400 underline" href="/help#formatting" target="_blank" rel="noreferrer">Answer formatting guide</a></p>
    {error && <p className="my-4 rounded-xl border border-amber-400/40 p-4 text-amber-200" role="alert">{error}</p>}
    {!answer && <div className="my-5 flex flex-wrap gap-3">
      <button type="button" disabled={pending || closed} onClick={() => void submit('fr-submit')} className="min-h-12 rounded-xl bg-emerald-400 px-5 py-3 font-semibold text-zinc-950 disabled:opacity-50">{pending ? 'Saving…' : 'Submit answer'}</button>
      <button type="button" disabled={pending || closed} onClick={() => void submit('fr-skip')} className="min-h-12 rounded-xl border border-zinc-600 px-5 py-3 disabled:opacity-50">{practice ? 'Skip and review' : 'Skip question'}</button>
      {practice && <button type="button" disabled={pending || closed} onClick={() => void submit('fr-reveal')} className="min-h-12 rounded-xl border border-zinc-600 px-5 py-3 disabled:opacity-50">Reveal solution</button>}
    </div>}
    {shown && <section className="my-5 rounded-2xl border border-zinc-700 bg-zinc-900 p-5" aria-live="polite">
      <h2 className="text-lg font-semibold">{shownCopy.label}</h2>
      <p className="mt-2 text-zinc-300">{shownCopy.feedback}</p>
      {shown.interpretation && <><p className="mt-4 text-xs text-zinc-400">Interpreted input</p><MathDisplay math={shown.interpretation} block /></>}
      {!answer && <p className="mt-3 text-sm text-zinc-400">This outcome has not been counted as a wrong answer. Your draft remains editable.{!practice && (game.mode === 'rapid' ? ' The clock continues while you edit.' : ' The round continues while you edit.')}</p>}
    </section>}
    {answer && <section className="mb-8 rounded-2xl border border-emerald-400/25 bg-emerald-400/5 p-5">
      {canReview ? <>
        <ProblemReference problemId={question.problemId} problemRevision={question.problemRevision} />
        {canonical && <><h2 className="mt-4 font-semibold">Reference answer</h2><MathDisplay math={canonical} block /></>}
        <SolutionSteps steps={question.explanation} />
        <ContentAttribution credit={question.contentAttribution} />
      </> : <p className="text-sm text-zinc-300">Your result is saved. Reference answers and solutions are available after the round ends.</p>}
      <p className="mt-4 text-sm text-zinc-400">{answer.finalization === 'graded' ? 'This graded attempt is final.' : answer.finalization === 'revealed' ? 'Finalized without an accuracy penalty or answer XP.' : 'Skipped without a wrong-answer penalty or answer XP.'}</p>
      <button type="button" disabled={pending} className="mt-5 min-h-12 rounded-full bg-white px-6 py-3 font-semibold text-zinc-950 disabled:opacity-50" onClick={() => { setFeedback(null); lastQuestion ? onFinish() : onNext(); }}>
        {lastQuestion ? practice ? 'Finish practice' : 'View round status' : 'Next question'}
      </button>
    </section>}
  </>;
}

/** Test keeps its standalone practice layout; other modes embed the panel. */
export function FreeResponseRound(props: FreeResponsePanelProps) {
  const question = props.game.questions?.[props.index];
  if (question?.responseFormat !== 'free-response') return null;
  return <main className="mx-auto min-h-screen max-w-4xl px-4 py-10">
    <div className="mb-6">
      <h1 className="text-2xl font-bold">Free-response practice</h1>
      <p className="mt-1 text-sm text-zinc-400">Question {props.index + 1} of {props.game.questions!.length} · <span className="capitalize">{question.topic} · {question.difficulty}</span></p>
    </div>
    <FreeResponseQuestionPanel {...props} />
  </main>;
}
