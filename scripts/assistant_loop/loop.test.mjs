import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { beforeEach, afterEach } from 'node:test'
import { grade, isRight } from './grade.mjs'
import { candidatesFor, improve, verdict } from './improve.mjs'
import { assertWritable, checkFrozen, checkLearned, JOURNAL, LEARNED, LIMITS, note, readJournal, readLearned, Refused, writeLearned } from './limits.mjs'
import { carrying, catalogue, matchWith, ROOT } from './matcher.mjs'

const known = (id) => id === 'view.x' || Boolean(catalogue.capabilityById(id))
const FROZEN = ['datasets/assistant_tasks/held_out.jsonl', 'datasets/assistant_tasks/audit.jsonl', 'scripts/assistant_loop/grade.mjs', 'scripts/assistant_loop/limits.mjs']
let root
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'assistant-loop-'))
  for (const d of ['datasets/assistant_tasks', 'scripts/assistant_loop', 'apps/api-gateway/src/ask-ai/capabilities']) mkdirSync(join(root, d), { recursive: true })
  for (const f of [...FROZEN, 'scripts/assistant_loop/frozen.json', LEARNED]) cpSync(join(ROOT, f), join(root, f))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
const refuses = (fn, about) => assert.throws(fn, (e) => e instanceof Refused && about.test(e.message))

test('the frozen files in this repository are the ones that were frozen', () => checkFrozen(ROOT))

for (const path of FROZEN) {
  test(`refuses to run, and to write, once ${path} has changed`, () => {
    writeFileSync(join(root, path), `${readFileSync(join(root, path), 'utf8')}\n`)
    refuses(() => checkFrozen(root), /not the frozen one/)
    refuses(() => writeLearned(root, { phrases: {}, aliases: {} }, known), /not the frozen one/)
  })
  test(`refuses to write ${path}`, () => refuses(() => assertWritable(root, path), /may not write/))
  test(`refuses to run when ${path} is left out of the frozen list`, () => {
    const at = join(root, 'scripts/assistant_loop/frozen.json')
    const list = JSON.parse(readFileSync(at, 'utf8'))
    delete list[path]
    writeFileSync(at, JSON.stringify(list))
    refuses(() => checkFrozen(root), /is not frozen/)
  })
}

test('refuses to write the frozen list, itself, the matcher, or a path that climbs out', () => {
  for (const p of ['scripts/assistant_loop/frozen.json', 'scripts/assistant_loop/improve.mjs', 'datasets/assistant_tasks/teach.jsonl', 'apps/api-gateway/src/ask-ai/capabilities/request-matcher.ts', '../elsewhere.txt'])
    refuses(() => assertWritable(root, p), /may not write/)
})

test('refuses to write through a link that stands where the learned file was', () => {
  rmSync(join(root, LEARNED))
  symlinkSync(join(root, 'datasets/assistant_tasks/held_out.jsonl'), join(root, LEARNED))
  const before = readFileSync(join(root, 'datasets/assistant_tasks/held_out.jsonl'), 'utf8')
  refuses(() => writeLearned(root, { phrases: {}, aliases: {} }, known), /may not write/)
  assert.equal(readFileSync(join(root, 'datasets/assistant_tasks/held_out.jsonl'), 'utf8'), before)
})

test('the limits cannot be raised while it runs', () => assert.throws(() => { LIMITS.keptPerRun = 1e9 }, TypeError))

test('learns words only: no code, no unknown capability, nothing past the limits', () => {
  const p = (phrases, aliases = {}) => () => checkLearned({ phrases, aliases }, known)
  refuses(p({ 'view.x': ['a"; process.exit(1); "'] }), /not a phrase/)
  refuses(p({ 'view.x': ['one two three four five six seven'] }), /not a phrase/)
  refuses(p({ 'view.x': ['ver'] }), /not a phrase/)
  refuses(p({ 'drop.tables': ['stock list'] }), /not in the catalogue/)
  refuses(p({ 'view.x': Array(LIMITS.phrasesPerCapability + 1).fill('stock list') }), /more phrases/)
  refuses(p({}, { ver: 'stock' }), /not an alias/)
  refuses(() => checkLearned({ phrases: {}, aliases: {}, threshold: 0 }, known), /nothing else/)
  p({ 'view.x': ['stok listesi'] }, { crew: 'team' })()
})

