/**
 * A signal that stops a request after `ms`. AbortSignal.timeout only exists on iPhones with iOS 16 or newer,
 * and on an older phone it throws, which made the app believe there was no internet. This works on every phone.
 */
export function within(ms: number): AbortSignal {
  const control = new AbortController();
  setTimeout(() => control.abort(), ms);
  return control.signal;
}
