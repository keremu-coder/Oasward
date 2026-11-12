// Slows down guessing. A few wrong tries are free. After that each wrong try locks that person's
// sign-in step for longer. A lock only delays a sign-in. It never lets anyone in.
export type Strikes = { count: number; last: number; until: number };

export const FREE_TRIES = 5;
export const LOCK_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
// Longer than the longest lock, so waiting a lock out does not wipe the record.
export const FORGET_MS = 6 * 60 * 60_000;

export function waitMs(strikes: Strikes | undefined, now: number): number {
  return strikes && strikes.until > now ? strikes.until - now : 0;
}

export function afterMiss(strikes: Strikes | undefined, now: number): Strikes {
  const earlier = strikes && now - strikes.last < FORGET_MS ? strikes.count : 0;
  const count = earlier + 1;
  const over = count - FREE_TRIES;
  const until = over >= 0 ? now + LOCK_MS[Math.min(over, LOCK_MS.length - 1)] : 0;
  return { count, last: now, until };
}

export function tooMany(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `Too many wrong tries. Wait about ${minutes} minute${minutes === 1 ? "" : "s"}, then try again.`;
}
