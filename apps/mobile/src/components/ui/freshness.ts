/** "as of 18 min ago", or null when the data is too young to need saying. */
export function freshnessWords(
  updatedAt: number | null,
  now: number,
  failed = false,
): string | null {
  if (!updatedAt) return null;
  const mins = Math.max(0, Math.round((now - updatedAt) / 60_000));
  if (mins < 2) return failed ? "Could not refresh just now" : null;
  const hours = Math.round(mins / 60);
  const days = Math.round(hours / 24);
  const age =
    mins < 60
      ? `${mins} min ago`
      : hours < 48
        ? `${hours}h ago`
        : `${days} days ago`;
  return failed ? `Could not refresh. This is from ${age}` : `as of ${age}`;
}
