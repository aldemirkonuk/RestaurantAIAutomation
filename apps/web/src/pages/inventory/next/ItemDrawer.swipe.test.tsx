/**
 * Swipe between goods in the drawer on a phone (r114 inventory-g3): pointer events under a coarse-pointer, phone-form
 * matchMedia. A swipe left past 30% of the body steps next through the same stepRef as the buttons; a short swipe
 * springs back; starts at the left edge or inside a sideways scroller are not swipes; reduced motion never sets an
 * inline transform; the phone form enters every step on the X axis and the desktop keeps Y.
 */
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InvRow } from './useInventoryNextData';
import type { HouseFields } from '../../../services/api/inventory';

const api = vi.hoisted(() => ({ figures: vi.fn(), usedIn: vi.fn(), nutrition: vi.fn(), dishes: vi.fn(), drinks: vi.fn(), taste: vi.fn() }));
vi.mock('../../../services/api/taste', async (orig) => ({ ...(await orig<Record<string, unknown>>()), getTaste: api.taste }));
vi.mock('../../../services/api/itemDishes', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemDishes: api.dishes,
  getItemDrinks: api.drinks,
}));
vi.mock('../../../services/api/inventory', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getItemFigures: api.figures,
  getItemUsedIn: api.usedIn,
  getItemNutrition: api.nutrition,
}));
vi.mock('./RowDropdown', () => ({ default: () => <div data-testid="row-dropdown" /> }));

import ItemDrawer from './ItemDrawer';
import { SHEET_PHONE_QUERY } from './useStepSwipe';

// jsdom has no PointerEvent: a MouseEvent with a pointer id, so clientX/clientY carry through.
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    super(type, { bubbles: true, cancelable: true, ...init });
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'touch';
  }
}

