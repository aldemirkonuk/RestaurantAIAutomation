/**
 * The phone list's cards and the drawer's held reads, as stylesheet facts (r106 g3; ADR 0112, MOTIONS.md).
 * jsdom runs no animations, so the CSS and the stagger constant are what is read.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(`src/pages/inventory/next/${f}`, 'utf8');
const list = read('inventory-next.css');
const drawer = read('item-drawer.css');
const rule = (css: string, sel: string): string => {
  const i = css.indexOf(`${sel} {`);
  if (i < 0) throw new Error(`no rule ${sel}`);
  return css.slice(i, css.indexOf('}', i));
};

describe('phone cards land inside 400 ms', () => {
  const card = rule(list, '.ivc-card');
  const dur = Number(/animation: ivc-in (\d+)ms cubic-bezier\(0\.2, 0\.7, 0\.2, 1\) backwards/.exec(card)?.[1]);
  const step = Number(/animation-delay: calc\(var\(--i, 0\) \* (\d+)ms\)/.exec(card)?.[1]);
  const cap = Number(/const STAGGER_CARDS = (\d+);/.exec(read('PhoneRows.tsx'))?.[1]);

  it('is 200 ms with an 18 ms step, capped at 6 cards', () => {
    expect(dur).toBeLessThanOrEqual(200);
    expect(step).toBe(18);
    expect(cap).toBe(6);
  });
  it('the last card ends by 400 ms (duration + cap x step)', () => {
    expect(dur + cap * step).toBeLessThanOrEqual(400);
  });
  it('moves transform and opacity only, and reduced motion is animation none', () => {
    const frames = list.slice(list.indexOf('@keyframes ivc-in'), list.indexOf('}', list.indexOf('@keyframes ivc-in') + 60));
    expect(frames).toMatch(/opacity: 0;\s*transform: translateY\(6px\)/);
    expect(frames).not.toMatch(/height|margin|top|left/);
    const reduced = list.slice(list.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.iv-page \*,[\s\S]*animation: none !important/);
  });
});

describe('a read that has not answered holds its height and moves nothing', () => {
  it('each held read has a min-height equal to what it becomes', () => {
    expect(rule(drawer, ".ivd-hold[data-hold='used'],\n.ivd-hold[data-hold='dishes']")).toMatch(/min-height: 52px/);
    expect(rule(drawer, ".ivd-hold[data-hold='nutrition']")).toMatch(/min-height: 156px/);
  });
  it('pulses on iv-skel-pulse and stops under reduced motion (no fade either)', () => {
    expect(rule(drawer, '.ivd-hold .iv-skel-bar')).toContain('animation: iv-skel-pulse 1.4s ease-in-out infinite');
    const reduced = drawer.slice(drawer.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.ivd-hold \.iv-skel-bar \{\s*animation: none;/);
    expect(drawer.slice(drawer.indexOf('.ivd-hold {'))).not.toMatch(/transition/);
  });
  it('the three plain-text reading lines are gone from the drawer', () => {
    expect(read('ItemUsedIn.tsx')).not.toMatch(/<p className="iv-note">Reading/);
    expect(read('NutritionCard.tsx')).not.toMatch(/<p className="iv-note" data-testid="ivn">/);
    expect(read('ItemUsedIn.tsx').match(/<HeldReading/g)).toHaveLength(2);
    expect(read('NutritionCard.tsx')).toContain('<HeldReading');
  });
});

describe('hover rules do not stick on touch', () => {
  // A tap leaves :hover behind on a phone, so a tapped KPI card kept its ink-4 border beside the data-on card.
  const outsideHover = (css: string): string[] => {
    const out: string[] = [];
    const gate = '@media (hover: hover) and (pointer: fine) {';
    let depth = 0;
    let gateDepth = -1;
    css.split('\n').forEach((line, n) => {
      if (line.includes(gate)) gateDepth = depth;
      if (line.includes(':hover') && gateDepth < 0) out.push(`${n + 1}: ${line.trim()}`);
      depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
      if (gateDepth >= 0 && depth <= gateDepth) gateDepth = -1;
    });
    return out;
  };
  it('every :hover in the drawer and list stylesheets sits inside the hover-capable media block', () => {
    expect(outsideHover(drawer)).toEqual([]);
    expect(outsideHover(list)).toEqual([]);
  });
  it('the pin sees an ungated :hover (it is not vacuous)', () => {
    expect(outsideHover('.a:hover {\n  color: red;\n}\n')).toHaveLength(1);
  });
  it('keeps the card press and its reduced-motion rule', () => {
    expect(rule(drawer, 'button.ivd-card:active')).toContain('transform: scale(0.985)');
    expect(rule(drawer, 'button.ivd-card')).toContain('transform 120ms cubic-bezier(0.16, 1, 0.3, 1)');
    expect(drawer.slice(drawer.indexOf('@media (prefers-reduced-motion: reduce)'))).toMatch(/button\.ivd-card:active \{\s*transform: none;/);
  });
});

describe('a finished entrance is released, not held (r112 g7)', () => {
  const files = ['item-drawer.css', 'nutrition-card.css', 'inventory-next.css'];
  it('no finite animation in the drawer, the nutrition card or the list holds its end frame', () => {
    const held: string[] = [];
    for (const f of files) {
      for (const m of read(f).matchAll(/animation:\s*([^;]+);/g)) {
        const v = m[1];
        if (/\binfinite\b/.test(v) || v.trim().startsWith('none')) continue;
        if (/\b(both|forwards)\b/.test(v)) held.push(`${f}: ${v}`);
      }
    }
    expect(held).toEqual([]);
  });
  it('the three drawer entrances use backwards, so a delay stays invisible and the end is released', () => {
    expect(rule(drawer, ".ivd-evwrap[data-open='true'] .ivd-evidence")).toMatch(/animation: ivd-ev-in 160ms ease-out 40ms backwards/);
    expect(rule(drawer, '.ivd-arrive')).toMatch(/animation: ivd-ev-in 160ms ease-out backwards/);
    expect(read('nutrition-card.css')).toMatch(/animation: ivn-lane-in 160ms cubic-bezier\(0\.2, 0, 0, 1\) backwards/);
    expect(list).toMatch(/animation: iv-ldays-in 200ms cubic-bezier\(0\.16, 1, 0\.3, 1\) backwards/);
  });
  it('iv-ldays-in moves scale only: the evidence card already fades it', () => {
    const i = list.indexOf('@keyframes iv-ldays-in');
    const frames = list.slice(i, list.indexOf('.iv-barscale', i));
    expect(frames).toMatch(/scaleY\(0\.96\)/);
    expect(frames).not.toMatch(/opacity/);
  });
});
