import type {GameSession} from '@/lib/game-progress';

export function RoundAnswerSummary({game, uid}: {game: GameSession; uid: string}) {
  const saved = game.answers?.[uid];
  if (!saved) return <p className="text-sm text-zinc-400">Saved answer statistics unavailable.</p>;
  const answers = Object.values(saved);
  const formats = [
    {format: 'multiple-choice', label: 'Multiple choice'},
    {format: 'free-response', label: 'Free response'},
  ] as const;
  return <div className="space-y-5 text-left">
    {formats.map(({format, label}) => {
      const isFormat = (responseFormat: string | undefined) => (responseFormat === 'free-response' ? 'free-response' : 'multiple-choice') === format;
      const total = game.questions?.filter(question => isFormat(question.responseFormat)).length;
      const selected = answers.filter(answer => isFormat(answer.responseFormat));
      if (!total && !selected.length) return null;
      const correct = selected.filter(answer => answer.correct === true).length;
      const incorrect = selected.filter(answer => answer.correct === false).length;
      const skipped = selected.filter(answer => answer.finalization === 'skipped').length;
      const revealed = selected.filter(answer => answer.finalization === 'revealed').length;
      const graded = correct + incorrect;
      return <section key={format} aria-label={`${label} round results`}>
        <h3 className="font-semibold text-zinc-100">{label}</h3>
        <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
          {[{label: 'Correct', value: correct, color: 'text-emerald-300'},
            {label: 'Incorrect', value: incorrect, color: 'text-rose-300'},
            {label: 'Skipped', value: skipped, color: 'text-amber-300'}].map(item => <div key={item.label}>
            <dt className="text-xs text-zinc-400">{item.label}</dt><dd className={`mt-1 text-lg font-semibold tabular-nums ${item.color}`}>{item.value}</dd>
          </div>)}
        </dl>
        <p className="mt-3 text-sm text-zinc-300">{graded ? `${correct} / ${graded} graded answers correct (${Math.round(100 * correct / graded)}% graded accuracy).` : 'No graded answers in this round.'}</p>
        {revealed > 0 && <p className="mt-2 text-xs text-zinc-400">Revealed: {revealed}</p>}
        <p className="mt-2 text-xs text-zinc-400">Finalized: {selected.length}{total !== undefined && ` / ${total}`}</p>
        {format === 'free-response' && !!game.freeResponseSummary?.ungradedSubmissions && <p className="mt-1 text-xs text-zinc-400">Ungraded submissions: {game.freeResponseSummary.ungradedSubmissions}</p>}
      </section>;
    })}
  </div>;
}