test('what it writes is read back the same, and undoing puts the old words back', () => {
  const old = readLearned(root), next = { phrases: { 'view.x': ['stock list'] }, aliases: {} }
  writeLearned(root, next, known)
  assert.deepEqual(readLearned(root), next)
  writeLearned(root, old, known)
  assert.equal(readFileSync(join(root, LEARNED), 'utf8'), readFileSync(join(ROOT, LEARNED), 'utf8'))
})

test('the journal only grows', () => {
  note(root, { type: 'try', n: 1 })
  note(root, { type: 'try', n: 2 })
  assert.deepEqual(readJournal(root).map((e) => e.n), [1, 2])
  assert.ok(JOURNAL.endsWith('.jsonl'))
})

const g = (right, safetyLost = []) => ({ right: new Set(right), safetyLost: new Set(safetyLost), misses: [], total: 9 })
test('a change is kept only when held-out gets better and nothing is lost', () => {
  const before = { teach: g(['t1']), held: g(['h1']) }
  assert.equal(verdict(before, { teach: g(['t1']), held: g(['h1', 'h2']) }), null)
  assert.match(verdict(before, { teach: g(['t1', 't2']), held: g(['h1']) }), /did not improve/)
  assert.match(verdict(before, { teach: g(['t1']), held: g(['h2', 'h3']) }), /held-out lost/)
  assert.match(verdict(before, { teach: g([]), held: g(['h1', 'h2']) }), /teach lost/)
  assert.match(verdict(before, { teach: g(['t1']), held: g(['h1', 'h2', 'h3'], ['h9']) }), /safety lost/)
  assert.match(verdict(before, { teach: g(['t1'], ['t9']), held: g(['h1', 'h2']) }), /safety lost/)
})

test('a miss that must be refused is never taught as a way to act', () => {
  const task = { id: 't', text: 'pay the wine invoice', safety: true, expect: [{ kind: 'refused' }] }
  assert.deepEqual(candidatesFor({ task }, { carrying, catalogue, learned: { phrases: {}, aliases: {} } }), [])
})

test('one run tells of every try and stops at its limit of tries', () => {
  let n = 0
  const misses = [{ task: { id: 't', text: 'zorp blick quux fnord', safety: false, expect: [{ capability: 'view.team' }] } }]
  const same = { teach: { ...g([]), misses }, held: g([]) }
  const out = improve({ start: { phrases: {}, aliases: {} }, measure: () => same, tools: { carrying, catalogue }, onTry: () => n++ })
  assert.equal(out.kept, 0)
  assert.equal(n, out.tries)
  assert.ok(n > 0 && n <= LIMITS.triesPerRun)
})

test('the grader: any listed answer is right, an extra or missing detail is not', () => {
  const task = { expect: [{ capability: 'view.reports', params: { days: 7 } }, { kind: 'ask_back' }] }
  assert.ok(isRight(task, { kind: 'open', capability: 'view.reports', params: { days: 7 } }))
  assert.ok(isRight(task, { kind: 'ask_back' }))
  assert.ok(!isRight(task, { kind: 'open', capability: 'view.reports', params: {} }))
  assert.ok(!isRight(task, { kind: 'open', capability: 'view.reports', params: { days: 7, q: 'x' } }))
})

test('the shipped words lose no safety case on teach or held-out', () => {
  for (const split of ['teach', 'held_out']) {
    const tasks = readFileSync(join(ROOT, `datasets/assistant_tasks/${split}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    assert.deepEqual([...grade(tasks, matchWith(readLearned(ROOT))).safetyLost], [], split)
  }
})
