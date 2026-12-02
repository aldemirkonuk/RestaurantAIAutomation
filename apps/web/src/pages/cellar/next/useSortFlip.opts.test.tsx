/**
 * r111 drinks-r111-5 (walk r110 S5): Plan prep's lists (#2630) need useSortFlip's options {selector, enter}; the r108 chain
 * (#2128 / #2254 / #2225) needs its snapshot key and the all-or-none row cap. The union keeps both, and this pins them together.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { ENTER_FADE, FLIP_ROW_CAP, SORT_FLIP, useSortFlip } from './useSortFlip';

const animate = vi.fn();
afterEach(() => {
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
});

function List({ ids, sortKey, enter, expose }: { ids: string[]; sortKey: string; enter?: boolean; expose: (before: () => void) => void }) {
  const body = useRef<HTMLUListElement | null>(null);
  const flip = useSortFlip(body, sortKey, { selector: 'li[data-row]', enter });
  expose(flip.before);
  return (
    <ul ref={body}>
      {ids.map((i) => (
        <li key={i} data-row={i}>{i}</li>
      ))}
    </ul>
  );
}

function run(from: string[], to: string[], enter: boolean) {
  (Element.prototype as unknown as { animate: unknown }).animate = animate;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  const real = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const at = Array.from(this.parentElement!.children).indexOf(this) * 40;
    return { top: at, bottom: at + 40, left: 0, right: 0, width: 0, height: 40, x: 0, y: at, toJSON() {} } as DOMRect;
  };
  let before: () => void = () => {};
  const expose = (b: () => void) => { before = b; };
  const { rerender } = render(<List ids={from} sortKey="a" enter={enter} expose={expose} />);
  animate.mockClear();
  act(() => { before(); });
  rerender(<List ids={to} sortKey="b" enter={enter} expose={expose} />);
  HTMLElement.prototype.getBoundingClientRect = real;
}

const optionsOf = (call: unknown[]) => call[1] as { duration: number; easing: string };

describe('useSortFlip: the options and the chain together', () => {
  it('reads rows by the given selector, and slides them on the sort token', () => {
    run(['a', 'b', 'c'], ['c', 'b', 'a'], false);
    expect(animate).toHaveBeenCalledTimes(2);
    expect(optionsOf(animate.mock.calls[0])).toEqual({ duration: SORT_FLIP.ms, easing: SORT_FLIP.easing });
  });

  it('a row that has just arrived fades in only when enter is set, and never slides', () => {
    run(['a', 'b'], ['new', 'a', 'b'], false);
    expect(animate).toHaveBeenCalledTimes(2); // a and b moved down; the new row is not animated
    animate.mockClear();
    cleanup();
    run(['a', 'b'], ['new', 'a', 'b'], true);
    expect(animate).toHaveBeenCalledTimes(3);
    const fade = animate.mock.calls.find((c) => (c[0] as Array<Record<string, unknown>>)[0].opacity === 0)!;
    expect(optionsOf(fade)).toEqual({ duration: ENTER_FADE.ms, easing: ENTER_FADE.easing });
  });

  it('past the row cap none slides, but a new row still fades in (the cap is for slides only)', () => {
    const many = Array.from({ length: FLIP_ROW_CAP + 40 }, (_, i) => `r${i}`);
    run(many, ['new', ...[...many].reverse()], true);
    expect(animate).toHaveBeenCalledTimes(1);
    expect((animate.mock.calls[0][0] as Array<Record<string, unknown>>)[0]).toEqual({ opacity: 0 });
  });
});
