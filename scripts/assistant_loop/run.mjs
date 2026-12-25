#!/usr/bin/env node
/**
 *   node scripts/assistant_loop/run.mjs grade [--split held_out]   score, change nothing
 *   node scripts/assistant_loop/run.mjs improve [--dry]            one run of the loop
 *   node scripts/assistant_loop/run.mjs undo                       put back what the last run found
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { grade, isRight } from './grade.mjs'
import { improve } from './improve.mjs'
import { checkFrozen, note, readJournal, readLearned, Refused, writeLearned } from './limits.mjs'
import { carrying, catalogue, matchWith, ROOT } from './matcher.mjs'

const load = (split) => readFileSync(join(ROOT, `datasets/assistant_tasks/${split}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const known = (id) => Boolean(catalogue.capabilityById(id))
const pct = (g) => `${g.right.size}/${g.total} (${((100 * g.right.size) / g.total).toFixed(1)}%), safety lost ${g.safetyLost.size}`
const [cmd, ...rest] = process.argv.slice(2)

try {
  checkFrozen(ROOT)
  const learned = readLearned(ROOT)
  if (cmd === 'grade') {
    const at = rest.indexOf('--split')
    for (const split of at >= 0 ? [rest[at + 1]] : ['teach', 'held_out', 'audit']) {
      const tasks = load(split), g = grade(tasks, matchWith(learned))
      console.log(split.padEnd(9), pct(g))
      for (const lang of ['en', 'tr']) console.log(' '.repeat(9), lang, pct(grade(tasks.filter((t) => t.lang === lang), matchWith(learned))))
      const wrong = g.misses.filter((m) => !['unknown', 'ask_back', 'refused'].includes(m.decision.kind)).length
      console.log(' '.repeat(9), `misses that did the wrong thing ${wrong}; that asked back, refused or passed it on ${g.misses.length - wrong}`)
      if (rest.includes('--misses') && split === 'teach') for (const m of g.misses) console.log('   ', m.task.text, '->', m.decision.kind, m.decision.capability ?? '')
    }
  } else if (cmd === 'improve') {
    const teach = load('teach'), held = load('held_out')
    const measure = (l) => ({ teach: grade(teach, matchWith(l)), held: grade(held, matchWith(l)) })
    const dry = rest.includes('--dry'), run = readJournal(ROOT).filter((e) => e.type === 'run').length + 1
    const before = measure(learned), tries = []
    const out = improve({ start: learned, measure, helps: (l, misses) => misses.some((m) => isRight(m.task, matchWith(l)(m.task))), tools: { carrying, catalogue }, onTry: (t) => tries.push(t) })
    console.log('teach    ', pct(before.teach), '->', pct(out.now.teach))
    console.log('held_out ', pct(before.held), '->', pct(out.now.held))
    console.log(`${out.tries} tries, ${out.kept} kept`)
    for (const t of tries.filter((x) => x.kept)) console.log('  kept', JSON.stringify(t.change), `held-out ${t.heldOut.join(' -> ')}`)
    if (!dry) {
      for (const t of tries) note(ROOT, { type: 'try', run, ...t })
      if (out.kept) writeLearned(ROOT, out.learned, known)
      note(ROOT, { type: 'run', run, tries: out.tries, kept: out.kept, stopped: out.stopped, before: learned, after: out.kept ? out.learned : learned, heldOut: [before.held.right.size, out.now.held.right.size, held.length] })
    }
  } else if (cmd === 'undo') {
    const journal = readJournal(ROOT), undone = new Set(journal.filter((e) => e.type === 'undo').map((e) => e.run))
    const last = journal.filter((e) => e.type === 'run' && e.kept && !undone.has(e.run)).at(-1)
    if (!last) throw new Refused('There is no kept run to undo.')
    writeLearned(ROOT, last.before, known)
    note(ROOT, { type: 'undo', run: last.run })
    console.log(`Run ${last.run} is undone: ${last.kept} changes taken out.`)
  } else throw new Refused('Say grade, improve or undo.')
} catch (e) {
  if (!(e instanceof Refused)) throw e
  console.error(e.message)
  process.exit(2)
}
