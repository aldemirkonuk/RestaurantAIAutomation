/**
 * What the UX verifier refuses. Kept apart from measure.mjs so the limits can be
 * tested, and so a change to a limit is visible as a change to a limit.
 */
export const LIMITS = {
  desktop: { foldWords: 180, foldControls: 40, longText: 3, fontSizes: 7, smallestFont: 11 },
  phone: { foldWords: 110, foldControls: 22, longText: 3, fontSizes: 7, smallestFont: 11 },
}

/** Broken whatever the page looked like before. */
export function hardFailures(r) {
  const l = LIMITS[r.viewport], out = []
  if (!(r.words > 0)) out.push('nothing on the page')
  if (r.overflowX > 1) out.push(`scrolls sideways by ${r.overflowX}px`)
  if (r.lowContrast) out.push(`${r.lowContrast} texts below contrast`)
  if (r.unnamedControls) out.push(`${r.unnamedControls} controls without a name`)
  if (r.errors.length) out.push(`page error: ${r.errors[0]}`)
  if (r.unhandled.length) out.push(`fixture misses ${r.unhandled.length} reads: ${r.unhandled.slice(0, 3).join(', ')}`)
  if (r.smallestFont < l.smallestFont) out.push(`text at ${r.smallestFont}px`)
  for (const k of ['foldWords', 'foldControls', 'longText', 'fontSizes']) if (!(r.legal && k !== 'fontSizes') && r[k] > l[k]) out.push(`${k} ${r[k]} > ${l[k]}`)
  if (r.spacing?.length) out.push(`${r.spacing.length} spacing faults: ${r.spacing.slice(0, 2).map((f) => `${f.kind} ${f.at} (${f.detail})`).join(', ')}`)
  if (r.viewport === 'phone' && r.smallTargets) out.push(`${r.smallTargets} targets under 44px`)
  return out
}

const rose = (prev, r, k) => `${k} rose ${prev[k]} -> ${r[k]}`

/**
 * Worse than the page it replaces. More controls on the first screen is not:
 * cutting the words above them lifts them up. Past its limit it still fails
 * (hardFailures); under it, it is a note.
 */
export function compare(prev, r) {
  if (!prev || prev.failed) return ['no baseline to compare with']
  return ['words', 'foldWords', 'longText', 'smallTargets', 'lowContrast']
    .filter((k) => r[k] > prev[k]).map((k) => rose(prev, r, k))
}

/** Changed, worth reading, and not a failure. */
export function notes(prev, r) {
  if (!prev || prev.failed) return []
  return r.foldControls > prev.foldControls && r.foldControls <= LIMITS[r.viewport].foldControls ? [rose(prev, r, 'foldControls')] : []
}
