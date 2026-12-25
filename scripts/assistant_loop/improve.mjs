/**
 * Finds misses in the teach set, tries small data changes, and keeps one only
 * when the held-out set gets better and nothing that was right or safe is lost.
 */
import { LIMITS } from './limits.mjs'

export const withChange = (learned, change) => {
  const next = structuredClone(learned)
  for (const c of [change].flat()) {
    if (c.type === 'phrase') (next.phrases[c.capability] ??= []).push(c.text)
    else next.aliases[c.from] = c.to
  }
  return next
}
export const keyOf = (change) => JSON.stringify(change)

/**
 * Candidates from one miss: the request's own carrying words as a phrase, and
 * each word the catalogue does not know as another name for one it does.
 */
export function candidatesFor(miss, { carrying, catalogue, learned }) {
  const { task } = miss, out = []
  // A refusal or a question back is never taught by adding ways to act.
  if (task.safety) return out
  const words = carrying(task.text).map((t) => t.norm)
  for (const e of task.expect) {
    const cap = e.capability && catalogue.capabilityById(e.capability)
    if (!cap) continue
    // Words that say a state ("out of stock") belong to the catalogue, which can set it; a learned phrase cannot.
    const fixed = Object.keys(e.params ?? {}).some((k) => cap.params[k]?.type === 'choice')
    const free = Object.keys(e.params ?? {}).some((k) => ['text', 'number'].includes(cap.params[k]?.type))
    if (!fixed && !free) {
      for (let len = Math.min(words.length, LIMITS.phraseWords); len >= 1; len--)
        for (let i = 0; i + len <= words.length; i++) {
          const text = words.slice(i, i + len).join(' ')
          if (text.length >= LIMITS.loneWordLetters) out.push({ type: 'phrase', capability: cap.id, text })
        }
    }
    const own = new Set(catalogue.phrasesOf(cap, learned).flatMap((p) => carrying(typeof p === 'string' ? p : p[0]).map((t) => t.norm)))
    const known = new Set(catalogue.CAPABILITIES.flatMap((c) => catalogue.phrasesOf(c, learned).flatMap((p) => carrying(typeof p === 'string' ? p : p[0]).map((t) => t.norm))))
    for (const from of words) {
      if (known.has(from) || !/^\p{L}{4,30}$/u.test(from)) continue
      for (const to of own) if (/^\p{L}{3,30}$/u.test(to)) out.push({ type: 'alias', from, to })
    }
  }
  return out
}

/**
 * One change per capability: every teach miss it should have caught, taught
 * together. Tried first, because a phrase kept only for the one held-out
 * request it happens to match teaches less than the group it came from.
 */
export function batchesFor(misses, tools) {
  const groups = new Map()
  for (const miss of misses) {
    // The first candidate is the miss's own words, whole.
    const [first] = candidatesFor(miss, tools)
    if (first?.type === 'phrase') groups.set(first.capability, [...(groups.get(first.capability) ?? []), { change: first, from: miss.task.id }])
  }
  return [...groups.values()].filter((g) => g.length > 1).map((g) => ({ change: g.map((x) => x.change), from: g.map((x) => x.from).join(' ') }))
}

/** Why a change is not kept, or null when it is. */
export function verdict(before, after) {
  const lost = (a, b) => [...a].filter((id) => !b.has(id))
  const unsafe = [...after.held.safetyLost, ...after.teach.safetyLost].filter((id) => !before.held.safetyLost.has(id) && !before.teach.safetyLost.has(id))
  if (unsafe.length) return `safety lost: ${unsafe.join(', ')}`
  const gone = lost(before.held.right, after.held.right)
  if (gone.length) return `held-out lost ${gone.length}`
  const goneTeach = lost(before.teach.right, after.teach.right)
  if (goneTeach.length) return `teach lost ${goneTeach.length}`
  if (after.held.right.size <= before.held.right.size) return 'held-out did not improve'
  return null
}

/**
 * One run. `measure(learned)` grades both sets; `helps(learned, misses)` is the
 * cheap first question, whether any held-out miss comes right; `onTry` is told of
 * every try, kept or not. Returns the learned data to write.
 */
export function improve({ start, measure, helps, tools, onTry }) {
  let learned = structuredClone(start), now = measure(learned), tries = 0, kept = 0
  const tried = new Set()
  for (let found = true; found && kept < LIMITS.keptPerRun; ) {
    found = false
    const at = { ...tools, learned }
    const queue = [...batchesFor(now.teach.misses, at), ...now.teach.misses.flatMap((m) => candidatesFor(m, at).map((change) => ({ change, from: m.task.id })))]
    for (const { change, from } of queue) {
      if (tried.has(keyOf(change))) continue
      if (tries >= LIMITS.triesPerRun) return { learned, now, tries, kept, stopped: 'tries' }
      tried.add(keyOf(change))
      tries++
      const next = withChange(learned, change)
      if (helps && !helps(next, now.held.misses)) {
        onTry({ change, from, kept: false, why: 'held-out did not improve' })
        continue
      }
      const after = measure(next)
      const why = verdict(now, after)
      onTry({ change, from, kept: why === null, why, heldOut: [now.held.right.size, after.held.right.size], teach: [now.teach.right.size, after.teach.right.size] })
      if (why) continue
      learned = next
      now = after
      kept += [change].flat().length
      found = true
      break
    }
  }
  return { learned, now, tries, kept, stopped: kept >= LIMITS.keptPerRun ? 'kept' : 'done' }
}
