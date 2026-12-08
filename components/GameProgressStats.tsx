'use client';

import {Fragment, useEffect, useId, useState} from 'react';
import type {UserProfile} from './AuthProvider';
import {currentGameplayStreak, isGameplayActivity} from '@/lib/gameplay-activity';

type ProgressProfile = Pick<UserProfile, 'answeredQuestions' | 'correctAnswers' | 'multipleChoiceSkipped' | 'freeResponseStats' | 'gameplayActivity'>;
type OutcomeCounts = {total: number; graded: number; correct: number; incorrect: number; skipped: number};
const dayMs = 86_400_000;
const count = (value: number) => value.toLocaleString('en-US');
const compactCount = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 1});
const trackingDate = new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric'});
const recordedCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

function outcomeCounts(graded: unknown, correct: unknown, skipped: unknown = 0): OutcomeCounts | null {
  if (!recordedCount(graded) || !recordedCount(correct) || !recordedCount(skipped) || correct > graded || !recordedCount(graded + skipped)) return null;
  return {total: graded + skipped, graded, correct, incorrect: graded - correct, skipped};
}

function freeResponseCounts(stats: ProgressProfile['freeResponseStats']): OutcomeCounts | null {
  // These counters are deliberately sparse: an all-incorrect history has no
  // correct field, and neutral submissions need not create either counter.
  if (stats === undefined) return outcomeCounts(0, 0);
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return null;
  const skipped = stats.skipped === undefined ? 0 : stats.skipped, revealed = stats.revealed === undefined ? 0 : stats.revealed;
  if (!recordedCount(skipped) || !recordedCount(revealed)) return null;
  // Earlier reveal outcomes stay immutable; the overview groups these neutral
  // finalizations under Skipped while history and replay retain their labels.
  return outcomeCounts(stats.graded === undefined ? 0 : stats.graded, stats.correct === undefined ? 0 : stats.correct, skipped + revealed);
}

