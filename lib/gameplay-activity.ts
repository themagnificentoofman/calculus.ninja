const DAY_MS = 86_400_000;
const MAX_TIMESTAMP = 8_640_000_000_000_000;

export interface GameplayActivity {
  version: 1;
  timeZone: 'UTC';
  /** First qualifying submission recorded by this counter, not first-ever play. */
  firstTrackedAt: number;
  /** UTC epoch day of the most recent qualifying submission. */
  lastPracticeDay: number;
  practiceDays: number;
  /** Consecutive practice days ending on lastPracticeDay. */
  currentStreak: number;
  bestStreak: number;
}

const timestamp = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= MAX_TIMESTAMP;
const positiveCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export function isGameplayActivity(value: unknown): value is GameplayActivity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const activity = value as GameplayActivity;
  if (Object.keys(activity).some(key => !['version', 'timeZone', 'firstTrackedAt', 'lastPracticeDay',
    'practiceDays', 'currentStreak', 'bestStreak'].includes(key))) return false;
  if (!(activity.version === 1 && activity.timeZone === 'UTC' && timestamp(activity.firstTrackedAt) &&
    Number.isSafeInteger(activity.lastPracticeDay) && activity.lastPracticeDay >= Math.floor(activity.firstTrackedAt / DAY_MS) &&
    activity.lastPracticeDay <= Math.floor(MAX_TIMESTAMP / DAY_MS) &&
    positiveCount(activity.practiceDays) && positiveCount(activity.currentStreak) && positiveCount(activity.bestStreak) &&
    activity.currentStreak <= activity.bestStreak && activity.bestStreak <= activity.practiceDays &&
    activity.practiceDays <= activity.lastPracticeDay - Math.floor(activity.firstTrackedAt / DAY_MS) + 1)) return false;
  const span = activity.lastPracticeDay - Math.floor(activity.firstTrackedAt / DAY_MS) + 1;
  const missedDays = span - activity.practiceDays;
  if (missedDays === 0) return activity.currentStreak === span && activity.bestStreak === span;
  // Each earlier run needs a missed day separating it from the next run. If
  // the current run is shorter than the best, an earlier run must contain it.
  const earlierDays = activity.practiceDays - activity.currentStreak;
  return earlierDays > 0 && Math.ceil(earlierDays / activity.bestStreak) <= missedDays &&
    (activity.currentStreak === activity.bestStreak || earlierDays >= activity.bestStreak);
}

function utcDay(at: number) {
  if (!timestamp(at)) throw new Error('Invalid gameplay activity time.');
  return Math.floor(at / DAY_MS);
}

/** Called only for a newly accepted qualifying answer in its existing profile
 * transaction. Receipt recovery, replay and result settlement never call this. */
export function recordGameplayActivity(profile: {gameplayActivity?: unknown}, acceptedAt: number): void {
  const day = utcDay(acceptedAt);
  if (!Object.hasOwn(profile, 'gameplayActivity')) {
    profile.gameplayActivity = {version: 1, timeZone: 'UTC', firstTrackedAt: acceptedAt,
      lastPracticeDay: day, practiceDays: 1, currentStreak: 1, bestStreak: 1} satisfies GameplayActivity;
    return;
  }
  const previous = profile.gameplayActivity;
  // Preserve malformed or newer counters without reconstructing their history.
  // Activity is observational: an unavailable counter cannot block answer XP.
  if (!isGameplayActivity(previous)) return;
  if (day <= previous.lastPracticeDay) return;
  const currentStreak = day === previous.lastPracticeDay + 1 ? previous.currentStreak + 1 : 1;
  profile.gameplayActivity = {...previous, lastPracticeDay: day, practiceDays: previous.practiceDays + 1,
    currentStreak, bestStreak: Math.max(previous.bestStreak, currentStreak)};
}

/** Let yesterday's streak remain available to continue today without writing
 * to the profile just because a day passed or the home page was opened. */
export function currentGameplayStreak(activity: GameplayActivity, now: number = Date.now()): number {
  if (!isGameplayActivity(activity)) throw new Error('Invalid saved gameplay activity.');
  const day = utcDay(now);
  return day === activity.lastPracticeDay || day === activity.lastPracticeDay + 1 ? activity.currentStreak : 0;
}
