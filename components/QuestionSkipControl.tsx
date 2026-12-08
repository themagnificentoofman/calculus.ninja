import type {GameSession} from '@/lib/game-progress';
import {roundAnswerActionsSupported} from '@/lib/game-progress';

/** Skipping finalizes a question. Only Test opens its review immediately. */
export function QuestionSkipControl({game, responseFormat, onSkip, pending = false, disabled = false}: {
  game: Pick<GameSession, 'mode' | 'status' | 'mcSkipVersion'>;
  responseFormat: 'multiple-choice' | 'free-response';
  onSkip: () => void;
  pending?: boolean;
  disabled?: boolean;
}) {
  if (!roundAnswerActionsSupported(game)) return <p role="status" className="max-w-sm text-sm text-zinc-400">This round’s answer controls are unavailable. Saved answers remain available for review.</p>;
  if (responseFormat === 'multiple-choice' && game.mcSkipVersion !== 1) return null;
  return <div className="min-w-0">
    <button type="button" disabled={pending || disabled || game.status !== 'active'} onClick={onSkip}
      className="min-h-12 rounded-xl border border-zinc-600 px-5 py-3 text-zinc-200 disabled:opacity-50">
      {pending ? 'Saving…' : game.mode === 'test' ? 'Skip and review' : 'Skip and review later'}
    </button>
    {game.mode !== 'test' && <p className="mt-2 max-w-sm text-xs leading-relaxed text-zinc-400">Skipped questions can be reviewed after the round ends.</p>}
  </div>;
}
