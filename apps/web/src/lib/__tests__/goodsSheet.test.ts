import { describe, expect, it } from 'vitest'
import { classifyStock, isBelowPar } from '../inventoryStatus'
import {
  buildGoods,
  chunks,
  guessMapping,
  parseCsv,
  readCost,
  readPar,
  readSheet,
  readSizeMl,
  toBulkLines,
} from '../goodsSheet'

describe('parseCsv', () => {
  it('reads quoted fields, doubled quotes, CRLF and a BOM', () => {
    expect(parseCsv('﻿Name,Size\r\n"Barolo, Riserva","750 ml"\r\n"Say ""Hi""",75 cl\n')).toEqual([
      ['Name', 'Size'],
      ['Barolo, Riserva', '750 ml'],
      ['Say "Hi"', '75 cl'],
    ])
  })

  it('takes the semicolon an EU spreadsheet saves with', () => {
    expect(parseCsv('Name;Size\nRioja;0,75 l\n')).toEqual([
      ['Name', 'Size'],
      ['Rioja', '0,75 l'],
    ])
  })

  it('drops blank lines', () => {
    expect(parseCsv('Name\n\n,\nA\n')).toEqual([['Name'], ['A']])
  })
})

describe('readSheet', () => {
  it('refuses a sheet over 500 goods, with its count', () => {
    const text = 'Name\n' + Array.from({ length: 501 }, (_, i) => `Wine ${i}`).join('\n')
    expect(readSheet(text)).toEqual({ ok: false, reason: 'too-many', rows: 501 })
  })

  it('takes exactly 500', () => {
    const text = 'Name\n' + Array.from({ length: 500 }, (_, i) => `Wine ${i}`).join('\n')
    const read = readSheet(text)
    expect(read.ok && read.rows.length).toBe(500)
  })

  it('says a header with no rows, and an empty file', () => {
    expect(readSheet('Name\n')).toEqual({ ok: false, reason: 'no-rows' })
    expect(readSheet('')).toEqual({ ok: false, reason: 'empty' })
  })
})

describe('readSizeMl', () => {
  it.each([
    ['750 ml', 750],
    ['750ml', 750],
    ['75 cl', 750],
    ['0,75 l', 750],
    ['0.75 L', 750],
    ['1,5 l', 1500],
    ['37.5 cl', 375],
  ])('%s is %i ml', (cell, ml) => expect(readSizeMl(cell)).toBe(ml))

  it.each(['750', 'magnum', '0.7505 l', '10 ml', '20 l', '750 oz', ''])('%s is left unset', (cell) =>
    expect(readSizeMl(cell)).toBeNull(),
  )
})

describe('readPar', () => {
  it('a whole number of 0 or more', () => {
    expect(readPar('6')).toEqual({ stated: true, par: 6 })
    expect(readPar('0')).toEqual({ stated: true, par: 0 })
  })
  it('anything else is stated but unread', () => {
    for (const cell of ['6.5', '-1', 'six', '1,000']) expect(readPar(cell)).toEqual({ stated: true, par: null })
  })
  it('a blank is not stated', () => expect(readPar('  ')).toEqual({ stated: false }))
})

describe('guessMapping', () => {
  it('finds the usual headings, and leaves the rest out', () => {
    expect(guessMapping(['Wine', 'Bottle size', 'Par level', 'Supplier', 'Qty'])).toEqual({
      name: 0,
      size: 1,
      par: 2,
      vendor: 3,
      cost: null,
    })
    expect(guessMapping(['Qty', 'Notes'])).toEqual({ name: null, size: null, par: null, vendor: null, cost: null })
  })
})

describe('buildGoods', () => {
  const mapping = { name: 0, size: 1, par: 2, vendor: 3, cost: null }
  const vendors = [{ id: 'v-1', name: 'Suvla Wines' }]

  it('makes one good of the same name and size; the same name in another size stays out (one size per wine)', () => {
    const { goods, notes } = buildGoods(
      [
        ['Chianti Classico', '750 ml', '6', 'Suvla Wines'],
        ['  chianti   CLASSICO ', '75 cl', '4', ''],
        ['Chianti Classico', '1,5 l', '', ''],
      ],
      mapping,
      vendors,
    )
    expect(goods.map((g) => [g.name, g.sizeMl, g.par])).toEqual([['Chianti Classico', 750, 6]])
    expect(notes.repeats).toBe(1)
    expect(notes.otherSize).toEqual([4])
  })

  it('lists what it could not read and never guesses it', () => {
    const { goods, notes } = buildGoods(
      [
        ['', '750 ml', '6', ''],
        ['Rioja', '750', 'six', 'Nobody Ltd'],
        ['Cava', '750 ml', '3', 'suvla wines'],
      ],
      mapping,
      vendors,
    )
    expect(notes.noName).toEqual([2])
    expect(notes.sizeUnread).toEqual([{ row: 3, value: '750' }])
    expect(notes.parUnread).toEqual([{ row: 3, value: 'six' }])
    expect(notes.vendorUnknown).toEqual([{ row: 3, value: 'Nobody Ltd' }])
    expect(goods).toEqual([
      { row: 3, name: 'Rioja', sizeMl: null, par: null, providerId: null, statedCost: null },
      { row: 4, name: 'Cava', sizeMl: 750, par: 3, providerId: 'v-1', statedCost: null },
    ])
  })

  it('with no name column, takes nothing', () => {
    expect(buildGoods([['A']], { name: null, size: null, par: null, vendor: null, cost: null }, []).goods).toEqual([])
  })
})

