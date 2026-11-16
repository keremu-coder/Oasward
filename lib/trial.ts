/** Fourteen days on one company. A licence is a contract on the server, not a button that takes a card. */
export const TRIAL_DAYS = 14;

export function trialLeft(started: string, today: string, licensed: boolean): number | null {
  if (licensed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(started) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return TRIAL_DAYS;
  const from = Date.parse(`${started}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return TRIAL_DAYS;
  return TRIAL_DAYS - Math.round((to - from) / 86400000);
}

export function trialSentence(left: number | null): string {
  if (left === null) return "This install is licensed. The fee is a contract for the year. It is not a cut of money stopped.";
  if (left < 0) return "The 14 days are over. The bills stay. A new release waits until this install is licensed.";
  if (left === 0) return "This is the last day of the 14. The bills stay either way.";
  return `${left} ${left === 1 ? "day" : "days"} left of the 14, on one company. Then the annual fee. Add it to the home screen and hand it to the company.`;
}
