import type { GameSession } from './game-progress.ts';
import { nextUnanswered } from './game-progress.ts';

/** Rapid advances automatically when another tab saves the visible question.
 * An in-flight local response still owns its pending state and advancement. */
export function rapidQuestionAdvance(game: GameSession | null, uid: string | undefined, index: number, pending: boolean): number | null {
  if (!game || game.mode !== 'rapid' || game.status !== 'active' || !uid || pending || !game.answers?.[uid]?.[index]) return null;
  const next = nextUnanswered(game, uid);
  return next > index ? next : null;
}

export const snapshotSequence = (value: { replaySequence?: number } | null | undefined) =>
  Number.isSafeInteger(value?.replaySequence) && value!.replaySequence! >= 0 ? value!.replaySequence : undefined;

/** Choose a complete saved view, never a synthetic mixture of two commits.
 * Older records have no sequence; their terminal state and finalized answers
 * still cannot be undone by a delayed response. */
export function reconcileGameSnapshot(current: GameSession | undefined, incoming: GameSession): GameSession {
  if (!current) return incoming;
  if (['finished', 'cancelled'].includes(current.status) && incoming.status !== current.status) return current;
  if (current.status === 'active' && incoming.status === 'waiting') return current;
  for (const [uid, answers] of Object.entries(current.answers || {})) {
    if (Object.keys(answers).some(index => !incoming.answers?.[uid]?.[index])) return current;
  }
  const previous = snapshotSequence(current), next = snapshotSequence(incoming);
  if (previous !== undefined && (next === undefined || next < previous)) return current;
  return incoming;
}

/** API responses and listeners share a bounded, account-and-round-scoped view. */
export function createGameSnapshotCache(limit = 32) {
  const games = new Map<string, GameSession>();
  return {
    accept(uid: string, id: string, incoming: GameSession) {
      const key = JSON.stringify([uid, id]);
      const latest = reconcileGameSnapshot(games.get(key), incoming);
      games.delete(key);
      games.set(key, latest);
      if (games.size > limit) games.delete(games.keys().next().value!);
      return latest;
    },
  };
}
