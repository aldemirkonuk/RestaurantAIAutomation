/**
 * r112 g2: "Show instead" an analysis already on the sheet trades places. The
 * two cuttings exchange their slots exactly and their list positions, each
 * keeps its drawing, nothing overlaps, one Undo step names both.
 */
import { describe, expect, it } from 'vitest';
import { stackAt, tradePlaces, tradedWords } from './rp-arrange';
import { DEFAULT_ON, DEFAULT_SLOTS, swapSlot, type AnalysisId, type Cutting, type Slot } from './rp-sheet';
import { undoLabel, undoneWords } from './rp-undo';

const sheet = (): Cutting[] =>
  DEFAULT_ON.map((id) => ({ id, slot: { ...DEFAULT_SLOTS[id] }, graph: id === 'till' ? 'bars' : 'table' }) as Cutting);
const of = (cs: Cutting[], id: AnalysisId) => cs.find((c) => c.id === id)!;
const overlap = (a: Slot, b: Slot) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const overlaps = (cs: Cutting[]) =>
  cs.flatMap((a, i) => cs.slice(i + 1).filter((b) => overlap(a.slot, b.slot)).map((b) => `${a.id}/${b.id}`));
const titles: Record<string, string> = { reading: 'The reading', till: 'Through the till', service: 'Who served it', ledger: 'Figures of record' };
const titleOf = (id: AnalysisId) => titles[id] ?? id;

describe('tradePlaces', () => {
  it('[REVERT-FAILS] the reading and the till take each other’s slots exactly, and nothing overlaps', () => {
    const before = sheet();
    const after = tradePlaces(before, 'till', 'reading');
    expect(of(after, 'till').slot).toEqual(DEFAULT_SLOTS.reading);
    expect(of(after, 'reading').slot).toEqual(DEFAULT_SLOTS.till);
    expect(overlaps(after)).toEqual([]);
    // Each keeps its own drawing.
    expect(of(after, 'till').graph).toBe('bars');
    expect(of(after, 'reading').graph).toBe('table');
    // Every other cutting is untouched.
    for (const c of before.filter((x) => x.id !== 'till' && x.id !== 'reading')) expect(of(after, c.id)).toEqual(c);
  });

  it('[REVERT-FAILS] growing to the default size (swapSlot) would overlap: the exact exchange does not', () => {
    // The #1770 class: the till moved onto the reading's w4 square and grown back to w8 lies over the reading.
    expect(overlap(swapSlot(DEFAULT_SLOTS.reading, 'till'), DEFAULT_SLOTS.till)).toBe(true);
    expect(overlaps(tradePlaces(sheet(), 'reading', 'till'))).toEqual([]);
  });

  it('[REVERT-FAILS] trades list positions too, so the phone stack swaps', () => {
    const after = tradePlaces(sheet(), 'till', 'ledger');
    expect(stackAt(after, 'ledger')).toEqual({ n: 2, of: DEFAULT_ON.length });
    expect(stackAt(after, 'till')).toEqual({ n: DEFAULT_ON.indexOf('ledger') + 1, of: DEFAULT_ON.length });
  });

  it('is a no-op for itself or an id not on the sheet', () => {
    const cs = sheet();
    expect(tradePlaces(cs, 'till', 'till')).toBe(cs);
    expect(tradePlaces(cs, 'till', 'service')).toBe(cs);
  });

  it('a withheld staff cutting trades like any other: its place is not money', () => {
    const cs: Cutting[] = [...sheet(), { id: 'service', slot: { x: 0, y: 60, w: 4, h: 8 }, graph: 'table' } as Cutting];
    const after = tradePlaces(cs, 'service', 'till');
    expect(of(after, 'service').slot).toEqual(DEFAULT_SLOTS.till);
    expect(overlaps(after)).toEqual([]);
  });
});

describe('the words', () => {
  it('[REVERT-FAILS] names both, with where each now is', () => {
    const after = tradePlaces(sheet(), 'till', 'reading');
    expect(
      tradedWords(after, { id: 'till', title: 'Through the till' }, { id: 'reading', title: 'The reading' }, 12),
    ).toBe(
      'Through the till and the reading traded places. Through the till is now at column 1 of 12, row 1, 4 columns wide, 8 rows tall; the reading is now at column 5 of 12, row 1, 8 columns wide, 8 rows tall.',
    );
    expect(
      tradedWords(after, { id: 'till', title: 'Through the till' }, { id: 'reading', title: 'The reading' }, 1),
    ).toBe(
      `Through the till and the reading traded places. Through the till is now at position 1 of ${DEFAULT_ON.length}, 8 rows tall; the reading is now at position 2 of ${DEFAULT_ON.length}, 8 rows tall.`,
    );
  });

  it('[REVERT-FAILS] one Undo step is about both of them', () => {
    const before = { cuttings: sheet() };
    const now = { cuttings: tradePlaces(before.cuttings, 'till', 'reading') };
    const step = { sheet: before, id: null };
    expect(undoLabel(step, now, titleOf)).toBe('Undo: The reading and through the till back where they were');
    expect(undoneWords(step, now, titleOf)).toBe('Undone. The reading and through the till are back where they were.');
  });
});
