/**
 * onboarding-r114-g8: every link and button on the onboarding pages is a 44 px
 * target. The scan reads the page source, because most of these controls sit
 * behind states (a count, a till, a sent sheet) a render cannot reach without
 * the gateway. A control passes when its opening tag carries `min-h-11` or
 * `min-h-[44px]` (a label that has it counts: the tag is inside it, so the
 * class on the label is read from the nearest enclosing `<label`).
 *
 * RATCHET: a link written inside a sentence cannot be 44 px tall without
 * breaking the sentence, so those stay, counted per file. The count is exact:
 * fixing one fails this test until the number is lowered, and adding one
 * fails until it is a 44 px control. Never raise a number.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '..', '..')
const TARGET = /min-h-11\b|min-h-\[44px\]/

// file -> the in-sentence links and buttons that are not 44 px.
export const RATCHET: Record<string, number> = {
  'pages/HouseSheet.tsx': 0,
  'pages/HouseContents.tsx': 0,
  'pages/HouseCount.tsx': 0,
  'pages/ChooseHouse.tsx': 0,
}

/**
 * The opening tags of <a>, <Link>, <button> and a visible file input, with the
 * text before them. A native file input paints its own 26 px control (r114 F7:
 * 335x26 at /house/sheet), so it must carry the class; one hidden with
 * `sr-only` inside a 44 px label is not a control the eye sees.
 */
export function controls(src: string): { tag: string; line: number; inLabel: boolean }[] {
  const out: { tag: string; line: number; inLabel: boolean }[] = []
  const open = /<(Link|a|button|input)(?=[\s>])/g
  let m: RegExpExecArray | null
  while ((m = open.exec(src))) {
    let i = m.index + m[0].length
    let depth = 0
    let quote = ''
    for (; i < src.length; i++) {
      const c = src[i]
      if (quote) {
        if (c === quote) quote = ''
      } else if (c === '"' || c === "'" || c === '`') quote = c
      else if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0 && src[i - 1] !== '=') break
    }
    if (m[1] === 'input') {
      const tag = src.slice(m.index, i + 1)
      if (!/type=["']file["']/.test(tag) || /sr-only/.test(tag)) continue
    }
    const before = src.slice(0, m.index)
    const lastLabel = before.lastIndexOf('<label')
    const inLabel = lastLabel > before.lastIndexOf('</label>') && TARGET.test(src.slice(lastLabel, m.index))
    out.push({ tag: src.slice(m.index, i + 1), line: before.split('\n').length, inLabel })
  }
  return out
}

describe('onboarding pages: every control is a 44 px target', () => {
  for (const [file, allowed] of Object.entries(RATCHET)) {
    it(`${file}: ${allowed} control(s) under 44 px, no more and no fewer`, () => {
      const src = readFileSync(resolve(SRC, file), 'utf8')
      const small = controls(src).filter((c) => !TARGET.test(c.tag) && !c.inLabel)
      expect(small.map((c) => `${file}:${c.line} ${c.tag.replace(/\s+/g, ' ').slice(0, 90)}`)).toHaveLength(allowed)
    })
  }

  it('the scan sees the controls it should (a floor, so an empty scan cannot pass)', () => {
    for (const file of Object.keys(RATCHET)) {
      expect(controls(readFileSync(resolve(SRC, file), 'utf8')).length).toBeGreaterThan(2)
    }
  })

  it('counts a visible native file input, not a hidden one or a text input', () => {
    const one = controls(
      '<input type="file" className="mt-2" /><input type="file" className="sr-only" /><input type="text" />' +
        '<input type="file" className="min-h-11" />',
    )
    expect(one.map((c) => TARGET.test(c.tag))).toEqual([false, true])
  })

  it('reads a control with a handler arrow and a class in one tag', () => {
    const one = controls('<button onClick={() => go()} className="min-h-11">x</button><Link to="/a">y</Link>')
    expect(one.map((c) => TARGET.test(c.tag))).toEqual([true, false])
  })
})
