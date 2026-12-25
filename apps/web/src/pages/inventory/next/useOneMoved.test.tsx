import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oneMoved, useOneMoved } from './useOneMoved';

const l = (s: string) => s.split('');

describe('oneMoved', () => {
  it.each([
    ['abcd', 'abd', true],
    ['abcd', 'abxcd', true],
    ['abcd', 'bcad', true],
    ['abcd', 'acdb', true],
    ['abcd', 'dabc', true],
    ['abcd', 'bacd', true],
    ['abcd', 'abcd', false],
    ['abcd', 'dcba', false],
    ['abcd', 'badc', false],
    ['abcd', 'ab', false],
    ['abcd', 'axyd', false],
    ['abcd', 'ax', false],
  ])('%s to %s: %s', (a, b, is) => expect(oneMoved(l(a), l(b))).toBe(is));
});

describe('useOneMoved', () => {
  const animate = vi.fn();
  let still = false;
  beforeEach(() => {
    still = false;
    animate.mockReset();
    Element.prototype.animate = animate as never;
    vi.stubGlobal('matchMedia', () => ({ matches: still, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return Array.from(this.parentElement?.children ?? []).indexOf(this) * 40;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete (Element.prototype as { animate?: unknown }).animate;
  });
  function List({ ids }: { ids: string[] }) {
    return <ul ref={useOneMoved<HTMLUListElement>(ids)}>{ids.map((i) => <li key={i} data-key={i} />)}</ul>;
  }
  const from = () => animate.mock.calls.map(([k]) => (k as Keyframe[])[0].transform ?? 'fade');

  it('the row that left is closed up by the ones below it', () => {
    const { rerender } = render(<List ids={l('abc')} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<List ids={l('bc')} />);
    expect(from()).toEqual(['translateY(40px)', 'translateY(40px)']);
  });

  it('a new sort is there at once, and is where the next row moves from', () => {
    const { rerender } = render(<List ids={l('abcd')} />);
    rerender(<List ids={l('dcba')} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<List ids={l('dba')} />);
    expect(from()).toEqual(['translateY(40px)', 'translateY(40px)']);
  });

  it('nothing moves under reduced motion', () => {
    still = true;
    const { rerender } = render(<List ids={l('abc')} />);
    rerender(<List ids={l('bc')} />);
    expect(animate).not.toHaveBeenCalled();
  });
});
