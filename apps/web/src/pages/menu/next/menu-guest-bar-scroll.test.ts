import { describe, expect, it } from 'vitest';
import { centreDelta, hiddenEdges, sectionAtMiddle } from './menu-guest-bar-scroll';

describe('sectionAtMiddle (r114 menu-7)', () => {
  it('is the last section whose top is at or above the middle, the first when none is', () => {
    expect(sectionAtMiddle([600, 900, 1200], 300)).toBe(0);
    expect(sectionAtMiddle([-400, 120, 700], 300)).toBe(1);
    expect(sectionAtMiddle([-900, -500, 300], 300)).toBe(2);
  });
  it('skips a section that has no anchor', () => {
    expect(sectionAtMiddle([-400, null, 700], 300)).toBe(0);
  });
});

describe('centreDelta', () => {
  const bar = { left: 0, right: 375 };
  it('is null for a chip fully in view', () => {
    expect(centreDelta({ left: 100, right: 200 }, bar)).toBeNull();
  });
  it('moves a chip cut off at the right to the middle, and one cut off at the left the other way', () => {
    expect(centreDelta({ left: 330, right: 430 }, bar)).toBe(380 - 187.5);
    expect(centreDelta({ left: -40, right: 60 }, bar)).toBe(10 - 187.5);
  });
});

describe('hiddenEdges', () => {
  it('shows nothing when every chip fits', () => {
    expect(hiddenEdges({ scrollLeft: 0, scrollWidth: 375, clientWidth: 375, rtl: false })).toEqual({ left: false, right: false });
  });
  it('left to right: more on the right at the start, on the left at the end, on both between', () => {
    expect(hiddenEdges({ scrollLeft: 0, scrollWidth: 600, clientWidth: 375, rtl: false })).toEqual({ left: false, right: true });
    expect(hiddenEdges({ scrollLeft: 225, scrollWidth: 600, clientWidth: 375, rtl: false })).toEqual({ left: true, right: false });
    expect(hiddenEdges({ scrollLeft: 100, scrollWidth: 600, clientWidth: 375, rtl: false })).toEqual({ left: true, right: true });
  });
  it('right to left: the start is scrollLeft 0 on the right, so more lies on the left', () => {
    expect(hiddenEdges({ scrollLeft: 0, scrollWidth: 600, clientWidth: 375, rtl: true })).toEqual({ left: true, right: false });
    expect(hiddenEdges({ scrollLeft: -225, scrollWidth: 600, clientWidth: 375, rtl: true })).toEqual({ left: false, right: true });
    expect(hiddenEdges({ scrollLeft: -100, scrollWidth: 600, clientWidth: 375, rtl: true })).toEqual({ left: true, right: true });
  });
});
