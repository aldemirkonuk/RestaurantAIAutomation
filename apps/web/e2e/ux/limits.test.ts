import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS on purpose: node runs it without a build
import { compare, hardFailures, notes } from './limits.mjs'

const good = { page: 'x', viewport: 'phone', words: 60, foldWords: 40, foldControls: 8, controls: 10, longText: 0, fontSizes: 4, smallestFont: 12, smallTargets: 0, overflowX: 0, lowContrast: 0, unnamedControls: 0, errors: [], unhandled: [] }

describe('the UX limits refuse what they claim to refuse', () => {
  it('passes a calm page', () => expect(hardFailures(good)).toEqual([]))
  for (const [what, bad] of Object.entries({
    'an empty page': { words: 0 }, 'sideways scroll': { overflowX: 12 }, 'faint text': { lowContrast: 1 },
    'a control with no name': { unnamedControls: 1 }, 'a page error': { errors: ['boom'] },
    'a read the fixture does not answer': { unhandled: ['GET /x'] }, 'tiny text': { smallestFont: 9.5 },
    'a wall of words': { foldWords: 400 }, 'a crowd of controls': { foldControls: 60 },
    'long paragraphs': { longText: 9 }, 'too many type sizes': { fontSizes: 12 }, 'small tap targets': { smallTargets: 1 },
  })) it(`refuses ${what}`, () => expect(hardFailures({ ...good, ...bad })).toHaveLength(1))

  it('refuses a page that got more crowded, or has nothing to compare with', () => {
    expect(compare(good, { ...good, foldWords: 41 })).toEqual(['foldWords rose 40 -> 41'])
    expect(compare(undefined, good)).toHaveLength(1)
    expect(compare({ ...good, failed: 'x' }, good)).toHaveLength(1)
  })

  it('notes more controls on the first screen, and still refuses them past the limit', () => {
    const lifted = { ...good, foldControls: 12 }
    expect(compare(good, lifted)).toEqual([])
    expect(notes(good, lifted)).toEqual(['foldControls rose 8 -> 12'])
    expect(hardFailures(lifted)).toEqual([])
    const crowd = { ...good, foldControls: 23 }
    expect(notes(good, crowd)).toEqual([])
    expect(hardFailures(crowd)).toEqual(['foldControls 23 > 22'])
  })
})
