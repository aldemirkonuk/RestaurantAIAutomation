/**
 * A calendar day the server states as `YYYY-MM-DD` ("Fri, Nov 20"). It is a
 * day, not an instant: `new Date("2026-11-20")` is midnight in London, which
 * is still the 19th in New York, so the day is built from its own numbers and
 * reads the same on every phone. Empty when it is not a real day.
 */
export function dayWords(date: string | null | undefined, locale?: string, now = new Date()): string {
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!ymd) return "";
  const [year, month, day] = ymd.slice(1).map(Number);
  // Noon: some zones have no midnight on the day their clocks change.
  const at = new Date(year, month - 1, day, 12);
  if (at.getMonth() !== month - 1 || at.getDate() !== day) return "";
  return at.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(year === now.getFullYear() ? {} : { year: "numeric" }),
  });
}