describe('par 0 versus unset (r112 onboarding-5)', () => {
  it('a blank, a stated 0 and an unread par all go out as 0; only the unread one is reported', () => {
    const read = readSheet('Name,Par\nRioja,\nCava,0\nPort,lots\nSherry,4\n')
    if (!read.ok) throw new Error('sheet unread')
    const { goods, notes } = buildGoods(read.rows, guessMapping(read.header), [])
    expect(goods.map((g) => g.par)).toEqual([null, 0, null, 4])
    expect(notes.parUnread).toEqual([{ row: 4, value: 'lots' }])
    expect(toBulkLines(goods).map((l) => l.thresholdMin)).toEqual([0, 0, 0, 4])
  })

  it('a 0 is never below par at any stock, and a stated par still is (the SPA copy of the one rule)', () => {
    for (const stock of [0, 3, 40]) expect(isBelowPar(stock, 0)).toBe(false)
    expect(classifyStock(0, 0).key).toBe('unknown')
    expect(isBelowPar(0, 4)).toBe(true)
  })
})

describe('toBulkLines', () => {
  it('never sends stock or a lot cost; a stated cost goes as statedCost only; an unstated par is 0', () => {
    const lines = toBulkLines([
      { row: 2, name: 'Rioja', sizeMl: null, par: null, providerId: null, statedCost: null },
      { row: 3, name: 'Cava', sizeMl: 750, par: 3, providerId: 'v-1', statedCost: 12.5 },
    ])
    expect(lines).toEqual([
      { wineDraft: { name: 'Rioja' }, thresholdMin: 0 },
      { wineDraft: { name: 'Cava' }, thresholdMin: 3, bottleSizeMl: 750, providerId: 'v-1', statedCost: 12.5 },
    ])
    for (const l of lines) {
      expect(l).not.toHaveProperty('stockLive')
      expect(l).not.toHaveProperty('costPerBottle')
    }
  })
})

describe('readCost (ADR 0405)', () => {
  const read = (cell: string, code: string | null = 'EUR') => readCost(cell, code)
  it('reads a bare cost with a dot or a comma, and the EU thousands form', () => {
    expect(read('12')).toEqual({ stated: true, cost: 12 })
    expect(read('12.5')).toEqual({ stated: true, cost: 12.5 })
    expect(read('12,50')).toEqual({ stated: true, cost: 12.5 })
    expect(read('1.234,50')).toEqual({ stated: true, cost: 1234.5 })
    expect(read('12.345.678,9')).toEqual({ stated: true, cost: 12345678.9 })
  })
  it("takes the house's own code or sign at either end", () => {
    expect(read('€12,50')).toEqual({ stated: true, cost: 12.5 })
    expect(read('12,50 €')).toEqual({ stated: true, cost: 12.5 })
    expect(read('eur 12.50')).toEqual({ stated: true, cost: 12.5 })
    expect(read('12.50EUR')).toEqual({ stated: true, cost: 12.5 })
  })
  it('never guesses: another money, a thousands comma, three decimals, 0 or words are unread', () => {
    for (const cell of ['$12', '12 USD', '£9', '1,234.50', '1.234', '1,234', '12.345', '0', '0,00', 'twelve', '12-', '-12', '1 234,50']) {
      expect(read(cell)).toEqual({ stated: true, cost: null })
    }
  })
  it('with no house money known, only a bare number is read', () => {
    expect(read('12,50', null)).toEqual({ stated: true, cost: 12.5 })
    expect(read('€12,50', null)).toEqual({ stated: true, cost: null })
  })
  it("'' is not stated", () => {
    expect(read('   ')).toEqual({ stated: false })
  })
  it('a cost column is guessed from cost words, never from "price"', () => {
    expect(guessMapping(['Wine', 'Cost']).cost).toBe(1)
    expect(guessMapping(['Wine', 'Unit cost']).cost).toBe(1)
    expect(guessMapping(['Wine', 'Price']).cost).toBeNull()
  })
  it('buildGoods keeps a read cost and lists an unread one; the row still goes in', () => {
    const { goods, notes } = buildGoods(
      [
        ['Barolo', '18,50'],
        ['Rioja', '$9'],
        ['Cava', ''],
      ],
      { name: 0, size: null, par: null, vendor: null, cost: 1 },
      [],
      'EUR',
    )
    expect(goods.map((g) => [g.name, g.statedCost])).toEqual([
      ['Barolo', 18.5],
      ['Rioja', null],
      ['Cava', null],
    ])
    expect(notes.costUnread).toEqual([{ row: 3, value: '$9' }])
  })
})

describe('chunks', () => {
  it('splits 250 into 100, 100, 50', () => {
    expect(chunks(Array.from({ length: 250 }, (_, i) => i)).map((c) => c.length)).toEqual([100, 100, 50])
  })
})
