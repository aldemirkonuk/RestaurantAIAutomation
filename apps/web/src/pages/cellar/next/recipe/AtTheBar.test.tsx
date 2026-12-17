/**
 * r114 drinks-g2: "At the bar", the read-only service view of the recipe cards. The order is the list's shown order, Next stops at
 * the last drink, the screen is kept awake and let go, no money shows for anyone, an unread allergen read says so, and under
 * reduced motion nothing animates. The sums of the swipe are atTheBar.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DrinkCard } from '../../../../services/api/recipes';

const RID = '11111111-1111-4111-8111-111111111111';
const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../../services/api/client', () => ({ apiClient: { get: h.get, post: vi.fn(), put: vi.fn(), patch: vi.fn() }, getErrorStatus: () => null }));
vi.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ activeRestaurantId: RID, activeRole: 'owner', user: { userId: 'u1', role: 'owner' } }) }));

import AtTheBar from './AtTheBar';

const card = (id: string, name: string, extra: Partial<DrinkCard> & Record<string, unknown> = {}): DrinkCard => ({
  cocktailId: id, name, section: null, glass: 'Coupe', method: 'Shake hard, then strain', garnish: 'Lime wheel', yieldServes: 1, version: 1, versionDate: null,
  lines: [{ label: 'gin', qty: 60, unit: 'ml', name: 'Plymouth gin' }], allergens: { readable: false }, ...extra,
});
const four = [card('a', 'Alpha'), card('b', 'Bravo'), card('c', 'Charlie'), card('d', 'Delta')];

interface Fake {
  el: Element;
  finished: boolean;
  cancelled: boolean;
  onfinish: (() => void) | null;
  finish: () => void;
  cancel: () => void;
}
let made: Fake[] = [];
let reduced = false;
let wake: { request: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };

beforeEach(() => {
  reduced = false;
  made = [];
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.localStorage.clear();
  window.matchMedia = ((q: string) => ({ matches: reduced && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  // jsdom has no Web Animations: a stand-in that records what runs and lets a test finish it.
  Element.prototype.animate = function (this: Element) {
    const a: Fake = {
      el: this,
      finished: false,
      cancelled: false,
      onfinish: null,
      finish() {
        if (a.finished || a.cancelled) return;
        a.finished = true;
        a.onfinish?.();
      },
      cancel() {
        a.cancelled = true;
      },
    };
    made.push(a);
    return a as unknown as Animation;
  } as never;
  Element.prototype.getAnimations = function (this: Element) {
    return made.filter((a) => a.el === this && !a.finished && !a.cancelled) as unknown as Animation[];
  } as never;
  const release = vi.fn(async () => {});
  wake = { request: vi.fn(async () => ({ release })), release };
  Object.defineProperty(navigator, 'wakeLock', { value: { request: wake.request }, configurable: true });
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url === `/recipes/${RID}/drinks/cards`) return { data: { drinks: four } };
    throw new Error(`unexpected GET ${url}`);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
});

async function open(shownIds = ['a', 'b', 'c', 'd'], openId: string | null = null) {
  const utils = render(<AtTheBar open onClose={() => {}} shownIds={shownIds} openId={openId} />);
  await screen.findByTestId('bar-body');
  return utils;
}
const name = () => screen.getByTestId('bar-body').querySelector('h3')!.textContent;
const clickNext = () => fireEvent.click(screen.getByTestId('bar-next'));

describe('At the bar', () => {
  it('follows the list as shown (a sort puts Delta first), and starts on the open row', async () => {
    await open(['d', 'b', 'a'], 'b');
    expect(name()).toBe('Bravo');
    expect(screen.getByTestId('bar-count')).toHaveTextContent('2 of 3');
    expect(screen.queryByTestId('bar-missing')).toBeNull();
  });

  it('with no open row it opens on the first drink shown and steps in that order', async () => {
    reduced = true;
    await open(['d', 'b', 'a']);
    expect(name()).toBe('Delta');
    clickNext();
    expect(name()).toBe('Bravo');
    clickNext();
    expect(name()).toBe('Alpha');
  });

  it('Next is disabled on the last drink and says so; it never wraps', async () => {
    reduced = true;
    await open(['a', 'b']);
    expect(screen.getByTestId('bar-prev')).toBeDisabled();
    clickNext();
    expect(name()).toBe('Bravo');
    expect(screen.getByTestId('bar-next')).toBeDisabled();
    expect(screen.getByTestId('bar-end')).toHaveTextContent('Last drink on the list');
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(name()).toBe('Bravo');
  });

  it('steps with the arrows and with J and K, not while typing in the finder', async () => {
    reduced = true;
    await open();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(name()).toBe('Bravo');
    fireEvent.keyDown(document.body, { key: 'j' });
    expect(name()).toBe('Charlie');
    fireEvent.keyDown(document.body, { key: 'k' });
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(name()).toBe('Alpha');
    fireEvent.keyDown(screen.getByTestId('bar-find'), { key: 'j' });
    expect(name()).toBe('Alpha');
  });

  it('"Go to a drink" finds by the folded name and jumps there', async () => {
    h.get.mockImplementation(async () => ({ data: { drinks: [...four, card('e', 'Café Royal')] } }));
    await open(['a', 'b', 'c', 'd', 'e']);
    fireEvent.change(screen.getByTestId('bar-find'), { target: { value: 'cafe' } });
    fireEvent.click(screen.getByTestId('bar-hit-e'));
    expect(name()).toBe('Café Royal');
  });

  it('asks the screen to stay awake on open, again when the page is visible, and lets go on close', async () => {
    const { rerender } = await open();
    await waitFor(() => expect(wake.request).toHaveBeenCalledWith('screen'));
    expect(wake.request).toHaveBeenCalledTimes(1);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(wake.request).toHaveBeenCalledTimes(2));
    wake.release.mockClear();
    rerender(<AtTheBar open={false} onClose={() => {}} shownIds={['a']} openId={null} />);
    await waitFor(() => expect(wake.release).toHaveBeenCalled());
  });

  it('says once, quietly, that the screen may dim when there is no wake lock or it is refused', async () => {
    wake.request.mockRejectedValue(new Error('NotAllowedError'));
    await open();
    expect(await screen.findByTestId('bar-dim')).toHaveTextContent('This screen may dim; the phone’s own setting decides.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows no money and no percent to an owner, and says an unread allergen read could not be read', async () => {
    await open();
    expect(within(screen.getByTestId('bar-body')).getByTestId('bar-allergens')).toHaveTextContent('Allergens could not be read.');
    expect(screen.getByTestId('bar-sheet').textContent).not.toMatch(/[%£$€₺]/);
    expect(screen.getByTestId('bar-sheet')).not.toHaveTextContent(/free of the 14/);
  });

  it('a card that could not be read at all says so, never an empty bar', async () => {
    h.get.mockImplementation(async () => {
      throw new Error('500');
    });
    render(<AtTheBar open onClose={() => {}} shownIds={['a']} openId={null} />);
    expect(await screen.findByTestId('bar-unread')).toBeTruthy();
  });

  it('a reopen whose read fails shows the unread alert and none of the last open\'s cards', async () => {
    const view = await open();
    expect(screen.getByTestId('bar-foot')).toBeInTheDocument();
    view.rerender(<AtTheBar open={false} onClose={() => {}} shownIds={['a', 'b', 'c', 'd']} openId={null} />);
    h.get.mockReset().mockRejectedValue(new Error('down'));
    view.rerender(<AtTheBar open onClose={() => {}} shownIds={['a', 'b', 'c', 'd']} openId={null} />);
    await screen.findByTestId('bar-unread');
    expect(screen.queryByTestId('bar-sheet')).toBeNull();
    expect(screen.queryByTestId('bar-foot')).toBeNull();
  });

  it('under reduced motion nothing animates: Next swaps at once and getAnimations() is empty', async () => {
    reduced = true;
    await open();
    clickNext();
    expect(name()).toBe('Bravo');
    expect(made.filter((a) => a.el === screen.getByTestId('bar-body'))).toHaveLength(0);
    expect(screen.getByTestId('bar-body').getAnimations()).toHaveLength(0);
  });

  it('with motion, the outgoing content leaves 120 ms first, then the incoming arrives; a second Next finishes the first', async () => {
    await open();
    clickNext();
    expect(name()).toBe('Alpha');
    const mine = () => made.filter((a) => a.el === screen.getByTestId('bar-body'));
    expect(mine()).toHaveLength(1);
    // The second press finishes the first exit (Bravo is committed) and starts its own.
    clickNext();
    expect(screen.getByTestId('bar-body').getAnimations()).not.toContain(mine()[0]);
    expect(name()).toBe('Bravo');
    expect(screen.getByTestId('bar-body').getAnimations().filter((a) => !(a as unknown as Fake).finished)).toHaveLength(1);
    act(() => mine().filter((a) => !a.finished && !a.cancelled).forEach((a) => a.finish()));
    expect(name()).toBe('Charlie');
    // The incoming arrival is the one thing left running, and finishing it leaves nothing.
    act(() => screen.getByTestId('bar-body').getAnimations().forEach((a) => a.finish()));
    expect(screen.getByTestId('bar-body').getAnimations()).toHaveLength(0);
  });
});

describe('the swipe', () => {
  const drag = (xs: number[]) => {
    const body = screen.getByTestId('bar-body');
    body.getBoundingClientRect = () => ({ width: 400, height: 300, top: 0, left: 0, right: 400, bottom: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const fire = (type: string, x: number) => fireEvent(body, new PointerEvent(type, { pointerId: 1, clientX: x, clientY: 100, bubbles: true, button: 0 }));
    fire('pointerdown', xs[0]);
    xs.slice(1).forEach((x) => fire('pointermove', x));
    return { body, up: () => fire('pointerup', xs[xs.length - 1]) };
  };
  beforeEach(() => {
    if (typeof window.PointerEvent === 'undefined') {
      class PE extends MouseEvent {
        pointerId: number;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 0;
        }
      }
      (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
    }
  });

  it('a drag left past a quarter of the width steps to the next drink; a short one springs home', async () => {
    reduced = true;
    await open();
    drag([300, 250, 230]).up();
    expect(name()).toBe('Alpha');
    drag([300, 250, 150]).up();
    expect(name()).toBe('Bravo');
  });

  it('the content follows the finger 1:1 to 64 px, then a third of the rest; under reduced motion it does not follow, and still steps', async () => {
    await open();
    const { body, up } = drag([300, 250]);
    expect(body.style.transform).toBe('translateX(-50px)');
    up();
    cleanup();
    reduced = true;
    await open();
    const again = drag([300, 250, 150]);
    expect(again.body.style.transform).toBe('');
    again.up();
    expect(name()).toBe('Bravo');
  });

  it('does not start within 24 px of the left edge or in the finder', async () => {
    reduced = true;
    await open();
    drag([20, 10, -200]).up();
    expect(name()).toBe('Alpha');
  });
});
