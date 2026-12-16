/** onboarding-r113-g3: cells pasted from a spreadsheet read like the CSV path, nothing more inferred. */
import { describe, expect, it } from 'vitest'
import { buildGoods, guessMapping, readPastedSheet, readSheet } from '../goodsSheet'

const TAB = '\t'
const row = (...c: string[]) => c.join(TAB)

describe('readPastedSheet', () => {
  it('splits on tabs, so a decimal comma or a thousands comma stays inside its cell', () => {
    const text = [row('Wine', 'Size', 'Cost'), row('Chianti', '750 ml', '12,50 EUR'), row('Rioja', '1,5 l', '1,250.00')].join('\n')
    const r = readPastedSheet(text)
    expect(r).toEqual({
      ok: true,
      header: ['Wine', 'Size', 'Cost'],
      rows: [
        ['Chianti', '750 ml', '12,50 EUR'],
        ['Rioja', '1,5 l', '1,250.00'],
      ],
    })
  })

  it("honours Excel's quoted multi-line and quoted-quote cells", () => {
    const text = [row('Wine', 'Note'), row('Chianti', '"line one\nline two"'), row('Rioja', '"say ""hi"""')].join('\r\n')
    const r = readPastedSheet(text)
    expect(r.ok && r.rows).toEqual([
      ['Chianti', 'line one\nline two'],
      ['Rioja', 'say "hi"'],
    ])
  })

  it('drops trailing empty rows, tab-only ones included', () => {
    const text = [row('Wine', 'Par'), row('Chianti', '6'), row('', ''), '', row('', '')].join('\n') + '\n\n'
    const r = readPastedSheet(text)
    expect(r.ok && r.rows).toEqual([['Chianti', '6']])
  })

  it('refuses a paste with no tab: the header row did not come along', () => {
    expect(readPastedSheet('Chianti\nRioja\nMalbec')).toEqual({ ok: false, reason: 'one-column' })
    expect(readPastedSheet('Wine,Size\nChianti,750 ml')).toEqual({ ok: false, reason: 'one-column' })
  })

  it('says empty for blank text and no-rows for a header alone', () => {
    expect(readPastedSheet('  \n ')).toEqual({ ok: false, reason: 'empty' })
    expect(readPastedSheet(row('Wine', 'Par'))).toEqual({ ok: false, reason: 'no-rows' })
  })

  it('the CSV path is unchanged', () => {
    expect(readSheet('Wine,Par\nChianti,6')).toEqual({ ok: true, header: ['Wine', 'Par'], rows: [['Chianti', '6']] })
  })

  it('pasted display money goes through the same cost reader: the house\'s money is read, another money or a thousands comma is left unset', () => {
    const text = [
      row('Wine', 'Cost'),
      row('A', '12,50 EUR'),
      row('B', '€9.50'),
      row('C', '$12.50'),
      row('D', '1,250.00'),
    ].join('\n')
    const r = readPastedSheet(text)
    if (!r.ok) throw new Error('unread')
    const { goods } = buildGoods(r.rows, guessMapping(r.header), [], 'EUR')
    expect(goods.map((g) => [g.name, g.statedCost])).toEqual([
      ['A', 12.5],
      ['B', 9.5],
      ['C', null],
      ['D', null],
    ])
  })
})
