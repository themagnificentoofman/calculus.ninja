
'use client';

import {useContext} from 'react';
import {BookOpen, Circle, Star, CheckCircle2, PencilLine} from 'lucide-react';
import {StudyLearnerContext} from '@/lib/study/learner-context';
import {studyStatuses} from '@/lib/study/marks.mjs';

type Kind = 'module' | 'reading' | 'exercise';
export function StudyMark({kind, resource, title}: {kind: Kind; resource:string; title:string}) {
  const {state, busy, save} = useContext(StudyLearnerContext);
  const initial = studyStatuses[kind][0];
  const value = state?.marks[resource]?.value ?? initial;
  const Icon = value === 'Read' || value === 'Complete' || value === 'Solved' ? CheckCircle2
    : value === initial ? Circle : kind === 'reading' ? BookOpen : PencilLine;
  return <span className="inline-flex min-w-0 flex-wrap items-center gap-2 text-sm text-zinc-300">
    <label className="inline-flex min-h-11 items-center gap-2">
      <Icon size={16} aria-hidden="true" className="shrink-0 text-emerald-300"/>
      <span className="sr-only">My {kind} status for {title}</span>
      <select disabled={busy || !state} value={value}
        className="min-h-11 max-w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm text-zinc-200 focus-visible:outline-emerald-300"
        onChange={event => save({action:'mark',kind,resource,value:event.target.value})}>
        {studyStatuses[kind].map((state: string) => <option key={state}>{state}</option>)}
      </select>
    </label>
  </span>;
}

export function StudyRecommendation({optional=false}: {optional?:boolean}) {
  return optional ? <span className="text-sm text-zinc-400">Optional reading</span> :
    <span className="inline-flex items-center gap-1 text-sm text-amber-200"><Star aria-hidden="true" size={15}/>Recommended</span>;
}

export function StudyMarkLegend() {
  return <p className="text-sm leading-relaxed text-zinc-400">Use the status menu to mark your own progress in your account. Choose the first status to clear a mark. A star identifies a recommended resource. Study marks and graded practice results are recorded separately.</p>;
}