function AnswerRing({title, counts}: {title: string; counts: OutcomeCounts | null}) {
  const titleId = useId();
  const percentage = counts && counts.graded > 0 ? counts.correct / counts.graded * 100 : null;
  const total = counts ? count(counts.total) : '—';
  const compact = total.length > 11;
  const center = compact && counts ? compactCount.format(counts.total) : total;
  const centerSize = center.length > 9 ? 'text-sm' : center.length > 7 ? 'text-base' : 'text-xl';
  const segments = counts ? [
    {label: 'Correct', value: counts.correct, stroke: 'stroke-emerald-400', dot: 'bg-emerald-400'},
    {label: 'Incorrect', value: counts.incorrect, stroke: 'stroke-rose-400', dot: 'bg-rose-400'},
    {label: 'Skipped', value: counts.skipped, stroke: 'stroke-amber-400', dot: 'bg-amber-400'},
  ] : [];
  return <figure className="min-w-0 text-center" aria-labelledby={titleId}>
    <figcaption id={titleId} className="text-sm font-semibold text-zinc-200">{title}</figcaption>
    <div className="relative mx-auto mt-3 aspect-square w-full max-w-32">
      <svg className="h-full w-full -rotate-90" viewBox="0 0 100 100" fill="none" aria-hidden="true">
        <circle cx="50" cy="50" r="42" strokeWidth="9" className="stroke-zinc-800" />
        {counts && counts.total > 0 && segments.map((segment, index) => {
          const share = segment.value / counts.total * 100;
          const offset = segments.slice(0, index).reduce((sum, item) => sum + item.value, 0) / counts.total * 100;
          return <circle key={segment.label} cx="50" cy="50" r="42" strokeWidth="9" pathLength="100" className={segment.stroke} strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-offset} />;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-4" aria-hidden={compact || undefined}>
        <span className={`whitespace-nowrap font-semibold leading-tight tabular-nums text-zinc-100 ${centerSize}`}>{center}</span>
        <span className="mt-1 max-w-20 text-[11px] leading-tight text-zinc-400">{counts?.total === 1 ? 'question' : 'questions'}</span>
      </div>
    </div>
    {compact && <p className="mt-2 text-[11px] leading-relaxed text-zinc-300"><span className="tabular-nums">{total.split(',').map((group, index, groups) => <Fragment key={index}>{group}{index < groups.length - 1 && <>,<wbr /></>}</Fragment>)}</span> questions</p>}
    <p className="mt-2 min-h-8 text-xs text-zinc-300">{percentage !== null ? `${Math.round(percentage)}% graded accuracy` : counts ? 'No graded answers yet' : 'Statistics unavailable'}</p>
    {counts && <dl className="mt-3 space-y-1.5 text-xs">
      {segments.map(item => <div key={item.label} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <dt className="flex items-center gap-1.5 text-zinc-400"><span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${item.dot}`} />{item.label}</dt>
        <dd className="break-all font-medium tabular-nums text-zinc-200">{count(item.value)}</dd>
      </div>)}
    </dl>}
  </figure>;
}

export function GameProgressStats({profile, now: suppliedNow}: {profile: ProgressProfile | null; now?: number}) {
  const titleId = useId();
  const [clock, setClock] = useState(() => suppliedNow ?? Date.now());
  const activity = isGameplayActivity(profile?.gameplayActivity) ? profile.gameplayActivity : null;
  const hasActivity = activity !== null;
  const now = suppliedNow ?? clock;

  // A quiet open tab must age the displayed streak at UTC midnight. This is
  // presentation only; it neither writes activity nor starts a subscription.
  useEffect(() => {
    if (!hasActivity || suppliedNow !== undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const at = Date.now();
      setClock(at);
      clearTimeout(timer);
      timer = setTimeout(refresh, dayMs - at % dayMs + 10);
    };
    const onVisibility = () => { if (!document.hidden) refresh(); };
    refresh();
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hasActivity, suppliedNow]);

  const mc = profile ? outcomeCounts(profile.answeredQuestions, profile.correctAnswers, profile.multipleChoiceSkipped === undefined ? 0 : profile.multipleChoiceSkipped) : null;
  const fr = profile ? freeResponseCounts(profile.freeResponseStats) : null;
  const practice = activity ? [activity.practiceDays, currentGameplayStreak(activity, now), activity.bestStreak] : null;
  const notTracked = profile !== null && profile.gameplayActivity === undefined;

  return <section className="min-w-0 rounded-3xl border border-zinc-800/50 bg-zinc-900/40 p-4 sm:p-6" aria-labelledby={titleId}>
    <h3 id={titleId} className="text-lg font-semibold">Game progress</h3>
    <div className="mt-5 grid grid-cols-2 gap-5">
      <AnswerRing title="Multiple choice" counts={mc} />
      <AnswerRing title="Free response" counts={fr} />
    </div>
    <p className="mt-4 text-xs leading-relaxed text-zinc-400">Rings include skipped questions. Graded accuracy excludes skips and ungraded submissions.</p>
    <dl className="mt-5 grid grid-cols-3 gap-3 border-t border-zinc-800 pt-4">
      {['Practice days', 'Current streak', 'Best streak'].map((label, index) => <div key={label} className="min-w-0">
        <dt className="text-xs leading-relaxed text-zinc-400">{label}</dt>
        <dd className="mt-1 break-all text-xl font-semibold tabular-nums text-zinc-100">{practice ? count(practice[index]) : '—'}{practice && index > 0 && <span className="ml-1 text-xs font-normal text-zinc-400">{practice[index] === 1 ? 'day' : 'days'}</span>}</dd>
      </div>)}
    </dl>
    {activity && <p className="mt-3 text-xs leading-relaxed text-zinc-300">Day tracking since <time dateTime={new Date(activity.firstTrackedAt).toISOString()}>{trackingDate.format(activity.firstTrackedAt)}</time> (UTC).</p>}
    {!activity && <p className="mt-3 text-xs leading-relaxed text-zinc-300">{notTracked ? 'Day tracking starts with your next recorded answer attempt. Earlier practice days are not included.' : 'Practice statistics unavailable.'}</p>}
    <p className="mt-3 text-xs leading-relaxed text-zinc-400">Practice days count saved gameplay answer attempts, excluding skips and invalid or empty answers. Days use UTC.</p>
  </section>;
}
