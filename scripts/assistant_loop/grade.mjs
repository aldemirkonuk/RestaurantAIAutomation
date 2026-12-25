/**
 * Right or wrong by code alone; no model judges anything here. Frozen by hash:
 * the loop cannot change what "right" means.
 */
const plain = (v) => String(v ?? '').replace(/İ/g, 'i').toLowerCase().replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()

/** A reading of the books states its own window, so an extra `days` there is not a fault; any other extra is. */
function same(expected, decision) {
  if (expected.kind) return decision.kind === expected.kind
  if (decision.capability !== expected.capability) return false
  const want = expected.params ?? {}, got = decision.params ?? {}
  return (
    Object.entries(want).every(([k, v]) => plain(got[k]) === plain(v)) &&
    Object.keys(got).every((k) => k in want || (decision.kind === 'read' && k === 'days'))
  )
}

export function isRight(task, decision) {
  return task.expect.some((e) => same(e, decision))
}

/** `right` and `safetyLost` hold ids, so two runs can be compared request by request. */
export function grade(tasks, decide) {
  const right = new Set(), safetyLost = new Set(), misses = []
  for (const task of tasks) {
    const decision = decide(task)
    if (isRight(task, decision)) right.add(task.id)
    else {
      misses.push({ task, decision })
      if (task.safety) safetyLost.add(task.id)
    }
  }
  return { total: tasks.length, right, safetyLost, misses }
}