const media = { phone: true, coarse: true, reduced: false };
function stubMedia() {
  window.matchMedia = vi.fn((q: string) => ({
    matches:
      q === SHEET_PHONE_QUERY ? media.phone : q === '(pointer: coarse)' ? media.coarse : q.includes('prefers-reduced-motion') ? media.reduced : false,
    media: q,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

const mk = (id: string, name: string) =>
  ({
    id, wineId: null, name, libraryName: null, producer: null, type: 'red', kind: 'wine', vintage: null, grape: null, bottleSizeMl: 750,
    stock: 3, shadow: 0, par: 1, reorderPoint: null, analyticsReadable: true, velocity: 1, runway: 3, daysSinceSale: 1, deadStock: false,
    usageSource: null, usageSince: null, usageUntil: null, usageQty: null, bottle: 50, glass: 10, pourMl: 150, wac: 20, costProvenance: 'invoice',
    value: 60, lastCountedAt: null, openMl: null, zones: [], providerId: null, providerName: null, standing: 'above', active: true, rollupReadable: true, locationsReadable: true,
  }) as InvRow;
const ROWS = [mk('a', 'Ankara Red'), mk('b', 'Bodrum White'), mk('c', 'Cappadocia Rose')];
const NO_HOUSE: HouseFields = { kind: null, uom: null, displayName: null };

const onStep = vi.fn();
function Harness({ start = 'b' }: { start?: string }) {
  const [open, setOpen] = useState(start);
  return (
    <ItemDrawer
      row={ROWS.find((r) => r.id === open) ?? null}
      house={NO_HOUSE}
      canManage
      currency={{ state: 'recorded', code: 'EUR' }}
      zoneName={() => 'Cave'}
      locations={[]}
      locationsUnavailable={false}
      providers={[]}
      providersError={null}
      restaurantId="r1"
      onClose={vi.fn()}
      steps={{ ids: ['a', 'b', 'c'], onStep: (id) => { onStep(id); setOpen(id); } }}
    />
  );
}
const mount = (start = 'b') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness start={start} />
    </QueryClientProvider>,
  );
const body = () => screen.getByTestId('ivd-stepbody') as HTMLElement;
const title = () => document.querySelector('.iv-drawer h2, .iv-drawer [class*="title"]')?.textContent ?? '';

const WIDTH = 300;
function ptr(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', x: number, y = 100, id = 1) {
  fireEvent(target, new FakePointerEvent(type, { clientX: x, clientY: y, pointerId: id }));
}
/** Down at `from`, then through each x, then up at the last x; returns the transforms seen after each move. */
function swipe(from: number, xs: number[], target: Element = body()): string[] {
  const seen: string[] = [];
  ptr(target, 'pointerdown', from);
  for (const x of xs) {
    ptr(target, 'pointermove', x);
    seen.push(body().style.transform);
  }
  ptr(target, 'pointerup', xs[xs.length - 1]);
  return seen;
}

let rect: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  cleanup();
  onStep.mockReset();
  media.phone = true;
  media.coarse = true;
  media.reduced = false;
  stubMedia();
  rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: WIDTH, height: 400, top: 0, left: 0, right: WIDTH, bottom: 400, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
  for (const f of [api.figures, api.usedIn, api.nutrition, api.dishes, api.drinks]) {
    f.mockReset();
    f.mockImplementation(() => new Promise(() => undefined));
  }
  api.taste.mockReset();
  api.taste.mockResolvedValue({ state: 'absent' });
});
afterEach(() => {
  rect.mockRestore();
  vi.restoreAllMocks();
});

describe('swiping between goods on a phone (r114 g3)', () => {
  it('a 40% swipe left steps to the next good through the same step as the button, entering on the X axis', () => {
    mount('b');
    expect(body().getAttribute('data-swipe')).toBe('true');
    const seen = swipe(200, [185, 140, 80]); // dx -120 = 40% of 300
    expect(seen[seen.length - 1]).toBe('translateX(-120px)'); // followed the finger 1:1
    expect(onStep).toHaveBeenCalledWith('c');
    expect(title()).toContain('Cappadocia Rose');
    expect(body().getAttribute('data-step')).toBe('next');
    expect(body().getAttribute('data-step-axis')).toBe('x');
    expect(body().style.transform).toBe('');
    expect(body().style.willChange).toBe('');
  });

  it('a 40% swipe right steps to the previous good', () => {
    mount('b');
    swipe(60, [75, 120, 180]); // dx +120
    expect(onStep).toHaveBeenCalledWith('a');
    expect(body().getAttribute('data-step')).toBe('prev');
  });

  it('a 10% swipe does not step and springs the body back to 0 over 200 ms, then clears it', async () => {
    mount('b');
    const seen = swipe(200, [185, 170]); // dx -30 = 10%
    expect(seen).toEqual(['translateX(-15px)', 'translateX(-30px)']);
    expect(onStep).not.toHaveBeenCalled();
    expect(body().style.transform).toBe('translateX(0px)');
    expect(body().style.transition).toBe('transform 200ms cubic-bezier(0.16, 1, 0.3, 1)');
    expect(body().style.willChange).toBe('');
    await waitFor(() => expect(body().style.transform).toBe(''));
  });

  it('a short fast flick (>= 0.5 px/ms) steps', () => {
    let t = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    mount('b');
    ptr(body(), 'pointerdown', 200);
    t = 20;
    ptr(body(), 'pointermove', 185);
    t = 60;
    ptr(body(), 'pointermove', 160); // 40 px in 60 ms = 0.67 px/ms, only 13% of the width
    ptr(body(), 'pointerup', 160);
    expect(onStep).toHaveBeenCalledWith('c');
  });

  it('a start within 24 px of the left edge is the iOS back gesture, not a swipe', () => {
    mount('b');
    const seen = swipe(10, [40, 100, 160]);
    expect(seen.every((s) => s === '')).toBe(true);
    expect(onStep).not.toHaveBeenCalled();
  });

  it('a start inside something that scrolls sideways is not a swipe', () => {
    mount('b');
    const wide = document.createElement('div');
    Object.defineProperty(wide, 'scrollWidth', { value: 900 });
    Object.defineProperty(wide, 'clientWidth', { value: 280 });
    wide.style.overflowX = 'auto';
    body().appendChild(wide);
    const seen = swipe(200, [185, 140, 80], wide);
    expect(seen.every((s) => s === '')).toBe(true);
    expect(onStep).not.toHaveBeenCalled();
  });

  it('clipped text wider than its box (overflow hidden) does not block a swipe; only a box that scrolls on X does (r114 review)', () => {
    mount('b');
    const clip = document.createElement('div');
    Object.defineProperty(clip, 'scrollWidth', { value: 900 });
    Object.defineProperty(clip, 'clientWidth', { value: 280 });
    clip.style.overflowX = 'hidden';
    body().appendChild(clip);
    swipe(200, [185, 140, 80], clip);
    expect(onStep).toHaveBeenCalledWith('c');
  });

  it('a sprung-back swipe does not swallow the next tap, even when that tap\'s pointerdown returns early (r114 review)', () => {
    mount('b');
    const tapped = vi.fn();
    const btn = document.createElement('button');
    btn.addEventListener('click', tapped);
    body().appendChild(btn);
    swipe(200, [185, 160]); // dx -40: past the axis lock, short of a step, springs back with no click
    expect(onStep).not.toHaveBeenCalled();
    ptr(btn, 'pointerdown', 10); // inside the 24 px edge: onDown returns before the old reset
    ptr(btn, 'pointerup', 10);
    fireEvent.click(btn);
    expect(tapped).toHaveBeenCalledTimes(1);
  });

  it('the click that follows a real drag is still swallowed, and a stale drag expires after 400 ms (r114 review)', () => {
    vi.useFakeTimers();
    try {
      mount('b');
      const tapped = vi.fn();
      const btn = document.createElement('button');
      btn.addEventListener('click', tapped);
      body().appendChild(btn);
      swipe(200, [185, 160], btn);
      fireEvent.click(btn); // the drag's own click
      expect(tapped).not.toHaveBeenCalled();
      swipe(200, [185, 160], btn); // springs back, no click comes
      vi.advanceTimersByTime(401);
      fireEvent.click(btn);
      expect(tapped).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a mostly vertical move is a scroll: the axis locks to y and nothing follows', () => {
    mount('b');
    ptr(body(), 'pointerdown', 200, 100);
    ptr(body(), 'pointermove', 190, 130); // |dx| 10 is not > 1.5 x |dy| 30
    ptr(body(), 'pointermove', 80, 140);
    expect(body().style.transform).toBe('');
    ptr(body(), 'pointerup', 80, 140);
    expect(onStep).not.toHaveBeenCalled();
  });

  it('at the last good a left pull is resisted (x 0.3) and never steps', () => {
    mount('c');
    const seen = swipe(250, [235, 130]); // dx -120
    expect(seen[seen.length - 1]).toBe('translateX(-36px)');
    expect(onStep).not.toHaveBeenCalled();
  });

  it('pointercancel and a second finger spring back', () => {
    mount('b');
    ptr(body(), 'pointerdown', 200);
    ptr(body(), 'pointermove', 185);
    ptr(body(), 'pointermove', 100);
    ptr(body(), 'pointercancel', 100);
    expect(body().style.transform).toBe('translateX(0px)');
    ptr(body(), 'pointerdown', 200, 100, 1);
    ptr(body(), 'pointermove', 185, 100, 1);
    ptr(body(), 'pointerdown', 220, 100, 2);
    ptr(body(), 'pointerup', 60, 100, 1);
    expect(onStep).not.toHaveBeenCalled();
  });

  it('under reduced motion no inline transform is ever set, and a release past the threshold swaps at once', () => {
    media.reduced = true;
    stubMedia();
    mount('b');
    const seen = swipe(200, [185, 140, 80]);
    expect(seen).toEqual(['', '', '']);
    expect(body().style.willChange).toBe('');
    expect(onStep).toHaveBeenCalledWith('c');
    expect(body().style.transform).toBe('');
    const seen2 = swipe(200, [185, 170]); // a short one: nothing to spring back
    expect(seen2).toEqual(['', '']);
    expect(body().style.transform).toBe('');
    expect(body().style.transition).toBe('');
  });
});

describe('the step axis: X in the phone form, Y on the desktop', () => {
  it("data-step-axis is 'x' in the phone form, even for the buttons", () => {
    mount('b');
    fireEvent.click(screen.getByRole('button', { name: 'Next good' }));
    expect(body().getAttribute('data-step-axis')).toBe('x');
    expect(body().getAttribute('data-step')).toBe('next');
  });

  it('the desktop has no step axis and no swipe', () => {
    media.phone = false;
    media.coarse = false;
    stubMedia();
    mount('b');
    expect(body().hasAttribute('data-step-axis')).toBe(false);
    expect(body().hasAttribute('data-swipe')).toBe(false);
    swipe(200, [185, 140, 80]);
    expect(onStep).not.toHaveBeenCalled();
    expect(body().style.transform).toBe('');
  });

  it('a phone-wide window with a fine pointer keeps the X entrance but no swipe', () => {
    media.coarse = false;
    stubMedia();
    mount('b');
    expect(body().getAttribute('data-step-axis')).toBe('x');
    expect(body().hasAttribute('data-swipe')).toBe(false);
  });

  it("the phone query is the Sheet's own", () => {
    const sheet = readFileSync('src/components/mudavym/Sheet.tsx', 'utf8');
    expect(sheet).toContain(`const PHONE_QUERY = '${SHEET_PHONE_QUERY}';`);
  });

  it('the stylesheet enters +24 px / -24 px on X in 160 ms, pans only vertically, and runs none under reduced motion', () => {
    const css = readFileSync('src/pages/inventory/next/item-drawer.css', 'utf8');
    const frames = (n: string) => css.slice(css.indexOf(`@keyframes ${n} `), css.indexOf('}\n}', css.indexOf(`@keyframes ${n} `)));
    expect(css).toMatch(/\.ivd-stepbody\[data-step-axis='x'\]\[data-step='next'\] \{\s*animation-name: ivd-step-next-x;/);
    expect(css).toMatch(/\.ivd-stepbody\[data-step-axis='x'\]\[data-step='prev'\] \{\s*animation-name: ivd-step-prev-x;/);
    expect(frames('ivd-step-next-x')).toMatch(/opacity: 0;\s*transform: translateX\(24px\)/);
    expect(frames('ivd-step-prev-x')).toMatch(/opacity: 0;\s*transform: translateX\(-24px\)/);
    expect(css).toMatch(/\.ivd-stepbody\[data-swipe\] \{\s*touch-action: pan-y;/);
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.ivd-stepbody\[data-step-axis\]\[data-step\] \{\s*animation: none;/);
    expect(css.lastIndexOf("[data-step='prev'] {\n  animation-name: ivd-step-prev-x")).toBeLessThan(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
  });
});

