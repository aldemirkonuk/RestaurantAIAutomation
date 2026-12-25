/** The phone sheet under a finger: drag, throw, a refused close, a cancelled touch, and the picture it leaves. */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Sheet } from './Sheet';
import { resetSheetWidth } from './overlayState';
import { resetMudavymShell } from '../../lib/mudavym/shellGround';

let reduced = false;
type Fake = { frames: Keyframe[]; onfinish: (() => void) | null; cancel: () => void; live: boolean };
let made: Fake[] = [];
const onClose = vi.fn();
const onTear = vi.fn();

function Harness({ refuse = false, dirty = false }: { refuse?: boolean; dirty?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mudavym">
      <button type="button" onClick={() => setOpen(true)}>
        again
      </button>
      <Sheet
        open={open}
        dirty={dirty}
        onTear={onTear}
        onClose={() => {
          onClose();
          if (!refuse) setOpen(false);
        }}
        label="Splitting writes the papers. Leaving writes nothing."
        title="Split"
      >
        <p data-testid="split-said">Filing</p>
        <label htmlFor="cut">Cut</label>
        <input id="cut" type="radio" name="where" defaultChecked />
      </Sheet>
    </div>
  );
}

const panel = () => document.querySelector('.mdv-ovl:not([data-leaving]) .mdv-ovl__panel') as HTMLElement;
const scrim = () => document.querySelector('.mdv-ovl:not([data-leaving]) .mdv-ovl__scrim') as HTMLElement;
const overlay = () => panel().parentElement as HTMLElement;
const head = () => panel().querySelector('.mdv-ovl__head') as HTMLElement;
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const finish = () => act(() => made.filter((a) => a.live).forEach((a) => a.onfinish?.()));

/** One move every 16 ms, on the event's own clock. */
function pull(to: number, { steps = 6, on = head(), up = true } = {}) {
  let t = 1000;
  const fire = (type: string, y: number) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: y, button: 0 });
    Object.defineProperty(e, 'timeStamp', { value: t });
    fireEvent(on, e);
    t += 16;
  };
  fire('pointerdown', 100);
  for (let i = 1; i <= steps; i++) fire('pointermove', 100 + (to * i) / steps);
  if (up) fire('pointerup', 100 + to);
}

beforeEach(() => {
  vi.useFakeTimers();
  reduced = false;
  made = [];
  onClose.mockClear();
  onTear.mockClear();
  resetMudavymShell();
  resetSheetWidth();
  window.innerHeight = 844;
  (window.matchMedia as unknown as ReturnType<typeof vi.fn>).mockImplementation((query: string) => ({
    matches: query.includes('reduced-motion') ? reduced : query.includes('max-width: 639px'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Element.prototype.animate = function (frames: Keyframe[]) {
    const a: Fake = { frames, onfinish: null, live: true, cancel: () => void (a.live = false) };
    made.push(a);
    return a;
  } as never;
});
afterEach(() => {
  wait(1000);
  delete (Element.prototype as unknown as { animate?: unknown }).animate;
  vi.useRealTimers();
});

describe('the phone sheet under a finger', () => {
  it('moves with the hand, and a short pull goes back to its height', () => {
    render(<Harness />);
    pull(60, { up: false });
    expect(panel().style.transform).toBe('translateY(60px)');
    fireEvent(head(), new MouseEvent('pointercancel', { bubbles: true }));
    finish();
    expect(panel().style.transform).toBe('');
    expect(overlay().dataset.detent).toBe('full');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('let go near the middle, it rests at the nearer height', () => {
    render(<Harness />);
    // 40 slow steps: the release is read from the place, not the speed.
    pull(250, { steps: 40 });
    finish();
    expect(overlay().dataset.detent).toBe('half');
    expect(panel().style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('thrown down, it closes once', () => {
    render(<Harness />);
    pull(500);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    wait(500);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('thrown down while its owner refuses to close, it comes back with its page dimmed', () => {
    render(<Harness refuse />);
    pull(500);
    expect(onClose).toHaveBeenCalledTimes(1);
    wait(200);
    finish();
    expect(screen.getByRole('dialog')).toBe(panel());
    expect(panel().style.transform).toBe('');
    expect(scrim().style.opacity).toBe('');
    expect(overlay().dataset.leaving).toBeUndefined();
  });

  it('a torn sheet whose owner refuses is on the screen again, not held at its last frame', () => {
    render(<Harness refuse dirty />);
    made = [];
    pull(500);
    expect(onTear).toHaveBeenCalledTimes(1);
    const tear = made[0];
    const held = vi.fn(() => (tear.live ? [tear] : []));
    (panel() as unknown as { getAnimations: unknown }).getAnimations = held;
    wait(301);
    expect(onClose).toHaveBeenCalledTimes(1);
    wait(200);
    expect(tear.live).toBe(false);
    expect(panel().style.transform).toBe('');
  });

  it('under reduced motion it stands still under the hand, still closes, and stays put on a refusal', () => {
    reduced = true;
    render(<Harness refuse />);
    pull(500, { up: false });
    expect(panel().style.transform).toBe('');
    fireEvent(head(), new MouseEvent('pointerup', { bubbles: true, clientY: 800 }));
    expect(onClose).toHaveBeenCalledTimes(1);
    wait(200);
    expect(panel().style.transform).toBe('');
    expect(made).toHaveLength(0);
  });
});

describe('the picture and a sheet opened again at once', () => {
  it('no lookup, label or radio group finds the picture', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    const picture = document.querySelector('.mdv-ovl[data-leaving="true"]') as HTMLElement;
    expect(picture.textContent).toContain('Filing');
    expect(screen.queryByTestId('split-said')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'again' }));
    expect(picture.isConnected).toBe(true);
    expect(screen.getAllByTestId('split-said')).toHaveLength(1);
    expect(document.querySelectorAll('#cut')).toHaveLength(1);
    expect((panel().querySelector('#cut') as HTMLInputElement).checked).toBe(true);
    expect(document.querySelectorAll('input[name="where"]')).toHaveLength(1);
  });
});
