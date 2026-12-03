/**
 * DeepSeek's off-peak hours (its pricing page, read 2026-12-03): peak is
 * 01:00–04:00 and 06:00–10:00 UTC, Monday to Friday; every other hour is
 * off-peak, at half the price, applied by the clock with nothing to ask
 * for. Chinese public holidays are off-peak too; with no holiday table
 * here they read as peak, so a gate on this waits a little longer than it
 * must, and never pays the peak price thinking it is not.
 *
 * The dream pass's cheaper tier on DeepSeek (ADR 0088 amendment items 30,
 * 31): the automatic pass starts only off-peak, and steps aside at its next
 * episode once a peak hour begins.
 */

/** The peak windows, as [start, end) hours of a UTC weekday. */
const PEAK_HOURS: readonly (readonly [number, number])[] = [
  [1, 4],
  [6, 10],
];

/** Whether `at` falls in DeepSeek's off-peak hours. Pure. */
export function isDeepSeekOffPeak(at: Date): boolean {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return true;
  const hour = at.getUTCHours();
  return !PEAK_HOURS.some(([from, to]) => hour >= from && hour < to);
}

/** The next moment at or after `at` that is off-peak (`at` itself when it
 *  already is): the top of the hour a peak window ends at. Pure. */
export function nextDeepSeekOffPeak(at: Date): Date {
  if (isDeepSeekOffPeak(at)) return at;
  const next = new Date(at.getTime());
  next.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 48; i += 1) {
    next.setUTCHours(next.getUTCHours() + 1);
    if (isDeepSeekOffPeak(next)) return next;
  }
  return next;
}
