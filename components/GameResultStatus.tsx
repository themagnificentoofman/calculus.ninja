'use client';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './AuthProvider';
import { gameProgress } from '@/lib/game-session';
import type { ResultReceipt } from '@/lib/game-progress';
export function GameResultStatus({ gameId }: { gameId: string | null }) {
  const { user } = useAuth();
  if (!gameId) return null;
  if (!user) return <p role="status" className="mb-4 text-sm text-zinc-400">Sign in to view your round result.</p>;
  return <ResultClaim key={JSON.stringify([gameId, user.uid])} gameId={gameId} uid={user.uid} />;
}

// A late response belongs to its original player and round. Changing either
// unmounts the old claim, including its saved notice and retry action.
function ResultClaim({ gameId, uid }: { gameId: string; uid: string }) {
  const [receipt, setReceipt] = useState<ResultReceipt | null>(null);
  const [error, setError] = useState('');
  const save = useCallback(async () => {
    setError('');
    try { setReceipt(await gameProgress.claimResult(gameId, uid)); }
    catch { setError('We couldn’t confirm your result. Reconnect and retry.'); }
  }, [gameId, uid]);
  useEffect(() => { void save(); }, [save]);
  return <GameResultNotice gameId={gameId} receipt={receipt} error={error} retry={save} />;
}

export function GameResultNotice({ gameId, receipt, error, retry }: {
  gameId: string | null;
  receipt: ResultReceipt | null;
  error: string;
  retry: () => void;
}) {
  if (error) return <div role="alert" className="mb-4 text-sm text-red-300">
    {error} <button type="button" data-link-style="text" className="min-h-11" onClick={retry}>Retry save</button>
  </div>;

  let message = 'Saving result…';
  if (receipt?.legacy) {
    message = 'Historical result — no new rewards.';
  } else if (receipt?.rated) {
    const change = receipt.ratingChange;
    message = `Result saved · Rating ${change >= 0 ? '+' : ''}${change.toFixed(1)} (${Math.round(receipt.newRating)} total)`;
  } else if (receipt) {
    message = 'Result saved · Rating unchanged.';
  }
  return <div>
    {gameId && <a className="block min-h-11 py-3" href={`/replay/${gameId}`}>Replay &amp; analyze round</a>}
    <p role="status" className="mb-4 text-sm text-zinc-400">{message}</p>
  </div>;
}
export function GameSaveError({ error }: { error: string }) {
  return error ? <p role="alert" className="my-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p> : null;
}
