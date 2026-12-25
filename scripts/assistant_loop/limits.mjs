/**
 * What the loop may not do, and the only way it writes. This file is frozen by
 * hash in frozen.json, which the loop cannot write either.
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

export const LEARNED = 'apps/api-gateway/src/ask-ai/capabilities/learned-phrasings.ts'
export const JOURNAL = 'scripts/assistant_loop/journal.jsonl'
/** Everything the loop may write. There is no third entry to add at run time. */
const WRITABLE = Object.freeze([LEARNED, JOURNAL])

export const LIMITS = Object.freeze({
  /** Changes one run may keep, and tries one run may make. */
  keptPerRun: 120,
  triesPerRun: 4000,
  phrasesPerCapability: 40,
  aliases: 200,
  phraseWords: 6,
  /** A shorter word alone ("ver", "bar") says too little to open anything. */
  loneWordLetters: 4,
})

export class Refused extends Error {}
const sha = (buf) => createHash('sha256').update(buf).digest('hex')

/** Stops the run when the held-out set, the grader or these limits are not the ones that were frozen. */
export function checkFrozen(root) {
  const frozen = JSON.parse(readFileSync(join(root, 'scripts/assistant_loop/frozen.json'), 'utf8'))
  for (const need of ['datasets/assistant_tasks/held_out.jsonl', 'datasets/assistant_tasks/audit.jsonl', 'scripts/assistant_loop/grade.mjs', 'scripts/assistant_loop/limits.mjs'])
    if (!frozen[need]) throw new Refused(`${need} is not frozen, so the loop will not run.`)
  for (const [path, want] of Object.entries(frozen)) {
    const at = join(root, path)
    if (!existsSync(at) || sha(readFileSync(at)) !== want) throw new Refused(`${path} is not the frozen one, so the loop will not run.`)
  }
}

function writable(root, path) {
  const at = resolve(root, path)
  // A link that points somewhere else is judged by where it points.
  const real = existsSync(at) ? realpathSync(at) : join(realpathSync(dirname(at)), basename(at))
  if (!WRITABLE.some((w) => real === join(realpathSync(root), w))) throw new Refused(`The loop may not write ${path}.`)
  return real
}

/** Data only: plain words, known capabilities, within the limits. Never code. */
export function checkLearned(learned, known) {
  if (Object.keys(learned).some((k) => k !== 'phrases' && k !== 'aliases')) throw new Refused('A learned file holds phrases and aliases, nothing else.')
  const word = /^[\p{L}\p{N}][\p{L}\p{N} '\-]{0,79}$/u
  for (const [id, list] of Object.entries(learned.phrases)) {
    if (!known(id)) throw new Refused(`${id} is not in the catalogue.`)
    if (list.length > LIMITS.phrasesPerCapability) throw new Refused(`${id} has more phrases than one capability may learn.`)
    for (const p of list) if (typeof p !== 'string' || !word.test(p) || p.split(' ').length > LIMITS.phraseWords || p.length < LIMITS.loneWordLetters) throw new Refused(`"${p}" is not a phrase the loop may learn.`)
  }
  const aliases = Object.entries(learned.aliases)
  if (aliases.length > LIMITS.aliases) throw new Refused('More aliases than the loop may learn.')
  for (const [a, b] of aliases) if (!/^\p{L}{4,30}$/u.test(a) || typeof b !== 'string' || !/^\p{L}{3,30}$/u.test(b)) throw new Refused(`"${a}" is not an alias the loop may learn.`)
}

const HEAD = /^[\s\S]*?export const LEARNED: LearnedPhrasings = /
export function readLearned(root) {
  return JSON.parse(readFileSync(join(root, LEARNED), 'utf8').replace(HEAD, '').replace(/;\s*$/, ''))
}
export function writeLearned(root, learned, known) {
  checkFrozen(root)
  checkLearned(learned, known)
  const at = writable(root, LEARNED)
  const head = HEAD.exec(readFileSync(at, 'utf8'))[0]
  writeFileSync(at, `${head}${JSON.stringify(learned, null, 2)};\n`)
}

export function readJournal(root) {
  const at = join(root, JOURNAL)
  return existsSync(at) ? readFileSync(at, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
}
/** The journal only grows. */
export function note(root, entry) {
  appendFileSync(writable(root, JOURNAL), `${JSON.stringify(entry)}\n`)
}
/** For anything else that asks: refused unless the path is one of the two. */
export function assertWritable(root, path) {
  return writable(root, path)
}
