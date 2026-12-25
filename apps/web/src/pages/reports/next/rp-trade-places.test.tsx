/**
 * r113-6: on the phone stack a sort or a trade of places moves cards. Each card
 * that moved glides from where it stood (a transform on the house settle curve); a
 * reorder under reduced motion is the instant swap, with no animation at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('react-grid-layout/legacy', () => ({ Responsive: () => null }));

import { settle } from '@/lib/mudavym/motion';
import Sheet, { GLIDE } from './Sheet';

const a = { id: 'week' as const, slot: { x: 0, y: 0, w: 4, h: 8 }, body: <p>the week</p> };
const b = { id: 'till' as const, slot: { x: 0, y: 8, w: 4, h: 3 }, body: <p>through the till</p> };

const innerWidth = window.innerWidth;
const calls: Array<{ text: string | null; frames: Keyframe[]; opts: KeyframeAnimationOptions }> = [];
let reduce = false;
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  calls.length = 0;
  reduce = false;
  Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(343);
  // A stack card's top is its place in the column: 0 for the first, 400 for the second, whatever is in each.
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return this.parentElement?.classList.contains('rp-stack') ? [...this.parentElement.children].indexOf(this) * 400 : 0;
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: reduce, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
  });
  (HTMLElement.prototype as unknown as { animate: unknown }).animate = function (this: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions) {
    calls.push({ text: this.textContent, frames, opts });
    return {} as Animation;
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  Object.defineProperty(window, 'innerWidth', { value: innerWidth, configurable: true });
});

describe('the phone stack glides a reorder', () => {
  it('[REVERT-FAILS] a swap glides each moved card from its old place, on the house settle', () => {
    expect(GLIDE).toBe(settle);
    const { rerender } = render(<Sheet cuttings={[a, b]} arranging={false} onMove={() => {}} />);
    expect(calls).toHaveLength(0);
    rerender(<Sheet cuttings={[b, a]} arranging={false} onMove={() => {}} />);
    const by = Object.fromEntries(calls.map((c) => [c.text, c]));
    expect(by['through the till'].frames[0]).toEqual({ transform: 'translateY(400px)' });
    expect(by['the week'].frames[0]).toEqual({ transform: 'translateY(-400px)' });
    expect(by['the week'].opts.duration).toBe(320);
    expect(by['the week'].opts.easing).toBe(settle.easing);
    // A transform only: no opacity anywhere.
    expect(JSON.stringify(calls.map((c) => c.frames))).not.toContain('opacity');
  });

  it('[REVERT-FAILS] under reduced motion the swap is instant: nothing is animated', () => {
    reduce = true;
    const { rerender } = render(<Sheet cuttings={[a, b]} arranging={false} onMove={() => {}} />);
    rerender(<Sheet cuttings={[b, a]} arranging={false} onMove={() => {}} />);
    expect(calls).toHaveLength(0);
  });

  it('a rerender in the same order moves nothing', () => {
    const { rerender } = render(<Sheet cuttings={[a, b]} arranging={false} onMove={() => {}} />);
    rerender(<Sheet cuttings={[a, { ...b, body: <p>through the till</p> }]} arranging={false} onMove={() => {}} />);
    expect(calls).toHaveLength(0);
  });
});
